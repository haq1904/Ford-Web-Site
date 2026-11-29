const { Pool, types } = require('pg');

// Preserve PostgreSQL DATE (OID 1082) as literal YYYY-MM-DD strings without local timezone shift.
types.setTypeParser(1082, value => value);

function positiveInt(val, fallback) {
  const n = Number(val);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

function createDatabase(connectionString, options = {}) {
  const max = positiveInt(options.max ?? process.env.DB_POOL_MAX, 10);
  const connectionTimeoutMillis = positiveInt(
    options.connectionTimeoutMillis ?? process.env.DB_CONNECTION_TIMEOUT_MS,
    10000
  );
  const idleTimeoutMillis = positiveInt(
    options.idleTimeoutMillis ?? process.env.DB_IDLE_TIMEOUT_MS,
    30000
  );
  const statementTimeoutMs = positiveInt(
    options.statementTimeoutMs ?? process.env.DB_STATEMENT_TIMEOUT_MS,
    15000
  );

  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis,
    idleTimeoutMillis,
    max,
    statement_timeout: statementTimeoutMs,
  });
  pool.on('error', () => console.error('Unexpected idle database connection error'));

  return {
    query: (...args) => pool.query(...args),
    async transaction(fn) {
      const client = await pool.connect();
      const commitHooks = [];
      let committed = false;
      client.onCommit = hook => {
        if (typeof hook === 'function') commitHooks.push(hook);
      };
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        committed = true;
        for (const hook of commitHooks) {
          try {
            await hook();
          } catch {
            // Post-commit hooks (such as realtime SSE fan-out) must not fail a committed transaction.
          }
        }
        return result;
      } catch (error) {
        if (!committed) {
          try {
            await client.query('ROLLBACK');
          } catch {
            /* Preserve the original error. */
          }
        }
        throw error;
      } finally {
        delete client.onCommit;
        client.release();
      }
    },
    close: () => pool.end(),
  };
}
module.exports = { createDatabase };
