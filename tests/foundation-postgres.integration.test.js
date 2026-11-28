// Opt-in only: use a dedicated test database with migrations and a test actor.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createDatabase } = require('../src/db');
const { createIdempotency } = require('../src/shared/idempotency');

test('PostgreSQL serializes identical requests and rolls back failed reservations', { skip: process.env.RUN_FOUNDATION_DB_TEST !== '1' }, async () => {
  const url = process.env.FOUNDATION_TEST_DATABASE_URL;
  const actorId = process.env.FOUNDATION_TEST_ACTOR_ID;
  assert.ok(url && actorId, 'A dedicated test database URL and existing test actor are required');
  const db = createDatabase(url);
  const execute = createIdempotency({ db, secret: 'test-only-secret-with-at-least-32-bytes' });
  const key = randomUUID(); const failedKey = randomUUID();
  const request = { actorId, key, method: 'POST', path: '/test/transactions', body: { value: 1 } };
  let count = 0;
  try {
    const callback = async client => { count++; await client.query('select pg_sleep(0.1)'); return { status: 201, body: { ok: true }, headers: { location: '/test/1' } }; };
    const results = await Promise.all([execute(request, callback), execute(request, callback)]);
    assert.equal(count, 1);
    assert.deepEqual(results.map(x => x.replayed).sort(), [false, true]);
    await assert.rejects(execute({ ...request, key: failedKey }, async () => { throw new Error('rollback'); }), /rollback/);
    const lookup = await db.query('select count(*)::integer as count from public.api_idempotency where actor_id=$1 and idempotency_key=$2', [actorId, failedKey]);
    assert.equal(lookup.rows[0].count, 0);
  } finally {
    await db.query('delete from public.api_idempotency where actor_id=$1 and idempotency_key = any($2::uuid[])', [actorId, [key, failedKey]]);
    await db.close();
  }
});
