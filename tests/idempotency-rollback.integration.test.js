// Opt-in: schema migration and fixtures are rolled back after this test.
require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createIdempotency } = require('../src/shared/idempotency');

test('idempotency migration, replay and conflict on PostgreSQL', { skip: process.env.RUN_DB_INTEGRATION !== '1' }, async () => {
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect();
  await client.query('BEGIN');
  try {
    const hasTbl = await client.query("SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='api_idempotency'");
    if (!hasTbl.rowCount) await client.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261128030000_idempotency.sql'), 'utf8'));
    const { rows } = await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id', [`idempotency_${randomUUID()}`, 'test-hash', 'Test']);
    const db = { async transaction(fn) { await client.query('SAVEPOINT idem_test'); try { const value = await fn(client); await client.query('RELEASE SAVEPOINT idem_test'); return value; } catch (error) { await client.query('ROLLBACK TO SAVEPOINT idem_test'); throw error; } } };
    const execute = createIdempotency({ db, secret: 'test-secret-longer-than-thirty-two-bytes' });
    const request = { actorId: rows[0].id, key: randomUUID(), method: 'POST', path: '/test', body: { value: 'one' } };
    let runs = 0;
    const op = async () => { runs++; return { status: 201, body: { success: true }, headers: { location: '/test/1' } }; };
    assert.equal((await execute(request, op)).replayed, false);
    assert.equal((await execute(request, op)).replayed, true);
    assert.equal(runs, 1);
    await assert.rejects(() => execute({ ...request, body: { value: 'two' } }, op), { code: 'IDEMPOTENCY_CONFLICT' });
  } finally { await client.query('ROLLBACK'); await client.end(); }
});
