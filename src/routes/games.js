const crypto = require('crypto');
const express = require('express');
const pool = require('../db');
const { requireLogin } = require('../middleware/auth');
const { withTransaction } = require('../transaction');

const router = express.Router();

// In the order players join.
const SIDES = ['north', 'south', 'east', 'west'];
const FREE_GAME_LIMIT = 2;

// Lock order for every transaction here: the user row first, then the game row.
// Holding the user row means one user's requests run one at a time.
async function lockUser(connection, userId) {
  await connection.execute('SELECT id FROM users WHERE id = ? FOR UPDATE', [userId]);
}

// Call only after the locks: the first plain SELECT of a transaction fixes what
// the later ones can see.
async function isAtFreeLimit(connection, user) {
  if (user.role !== 'free') return false;

  const [rows] = await connection.execute(
    `SELECT COUNT(*) AS total FROM game_players
     JOIN games ON games.id = game_players.game_id
     WHERE game_players.user_id = ? AND games.status <> 'finished'`,
    [user.id]
  );
  return rows[0].total >= FREE_GAME_LIMIT;
}

async function addPlayer(connection, gameId, userId, side) {
  await connection.execute(
    'INSERT INTO game_players (game_id, user_id, side) VALUES (?, ?, ?)',
    [gameId, userId, side]
  );
}

// Fisher-Yates shuffle: every order is equally likely.
function shuffle(items) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// Everyone is tied with zero monsters, so the turn order is drawn at random.
async function startGame(connection, gameId, userIds) {
  const turnOrder = shuffle(userIds);
  await connection.execute(
    `UPDATE games SET status = 'in_progress', round_number = 1,
     turn_order = ?, current_player_id = ? WHERE id = ?`,
    [JSON.stringify(turnOrder), turnOrder[0], gameId]
  );
}

// createGame and joinGame return the response to send. They only refuse before
// writing anything, so committing a refusal changes nothing.
function refuse(status, error) {
  return { status, body: { error } };
}

async function createGame(connection, user, maxPlayers, isPrivate) {
  await lockUser(connection, user.id);
  if (await isAtFreeLimit(connection, user)) {
    return refuse(403, 'Free accounts can only be in 2 unfinished games');
  }

  const inviteCode = isPrivate ? crypto.randomBytes(8).toString('hex') : null;
  const [result] = await connection.execute(
    'INSERT INTO games (max_players, is_private, invite_code, created_by) VALUES (?, ?, ?, ?)',
    [maxPlayers, isPrivate, inviteCode, user.id]
  );
  const id = result.insertId;
  await addPlayer(connection, id, user.id, SIDES[0]);

  return {
    status: 201,
    body: { id, status: 'waiting', maxPlayers, isPrivate, inviteCode, side: SIDES[0] },
  };
}

async function joinGame(connection, user, gameId, inviteCode) {
  await lockUser(connection, user.id);

  const [games] = await connection.execute(
    'SELECT status, max_players, is_private, invite_code FROM games WHERE id = ? FOR UPDATE',
    [gameId]
  );
  const game = games[0];
  if (!game) return refuse(404, 'Game not found');

  // Checked before the game's state, so no code means no information.
  if (game.is_private && inviteCode !== game.invite_code) {
    return refuse(403, 'Invalid invite code');
  }

  const [players] = await connection.execute(
    'SELECT user_id FROM game_players WHERE game_id = ?',
    [gameId]
  );
  const userIds = players.map((player) => player.user_id);

  if (userIds.includes(user.id)) return refuse(409, 'You are already in this game');
  if (userIds.length >= game.max_players) return refuse(409, 'Game is full');
  if (game.status !== 'waiting') return refuse(409, 'Game is not waiting for players');
  if (await isAtFreeLimit(connection, user)) {
    return refuse(403, 'Free accounts can only be in 2 unfinished games');
  }

  // Nobody can leave a game, so the player count points at the next free side.
  const side = SIDES[userIds.length];
  await addPlayer(connection, gameId, user.id, side);
  userIds.push(user.id);

  const isFull = userIds.length === game.max_players;
  if (isFull) await startGame(connection, gameId, userIds);

  return {
    status: 200,
    body: { id: gameId, status: isFull ? 'in_progress' : 'waiting', side },
  };
}

// The game with its players and the pieces on the board, or null.
async function findGame(connection, gameId) {
  const [games] = await connection.execute(
    `SELECT id, status, max_players, is_private, invite_code, round_number,
     turn_order, current_player_id, winner_id, created_by FROM games WHERE id = ?`,
    [gameId]
  );
  const game = games[0];
  if (!game) return null;

  const [players] = await connection.execute(
    `SELECT users.id AS userId, users.username, game_players.side,
     game_players.monsters_removed AS monstersRemoved,
     game_players.is_eliminated AS isEliminated
     FROM game_players JOIN users ON users.id = game_players.user_id
     WHERE game_players.game_id = ? ORDER BY game_players.id`,
    [gameId]
  );
  const [pieces] = await connection.execute(
    `SELECT id, owner_id AS ownerId, type, board_row AS boardRow,
     board_col AS boardCol, can_move AS canMove
     FROM pieces WHERE game_id = ? AND is_removed = FALSE ORDER BY id`,
    [gameId]
  );

  // MySQL returns booleans as 0 or 1.
  return {
    id: game.id,
    status: game.status,
    maxPlayers: game.max_players,
    isPrivate: Boolean(game.is_private),
    inviteCode: game.invite_code,
    roundNumber: game.round_number,
    turnOrder: game.turn_order,
    currentPlayerId: game.current_player_id,
    winnerId: game.winner_id,
    createdBy: game.created_by,
    players: players.map((player) => ({ ...player, isEliminated: Boolean(player.isEliminated) })),
    pieces: pieces.map((piece) => ({ ...piece, canMove: Boolean(piece.canMove) })),
  };
}

router.post('/games', requireLogin, async (req, res) => {
  const { maxPlayers, isPrivate = false } = req.body || {};

  if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 4) {
    return res.status(400).json({ error: 'maxPlayers must be a whole number from 2 to 4' });
  }
  if (typeof isPrivate !== 'boolean') {
    return res.status(400).json({ error: 'isPrivate must be true or false' });
  }
  if (req.user.role === 'free' && (maxPlayers !== 2 || isPrivate)) {
    return res.status(403).json({ error: 'Free accounts can only create public 2-player games' });
  }

  const { status, body } = await withTransaction((connection) =>
    createGame(connection, req.user, maxPlayers, isPrivate)
  );
  res.status(status).json(body);
});

// Public games waiting for players. Invite codes are never selected here.
router.get('/games', requireLogin, async (req, res) => {
  const [games] = await pool.execute(
    `SELECT games.id, games.max_players AS maxPlayers, COUNT(game_players.id) AS playerCount
     FROM games LEFT JOIN game_players ON game_players.game_id = games.id
     WHERE games.is_private = FALSE AND games.status = 'waiting'
     GROUP BY games.id, games.max_players ORDER BY games.id`
  );
  res.status(200).json(games);
});

router.post('/games/:id/join', requireLogin, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) {
    return res.status(404).json({ error: 'Game not found' });
  }
  const gameId = Number(req.params.id);
  const { inviteCode } = req.body || {};

  const { status, body } = await withTransaction((connection) =>
    joinGame(connection, req.user, gameId, inviteCode)
  );
  res.status(status).json(body);
});

router.get('/games/:id', requireLogin, async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) {
    return res.status(404).json({ error: 'Game not found' });
  }

  // One transaction, so the game, players and pieces are from the same moment.
  const game = await withTransaction((connection) => findGame(connection, Number(req.params.id)));
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }

  const isPlayer = game.players.some((player) => player.userId === req.user.id);
  if (!isPlayer && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Forbidden' });
  }

  res.status(200).json(game);
});

module.exports = router;
