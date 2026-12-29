const pool = require('./db');

// Runs work(connection) in one transaction: commit if it returns, rollback if it throws.
async function runOnce(work) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

// When two transactions wait for each other, MySQL rolls one of them back.
// That one did nothing wrong, so it gets one more try. A second failure is thrown.
// work may run twice, so it must only change things through its connection.
async function withTransaction(work) {
  try {
    return await runOnce(work);
  } catch (error) {
    if (error.code !== 'ER_LOCK_DEADLOCK') throw error;
    return runOnce(work);
  }
}

module.exports = { withTransaction };
