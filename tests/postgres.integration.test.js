// Opt in only against a designated test database. All writes are rolled back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createAuthStore } = require('../src/modules/auth/store');
const { hashPassword } = require('../src/modules/auth/password');

test('authentication store integrates with PostgreSQL transactions and revocation', { skip: process.env.RUN_DB_INTEGRATION !== '1' }, async () => {
  require('dotenv').config({ quiet: true });
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL is required');
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  await client.query('BEGIN');
  const db = {
    query: (...args) => client.query(...args),
    async transaction(fn) {
      await client.query('SAVEPOINT auth_integration');
      try {
        const result = await fn(client);
        await client.query('RELEASE SAVEPOINT auth_integration');
        return result;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT auth_integration');
        throw error;
      }
    },
  };
  try {
    const store = createAuthStore(db);
    const hash = await hashPassword('TemporaryTestPassword123!');
    const name = `integration_${randomUUID()}`;
    const { rows } = await client.query('INSERT INTO public.users (username, password_hash, full_name, is_active) VALUES ($1, $2, $3, true) RETURNING id', [name, hash, 'Integration Test']);
    const userId = rows[0].id;
    const token = `test_${randomUUID()}`;
    const key = `limit_${randomUUID()}`;
    assert.equal((await store.consumeLimit(key, 1, 60)).allowed, true);
    assert.equal((await store.consumeLimit(key, 1, 60)).allowed, false);
    assert.equal(await store.createSession(userId, hash, token, 300), true);
    assert.equal((await store.getSession(token)).id, userId);
    assert.deepEqual(await store.getRolesAndPermissions(userId), { roles: [], permissions: [] });
    const newHash = await hashPassword('AnotherTestPassword123!');
    assert.equal(await store.changePassword(userId, token, hash, newHash), true);
    assert.equal(await store.getSession(token), null);
    const secondToken = `test_${randomUUID()}`;
    assert.equal(await store.createSession(userId, newHash, secondToken, 300), true);
    await client.query('UPDATE public.users SET is_active = false WHERE id = $1', [userId]);
    await client.query('UPDATE public.users SET is_active = true WHERE id = $1', [userId]);
    assert.equal(await store.getSession(secondToken), null);
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
