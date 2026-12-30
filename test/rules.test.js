const test = require('node:test');
const assert = require('node:assert');
const rules = require('../src/game/rules');

const ME = 1;
const ENEMY = 2;

function piece(ownerId, row, col, extra = {}) {
  return { id: row * 10 + col, ownerId, type: 'ghost', row, col, canMove: true, ...extra };
}

// Checks a move of my piece at (5, 5) with the given other pieces on the board.
function moveTo(row, col, others = []) {
  const mine = piece(ME, 5, 5);
  return rules.checkMove([mine, ...others], mine, row, col);
}

test('isOnBoard accepts whole numbers from 0 to 9 only', () => {
  assert.ok(rules.isOnBoard(0, 0));
  assert.ok(rules.isOnBoard(9, 9));
  for (const [row, col] of [[-1, 0], [0, 10], [1.5, 0], ['1', 0], [undefined, 0]]) {
    assert.ok(!rules.isOnBoard(row, col), `${row},${col}`);
  }
});

test('each side owns one edge, and a corner belongs to both', () => {
  assert.ok(rules.isOnEdge('north', 0, 4));
  assert.ok(rules.isOnEdge('south', 9, 4));
  assert.ok(rules.isOnEdge('west', 4, 0));
  assert.ok(rules.isOnEdge('east', 4, 9));
  assert.ok(!rules.isOnEdge('north', 1, 4));
  assert.ok(rules.isOnEdge('north', 0, 0));
  assert.ok(rules.isOnEdge('west', 0, 0));
});

test('placement must be on the own edge, once per turn, not on an own piece', () => {
  const player = { userId: ME, side: 'north', hasPlaced: false };
  assert.strictEqual(rules.checkPlacement([], player, 0, 3), null);
  assert.ok(rules.checkPlacement([], player, 1, 3));
  assert.ok(rules.checkPlacement([], { ...player, hasPlaced: true }, 0, 3));
  assert.ok(rules.checkPlacement([piece(ME, 0, 3)], player, 0, 3));
  assert.strictEqual(rules.checkPlacement([piece(ENEMY, 0, 3)], player, 0, 3), null);
});

test('moves any distance horizontally or vertically', () => {
  for (const [row, col] of [[5, 0], [5, 9], [0, 5], [9, 5], [5, 6]]) {
    assert.strictEqual(moveTo(row, col), null, `${row},${col}`);
  }
});

test('moves up to 2 squares diagonally', () => {
  for (const [row, col] of [[4, 4], [3, 7], [7, 3], [6, 6]]) {
    assert.strictEqual(moveTo(row, col), null, `${row},${col}`);
  }
  assert.ok(moveTo(2, 2));
  assert.ok(moveTo(8, 8));
});

test('rejects staying still, other shapes and squares off the board', () => {
  assert.ok(moveTo(5, 5));
  assert.ok(moveTo(3, 4));
  assert.ok(moveTo(6, 8));
  assert.ok(moveTo(5, 10));
});

test('a piece that cannot move this round is rejected', () => {
  const mine = piece(ME, 5, 5, { canMove: false });
  assert.ok(rules.checkMove([mine], mine, 5, 6));
});

test('passes over own pieces but never over enemies', () => {
  assert.strictEqual(moveTo(5, 8, [piece(ME, 5, 7)]), null);
  assert.ok(moveTo(5, 8, [piece(ENEMY, 5, 7)]));
  assert.ok(moveTo(1, 5, [piece(ENEMY, 4, 5)]));
  assert.strictEqual(moveTo(7, 7, [piece(ME, 6, 6)]), null);
  assert.ok(moveTo(7, 7, [piece(ENEMY, 6, 6)]));
});

test('may end on an enemy but not on an own piece', () => {
  assert.strictEqual(moveTo(5, 8, [piece(ENEMY, 5, 8)]), null);
  assert.ok(moveTo(5, 8, [piece(ME, 5, 8)]));
});

test('combat: every pair of types', () => {
  const cases = [
    ['vampire', 'werewolf', true, false],
    ['werewolf', 'ghost', true, false],
    ['ghost', 'vampire', true, false],
    ['werewolf', 'vampire', false, true],
    ['ghost', 'werewolf', false, true],
    ['vampire', 'ghost', false, true],
    ['vampire', 'vampire', false, false],
    ['werewolf', 'werewolf', false, false],
    ['ghost', 'ghost', false, false],
  ];
  for (const [attacker, defender, attackerSurvives, defenderSurvives] of cases) {
    assert.deepStrictEqual(
      rules.resolveCombat(attacker, defender),
      { attackerSurvives, defenderSurvives },
      `${attacker} attacks ${defender}`
    );
  }
});

test('canStillMove needs an unmoved piece of that player', () => {
  assert.ok(rules.canStillMove([piece(ME, 5, 5)], ME));
  assert.ok(!rules.canStillMove([piece(ME, 5, 5, { canMove: false })], ME));
  assert.ok(!rules.canStillMove([piece(ENEMY, 5, 5)], ME));
  assert.ok(!rules.canStillMove([], ME));
});

test('canStillMove is false for a piece boxed in by its own side', () => {
  // Every square the corner piece could reach holds another of my pieces.
  const corner = piece(ME, 0, 0);
  const blockers = [];
  for (let i = 1; i < 10; i++) {
    blockers.push(piece(ME, 0, i, { canMove: false }), piece(ME, i, 0, { canMove: false }));
  }
  blockers.push(piece(ME, 1, 1, { canMove: false }), piece(ME, 2, 2, { canMove: false }));
  assert.ok(!rules.canStillMove([corner, ...blockers], ME));
});

test('nextPlayerId skips eliminated players and returns null at the end of a round', () => {
  assert.strictEqual(rules.nextPlayerId([1, 2, 3], 1, [1, 2, 3]), 2);
  assert.strictEqual(rules.nextPlayerId([1, 2, 3], 1, [1, 3]), 3);
  assert.strictEqual(rules.nextPlayerId([1, 2, 3], 3, [1, 2, 3]), null);
  assert.strictEqual(rules.nextPlayerId([1, 2, 3], 2, [1, 2]), null);
  // The current player may be the one who was just eliminated.
  assert.strictEqual(rules.nextPlayerId([1, 2, 3], 2, [1, 3]), 3);
});

// Picks the last index every time, which makes shuffle keep the order it got.
const keepOrder = (n) => n - 1;

test('a new round goes from fewest monsters to most', () => {
  const pieces = [piece(1, 0, 0), piece(1, 0, 1), piece(2, 9, 0)];
  assert.deepStrictEqual(rules.nextTurnOrder([1, 2, 3], pieces, keepOrder), [3, 2, 1]);
});

test('ties in a new round are drawn at random', () => {
  const orders = new Set();
  for (const random of [keepOrder, () => 0]) {
    orders.add(rules.nextTurnOrder([1, 2], [], random).join());
  }
  assert.strictEqual(orders.size, 2);
});
