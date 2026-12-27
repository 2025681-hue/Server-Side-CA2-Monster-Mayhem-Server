// Creates one test user per role. Safe to run more than once.
const bcrypt = require('bcrypt');
const pool = require('../src/db');

const users = [
  { username: 'free_user', role: 'free' },
  { username: 'paid_user', role: 'paid' },
  { username: 'moderator_user', role: 'moderator' },
];

async function createUser(user, password) {
  const passwordHash = await bcrypt.hash(password, 10);

  // "id = id" changes nothing: an existing username is simply left as it is.
  await pool.execute(
    `INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE id = id`,
    [user.username, passwordHash, user.role]
  );

  const [rows] = await pool.execute('SELECT id FROM users WHERE username = ?', [user.username]);

  await pool.execute(
    'INSERT INTO statistics (user_id) VALUES (?) ON DUPLICATE KEY UPDATE user_id = user_id',
    [rows[0].id]
  );
}

async function seed() {
  const password = process.env.SEED_PASSWORD;
  if (!password) {
    throw new Error('Set SEED_PASSWORD in your .env file first.');
  }

  for (const user of users) {
    await createUser(user, password);
    console.log(`Seeded ${user.username}`);
  }
}

seed()
  .catch((error) => {
    console.error('Seed failed:', error.message || error.code);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
