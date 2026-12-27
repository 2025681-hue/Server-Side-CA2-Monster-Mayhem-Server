require('dotenv').config({ quiet: true });
const mysql = require('mysql2/promise');

// A pool keeps a few connections open and reuses them between queries.
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  // Lets MySQL 8 send its public key without TLS. Only safe on a local database.
  allowPublicKeyRetrieval: process.env.NODE_ENV !== 'production',
});

module.exports = pool;
