const express = require('express');
const pool = require('./db');

const app = express();

app.use(express.json());

// Checks that the server is up and can reach the database.
app.get('/health', async (req, res) => {
  try {
    await pool.execute('SELECT 1');
    res.status(200).json({ status: 'ok', database: 'up' });
  } catch (error) {
    // The details go to the server log only, never to the client.
    console.error('Health check failed:', error.message || error.code);
    res.status(503).json({ status: 'error', database: 'down' });
  }
});

module.exports = app;
