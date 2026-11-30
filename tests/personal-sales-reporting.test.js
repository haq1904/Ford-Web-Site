const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');

const v = require('../src/modules/reporting/validation');
const { createReportingStore } = require('../src/modules/reporting/store');
const { createReportingService } = require('../src/modules/reporting/service');
const { createReportingRouter } = require('../src/modules/reporting/router');
const { createPolicies } = require('../src/api/policies');
const { createApp } = require('../src/app');

const SALE_ID = '11111111-1111-4111-8111-111111111111';
const MANAGER_ID = '22222222-2222-4222-8222-222222222222';
const FIXED_NOW = new Date('2026-03-31T18:30:00.000Z'); // 01:30 on 01/04 in Asia/Ho_Chi_Minh

function fakeDb(handler) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      return handler ? handler(sql, params) : { rows: [] };
    },
  };
}

function makePolicy() {
  const hasRole = (actor, role) => actor.role === role || actor.roles?.includes(role);
  return {
    dashboardCapabilities: async () => ({ stock: false, orders: false, pendingPayments: false, overdueRegistrations: false, taskKinds: [] }),
    searchScopes: async () => ({ order: false, customer: false, vehicle: false, model: false }),
    salesReportScope: async (actor) => hasRole(actor, 'manager')
      ? { kind: 'all' }
      : (hasRole(actor, 'sale') ? { kind: 'sale', userId: actor.id } : null),
    personalSalesStatsScope: async (actor) => hasRole(actor, 'sale')
      ? { kind: 'sale', userId: actor.id }
      : null,
    canViewOperationsReport: async () => false,
  };
}

function makeRequiredStore(personalSalesStats) {
  const noOp = async () => [];
  return {
    stockSummary: async () => ({ delivered: 0, asOf: FIXED_NOW.toISOString() }),
    ordersByStatus: noOp,
    pendingPayments: async () => ({ count: 0, totalAmount: '0.00' }),
    overdueRegistrations: async () => ({ count: 0 }),
    myTasks: noOp,
    search: async () => ({ rows: [], total: 0 }),
    salesReport: noOp,
    personalSalesStats,
    stockByStatus: noOp,
  };
}

function appConfig() {
  return {
    secure: false,
    origins: ['http://127.0.0.1'],
    csrfSecret: 'personal-sales-reporting-test-secret',
    ttl: 3600,
    limit: 100,
    windowSeconds: 60,
  };
}

function httpGet(app, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, callback) {
        chunks.push(Buffer.from(chunk));
        callback();
      },
    });
    const req = new http.IncomingMessage(socket);
    req.method = 'GET';
    req.url = url;
    req.headers = Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks);
      const separator = Buffer.from('\r\n\r\n');
      const index = raw.indexOf(separator);
      socket.destroy();
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        text: (index >= 0 ? raw.subarray(index + separator.length) : Buffer.alloc(0)).toString('utf8'),
      });
    });
    app(req, res);
    req.complete = true;
    req.push(null);
  });
}

test('personal sales validation permits only calendar month or calendar quarter in Asia/Ho_Chi_Minh', () => {
  assert.deepEqual(v.validatePersonalSalesStatsQuery({}, FIXED_NOW), {
    type: 'month',
    year: 2026,
    month: 4,
    from: '2026-04-01',
    toExclusive: '2026-05-01',
    label: 'Tháng 4/2026',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  assert.deepEqual(v.validatePersonalSalesStatsQuery({ period: 'month', year: '2026', month: '2' }, FIXED_NOW), {
    type: 'month',
    year: 2026,
    month: 2,
    from: '2026-02-01',
    toExclusive: '2026-03-01',
    label: 'Tháng 2/2026',
    timeZone: 'Asia/Ho_Chi_Minh',
  });
  assert.deepEqual(v.validatePersonalSalesStatsQuery({ period: 'quarter', year: '2026', quarter: '4' }, FIXED_NOW), {
    type: 'quarter',
    year: 2026,
    quarter: 4,
    from: '2026-10-01',
    toExclusive: '2027-01-01',
    label: 'Quý 4/2026',
    timeZone: 'Asia/Ho_Chi_Minh',
  });

  for (const query of [
    { from: '2026-04-01' },
    { period: 'year', year: '2026' },
    { period: 'month', year: '2026' },
    { period: 'quarter', quarter: '2' },
    { period: 'month', year: '2026', month: '4', quarter: '2' },
    { period: 'quarter', year: '2026', month: '4', quarter: '2' },
    { period: 'month', year: '1999', month: '12' },
  ]) {
    assert.throws(() => v.validatePersonalSalesStatsQuery(query, FIXED_NOW), (error) => error.status === 422);
  }
});

test('personal sales store uses self-scoped, parameterized Ho Chi Minh calendar boundaries', async () => {
  const db = fakeDb((sql) => {
    assert.match(sql, /AT TIME ZONE 'Asia\/Ho_Chi_Minh'/);
    assert.match(sql, /o\.sale_id = \$1::uuid/);
    assert.match(sql, /h\.sale_id = \$1::uuid/);
    assert.match(sql, /h\.status = 'delivered'/);
    assert.match(sql, /pa\.status = 'settled'/);
    assert.match(sql, /pa\.adjustment_type = 'refund'/);
    assert.match(sql, /pc\.decided_at >= b\.starts_at/);
    assert.match(sql, /pc\.confirmed_amount <= 0 OR pc\.confirmed_amount <> pr\.amount/);
    assert.match(sql, /pa\.amount IS NULL OR pa\.amount <= 0/);
    return {
      rows: [{
        orders_created: 3,
        listed_order_amount: '1250000000.00',
        confirmed_receipts: '50000000.00',
        settled_refunds: '75000000.00',
        ambiguous_confirmations: false,
        handovers_delivered: 1,
      }],
    };
  });
  const store = createReportingStore(db);
  const data = await store.personalSalesStats(db, {
    saleId: SALE_ID,
    from: '2026-04-01',
    toExclusive: '2026-05-01',
  });

  assert.deepEqual(data, {
    ordersCreated: 3,
    listedOrderAmount: '1250000000.00',
    confirmedReceipts: '50000000.00',
    settledRefunds: '75000000.00',
    netReceipts: '-25000000.00',
    handoversDelivered: 1,
  });
  assert.deepEqual(db.calls[0].params, [SALE_ID, '2026-04-01', '2026-05-01']);
});

test('personal sales suppresses financial totals when confirmations are ambiguous', async () => {
  const db = fakeDb(() => ({ rows: [{ confirmed_receipts: '50000000.00', settled_refunds: '0.00', ambiguous_confirmations: true }] }));
  const result = await createReportingStore(db).personalSalesStats(db, { saleId: SALE_ID, from: '2026-04-01', toExclusive: '2026-05-01' });
  assert.equal(result.netReceipts, null);
  assert.equal(result.confirmedReceipts, null);
});

test('personal sales service is limited to the current Sale and declares unsupported KPI definitions', async () => {
  const calls = [];
  const service = createReportingService({
    db: fakeDb(),
    store: makeRequiredStore(async (_db, input) => {
      calls.push(input);
      return { ordersCreated: 2, listedOrderAmount: '900000000.00', handoversDelivered: 1 };
    }),
    policy: makePolicy(),
    clock: () => FIXED_NOW,
  });

  const result = await service.personalSalesStats(
    { id: SALE_ID, role: 'sale' },
    { period: 'quarter', year: '2026', quarter: '2' }
  );

  assert.deepEqual(calls, [{ saleId: SALE_ID, from: '2026-04-01', toExclusive: '2026-07-01' }]);
  assert.equal(result.scope.saleId, SALE_ID);
  assert.equal(result.metrics.listedOrderAmount, '900000000.00');
  assert.equal(result.definitions.find((item) => item.key === 'listedOrderAmount').label, 'Tổng giá trị giá bán của đơn tạo');
  assert.deepEqual(result.unconfiguredMetrics.map((item) => item.key), ['cancellations', 'transfers', 'refunds']);

  await assert.rejects(
    service.personalSalesStats({ id: MANAGER_ID, role: 'manager' }, { period: 'month', year: '2026', month: '4' }),
    (error) => error.status === 403 && error.code === 'FORBIDDEN'
  );
  await assert.rejects(
    service.personalSalesStats({ id: SALE_ID, role: 'sale' }, { saleId: MANAGER_ID }),
    (error) => error.status === 422 && error.code === 'VALIDATION_ERROR'
  );
});

test('manager plus Sale keeps manager reporting scope but can read only their personal Sale statistics', async () => {
  const roleByUserId = new Map([
    [SALE_ID, ['manager', 'sale']],
    [MANAGER_ID, ['manager']],
  ]);
  const policies = createPolicies({
    db: fakeDb(),
    authStore: {
      async getRolesAndPermissions(userId) {
        return { roles: roleByUserId.get(userId) || [], permissions: [] };
      },
    },
  });
  const calls = [];
  const service = createReportingService({
    db: fakeDb(),
    store: makeRequiredStore(async (_db, input) => {
      calls.push(input);
      return { ordersCreated: 1, listedOrderAmount: '500000000.00', handoversDelivered: 0 };
    }),
    policy: policies.reporting,
    clock: () => FIXED_NOW,
  });

  assert.deepEqual(await policies.reporting.salesReportScope({ id: SALE_ID }), { kind: 'all' });
  const result = await service.personalSalesStats(
    { id: SALE_ID },
    { period: 'month', year: '2026', month: '4' }
  );
  assert.equal(result.scope.saleId, SALE_ID);
  assert.deepEqual(calls, [{ saleId: SALE_ID, from: '2026-04-01', toExclusive: '2026-05-01' }]);

  await assert.rejects(
    service.personalSalesStats(
      { id: MANAGER_ID },
      { period: 'month', year: '2026', month: '4' }
    ),
    (error) => error.status === 403 && error.code === 'FORBIDDEN'
  );
});

test('personal sales HTTP endpoint is authenticated, sale-scoped, and has no-store caching', async () => {
  const db = fakeDb(() => ({
    rows: [{ orders_created: 1, listed_order_amount: '500000000.00', handovers_delivered: 1 }],
  }));
  const service = createReportingService({
    db,
    store: createReportingStore(db),
    policy: makePolicy(),
    clock: () => FIXED_NOW,
  });
  const app = express();
  app.use('/api/v1', createReportingRouter({
    service,
    authenticate: (req, _res, next) => {
      if (req.get('authorization') === 'Sale') req.auth = { user: { id: SALE_ID, role: 'sale' } };
      if (req.get('authorization') === 'Manager') req.auth = { user: { id: MANAGER_ID, role: 'manager' } };
      next();
    },
  }));
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: { code: error.code } }));

  const success = await httpGet(app, '/api/v1/reports/sales/personal?period=month&year=2026&month=4', { Authorization: 'Sale' });
  assert.equal(success.status, 200);
  assert.equal(success.headers['cache-control'], 'no-store');
  const body = JSON.parse(success.text);
  assert.equal(body.data.metrics.ordersCreated, 1);
  assert.equal(body.data.period.timeZone, 'Asia/Ho_Chi_Minh');

  const forbidden = await httpGet(app, '/api/v1/reports/sales/personal?period=month&year=2026&month=4', { Authorization: 'Manager' });
  assert.equal(forbidden.status, 403);

  const anonymous = await httpGet(app, '/api/v1/reports/sales/personal');
  assert.equal(anonymous.status, 401);
});

test('profile embeds personal sales with month and quarter controls and no mock data fallback', async () => {
  const app = createApp({
    config: appConfig(),
    store: {
      async getSession() { return null; },
      async getRolesAndPermissions() { return { roles: [], permissions: [] }; },
    },
  });
  const response = await httpGet(app, '/admin/profile');
  assert.equal(response.status, 200);
  const html = response.text;
  for (const id of [
    'personal-sales-month',
    'personal-sales-quarter',
    'personal-sales-orders',
    'personal-sales-listed-amount',
    'personal-sales-handovers',
  ]) {
    assert.ok(html.includes(`id="${id}"`), `expected #${id}`);
  }
  assert.ok(html.includes('/api/v1/reports/sales/personal'));
  assert.equal(html.includes('type="date"'), false);
  assert.equal(html.includes('window.mockData.getSalesReport'), false);
  assert.match(html, /const requestNumber = \+\+latestReportRequest;/);
  assert.match(html, /const query = buildQuery\(\);/);
  assert.match(html, /if \(requestNumber !== latestReportRequest\) return;/);
});

test('personal report links verify the signed-in Sale identity', async () => {
  let roles = ['sale'];
  const app = createApp({ config: appConfig(), store: {
    async getSession() { return { id: SALE_ID, username: 'sale', full_name: 'Sale', is_active: true }; },
    async getRolesAndPermissions() { return { roles, permissions: [] }; },
  } });
  const headers = { Cookie: `pmf_session=${'a'.repeat(43)}` };
  const own = await httpGet(app, `/reports/personal-sales/${SALE_ID}`, headers);
  assert.equal(own.status, 302);
  assert.equal(own.headers.location, '/admin/profile');
  assert.equal((await httpGet(app, `/reports/personal-sales/${MANAGER_ID}`, headers)).status, 403);
  assert.equal((await httpGet(app, `/reports/personal-sales/${SALE_ID}`)).status, 401);
  roles = ['manager'];
  assert.equal((await httpGet(app, `/reports/personal-sales/${SALE_ID}`, headers)).status, 403);
});

test('profile keeps contact editing and embedded sales while hiding security and session sections', async () => {
  const app = createApp({ config: appConfig(), store: {
    async getSession() { return null; },
    async getRolesAndPermissions() { return { roles: [], permissions: [] }; },
  } });
  const page = await httpGet(app, '/admin/profile');
  assert.equal(page.status, 200);
  assert.match(page.text, /id="profile-contact-form"/);
  assert.match(page.text, /id="profile-personal-sales"/);
  assert.match(page.text, /personal-sales-ready/);
  assert.doesNotMatch(page.text, /id="profile-personal-sales-url"/);
  assert.doesNotMatch(page.text, /Quyền Hạn &amp; Bảo Mật|Quyền Hạn & Bảo Mật|Phiên Đăng Nhập Hiện Tại|sessions-table/);
});
