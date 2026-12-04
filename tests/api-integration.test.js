const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { createApp } = require('../src/app');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';
const UUID_4 = '44444444-4444-4444-8444-444444444444';

function request(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
    });
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { ...headers };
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
        const idx = line.indexOf(':');
        if (idx !== -1) responseHeaders[line.slice(0, idx).toLowerCase()] = line.slice(idx + 1).trim();
      }
      const text = bodyParts.join('\r\n\r\n');
      socket.destroy();
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      resolve({ status: res.statusCode, headers: responseHeaders, body: parsed });
    });
    app(req, res);
    if (payload) req.push(payload);
    req.complete = true;
    req.push(null);
  });
}

async function createIntegrationFixture() {
  const passwordHash = await hashPassword('IntegrationSecret123!');
  const users = new Map([
    ['sale', { id: UUID_1, username: 'sale', full_name: 'Sale User', is_active: true, must_change_password: false, password_hash: passwordHash, roles: ['sale'], permissions: [] }],
    ['admin_no_manage', { id: UUID_2, username: 'admin_no_manage', full_name: 'Admin Ops', is_active: true, must_change_password: false, password_hash: passwordHash, roles: ['admin'], permissions: [] }],
    ['admin_manage', { id: UUID_3, username: 'admin_manage', full_name: 'User Manager', is_active: true, must_change_password: false, password_hash: passwordHash, roles: ['admin'], permissions: ['user.manage'] }],
    ['manager', { id: UUID_4, username: 'manager', full_name: 'Branch Manager', is_active: true, must_change_password: false, password_hash: passwordHash, roles: ['manager'], permissions: [] }],
  ]);
  const byId = new Map([...users.values()].map(u => [u.id, u]));
  const sessions = new Map();
  let getSessionCalls = 0;

  const fordOrderRow = {
    id: UUID_2,
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z',
    request_number: 'FORD-20261128-001',
    ship_to: 'HCM',
    document_send_to: 'HCM',
    offset_amount: null,
    deduct_amount: null,
    actual_paid: null,
    bank_details: 'VCB 123',
    request_date: '2026-11-28',
    status: 'draft',
    created_by: UUID_2,
    exported_at: null,
    note: null,
    version: '1',
  };

  const db = {
    async query(sql) {
      if (/COUNT\(\*\)::int AS n\b/i.test(sql)) return { rows: [{ n: 0 }], rowCount: 1 };
      if (/COUNT\(\*\)::int AS count/i.test(sql)) return { rows: [{ count: 0 }], rowCount: 1 };
      if (/COUNT\(\*\)::integer AS total/i.test(sql) || /count\(\*\)::integer AS total/i.test(sql) || /count\(\*\)::int AS total/i.test(sql)) {
        return { rows: [{ total: 0 }], rowCount: 1 };
      }
      if (/COALESCE\(SUM\(pr\.amount\)/i.test(sql)) return { rows: [{ count: 0, amount: '0.00' }], rowCount: 1 };
      if (/FROM public\.ford_order_requests\s+WHERE id = \$1/i.test(sql)) return { rows: [fordOrderRow], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) {
      const client = {
        query: (...args) => db.query(...args),
      };
      return fn(client);
    },
  };

  const authStore = {
    async consumeLimit() { return { allowed: true, retryAfter: 60 }; },
    async findUser(username) { return users.get(username) || null; },
    async createSession(userId, expectedHash, tokenHash) {
      const u = byId.get(userId);
      if (!u || u.password_hash !== expectedHash) return false;
      sessions.set(tokenHash, { userId, expires_at: new Date(Date.now() + 3600000).toISOString() });
      return true;
    },
    async getSession(tokenHash) {
      getSessionCalls++;
      const s = sessions.get(tokenHash);
      if (!s) return null;
      const u = byId.get(s.userId);
      return u ? { ...u, expires_at: s.expires_at, created_at: '2026-11-28T00:00:00Z', updated_at: '2026-11-28T00:00:00Z', last_login_at: null } : null;
    },
    async getRolesAndPermissions(userId) {
      const u = byId.get(userId);
      return u ? { roles: u.roles, permissions: u.permissions } : { roles: [], permissions: [] };
    },
    async revokeSession(tokenHash) { sessions.delete(tokenHash); },
    async changePassword() { return true; },
  };

  const config = loadConfig({
    DATABASE_URL: 'postgres://localhost:5432/test',
    CSRF_SECRET: 'c'.repeat(32),
    ALLOWED_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
  });

  const apiRouter = createApiRouter({ db, authStore, config });
  const app = createApp({ config, store: authStore, db, apiRouter });

  async function loginAs(username) {
    const res = await request(app, 'POST', '/api/v1/auth/login', { username, password: 'IntegrationSecret123!' }, { origin: 'http://localhost:3000' });
    assert.equal(res.status, 200);
    return {
      cookie: res.headers['set-cookie'].split(';')[0],
      csrf: res.body.data.csrfToken,
    };
  }

  return { app, loginAs, getSessionCalls: () => getSessionCalls, resetSessionCalls: () => { getSessionCalls = 0; } };
}

test('all 18 API modules are mounted under /api/v1 and fail closed when unauthenticated', async () => {
  const { app } = await createIntegrationFixture();

  const endpoints = [
    ['GET', '/api/v1/users'],
    ['GET', '/api/v1/roles'],
    ['GET', '/api/v1/permissions'],
    ['GET', '/api/v1/vehicle-models'],
    ['GET', '/api/v1/vehicles'],
    ['GET', '/api/v1/stock'],
    ['GET', '/api/v1/customers'],
    ['GET', '/api/v1/deals'],
    ['GET', '/api/v1/orders'],
    ['GET', '/api/v1/allocation-requests'],
    ['GET', '/api/v1/payment-requests'],
    ['GET', '/api/v1/invoice-requests'],
    ['GET', `/api/v1/orders/${UUID_1}/documents`],
    ['GET', '/api/v1/registration-cases'],
    ['GET', `/api/v1/orders/${UUID_1}/handover`],
    ['GET', '/api/v1/approval-requests'],
    ['GET', '/api/v1/notifications'],
    ['GET', '/api/v1/audit-logs'],
    ['GET', `/api/v1/files/${UUID_1}`],
    ['GET', '/api/v1/ford-order-requests'],
    ['GET', '/api/v1/dashboard'],
    ['GET', '/api/v1/search?q=ford'],
    ['GET', '/api/v1/reports/sales'],
    ['GET', '/api/v1/reports/operations'],
  ];

  for (const [method, path] of endpoints) {
    const res = await request(app, method, path);
    assert.equal(res.status, 401, `${method} ${path} expected 401, got ${res.status}`);
    assert.equal(res.body.error.code, 'UNAUTHENTICATED');
  }

  // Unknown API path still fails closed without session (401) and returns 404 NOT_FOUND when authenticated
  const unknownAnon = await request(app, 'GET', '/api/v1/does-not-exist');
  assert.equal(unknownAnon.status, 401);
});

test('accountRouter isolation, user.manage separation, and memoized auth', async () => {
  const { app, loginAs, getSessionCalls, resetSessionCalls } = await createIntegrationFixture();
  const saleSession = await loginAs('sale');
  const adminNoManage = await loginAs('admin_no_manage');
  const adminManage = await loginAs('admin_manage');

  const unknownAuthed = await request(app, 'GET', '/api/v1/does-not-exist', undefined, { cookie: saleSession.cookie });
  assert.equal(unknownAuthed.status, 404);
  assert.equal(unknownAuthed.body.error.code, 'NOT_FOUND');

  // Sale cannot access /users
  const saleUsers = await request(app, 'GET', '/api/v1/users', undefined, { cookie: saleSession.cookie });
  assert.equal(saleUsers.status, 403);

  // Admin WITHOUT user.manage permission cannot access /users
  const adminUsersDenied = await request(app, 'GET', '/api/v1/users', undefined, { cookie: adminNoManage.cookie });
  assert.equal(adminUsersDenied.status, 403);

  // Admin WITH user.manage can access /users
  const adminUsersAllowed = await request(app, 'GET', '/api/v1/users', undefined, { cookie: adminManage.cookie });
  assert.equal(adminUsersAllowed.status, 200);

  // Sale is NOT blocked by accountRouter when calling downstream modules (dashboard, notifications, reports)
  resetSessionCalls();
  const dash = await request(app, 'GET', '/api/v1/dashboard', undefined, { cookie: saleSession.cookie });
  assert.equal(dash.status, 200);
  assert.equal(dash.body.data.stock.available, null);
  assert.equal(getSessionCalls(), 1);

  const notif = await request(app, 'GET', '/api/v1/notifications', undefined, { cookie: saleSession.cookie });
  assert.equal(notif.status, 200);
});

test('default sales export returns XLSX for admin and manager and denies sale', async () => {
  const { app, loginAs } = await createIntegrationFixture();
  for (const username of ['admin_no_manage', 'manager']) {
    const session = await loginAs(username);
    const result = await request(app, 'GET', '/api/v1/reports/sales/export?from=2026-12-01&to=2026-12-31', undefined, {cookie:session.cookie});
    assert.equal(result.status, 200);
    assert.match(result.headers['content-type'], /spreadsheetml\.sheet/);
    assert.match(result.headers['content-disposition'], /attachment;.*\.xlsx/);
    assert.ok(result.body.startsWith('PK'), 'Endpoint must send an XLSX ZIP file');
  }
  const sale = await loginAs('sale');
  const denied = await request(app, 'GET', '/api/v1/reports/sales/export', undefined, {cookie:sale.cookie});
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FORBIDDEN');
  const manager = await loginAs('manager');
  const operations = await request(app, 'GET', '/api/v1/reports/operations/export', undefined, {cookie:manager.cookie});
  assert.equal(operations.status, 422);
  assert.equal(operations.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');
});

test('CSRF protection and unconfigured business rules fail closed across mounted routes', async () => {
  const { app, loginAs } = await createIntegrationFixture();
  const saleSession = await loginAs('sale');
  const adminSession = await loginAs('admin_no_manage');

  // Mutation without CSRF token -> 403 CSRF_INVALID
  const noCsrf = await request(app, 'POST', '/api/v1/notifications/read-all', {}, {
    origin: 'http://localhost:3000',
    cookie: saleSession.cookie,
  });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');

  const noCsrfFord = await request(app, 'POST', '/api/v1/ford-order-requests', {}, {
    origin: 'http://localhost:3000',
    cookie: adminSession.cookie,
  });
  assert.equal(noCsrfFord.status, 403);

  // SSE stream connects with text/event-stream and closes cleanly on abort
  const sseChunk = await new Promise((resolve, reject) => {
    const chunks = [];
    const req = new http.IncomingMessage(new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        const s = Buffer.concat(chunks).toString();
        if (s.includes(': connected')) {
          req.emit('close');
          resolve(s);
        }
        cb();
      },
    }));
    req.method = 'GET';
    req.url = '/api/v1/notifications/events';
    req.headers = { cookie: saleSession.cookie };
    const res = new http.ServerResponse(req);
    res.assignSocket(req.socket);
    res.on('error', reject);
    app(req, res);
    req.complete = true;
    req.push(null);
  });
  assert.match(sseChunk, /^HTTP\/1\.1 200 /);
  assert.match(sseChunk, /text\/event-stream/i);
  assert.match(sseChunk, /: connected/);

  // Template is available; exporting a draft still requires completed approvals.
  const fordExport = await request(app, 'POST', `/api/v1/ford-order-requests/${UUID_2}/export`, {}, {
    origin: 'http://localhost:3000',
    cookie: adminSession.cookie,
    'x-csrf-token': adminSession.csrf,
    'idempotency-key': UUID_1,
  });
  assert.equal(fordExport.status, 409);
  assert.equal(fordExport.body.error.code, 'INVALID_TRANSITION');

  // Sale may view their report, but only Admin and Manager may export it.
  const reportExport = await request(app, 'GET', '/api/v1/reports/sales/export', undefined, { cookie: saleSession.cookie });
  assert.equal(reportExport.status, 403);
  assert.equal(reportExport.body.error.code, 'FORBIDDEN');
});

test('authenticated requests dispatch cleanly across mounted domain routers', async () => {
  const { app, loginAs } = await createIntegrationFixture();
  const saleSession = await loginAs('sale');
  const managerSession = await loginAs('manager');
  const adminSession = await loginAs('admin_no_manage');

  const checks = [
    [managerSession, 'GET', '/api/v1/vehicle-models'],
    [managerSession, 'GET', '/api/v1/vehicles'],
    [managerSession, 'GET', '/api/v1/stock'],
    [saleSession, 'GET', '/api/v1/customers'],
    [saleSession, 'GET', '/api/v1/deals'],
    [saleSession, 'GET', '/api/v1/orders'],
    [saleSession, 'GET', '/api/v1/allocation-requests'],
    [saleSession, 'GET', '/api/v1/payment-requests'],
    [saleSession, 'GET', '/api/v1/invoice-requests'],
    [saleSession, 'GET', '/api/v1/registration-cases'],
    [saleSession, 'GET', '/api/v1/approval-requests'],
    [saleSession, 'GET', '/api/v1/notifications'],
    [managerSession, 'GET', '/api/v1/audit-logs'],
    [adminSession, 'GET', '/api/v1/ford-order-requests'],
    [managerSession, 'GET', '/api/v1/dashboard'],
    [managerSession, 'GET', '/api/v1/search?q=ford'],
    [managerSession, 'GET', '/api/v1/reports/sales'],
    [managerSession, 'GET', '/api/v1/reports/operations'],
  ];

  for (const [session, method, path] of checks) {
    const res = await request(app, method, path, undefined, { cookie: session.cookie });
    assert.equal(res.status, 200, `${method} ${path} expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
  }
});
