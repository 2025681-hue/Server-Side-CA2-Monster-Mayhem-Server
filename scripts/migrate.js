// Runs the .sql files in migrations/ that have not run yet, in name order.
const fs = require('fs');
const path = require('path');
const pool = require('../src/db');

const migrationsDir = path.join(__dirname, '..', 'migrations');

async function migrate() {
  await pool.execute(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename VARCHAR(255) PRIMARY KEY,
      applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const [rows] = await pool.execute('SELECT filename FROM schema_migrations');
  const applied = rows.map((row) => row.filename);

  const files = fs.readdirSync(migrationsDir).filter((file) => file.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.includes(file)) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    await pool.execute(sql);
    await pool.execute('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
    console.log(`Applied ${file}`);
  }

  console.log('Database is up to date.');
}

migrate()
  .catch((error) => {
    console.error('Migration failed:', error.message || error.code);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
