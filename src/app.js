const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const pool = require('./db');
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const gameRoutes = require('./routes/games');
const moveRoutes = require('./routes/moves');

// db.js has already loaded the .env file at this point.
if (!process.env.SESSION_SECRET) {
  throw new Error('Set SESSION_SECRET in your .env file first.');
}

const app = express();

// Checks that the server is up and can reach the database.
// It comes before the session middleware, so a database outage still gives a 503.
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

app.use(express.json());

// The table comes from the migrations. disableTouch keeps the expiry fixed
// at one day after login instead of extending it on every request.
const sessionStore = new MySQLStore({ createDatabaseTable: false, disableTouch: true }, pool);

app.use(session({
  secret: process.env.SESSION_SECRET,
  store: sessionStore,
  resave: false,
  saveUninitialized: false, // a session is only stored once login writes to it
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 24 * 60 * 60 * 1000,
  },
}));

app.use(authRoutes);
app.use(userRoutes);
app.use(gameRoutes);
app.use(moveRoutes);

// Express sends every thrown error and rejected promise here.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON' });
  }
  // Other problems with the request body, such as one that is too large.
  if (error.status >= 400 && error.status < 500) {
    return res.status(error.status).json({ error: 'Bad request' });
  }

  console.error(error);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
