// Pure game rules: no database and no Express.
// A piece is { id, ownerId, type, row, col, canMove }.
// The check functions return null for a legal action, or the reason it is illegal.

const BOARD_SIZE = 10;
const MAX_DIAGONAL_STEPS = 2;
const MONSTERS_TO_ELIMINATE = 10;
const TYPES = ['vampire', 'werewolf', 'ghost'];

// Each type defeats the one it points to.
const BEATS = { vampire: 'werewolf', werewolf: 'ghost', ghost: 'vampire' };

function isOnBoard(row, col) {
  return [row, col].every((n) => Number.isInteger(n) && n >= 0 && n < BOARD_SIZE);
}

// A corner square is on two edges at once.
function isOnEdge(side, row, col) {
  if (side === 'north') return row === 0;
  if (side === 'south') return row === BOARD_SIZE - 1;
  if (side === 'west') return col === 0;
  return col === BOARD_SIZE - 1;
}

function pieceAt(pieces, row, col) {
  return pieces.find((piece) => piece.row === row && piece.col === col);
}

// player is { userId, side, hasPlaced }.
function checkPlacement(pieces, player, row, col) {
  if (player.hasPlaced) return 'You already placed a monster this turn';
  if (!isOnEdge(player.side, row, col)) return 'Monsters are placed on your own edge';
  if (pieceAt(pieces, row, col)?.ownerId === player.userId) return 'Your own piece is there';
  return null;
}

// Horizontal or vertical at any distance, or a short diagonal.
function isValidShape(rows, cols) {
  if (rows === 0 || cols === 0) return true;
  return Math.abs(rows) === Math.abs(cols) && Math.abs(rows) <= MAX_DIAGONAL_STEPS;
}

// Looks at the squares between the start and the destination, not at either end.
function isPathBlocked(pieces, piece, row, col) {
  const rowStep = Math.sign(row - piece.row);
  const colStep = Math.sign(col - piece.col);
  let r = piece.row + rowStep;
  let c = piece.col + colStep;

  while (r !== row || c !== col) {
    const inTheWay = pieceAt(pieces, r, c);
    if (inTheWay && inTheWay.ownerId !== piece.ownerId) return true;
    r += rowStep;
    c += colStep;
  }
  return false;
}

function checkMove(pieces, piece, row, col) {
  if (!piece.canMove) return 'This piece cannot move until the next round';
  if (!isOnBoard(row, col)) return 'That square is not on the board';
  if (row === piece.row && col === piece.col) return 'A piece cannot stay where it is';
  if (!isValidShape(row - piece.row, col - piece.col)) {
    return 'Move in a straight line, or up to 2 squares diagonally';
  }
  if (isPathBlocked(pieces, piece, row, col)) return 'An enemy piece is in the way';
  if (pieceAt(pieces, row, col)?.ownerId === piece.ownerId) return 'Your own piece is there';
  return null;
}

function resolveCombat(attackerType, defenderType) {
  // With equal types neither one beats the other, so both are removed.
  return {
    attackerSurvives: BEATS[attackerType] === defenderType,
    defenderSurvives: BEATS[defenderType] === attackerType,
  };
}

// The board is small, so every square can simply be tried.
function hasLegalDestination(pieces, piece) {
  for (let row = 0; row < BOARD_SIZE; row++) {
    for (let col = 0; col < BOARD_SIZE; col++) {
      if (checkMove(pieces, piece, row, col) === null) return true;
    }
  }
  return false;
}

function canStillMove(pieces, userId) {
  return pieces.some((piece) => piece.ownerId === userId && hasLegalDestination(pieces, piece));
}

// Fisher-Yates shuffle: every order is equally likely.
// randomInt(n) returns a whole number from 0 to n - 1.
function shuffle(items, randomInt) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

// The next player in this round who is still alive, or null when the round is over.
function nextPlayerId(turnOrder, currentId, aliveIds) {
  const later = turnOrder.slice(turnOrder.indexOf(currentId) + 1);
  return later.find((id) => aliveIds.includes(id)) ?? null;
}

// Fewest monsters on the board first. Shuffling before a stable sort draws the ties.
function nextTurnOrder(aliveIds, pieces, randomInt) {
  const monsters = (id) => pieces.filter((piece) => piece.ownerId === id).length;
  return shuffle(aliveIds, randomInt).sort((a, b) => monsters(a) - monsters(b));
}

module.exports = {
  MONSTERS_TO_ELIMINATE,
  TYPES,
  isOnBoard,
  isOnEdge,
  pieceAt,
  checkPlacement,
  checkMove,
  resolveCombat,
  canStillMove,
  shuffle,
  nextPlayerId,
  nextTurnOrder,
};
