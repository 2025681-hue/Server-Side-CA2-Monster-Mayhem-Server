const crypto = require('crypto');
const express = require('express');
const pool = require('../db');
const rules = require('../game/rules');
const { requireLogin } = require('../middleware/auth');
const { withTransaction } = require('../transaction');

const router = express.Router();

// ---------------------------------------------------------------------------
// Reading the game
// ---------------------------------------------------------------------------

// FOR UPDATE makes other requests for the same game wait until this one ends.
// It must be the first read of the transaction, so the later ones see fresh data.
async function lockGame(connection, gameId) {
  const [rows] = await connection.execute(
    `SELECT id, status, round_number AS roundNumber, turn_order AS turnOrder,
     current_player_id AS currentPlayerId FROM games WHERE id = ? FOR UPDATE`,
    [gameId]
  );
  return rows[0];
}

async function loadPlayers(connection, gameId) {
  const [rows] = await connection.execute(
    `SELECT user_id AS userId, side, monsters_removed AS monstersRemoved,
     is_eliminated AS isEliminated, has_placed_this_turn AS hasPlaced
     FROM game_players WHERE game_id = ? ORDER BY id`,
    [gameId]
  );
  // MySQL returns booleans as 0 or 1.
  return rows.map((player) => ({
    ...player,
    isEliminated: Boolean(player.isEliminated),
    hasPlaced: Boolean(player.hasPlaced),
  }));
}

// Only the pieces still on the board, in the shape rules.js expects.
async function loadPieces(connection, gameId) {
  const [rows] = await connection.execute(
    `SELECT id, owner_id AS ownerId, type, board_row AS "row", board_col AS "col",
     can_move AS canMove FROM pieces WHERE game_id = ? AND is_removed = FALSE`,
    [gameId]
  );
  return rows.map((piece) => ({ ...piece, canMove: Boolean(piece.canMove) }));
}

function findPlayer(state, userId) {
  return state.players.find((player) => player.userId === userId);
}

function alivePlayerIds(state) {
  return state.players.filter((player) => !player.isEliminated).map((player) => player.userId);
}

// ---------------------------------------------------------------------------
// Changing pieces
// ---------------------------------------------------------------------------

// A new piece cannot move until the next round.
async function insertPiece(connection, state, ownerId, type, row, col) {
  const [result] = await connection.execute(
    `INSERT INTO pieces (game_id, owner_id, type, board_row, board_col, can_move)
     VALUES (?, ?, ?, ?, ?, FALSE)`,
    [state.game.id, ownerId, type, row, col]
  );
  const piece = { id: result.insertId, ownerId, type, row, col, canMove: false };
  state.pieces.push(piece);
  return piece;
}

async function relocatePiece(connection, piece, row, col) {
  await connection.execute(
    'UPDATE pieces SET board_row = ?, board_col = ?, can_move = FALSE WHERE id = ?',
    [row, col, piece.id]
  );
  Object.assign(piece, { row, col, canMove: false });
}

// Takes a piece off the board without counting it as lost.
async function takeOffBoard(connection, state, piece) {
  await connection.execute('UPDATE pieces SET is_removed = TRUE WHERE id = ?', [piece.id]);
  state.pieces = state.pieces.filter((other) => other.id !== piece.id);
}

// A piece lost in combat also counts towards its owner's elimination.
async function loseInCombat(connection, state, piece) {
  await takeOffBoard(connection, state, piece);
  await connection.execute(
    `UPDATE game_players SET monsters_removed = monsters_removed + 1
     WHERE game_id = ? AND user_id = ?`,
    [state.game.id, piece.ownerId]
  );
  findPlayer(state, piece.ownerId).monstersRemoved += 1;
}

// defender is the enemy piece that was on the square, or undefined.
async function fight(connection, state, attacker, defender, result) {
  if (!defender) return;

  const outcome = rules.resolveCombat(attacker.type, defender.type);
  const losers = [];
  if (!outcome.attackerSurvives) losers.push(attacker);
  if (!outcome.defenderSurvives) losers.push(defender);

  for (const piece of losers) {
    await loseInCombat(connection, state, piece);
  }
  result.combat = {
    attackerPieceId: attacker.id,
    defenderPieceId: defender.id,
    removedPieceIds: losers.map((piece) => piece.id),
  };
}

// ---------------------------------------------------------------------------
// Elimination and end of the game
// ---------------------------------------------------------------------------

async function eliminatePlayer(connection, state, player) {
  await connection.execute(
    'UPDATE game_players SET is_eliminated = TRUE WHERE game_id = ? AND user_id = ?',
    [state.game.id, player.userId]
  );
  player.isEliminated = true;

  const leftover = state.pieces.filter((piece) => piece.ownerId === player.userId);
  for (const piece of leftover) {
    await takeOffBoard(connection, state, piece);
  }
  return { userId: player.userId, removedPieceIds: leftover.map((piece) => piece.id) };
}

async function eliminatePlayers(connection, state, result) {
  const losers = state.players.filter(
    (player) => !player.isEliminated && player.monstersRemoved >= rules.MONSTERS_TO_ELIMINATE
  );
  for (const player of losers) {
    const eliminated = await eliminatePlayer(connection, state, player);
    result.eliminated = [...(result.eliminated || []), eliminated];
  }
}

// winnerId is null for a draw. Statistics will be updated here in stage 5.
async function finishGame(connection, gameId, winnerId) {
  await connection.execute(
    `UPDATE games SET status = 'finished', winner_id = ?, current_player_id = NULL
     WHERE id = ?`,
    [winnerId, gameId]
  );
}

// ---------------------------------------------------------------------------
// Turns and rounds
// ---------------------------------------------------------------------------

// Everyone's pieces may move again, and the players with fewer monsters go first.
async function startRound(connection, state, result) {
  const turnOrder = rules.nextTurnOrder(alivePlayerIds(state), state.pieces, crypto.randomInt);
  const roundNumber = state.game.roundNumber + 1;

  await connection.execute(
    'UPDATE pieces SET can_move = TRUE WHERE game_id = ? AND is_removed = FALSE',
    [state.game.id]
  );
  await connection.execute(
    'UPDATE games SET round_number = ?, turn_order = ?, current_player_id = ? WHERE id = ?',
    [roundNumber, JSON.stringify(turnOrder), turnOrder[0], state.game.id]
  );
  result.newRound = { roundNumber, turnOrder };
}

async function passTurn(connection, state, result) {
  const { game } = state;
  await connection.execute(
    'UPDATE game_players SET has_placed_this_turn = FALSE WHERE game_id = ? AND user_id = ?',
    [game.id, game.currentPlayerId]
  );

  const nextId = rules.nextPlayerId(game.turnOrder, game.currentPlayerId, alivePlayerIds(state));
  if (nextId === null) return startRound(connection, state, result);

  await connection.execute('UPDATE games SET current_player_id = ? WHERE id = ?', [
    nextId,
    game.id,
  ]);
  result.nextPlayerId = nextId;
}

// Runs after every placement and move: eliminations first, then the end of the
// game, then whether the turn is over.
async function settle(connection, state, result) {
  await eliminatePlayers(connection, state, result);

  const alive = alivePlayerIds(state);
  if (alive.length <= 1) {
    const winnerId = alive[0] ?? null;
    await finishGame(connection, state.game.id, winnerId);
    result.gameOver = { winnerId };
    return;
  }

  const player = findPlayer(state, state.game.currentPlayerId);
  if (player.isEliminated) return passTurn(connection, state, result);

  if (player.hasPlaced && !rules.canStillMove(state.pieces, player.userId)) {
    result.autoEndTurn = true;
    await passTurn(connection, state, result);
  }
}

// ---------------------------------------------------------------------------
// History
// ---------------------------------------------------------------------------

// The turn order drawn when the game started is saved with the first action,
// because later rounds overwrite it in the games table.
async function addInitialOrder(connection, state, result) {
  const [rows] = await connection.execute('SELECT id FROM moves WHERE game_id = ? LIMIT 1', [
    state.game.id,
  ]);
  if (rows.length === 0) result.initialTurnOrder = state.game.turnOrder;
}

async function saveMove(connection, state, move) {
  const { action, pieceId = null, from = {}, to = {}, result } = move;
  await connection.execute(
    `INSERT INTO moves (game_id, user_id, piece_id, round_number, action,
     from_row, from_col, to_row, to_col, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      state.game.id,
      state.game.currentPlayerId,
      pieceId,
      // The round in which the action happened, even if it started a new one.
      state.game.roundNumber,
      action,
      from.row ?? null,
      from.col ?? null,
      to.row ?? null,
      to.col ?? null,
      JSON.stringify(result),
    ]
  );
}

// ---------------------------------------------------------------------------
// The three actions
// ---------------------------------------------------------------------------

// Each action returns the response to send. It only refuses before writing
// anything, so committing a refusal changes nothing.
function refuse(status, error) {
  return { status, body: { error } };
}

async function placeMonster(connection, state, { type, row, col }) {
  const player = findPlayer(state, state.game.currentPlayerId);
  const illegal = rules.checkPlacement(state.pieces, player, row, col);
  if (illegal) return refuse(422, illegal);

  const result = { type };
  await addInitialOrder(connection, state, result);

  const defender = rules.pieceAt(state.pieces, row, col);
  const piece = await insertPiece(connection, state, player.userId, type, row, col);

  // The placement is used up even if the new monster dies in the combat.
  await connection.execute(
    'UPDATE game_players SET has_placed_this_turn = TRUE WHERE game_id = ? AND user_id = ?',
    [state.game.id, player.userId]
  );
  player.hasPlaced = true;

  await fight(connection, state, piece, defender, result);
  await settle(connection, state, result);
  await saveMove(connection, state, {
    action: 'place',
    pieceId: piece.id,
    to: { row, col },
    result,
  });
  return { status: 201, body: { pieceId: piece.id, result } };
}

async function movePiece(connection, state, { pieceId, row, col }) {
  const piece = state.pieces.find((other) => other.id === pieceId);
  if (!piece) return refuse(404, 'Piece not found');
  if (piece.ownerId !== state.game.currentPlayerId) return refuse(403, 'That is not your piece');

  const illegal = rules.checkMove(state.pieces, piece, row, col);
  if (illegal) return refuse(422, illegal);

  const result = {};
  await addInitialOrder(connection, state, result);

  const from = { row: piece.row, col: piece.col };
  const defender = rules.pieceAt(state.pieces, row, col);
  await relocatePiece(connection, piece, row, col);
  await fight(connection, state, piece, defender, result);
  await settle(connection, state, result);
  await saveMove(connection, state, {
    action: 'move',
    pieceId,
    from,
    to: { row, col },
    result,
  });
  return { status: 200, body: { pieceId, result } };
}

async function endTurn(connection, state) {
  const result = {};
  await addInitialOrder(connection, state, result);
  await passTurn(connection, state, result);
  await saveMove(connection, state, { action: 'end_turn', result });
  return { status: 200, body: { result } };
}

// Locks the game, checks that this user may act now, then runs the action.
async function takeAction(connection, gameId, userId, action, input) {
  const game = await lockGame(connection, gameId);
  if (!game) return refuse(404, 'Game not found');

  const players = await loadPlayers(connection, gameId);
  if (!players.some((player) => player.userId === userId)) {
    return refuse(403, 'You are not in this game');
  }
  if (game.status !== 'in_progress') return refuse(409, 'Game is not in progress');
  if (game.currentPlayerId !== userId) return refuse(409, 'It is not your turn');

  const pieces = await loadPieces(connection, gameId);
  return action(connection, { game, players, pieces }, input);
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

function isGameId(id) {
  return /^\d+$/.test(id);
}

// The route handler shared by the three actions.
function handle(action) {
  return async (req, res) => {
    if (!isGameId(req.params.id)) {
      return res.status(404).json({ error: 'Game not found' });
    }
    const { status, body } = await withTransaction((connection) =>
      takeAction(connection, Number(req.params.id), req.user.id, action, req.body)
    );
    res.status(status).json(body);
  };
}

function validatePlacement(req, res, next) {
  const { type, row, col } = req.body || {};
  if (!rules.TYPES.includes(type)) {
    return res.status(400).json({ error: 'type must be vampire, werewolf or ghost' });
  }
  if (!rules.isOnBoard(row, col)) {
    return res.status(400).json({ error: 'row and col must be whole numbers from 0 to 9' });
  }
  next();
}

function validateMove(req, res, next) {
  const { pieceId, row, col } = req.body || {};
  if (!Number.isSafeInteger(pieceId) || pieceId < 1) {
    return res.status(400).json({ error: 'pieceId must be a positive whole number' });
  }
  if (!rules.isOnBoard(row, col)) {
    return res.status(400).json({ error: 'row and col must be whole numbers from 0 to 9' });
  }
  next();
}

router.post('/games/:id/pieces', requireLogin, validatePlacement, handle(placeMonster));
router.post('/games/:id/moves', requireLogin, validateMove, handle(movePiece));
router.post('/games/:id/end-turn', requireLogin, handle(endTurn));

// The history, oldest first. Same permission as GET /games/:id.
router.get('/games/:id/moves', requireLogin, async (req, res) => {
  if (!isGameId(req.params.id)) {
    return res.status(404).json({ error: 'Game not found' });
  }
  const gameId = Number(req.params.id);

  const [games] = await pool.execute('SELECT id FROM games WHERE id = ?', [gameId]);
  if (games.length === 0) {
    return res.status(404).json({ error: 'Game not found' });
  }

  const [players] = await pool.execute(
    'SELECT id FROM game_players WHERE game_id = ? AND user_id = ?',
    [gameId, req.user.id]
  );
  if (players.length === 0 && req.user.role !== 'moderator') {
    return res.status(403).json({ error: 'Forbidden' });
  }

  const [moves] = await pool.execute(
    `SELECT id, user_id AS userId, piece_id AS pieceId, round_number AS roundNumber, action,
     from_row AS fromRow, from_col AS fromCol, to_row AS toRow, to_col AS toCol, result,
     created_at AS createdAt FROM moves WHERE game_id = ? ORDER BY id`,
    [gameId]
  );
  res.status(200).json(moves);
});

module.exports = router;
