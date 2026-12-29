const { promisify } = require('util');
const express = require('express');
const bcrypt = require('bcrypt');
const pool = require('../db');
const { requireLogin } = require('../middleware/auth');

const router = express.Router();

const USERNAME_PATTERN = /^[A-Za-z0-9_]{3,20}$/;

function isValidUsername(username) {
  return typeof username === 'string' && USERNAME_PATTERN.test(username);
}

// bcrypt ignores everything after 72 bytes, so longer passwords are refused.
function isValidPassword(password) {
  if (typeof password !== 'string') return false;
  const bytes = Buffer.byteLength(password);
  return bytes >= 8 && bytes <= 72;
}

// Both inserts happen, or neither does.
async function createUser(username, passwordHash) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [result] = await connection.execute(
      'INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)',
      [username, passwordHash, 'free']
    );
    await connection.execute('INSERT INTO statistics (user_id) VALUES (?)', [result.insertId]);
    await connection.commit();
    return result.insertId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

router.post('/register', async (req, res) => {
  const { username, password } = req.body || {};

  if (!isValidUsername(username)) {
    return res.status(400).json({ error: 'Username must be 3 to 20 letters, numbers or _' });
  }
  if (!isValidPassword(password)) {
    return res.status(400).json({ error: 'Password must be 8 to 72 bytes' });
  }

  const passwordHash = await bcrypt.hash(password, 10);

  try {
    const id = await createUser(username, passwordHash);
    res.status(201).json({ id, username, role: 'free' });
  } catch (error) {
    // The UNIQUE constraint on users.username refused the insert.
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'Username already taken' });
    }
    throw error;
  }
});

// Returns the user row when the username and password match, otherwise null.
async function findByCredentials(username, password) {
  // No minimum length here: that rule is for new passwords only.
  if (typeof username !== 'string' || typeof password !== 'string') return null;
  if (Buffer.byteLength(password) > 72) return null;

  const [rows] = await pool.execute(
    'SELECT id, username, password_hash, role, is_suspended FROM users WHERE username = ?',
    [username]
  );
  const user = rows[0];
  if (!user) return null;

  const matches = await bcrypt.compare(password, user.password_hash);
  return matches ? user : null;
}

router.post('/login', async (req, res) => {
  const { username, password } = req.body || {};
  const user = await findByCredentials(username, password);

  if (!user) {
    return res.status(401).json({ error: 'Invalid username or password' });
  }
  if (user.is_suspended) {
    return res.status(403).json({ error: 'Account suspended' });
  }

  // A new session ID stops session fixation.
  await promisify(req.session.regenerate).call(req.session);
  req.session.userId = user.id;
  // Saved before answering, so a database error becomes a 500.
  await promisify(req.session.save).call(req.session);

  res.status(200).json({ id: user.id, username: user.username, role: user.role });
});

router.post('/logout', async (req, res) => {
  await promisify(req.session.destroy).call(req.session);
  res.clearCookie('connect.sid');
  res.status(204).end();
});

router.get('/me', requireLogin, (req, res) => {
  res.status(200).json(req.user);
});

module.exports = router;
