const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { createAccountService } = require('../src/modules/accounts/service');
const { createAccountRouter } = require('../src/modules/accounts/router');
const id = 'a0000000-0000-4000-8000-000000000001';
const role = 'b0000000-0000-4000-8000-000000000002';
const response = { user: { id, username: 'tester', fullName: 'Test', isActive: true, roles: [] }, etag: '"10"' };
function request(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = []; const socket = new Duplex({ read() {}, write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
    const req = new http.IncomingMessage(socket); req.method = method; req.url = url; req.headers = headers;
    const payload = body === undefined ? '' : JSON.stringify(body);
    if (body !== undefined) { req.headers['content-type'] = 'application/json'; req.headers['content-length'] = String(Buffer.byteLength(payload)); }
    const res = new http.ServerResponse(req); res.assignSocket(socket); res.on('error', reject);
    res.on('finish', () => { const raw = Buffer.concat(chunks).toString(); const [head, ...parts] = raw.split('\r\n\r\n'); const headers = {}; for (const line of head.split('\r\n').slice(1)) { const i = line.indexOf(':'); if (i > 0) headers[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); } const text = parts.join('\r\n\r\n'); socket.destroy(); resolve({ status: res.statusCode, headers, body: text ? JSON.parse(text) : null }); });
    app(req, res); if (payload) req.push(payload); req.complete = true; req.push(null);
  });
}
test('create hashes password and validates input before persistence', async () => {
  let saved; const service = createAccountService({ passwordHasher: async x => `hash:${x}`, store: { async createUser(data, actor) { saved = { data, actor }; return response; } } });
  await service.create({ username: 'tester', password: 'long-password', fullName: 'Test', roleIds: [role] }, id);
  assert.equal(saved.data.passwordHash, 'hash:long-password'); assert.equal(saved.data.password, undefined); assert.equal(saved.actor, id);
  for (const input of [ { username: 'x', password: 'short', fullName: 'X', roleIds: [] }, { username: 'x', password: 'long-password', fullName: 'X', roleIds: [role, role] }, { username: 'x', password: 'long-password', fullName: 'X', roleIds: [], isActive: true } ]) await assert.rejects(() => service.create(input, id), { status: 422 });
});
test('updates and reset require matching version and reject unsafe fields', async () => {
  const calls = []; const store = { async updateUser(...args) { calls.push(args); return response; }, async resetPassword(...args) { calls.push(args); return true; } };
  const service = createAccountService({ store, passwordHasher: async () => 'hash' });
  await assert.rejects(() => service.update(id, { isActive: false }, id), { status: 428 });
  await assert.rejects(() => service.update(id, { username: 'new' }, id, '"10"'), { status: 422 });
  await service.update(id, { isActive: false, roleIds: [] }, id, '"10"');
  assert.deepEqual(calls[0], [id, { isActive: false, roleIds: [] }, id, '10']);
  assert.deepEqual(await service.reset(id, { newPassword: 'new-password-123' }, '"11"'), { reset: true });
  assert.deepEqual(calls[1], [id, 'hash', '11']);
});
test('router enforces middleware and sends ETag without exposing secrets', async () => {
  assert.throws(() => createAccountRouter({}), /requires/);
  let allowed = false; let csrf = false;
  const auth = (req, _res, next) => { req.auth = { user: { id } }; next(); };
  const authorize = (_req, res, next) => allowed ? next() : res.status(403).json({ error: 'forbidden' });
  const verifyCsrf = (_req, res, next) => csrf ? next() : res.status(403).json({ error: 'csrf' });
  const service = { get: async () => response, create: async () => response };
  const app = express(); app.use(express.json()); app.use(createAccountRouter({ service, catalog: {}, authenticate: auth, authorize, verifyCsrf }));
  assert.equal((await request(app, 'GET', `/users/${id}`)).status, 403); allowed = true;
  const result = await request(app, 'GET', `/users/${id}`); assert.equal(result.status, 200); assert.equal(result.headers.etag, '"10"'); assert.equal(result.body.data.passwordHash, undefined);
  assert.equal((await request(app, 'POST', '/users', {})).status, 403); csrf = true;
  const created = await request(app, 'POST', '/users', {});
  assert.equal(created.status, 201); assert.equal(created.headers.location, `/api/v1/users/${id}`);
});

test('users search uses the contract q filter', async () => {
  let filters;
  const service = createAccountService({ store: { async listUsers(p) { filters = p; return { rows: [], total: 0 }; } } });
  await service.list({ q: 'Sale' });
  assert.equal(filters.query, 'Sale');
  await assert.rejects(() => service.list({ query: 'Sale' }), { status: 422 });
});

