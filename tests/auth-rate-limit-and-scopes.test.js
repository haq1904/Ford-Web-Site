const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { createHmac } = require('node:crypto');
const express = require('express');

const { createAuthStore } = require('../src/modules/auth/store');
const { createAuthService } = require('../src/modules/auth/service');
const { hashPassword } = require('../src/modules/auth/password');
const { createCustomerService } = require('../src/modules/customers/service');
const { createCustomerStore } = require('../src/modules/customers/store');
const { createReportingStore } = require('../src/modules/reporting/store');
const { createReportingService } = require('../src/modules/reporting/service');
const { createReportingRouter } = require('../src/modules/reporting/router');
const { createPolicies } = require('../src/api/policies');
const { ApiError } = require('../src/shared/errors');

const REG_USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
const SALE_USER = '33333333-3333-4333-8333-333333333333';
const CUST_ID = '44444444-4444-4444-8444-444444444444';

function httpGet(app, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    });
    const req = new http.IncomingMessage(socket);
    req.method = 'GET';
    req.url = url;
    req.headers = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      const sep = raw.indexOf('\r\n\r\n');
      const text = sep >= 0 ? raw.slice(sep + 4) : '';
      socket.destroy();
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: text ? JSON.parse(text) : null });
    });
    app(req, res);
    req.complete = true;
    req.push(null);
  });
}

test('customer assignedRegistration scope generates parameterized registration_cases SQL and enforces restricted visibleFields', async () => {
  const calls = [];
  const db = {
    async query(sql, values = []) {
      calls.push({ sql, values });
      if (sql.startsWith('SELECT count')) return { rows: [{ total: 1 }] };
      if (sql.includes('AS visible_id')) return { rows: [{ phone: true, visible_id: CUST_ID }] };
      return {
        rows: [
          {
            id: CUST_ID,
            created_by: OTHER_USER,
            version: '1',
            created_at: '2026-01-01T00:00:00.000Z',
            updated_at: '2026-01-01T00:00:00.000Z',
            customer_type: 'individual',
            legal_name: 'Nguyen Van A',
            phone: '0909000111',
            email: 'secret@example.test',
            address: 'Secret Address',
            identity_number: '079099000111',
            tax_code: '0300000111',
            representative_name: null,
            representative_title: null,
          },
        ],
      };
    },
  };

  const store = createCustomerStore(db);
  const service = createCustomerService({ store });
  const regPolicy = {
    scope: { kind: 'assignedRegistration', userId: REG_USER },
    visibleFields: ['phone'],
    writeFields: [],
  };

  // List & Get succeed with restricted visibleFields
  const listRes = await service.list(regPolicy, {});
  assert.equal(listRes.meta.total, 1);
  assert.equal(listRes.data[0].legalName, 'Nguyen Van A');
  assert.equal(listRes.data[0].phone, '0909000111');
  for (const hidden of ['email', 'address', 'identityNumber', 'taxCode', 'representativeName', 'representativeTitle']) {
    assert.equal(Object.hasOwn(listRes.data[0], hidden), false, `expected ${hidden} to be omitted`);
  }

  const getRes = await service.get(regPolicy, CUST_ID);
  assert.equal(getRes.data.phone, '0909000111');
  assert.equal(Object.hasOwn(getRes.data, 'identityNumber'), false);

  // Verify SQL uses EXISTS against sales_orders + registration_cases without assigned_to filter (shared registration queue)
  const listDataQuery = calls[1];
  assert.match(listDataQuery.sql, /EXISTS\s*\(\s*SELECT 1 FROM public\.sales_orders _o JOIN public\.registration_cases _rc ON _rc\.order_id = _o\.id WHERE _o\.customer_id = c\.id\)/);
  assert.deepEqual(listDataQuery.values, [20, 0]);

  const getQuery = calls[2];
  assert.match(getQuery.sql, /EXISTS\s*\(\s*SELECT 1 FROM public\.sales_orders _o JOIN public\.registration_cases _rc ON _rc\.order_id = _o\.id WHERE _o\.customer_id = c\.id\)/);
  assert.deepEqual(getQuery.values, [CUST_ID]);

  // Duplicate check uses the same assignedRegistration scope
  const dupRes = await service.duplicate(regPolicy, { phone: '0909000111' });
  assert.deepEqual(dupRes, { hasPossibleDuplicate: true, matchTypes: ['phone'], canOpenCustomer: true, customerId: CUST_ID });
  assert.match(calls[3].sql, /EXISTS\s*\(\s*SELECT 1 FROM public\.sales_orders _o JOIN public\.registration_cases _rc ON _rc\.order_id = _o\.id WHERE _o\.customer_id = c\.id\)/);
  assert.deepEqual(calls[3].values, ['0909000111']);

  // Write attempts are forbidden when writeFields is empty
  await assert.rejects(
    service.update(regPolicy, CUST_ID, { phone: '0909999999' }, getRes.etag),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );

  // Invalid userId for assignedRegistration fails closed
  await assert.rejects(
    service.get({ ...regPolicy, scope: { kind: 'assignedRegistration', userId: 'not-a-uuid' } }, CUST_ID),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );
  await assert.rejects(
    store.get({ kind: 'unknownScope', userId: REG_USER }, CUST_ID),
    /Invalid customer scope/
  );
});

test('reporting normalizeSearchScopes accepts both createdBy string and object and returns 200 for sale', async () => {
  const dbCalls = [];
  const db = {
    async query(sql, params = []) {
      dbCalls.push({ sql, params });
      if (sql.includes('WITH results AS')) {
        return {
          rows: [
            {
              total: 1,
              type: 'customer',
              id: CUST_ID,
              label: 'Khach Hang Sale',
              status: null,
              target_path: `/customers/${CUST_ID}`,
            },
          ],
        };
      }
      return { rows: [] };
    },
  };

  const policies = createPolicies({
    db,
    authStore: {
      async getRolesAndPermissions(userId) {
        if (userId === SALE_USER) return { roles: ['sale'], permissions: [] };
        return { roles: [], permissions: [] };
      },
    },
  });

  const store = createReportingStore(db);
  const serviceWithRealPolicy = createReportingService({ db, store, policy: policies.reporting });
  const app = express();
  app.use(
    '/api/v1',
    createReportingRouter({
      service: serviceWithRealPolicy,
      authenticate: (req, _res, next) => {
        req.auth = { user: { id: SALE_USER } };
        next();
      },
    })
  );
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
  });

  // Real createPolicies returns customer: 'createdBy' string -> must return 200 (BUG-P1-01 fix)
  const httpRes = await httpGet(app, '/api/v1/search?q=Khach&types=customer');
  assert.equal(httpRes.status, 200);
  assert.equal(httpRes.body.data.length, 1);
  assert.equal(httpRes.body.data[0].type, 'customer');
  assert.equal(httpRes.body.meta.total, 1);

  const searchSqlCall = dbCalls.find((c) => c.sql.includes('WITH results AS'));
  assert.ok(searchSqlCall);
  assert.match(searchSqlCall.sql, /c\.created_by = \$2::uuid/);
  assert.equal(searchSqlCall.params[1], SALE_USER);

  // Also test default types (all types) for sale via real policy -> 200
  const allTypesRes = await httpGet(app, '/api/v1/search?q=Khach');
  assert.equal(allTypesRes.status, 200);

  // Object form { kind: 'createdBy', userId: actor.id } also works
  const objectPolicyService = createReportingService({
    db,
    store,
    policy: {
      dashboardCapabilities: async () => ({ stock: false, orders: false, pendingPayments: false, overdueRegistrations: false, taskKinds: [] }),
      searchScopes: async (actor) => ({
        order: { kind: 'sale', userId: actor.id },
        customer: { kind: 'createdBy', userId: actor.id },
        vehicle: false,
        model: 'all',
      }),
      salesReportScope: async () => null,
      personalSalesStatsScope: async () => null,
      canViewOperationsReport: async () => false,
    },
  });
  const objRes = await objectPolicyService.search({ id: SALE_USER }, { q: 'Khach', types: 'customer' });
  assert.equal(objRes.data.length, 1);

  // Mismatched userId in object form must still throw 403 FORBIDDEN
  const spoofedPolicyService = createReportingService({
    db,
    store,
    policy: {
      dashboardCapabilities: async () => ({ stock: false, orders: false, pendingPayments: false, overdueRegistrations: false, taskKinds: [] }),
      searchScopes: async () => ({
        order: 'sale',
        customer: { kind: 'createdBy', userId: OTHER_USER },
        vehicle: false,
        model: 'all',
      }),
      salesReportScope: async () => null,
      personalSalesStatsScope: async () => null,
      canViewOperationsReport: async () => false,
    },
  });
  await assert.rejects(
    spoofedPolicyService.search({ id: SALE_USER }, { q: 'Khach', types: 'customer' }),
    (e) => e instanceof ApiError && e.status === 403 && e.code === 'FORBIDDEN'
  );
});

test('auth store uses read-only checkLimit, clearLimit, and single-query getRolesAndPermissions', async () => {
  const queries = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('FROM public.auth_login_limits') && sql.startsWith('SELECT')) {
        return params[0] === 'blocked-key'
          ? { rows: [{ attempts: 10, retry_after: 42 }] }
          : { rows: [{ attempts: 3, retry_after: 120 }] };
      }
      if (sql.includes('AS roles') && sql.includes('AS permissions')) {
        return { rows: [{ roles: ['sale'], permissions: ['customers.read', 'orders.read'] }] };
      }
      return { rows: [] };
    },
  };

  const store = createAuthStore(db);

  const okCheck = await store.checkLimit('ok-key', 10, 900);
  assert.deepEqual(okCheck, { allowed: true, retryAfter: 120 });
  assert.doesNotMatch(queries[0].sql, /INSERT|UPDATE|DELETE/i);

  const blockedCheck = await store.checkLimit('blocked-key', 10, 900);
  assert.deepEqual(blockedCheck, { allowed: false, retryAfter: 42 });

  await store.clearLimit('ok-key');
  assert.match(queries[2].sql, /^DELETE FROM public\.auth_login_limits WHERE key_hash = \$1$/);
  assert.deepEqual(queries[2].params, ['ok-key']);

  const beforeAuthzCount = queries.length;
  const authz = await store.getRolesAndPermissions(SALE_USER);
  assert.equal(queries.length - beforeAuthzCount, 1);
  assert.deepEqual(authz, { roles: ['sale'], permissions: ['customers.read', 'orders.read'] });
});

test('auth service does not increment limits on valid logins, isolates targeted user vs shared office IP, and throttles spraying', async () => {
  const secret = 's'.repeat(32);
  const hash = await hashPassword('CorrectPass123!');
  const users = new Map([
    ['alice', { id: 'u-alice', username: 'alice', full_name: 'Alice', is_active: true, password_hash: hash, must_change_password: false, last_login_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }],
    ['bob', { id: 'u-bob', username: 'bob', full_name: 'Bob', is_active: true, password_hash: hash, must_change_password: false, last_login_at: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' }],
  ]);

  const limits = new Map();
  const sessions = new Map();
  let consumeCalls = 0;
  let clearCalls = 0;

  const store = {
    async checkLimit(key, limit) {
      const n = limits.get(key) || 0;
      return { allowed: n < limit, retryAfter: n > 0 ? 90 : 0 };
    },
    async clearLimit(key) {
      clearCalls += 1;
      limits.delete(key);
    },
    async consumeLimit(key, limit) {
      consumeCalls += 1;
      const n = (limits.get(key) || 0) + 1;
      limits.set(key, n);
      return { allowed: n <= limit, retryAfter: 90 };
    },
    async findUser(username) {
      return users.get(username) || null;
    },
    async createSession(userId, _hash, tokenHash) {
      sessions.set(tokenHash, { userId, expires_at: new Date(Date.now() + 3600000).toISOString() });
      return true;
    },
    async getSession(tokenHash) {
      const s = sessions.get(tokenHash);
      if (!s) return null;
      const u = [...users.values()].find((x) => x.id === s.userId);
      return u ? { ...u, ...s } : null;
    },
    async getRolesAndPermissions() {
      return { roles: ['sale'], permissions: [] };
    },
    async revokeSession(tokenHash) {
      sessions.delete(tokenHash);
    },
    async changePassword() {
      return true;
    },
  };

  const service = createAuthService({
    store,
    config: { csrfSecret: secret, ttl: 3600, limit: 3, ipFailLimit: 8, windowSeconds: 900 },
  });
  const hashKey = (k) => createHmac('sha256', secret).update(k).digest('hex');

  // 1) 15 valid logins from same office IP never call consumeLimit
  for (let i = 0; i < 15; i++) {
    const res = await service.login(i % 2 === 0 ? 'alice' : 'bob', 'CorrectPass123!', '203.0.113.10');
    assert.ok(res.token);
  }
  assert.equal(consumeCalls, 0);

  // 2) 2 failed logins for alice from office IP, then 1 valid login clears ip_user bucket
  for (let i = 0; i < 2; i++) {
    await assert.rejects(service.login('alice', 'WrongPass!', '203.0.113.10'), { status: 401 });
  }
  const clearsBefore = clearCalls;
  await service.login('alice', 'CorrectPass123!', '203.0.113.10');
  assert.equal(clearCalls, clearsBefore + 1);
  assert.equal(limits.has(hashKey('ip_user:203.0.113.10:alice')), false);

  // 3) 3rd failure on user:alice (even across windows before reset) hits limit=3 on user:alice
  await assert.rejects(service.login('alice', 'WrongPass!', '203.0.113.10'), { status: 401 });
  await assert.rejects(
    service.login('alice', 'CorrectPass123!', '203.0.113.10'),
    (e) => e.status === 429 && e.code === 'RATE_LIMITED' && e.retryAfter === 90
  );
  // Targeted user is also throttled from another IP
  await assert.rejects(
    service.login('alice', 'CorrectPass123!', '198.51.100.77'),
    (e) => e.status === 429 && e.code === 'RATE_LIMITED'
  );

  // 4) Bob on the SAME office IP can still log in without being blocked by alice's failures!
  const bobRes = await service.login('bob', 'CorrectPass123!', '203.0.113.10');
  assert.ok(bobRes.token);

  // 5) Distributed spraying across unknown usernames from same IP eventually triggers ip_fail (ipFailLimit=8)
  // Already 3 failures on 203.0.113.10; 5 more failures hit ipFailLimit=8
  for (let i = 0; i < 5; i++) {
    await assert.rejects(service.login(`spray_${i}`, 'WrongPass!', '203.0.113.10'), { status: 401 });
  }
  await assert.rejects(
    service.login('bob', 'CorrectPass123!', '203.0.113.10'),
    (e) => e.status === 429 && e.code === 'RATE_LIMITED'
  );

  // 6) changePassword still consumes rate limit
  const auth = { token: bobRes.token, tokenHash: 'th', user: users.get('bob') };
  for (let i = 0; i < 3; i++) {
    await assert.rejects(service.changePassword(auth, 'WrongCurrent!', 'NewPassword1234!'), { status: 401 });
  }
  await assert.rejects(
    service.changePassword(auth, 'WrongCurrent!', 'NewPassword1234!'),
    (e) => e.status === 429 && e.code === 'RATE_LIMITED'
  );
});
