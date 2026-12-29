const express = require('express');
const pool = require('../db');
const { requireLogin, requireRole } = require('../middleware/auth');

const router = express.Router();

const ROLES = ['free', 'paid', 'moderator'];

router.patch('/users/:id/role', requireLogin, requireRole('moderator'), async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) {
    return res.status(404).json({ error: 'User not found' });
  }
  const id = Number(req.params.id);

  if (id === req.user.id) {
    return res.status(403).json({ error: 'You cannot change your own role' });
  }

  const { role } = req.body || {};
  if (!ROLES.includes(role)) {
    return res.status(400).json({ error: 'Role must be free, paid or moderator' });
  }

  // affectedRows counts matched rows, so setting the same role again is not a 404.
  const [result] = await pool.execute('UPDATE users SET role = ? WHERE id = ?', [role, id]);
  if (result.affectedRows === 0) {
    return res.status(404).json({ error: 'User not found' });
  }

  res.status(200).json({ id, role });
});

module.exports = router;
