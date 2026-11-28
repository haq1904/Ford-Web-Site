const { Pool } = require('pg');
function createDatabase(connectionString) {
  const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30000, max: 10 });
  pool.on('error', () => console.error('Unexpected idle database connection error'));
  return {
    query: (...args) => pool.query(...args),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try { await client.query('ROLLBACK'); } catch { /* Preserve the original error. */ }
        throw error;
      } finally { client.release(); }
    },
    close: () => pool.end(),
  };
}
module.exports = { createDatabase };
