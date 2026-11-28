// Opt in only against a designated test database with the existing migrations applied.
// All fixture writes are rolled back. Never run against production.
require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { createAccountStore } = require('../src/modules/accounts/store');

test('account store transactions, roles, conflict and session revocation in PostgreSQL', { skip: process.env.RUN_DB_INTEGRATION !== '1' }, async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL must point to a designated test database');
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 10000 });
  await client.connect(); await client.query('BEGIN');
  const db = { query: (...args) => client.query(...args), async transaction(fn) {
    await client.query('SAVEPOINT account_test');
    try { const result = await fn(client); await client.query('RELEASE SAVEPOINT account_test'); return result; }
    catch (e) { await client.query('ROLLBACK TO SAVEPOINT account_test'); throw e; }
  } };
  try {
    // Migration and fixtures share the enclosing transaction and are rolled back.
    const hasVer = await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='users' AND column_name='version'");
    if (!hasVer.rowCount) await client.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261128040000_account_revision.sql'), 'utf8'));
    const store = createAccountStore(db); const suffix = randomUUID();
    const actor = (await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES ($1,$2,$3,true) RETURNING id', [`actor_${suffix}`, 'hash', 'Actor'])).rows[0].id;
    const role = (await client.query('INSERT INTO public.roles(code,name) VALUES ($1,$2) RETURNING id', [`test_${suffix}`, 'Test'])).rows[0].id;
    const created = await store.createUser({ username: `user_${suffix}`, passwordHash: 'hash', fullName: 'User', roleIds: [role] }, actor);
    assert.deepEqual(created.user.roles, [`test_${suffix}`]); assert.equal(created.user.passwordHash, undefined);
    assert.ok(created.user.createdAt instanceof Date); assert.ok(created.user.updatedAt instanceof Date);
    assert.equal(created.user.lastLoginAt, null);
    const id = created.user.id; const token = randomUUID();
    await client.query('UPDATE public.roles SET code = $1 WHERE id = $2', [`updated_${suffix}`, role]);
    await assert.rejects(() => store.updateUser(id, { isActive: false }, actor, created.etag.slice(1, -1)), { status: 412 });
    const refreshed = await store.getUser(id);
    await client.query("INSERT INTO public.auth_sessions(user_id,token_hash,expires_at) VALUES ($1,$2,now()+interval '1 hour')", [id, token]);
    await assert.rejects(() => store.updateUser(id, { roleIds: [randomUUID()] }, actor, refreshed.etag.slice(1, -1)), { status: 422 });
    assert.deepEqual((await store.getUser(id)).user.roles, [`updated_${suffix}`]);
    await assert.rejects(() => store.updateUser(id, { isActive: false }, actor, '0'), { status: 412, code: 'VERSION_CONFLICT' });
    const updated = await store.updateUser(id, { isActive: false, roleIds: [] }, actor, refreshed.etag.slice(1, -1));
    assert.equal(updated.user.isActive, false); assert.deepEqual(updated.user.roles, []);
    assert.ok((await client.query('SELECT revoked_at FROM public.auth_sessions WHERE token_hash=$1', [token])).rows[0].revoked_at);
    await store.resetPassword(id, 'new-hash', updated.etag.slice(1, -1));
    const row = (await client.query('SELECT password_hash,must_change_password FROM public.users WHERE id=$1', [id])).rows[0];
    assert.equal(row.password_hash, 'new-hash'); assert.equal(row.must_change_password, true);
  } finally { await client.query('ROLLBACK'); await client.end(); }
});
