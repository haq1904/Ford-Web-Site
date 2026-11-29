const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { createApp } = require('../src/app');
const { hashPassword, verifyPassword } = require('../src/modules/auth/password');
const { loadConfig } = require('../src/config');
const { requirePermissions } = require('../src/middleware/authorization');

// Exercise the real Express pipeline in memory; no listening socket is required.
function request(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({ read() {}, write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method; req.url = url; req.headers = { ...headers };
    let payload;
    if (body !== undefined) {
      payload = typeof body === 'string' ? body : JSON.stringify(body);
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString();
      const [head, ...bodyParts] = raw.split('\r\n\r\n');
      const responseHeaders = {};
      for (const line of head.split('\r\n').slice(1)) {
        const index = line.indexOf(':');
        if (index !== -1) responseHeaders[line.slice(0, index).toLowerCase()] = line.slice(index + 1).trim();
      }
      const text = bodyParts.join('\r\n\r\n');
      socket.destroy();
      resolve({ status: res.statusCode, headers: responseHeaders, body: text ? JSON.parse(text) : null });
    });
    app(req, res);
    if (payload) req.push(payload);
    req.complete = true;
    req.push(null);
  });
}

async function fixture(extraUsernames = []) {
  let hash = await hashPassword('InitialPassword123!');
  const makeUser = (id, username, fullName) => ({
    id, username, full_name: fullName, is_active: true, password_hash: hash,
    must_change_password: true, last_login_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
  });
  const user = makeUser('user-1', 'sale', 'Sale');
  const usersByName = new Map([[user.username, user]]);
  const usersById = new Map([[user.id, user]]);
  extraUsernames.forEach((name, idx) => {
    const extra = makeUser(`user-${idx + 2}`, name, name);
    usersByName.set(extra.username, extra);
    usersById.set(extra.id, extra);
  });
  const sessions = new Map();
  const limits = new Map();
  const store = {
    async checkLimit(key, max) {
      const n = limits.get(key) || 0;
      return { allowed: n < max, retryAfter: n > 0 ? 60 : 0 };
    },
    async clearLimit(key) { limits.delete(key); },
    async consumeLimit(key, max) { const n = (limits.get(key) || 0) + 1; limits.set(key, n); return { allowed: n <= max, retryAfter: 60 }; },
    async findUser(username) {
      const found = usersByName.get(username);
      if (!found) return null;
      return found.id === user.id ? { ...found, password_hash: hash } : { ...found };
    },
    async createSession(id, expected, tokenHash) {
      const found = usersById.get(id);
      const currentHash = found?.id === user.id ? hash : found?.password_hash;
      if (!found?.is_active || expected !== currentHash) return false;
      sessions.set(tokenHash, { userId: found.id, expires_at: new Date(Date.now() + 3600000).toISOString() });
      return true;
    },
    async getSession(tokenHash) {
      const s = sessions.get(tokenHash);
      if (!s || Date.parse(s.expires_at) <= Date.now()) return null;
      const found = usersById.get(s.userId);
      return found?.is_active ? { ...found, ...s } : null;
    },
    async getRolesAndPermissions() { return { roles: ['sale'], permissions: ['orders.read'] }; },
    async revokeSession(tokenHash) { sessions.delete(tokenHash); },
    async changePassword(_id, tokenHash, old, next) {
      if (!sessions.has(tokenHash) || hash !== old) return false;
      hash = next; user.must_change_password = false; sessions.clear(); return true;
    },
  };
  const config = { origins: ['http://localhost:3000'], secure: false, csrfSecret: 'x'.repeat(32), ttl: 3600, limit: 10, windowSeconds: 900 };
  return { app: createApp({ store, config }), user, sessions, store };
}
const origin = { origin: 'http://localhost:3000' };

test('password hashing and config fail closed', async () => {
  const hash = await hashPassword('long-enough-password');
  assert.equal(await verifyPassword('long-enough-password', hash), true);
  assert.equal(await verifyPassword('wrong', hash), false);
  assert.equal(await verifyPassword('wrong', 'bad-hash'), false);
  assert.throws(() => loadConfig({}), /DATABASE_URL/);
  assert.throws(() => loadConfig({ DATABASE_URL: 'x', CSRF_SECRET: 'a'.repeat(32), ALLOWED_ORIGINS: 'http://x', COOKIE_SECURE: 'false', NODE_ENV: 'production' }), /Secure/);
});

test('login, CSRF, session and logout follow contract', async () => {
  const { app } = await fixture();
  let r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'wrong' }, origin);
  assert.equal(r.status, 401); assert.equal(r.body.error.code, 'UNAUTHENTICATED');
  r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'InitialPassword123!' }, { origin: 'https://evil.test' });
  assert.equal(r.status, 403);
  r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'InitialPassword123!' }, origin);
  assert.equal(r.status, 200); assert.deepEqual(r.body.data.roles, ['sale']);
  assert.equal(r.body.data.user.passwordHash, undefined);
  assert.match(r.headers['set-cookie'], /HttpOnly/);
  const cookie = r.headers['set-cookie'].split(';')[0];
  const csrf = r.body.data.csrfToken;
  r = await request(app, 'GET', '/api/v1/auth/me', undefined, { cookie });
  assert.equal(r.status, 200); assert.equal(r.body.data.csrfToken, csrf);
  r = await request(app, 'POST', '/api/v1/auth/logout', {}, { ...origin, cookie });
  assert.equal(r.status, 403); assert.equal(r.body.error.code, 'CSRF_INVALID');
  r = await request(app, 'POST', '/api/v1/auth/logout', {}, { ...origin, cookie, 'x-csrf-token': csrf });
  assert.equal(r.status, 204);
  r = await request(app, 'GET', '/api/v1/auth/me', undefined, { cookie });
  assert.equal(r.status, 401);
});

test('change password revokes sessions and disabled user cannot access', async () => {
  const { app, user } = await fixture();
  let r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'InitialPassword123!' }, origin);
  const cookie = r.headers['set-cookie'].split(';')[0];
  const csrf = r.body.data.csrfToken;
  r = await request(app, 'POST', '/api/v1/auth/change-password', { currentPassword: 'InitialPassword123!', newPassword: 'NewPassword123456!' }, { ...origin, cookie, 'x-csrf-token': csrf });
  assert.equal(r.status, 200); assert.equal(r.body.data.changed, true);
  r = await request(app, 'GET', '/api/v1/auth/me', undefined, { cookie }); assert.equal(r.status, 401);
  r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'NewPassword123456!' }, origin);
  assert.equal(r.status, 200); assert.equal(r.body.data.mustChangePassword, false);
  const nextCookie = r.headers['set-cookie'].split(';')[0];
  user.is_active = false;
  r = await request(app, 'GET', '/api/v1/auth/me', undefined, { cookie: nextCookie }); assert.equal(r.status, 401);
});

test('expired sessions are rejected', async () => {
  const { app, sessions } = await fixture();
  let r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'InitialPassword123!' }, origin);
  const cookie = r.headers['set-cookie'].split(';')[0];
  for (const session of sessions.values()) session.expires_at = new Date(Date.now() - 1000).toISOString();
  r = await request(app, 'GET', '/api/v1/auth/me', undefined, { cookie });
  assert.equal(r.status, 401);
});

test('errors use the contract and login attempts are limited', async () => {
  const { app } = await fixture();
  let r = await request(app, 'POST', '/api/v1/auth/login', '{', origin);
  assert.equal(r.status, 400); assert.deepEqual(r.body.error.details, []); assert.ok(r.body.error.requestId);
  r = await request(app, 'POST', '/api/v1/auth/login', { username: 'x', password: 'x'.repeat(33000) }, origin);
  assert.equal(r.status, 413); assert.equal(r.body.error.code, 'BODY_TOO_LARGE');
  r = await request(app, 'GET', '/api/v1/missing'); assert.equal(r.status, 404);
  for (let i = 0; i < 10; i++) await request(app, 'POST', '/api/v1/auth/login', { username: 'missing', password: 'wrong' }, origin);
  r = await request(app, 'POST', '/api/v1/auth/login', { username: 'missing', password: 'wrong' }, origin);
  assert.equal(r.status, 429); assert.equal(r.headers['retry-after'], '60');
});

test('authorization denies missing permissions and requires a password change', async () => {
  const store = { async getRolesAndPermissions() { return { permissions: ['orders.read'] }; } };
  async function check(user, permission) {
    return new Promise(resolve => requirePermissions(store, permission)({ auth: user && { user } }, {}, error => resolve(error || null)));
  }
  assert.equal((await check(null, 'orders.read')).status, 401);
  assert.equal((await check({ id: '1', must_change_password: true }, 'orders.read')).status, 403);
  assert.equal((await check({ id: '1', must_change_password: false }, 'payments.confirm')).status, 403);
  assert.equal(await check({ id: '1', must_change_password: false }, 'orders.read'), null);
});

test('valid logins from shared IP never trigger rate limit while failed logins per IP+username throttle', async () => {
  const { app } = await fixture(['sale2']);
  for (let i = 0; i < 20; i++) {
    const username = i % 2 === 0 ? 'sale' : 'sale2';
    const r = await request(app, 'POST', '/api/v1/auth/login', { username, password: 'InitialPassword123!' }, origin);
    assert.equal(r.status, 200);
  }
  for (let i = 0; i < 10; i++) {
    const r = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'wrong' }, origin);
    assert.equal(r.status, 401);
  }
  const blocked = await request(app, 'POST', '/api/v1/auth/login', { username: 'sale', password: 'wrong' }, origin);
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
  assert.equal(blocked.headers['retry-after'], '60');
});
