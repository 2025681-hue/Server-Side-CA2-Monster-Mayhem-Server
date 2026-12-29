const pool = require('../db');

// Reads the user from the database on every request, so a role change or a
// suspension takes effect immediately.
async function requireLogin(req, res, next) {
  const { userId } = req.session;
  if (!userId) {
    return res.status(401).json({ error: 'Login required' });
  }

  const [rows] = await pool.execute(
    'SELECT id, username, role, is_suspended FROM users WHERE id = ?',
    [userId]
  );
  const user = rows[0];

  if (!user) {
    return res.status(401).json({ error: 'Login required' });
  }
  if (user.is_suspended) {
    return res.status(403).json({ error: 'Account suspended' });
  }

  req.user = { id: user.id, username: user.username, role: user.role };
  next();
}

// Use after requireLogin.
function requireRole(...roles) {
  return (req, res, next) => {
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  };
}

module.exports = { requireLogin, requireRole };
