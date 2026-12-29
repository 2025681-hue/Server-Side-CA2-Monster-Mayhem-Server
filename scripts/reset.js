// Drops every table. For development only.
const pool = require('../src/db');

// Tables that reference others come first, so the foreign keys allow the drop.
const statements = [
  'DROP TABLE IF EXISTS sessions',
  'DROP TABLE IF EXISTS statistics',
  'DROP TABLE IF EXISTS moves',
  'DROP TABLE IF EXISTS pieces',
  'DROP TABLE IF EXISTS game_players',
  'DROP TABLE IF EXISTS games',
  'DROP TABLE IF EXISTS users',
  'DROP TABLE IF EXISTS schema_migrations',
];

async function reset() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Reset is not allowed when NODE_ENV is production.');
  }

  for (const sql of statements) {
    await pool.execute(sql);
  }

  console.log('All tables dropped.');
}

reset()
  .catch((error) => {
    console.error('Reset failed:', error.message || error.code);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
