'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');

const { ApiError } = require('../src/shared/errors');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { createSharedAdapters } = require('../src/api/adapters');
const { createOrderApprovalStore } = require('../src/modules/order-workflow/approval-store');
const { createOrderApprovalWorkflow } = require('../src/modules/order-workflow/approval-service');
const { createOrderApprovalRouter } = require('../src/modules/order-workflow/approval-router');
const { createHoldStore } = require('../src/modules/order-workflow/hold-store');
const { createHoldService } = require('../src/modules/order-workflow/hold-service');
const { createHoldRouter } = require('../src/modules/order-workflow/hold-router');
const { createOrderDeletionStore } = require('../src/modules/order-deletions/store');
const { createOrderDeletionService } = require('../src/modules/order-deletions/service');
const { createOrderDeletionRouter } = require('../src/modules/order-deletions/router');
const { createRefundStore } = require('../src/modules/refunds/store');
const { createRefundService } = require('../src/modules/refunds/service');
const { createRefundRouter } = require('../src/modules/refunds/router');
const { createProposalStore } = require('../src/modules/vehicle-proposals/store');
const { createProposalService } = require('../src/modules/vehicle-proposals/service');
const { createProposalRouter } = require('../src/modules/vehicle-proposals/router');
const { createOrderStore } = require('../src/modules/orders/store');
const { createOrderService } = require('../src/modules/orders/service');

const SALE_1 = '11111111-1111-4111-8111-111111111111';
const SALE_2 = '22222222-2222-4222-8222-222222222222';
const ACCOUNTANT = '33333333-3333-4333-8333-333333333333';
const ADMIN = '44444444-4444-4444-8444-444444444444';
const MANAGER = '55555555-5555-4555-8555-555555555555';
const REG_USER = '66666666-6666-4666-8666-666666666666';
const ORDER_1 = '77777777-7777-4777-8777-777777777777';
const ORDER_2 = '88888888-8888-4888-8888-888888888888';
const VEHICLE_1 = '99999999-9999-4999-8999-999999999999';
const VARIANT_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const COLOR_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HOLD_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const HOLD_2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const PROPOSAL_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const EXCEPTION_1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const DEL_REQ_1 = '12121212-1212-4121-8121-121212121212';
const REFUND_1 = '13131313-1313-4131-8131-131313131313';
const CUST_1 = '14141414-1414-4141-8141-141414141414';

const USER_ROLES = new Map([
  [SALE_1, ['sale']],
  [SALE_2, ['sale']],
  [ACCOUNTANT, ['accountant']],
  [ADMIN, ['admin']],
  [MANAGER, ['manager']],
  [REG_USER, ['registration']],
]);

function errorHandler(err, _req, res, _next) {
  const error = err instanceof ApiError
    ? err
    : new ApiError(500, 'INTERNAL_ERROR', err?.message || 'Internal error');
  res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
}

function mountRouter(router) {
  const app = express();
  app.use(express.json());
  app.use('/api/v1', router);
  app.use(errorHandler);
  return app;
}

const fakeAuth = (req, _res, next) => {
  req.auth = { user: { id: req.headers['x-user-id'] || SALE_1, must_change_password: false } };
  next();
};
const fakeCsrf = (_req, _res, next) => next();

function dispatch(app, method, url, body, headers = {}) {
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
      const [head, ...rest] = raw.split('\r\n\r\n');
      const responseHeaders = {};
      for (const line of head.split('\r\n').slice(1)) {
        const idx = line.indexOf(':');
        if (idx !== -1) responseHeaders[line.slice(0, idx).toLowerCase()] = line.slice(idx + 1).trim();
      }
      const text = rest.join('\r\n\r\n');
      socket.destroy();
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* ignore */ }
      resolve({ status: res.statusCode, headers: responseHeaders, body: parsed });
    });
    app(req, res);
    if (payload) req.push(payload);
    req.complete = true;
    req.push(null);
  });
}

test('order approval reads & queue enforce RBAC, step inference, validation, and SQL joins', async () => {
  const queries = [];
  const orders = new Map([
    [ORDER_1, { id: ORDER_1, sale_id: SALE_1, status: 'new', submitted_at: null, version: '1' }],
    [ORDER_2, { id: ORDER_2, sale_id: SALE_2, status: 'new', submitted_at: new Date('2026-12-01T08:00:00Z'), version: '3' }],
  ]);
  const stepMap = new Map([
    [ORDER_1, []],
    [ORDER_2, [
      { step_no: 1, status: 'approved', decided_by: ACCOUNTANT, decided_at: new Date('2026-12-01T08:10:00Z'), reason: null },
      { step_no: 2, status: 'pending', decided_by: null, decided_at: null, reason: null },
      { step_no: 3, status: 'pending', decided_by: null, decided_at: null, reason: null },
    ]],
  ]);
  const db = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (/FROM public\.sales_orders WHERE id=\$1/i.test(sql)) {
        const row = orders.get(params[0]);
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (/FROM public\.order_approval_steps WHERE order_id=\$1/i.test(sql)) {
        const rows = stepMap.get(params[0]) || [];
        return { rows, rowCount: rows.length };
      }
      if (/SELECT COUNT\(\*\)::int AS total/i.test(sql) && /order_approval_steps/i.test(sql)) {
        return { rows: [{ total: 1 }], rowCount: 1 };
      }
      if (/FROM public\.sales_orders o/i.test(sql) && /order_approval_steps/i.test(sql)) {
        return {
          rows: [{
            id: ORDER_2,
            order_code: 'SO-2026-0002',
            customer_name: 'Cong ty ABC',
            variant_name: 'Everest Titanium',
            color_name: 'Den',
            sale_name: 'Nguyen Van B',
            purchase_type: 'cash',
            status: 'new',
            submitted_at: new Date('2026-12-01T08:00:00Z'),
            version: '3',
            step_no: params[0],
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const store = createOrderApprovalStore(db);
  const service = createOrderApprovalWorkflow({
    store,
    authorizeAction: async (actor, action, step) => {
      const roles = USER_ROLES.get(actor) || [];
      return action === 'submit' ? roles.includes('sale') : roles.includes(({ 1: 'accountant', 2: 'admin', 3: 'manager' })[step]);
    },
    authorizeOrder: async (_client, actor, action, order) => action !== 'submit' || order.sale_id === actor,
    assertOrderVersion: async () => true,
    executeIdempotent: async ({ run }) => run(db),
    beforeSubmit: async () => true,
    beforeApprove: async () => true,
    beforeReject: async () => true,
    recordEvent: async () => {},
  });
  const app = mountRouter(createOrderApprovalRouter({ service, authenticate: fakeAuth, verifyCsrf: fakeCsrf }));

  // Unsubmitted own order returns steps: []
  const ownUnsubmitted = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_1}/approval-steps`, undefined, { 'x-user-id': SALE_1 });
  assert.equal(ownUnsubmitted.status, 200);
  assert.deepEqual(ownUnsubmitted.body.data, { orderId: ORDER_1, submittedAt: null, status: 'new', steps: [] });

  // Other Sale's order -> 404
  const otherSale = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_2}/approval-steps`, undefined, { 'x-user-id': SALE_1 });
  assert.equal(otherSale.status, 404);

  // Registration role -> 403
  const regRead = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_2}/approval-steps`, undefined, { 'x-user-id': REG_USER });
  assert.equal(regRead.status, 403);

  // Accountant, Admin, Manager can read any order's steps
  for (const roleUser of [ACCOUNTANT, ADMIN, MANAGER]) {
    const res = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_2}/approval-steps`, undefined, { 'x-user-id': roleUser });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.steps.length, 3);
    assert.equal(res.body.data.steps[0].stepNo, 1);
    assert.equal(res.body.data.steps[0].status, 'approved');
  }

  // Queue step inference: accountant -> 1, admin -> 2, manager -> 3, sale/reg -> 403
  const accQueue = await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': ACCOUNTANT });
  assert.equal(accQueue.status, 200);
  assert.equal(accQueue.body.data[0].stepNo, 1);
  assert.equal(accQueue.body.data[0].customerName, 'Cong ty ABC');
  assert.equal(accQueue.body.data[0].variantName, 'Everest Titanium');
  assert.equal(accQueue.body.data[0].colorName, 'Den');
  assert.equal(accQueue.body.data[0].saleName, 'Nguyen Van B');
  assert.equal(accQueue.body.data[0].version, '3');
  assert.deepEqual(accQueue.body.meta, { page: 1, pageSize: 20, total: 1, totalPages: 1 });

  const adminQueue = await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': ADMIN });
  assert.equal(adminQueue.status, 200);
  assert.equal(adminQueue.body.data[0].stepNo, 2);

  const mgrQueue = await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': MANAGER });
  assert.equal(mgrQueue.status, 200);
  assert.equal(mgrQueue.body.data[0].stepNo, 3);

  for (const denied of [SALE_1, REG_USER]) {
    const res = await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': denied });
    assert.equal(res.status, 403);
  }

  // Cross-step RBAC: accountant cannot query step=2; admin cannot query step=1; manager can query step=1,2,3
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?step=2', undefined, { 'x-user-id': ACCOUNTANT })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?step=1', undefined, { 'x-user-id': ADMIN })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?step=1', undefined, { 'x-user-id': MANAGER })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?step=2', undefined, { 'x-user-id': MANAGER })).status, 200);

  // Validation: bad step / pagination -> 422
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?step=4', undefined, { 'x-user-id': MANAGER })).status, 422);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?page=0', undefined, { 'x-user-id': MANAGER })).status, 422);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue?pageSize=101', undefined, { 'x-user-id': MANAGER })).status, 422);

  // Verify SQL filters open submitted orders and approved prior steps
  const queueSql = queries.find(q => /FROM public\.sales_orders o/i.test(q.sql) && /order_approval_steps/i.test(q.sql));
  assert.match(queueSql.sql, /o\.cancelled_at IS NULL/i);
  assert.match(queueSql.sql, /o\.deleted_at IS NULL/i);
  assert.match(queueSql.sql, /prev\.status='approved'/i);
});

test('GET /vehicle-holds/active is mounted before /:id, expires overdue holds, and is Sale-only', async () => {
  let expiredCalled = false;
  const serverNow = new Date('2026-12-01T10:00:00.000Z');
  const holds = new Map([
    [HOLD_1, {
      id: HOLD_1, vehicle_id: VEHICLE_1, sale_id: SALE_1, order_id: null,
      started_at: new Date('2026-12-01T09:00:00.000Z'), expires_at: new Date('2026-12-01T09:30:00.000Z'),
      ended_at: null, end_reason: null,
    }],
    [HOLD_2, {
      id: HOLD_2, vehicle_id: VEHICLE_1, sale_id: SALE_1, order_id: ORDER_1,
      started_at: new Date('2026-12-01T09:50:00.000Z'), expires_at: new Date('2026-12-01T10:20:00.000Z'),
      ended_at: null, end_reason: null,
      vehicle_internal_code: 'PMF-009', variant_id: VARIANT_1, color_id: COLOR_1, checked_at: serverNow,
    }],
  ]);

  const db = {
    async query(sql, params = []) {
      if (/WHERE sale_id=\$1 AND ended_at IS NULL AND expires_at<=clock_timestamp\(\)/i.test(sql)) {
        const overdue = [...holds.values()].filter(h => h.sale_id === params[0] && !h.ended_at && h.expires_at <= serverNow);
        return { rows: overdue.map(h => ({ id: h.id })), rowCount: overdue.length };
      }
      if (/FROM public\.vehicle_holds\b/i.test(sql) && /WHERE (?:h\.)?id=\$1/i.test(sql) && !/FOR UPDATE/i.test(sql) && !/checked_at/i.test(sql) && !/ends_at|ended_at/i.test(sql)) {
        const h = holds.get(params[0]);
        return { rows: h ? [{ id: h.id, vehicle_id: h.vehicle_id, order_id: h.order_id, variant_id: VARIANT_1, color_id: COLOR_1 }] : [], rowCount: h ? 1 : 0 };
      }
      if (/FROM public\.sales_orders WHERE id=\$1/i.test(sql)) {
        return { rows: [{ id: ORDER_1, sale_id: SALE_1 }], rowCount: 1 };
      }
      if (/FROM public\.vehicles WHERE id=\$1/i.test(sql)) {
        return { rows: [{ id: VEHICLE_1 }], rowCount: 1 };
      }
      if (/SELECT \* FROM public\.vehicle_holds WHERE id=\$1 FOR UPDATE/i.test(sql)) {
        const h = holds.get(params[0]);
        return { rows: h ? [h] : [], rowCount: h ? 1 : 0 };
      }
      if (/SELECT clock_timestamp\(\) AS checked_at/i.test(sql)) {
        const h = holds.get(params[0]);
        return { rows: [{ checked_at: serverNow, expired: h.expires_at <= serverNow }], rowCount: 1 };
      }
      if (/UPDATE public\.vehicle_holds SET ended_at=clock_timestamp\(\),end_reason='expired'/i.test(sql)) {
        expiredCalled = true;
        const h = holds.get(params[0]);
        h.ended_at = serverNow;
        h.end_reason = 'expired';
        return { rows: [h], rowCount: 1 };
      }
      if (/FROM public\.vehicle_holds h/i.test(sql) && /expires_at>clock_timestamp\(\)/i.test(sql)) {
        const active = [...holds.values()].filter(h => h.sale_id === params[0] && !h.ended_at && h.expires_at > serverNow);
        return { rows: active, rowCount: active.length };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) { return fn(db); },
  };

  const service = createHoldService({
    db,
    store: createHoldStore(db),
    authorize: async actor => (USER_ROLES.get(actor) || []).includes('sale'),
    executeIdempotent: async ({ run }) => run(db),
    recordEvent: async () => {},
  });
  const app = mountRouter(createHoldRouter({ service, authenticate: fakeAuth, verifyCsrf: fakeCsrf }));

  // Non-sale -> 403
  for (const nonSale of [ADMIN, MANAGER, ACCOUNTANT, REG_USER]) {
    const res = await dispatch(app, 'GET', '/api/v1/vehicle-holds/active', undefined, { 'x-user-id': nonSale });
    assert.equal(res.status, 403);
  }

  // Sale hits /vehicle-holds/active (NOT /:id UUID check!), expires overdue HOLD_1, returns HOLD_2
  const res = await dispatch(app, 'GET', '/api/v1/vehicle-holds/active', undefined, { 'x-user-id': SALE_1 });
  assert.equal(res.status, 200);
  assert.equal(expiredCalled, true);
  assert.equal(res.body.data.length, 1);
  assert.deepEqual(res.body.data[0], {
    id: HOLD_2,
    vehicleId: VEHICLE_1,
    orderId: ORDER_1,
    vehicleInternalCode: 'PMF-009',
    variantId: VARIANT_1,
    colorId: COLOR_1,
    startedAt: '2026-12-01T09:50:00.000Z',
    expiresAt: '2026-12-01T10:20:00.000Z',
    endedAt: null,
    endReason: null,
    serverTime: '2026-12-01T10:00:00.000Z',
  });
});

test('GET /order-deletion-requests enforces Manager all / Sale own / others 403 and pagination', async () => {
  const queries = [];
  const rows = [
    { id: DEL_REQ_1, order_id: ORDER_1, requested_by: SALE_1, status: 'pending', reason: 'Khach doi mau', decision_by: null, decision_reason: null, decided_at: null, created_at: '2026-12-01T08:00:00Z', version: '1', order_code: 'SO-001', sale_name: 'Sale 1', sale_id: SALE_1 },
    { id: '23232323-2323-4232-8232-232323232323', order_id: ORDER_2, requested_by: SALE_2, status: 'approved', reason: 'Huy don', decision_by: MANAGER, decision_reason: null, decided_at: '2026-12-01T09:00:00Z', created_at: '2026-12-01T08:30:00Z', version: '2', order_code: 'SO-002', sale_name: 'Sale 2', sale_id: SALE_2 },
  ];
  const db = {
    async query(sql, params = []) {
      queries.push({ sql, params });
      const [saleId, status] = params;
      const filtered = rows.filter(r => (!saleId || r.sale_id === saleId) && (!status || r.status === status));
      if (/SELECT COUNT\(\*\)::int AS total/i.test(sql)) return { rows: [{ total: filtered.length }], rowCount: 1 };
      return { rows: filtered, rowCount: filtered.length };
    },
  };

  // Match exact authorize shape from src/api/index.js (where order.sale_id throws if order is null!)
  const authorize = async (actor, action, order) => {
    const roles = USER_ROLES.get(actor) || [];
    if (action === 'decide') return roles.includes('manager');
    if (action === 'create') return roles.includes('sale') && order.sale_id === actor;
    return roles.includes('manager') || (roles.includes('sale') && order.sale_id === actor);
  };

  const service = createOrderDeletionService({
    store: createOrderDeletionStore(db),
    authorize,
    assertOrderVersion: async () => true,
    releaseClaims: async () => true,
    executeIdempotent: async ({ run }) => run(db),
    recordEvents: async () => {},
  });
  const app = mountRouter(createOrderDeletionRouter({ service, authenticate: fakeAuth, verifyCsrf: fakeCsrf }));

  for (const denied of [ADMIN, ACCOUNTANT, REG_USER]) {
    assert.equal((await dispatch(app, 'GET', '/api/v1/order-deletion-requests', undefined, { 'x-user-id': denied })).status, 403);
  }

  const mgrRes = await dispatch(app, 'GET', '/api/v1/order-deletion-requests?status=pending&page=1&pageSize=10', undefined, { 'x-user-id': MANAGER });
  assert.equal(mgrRes.status, 200);
  assert.equal(mgrRes.body.data.length, 1);
  assert.equal(mgrRes.body.data[0].orderCode, 'SO-001');
  assert.equal(mgrRes.body.data[0].saleName, 'Sale 1');

  const saleRes = await dispatch(app, 'GET', '/api/v1/order-deletion-requests', undefined, { 'x-user-id': SALE_1 });
  assert.equal(saleRes.status, 200);
  assert.equal(saleRes.body.data.length, 1);
  assert.equal(saleRes.body.data[0].orderId, ORDER_1);

  assert.equal((await dispatch(app, 'GET', '/api/v1/order-deletion-requests?status=bogus', undefined, { 'x-user-id': MANAGER })).status, 422);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-deletion-requests?pageSize=101', undefined, { 'x-user-id': MANAGER })).status, 422);
});

test('GET /refunds enforces Manager & Accountant all / Sale own / others 403 and returns decimal string amount', async () => {
  const rows = [
    { id: REFUND_1, order_id: ORDER_1, requested_by: SALE_1, reason: 'Huy coc', amount: '50000000.00', status: 'pending', decided_by: null, decided_at: null, decision_reason: null, completed_by: null, completed_at: null, evidence_file_id: null, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z', order_code: 'SO-001', sale_name: 'Sale 1', sale_id: SALE_1 },
    { id: '24242424-2424-4242-8242-242424242424', order_id: ORDER_2, requested_by: SALE_2, reason: 'Huy don 2', amount: '25000000.00', status: 'completed', decided_by: MANAGER, decided_at: '2026-12-01T08:30:00Z', decision_reason: null, completed_by: ACCOUNTANT, completed_at: '2026-12-01T09:00:00Z', evidence_file_id: null, created_at: '2026-12-01T08:10:00Z', updated_at: '2026-12-01T09:00:00Z', order_code: 'SO-002', sale_name: 'Sale 2', sale_id: SALE_2 },
  ];
  const db = {
    async query(sql, params = []) {
      const [saleId, status] = params;
      const filtered = rows.filter(r => (!saleId || r.sale_id === saleId) && (!status || r.status === status));
      if (/SELECT count\(\*\)::integer AS total/i.test(sql)) return { rows: [{ total: filtered.length }], rowCount: 1 };
      return { rows: filtered, rowCount: filtered.length };
    },
  };

  // Match exact authorize shape from src/api/index.js
  const authorize = async (actor, action, order) => {
    const roles = USER_ROLES.get(actor) || [];
    if (action === 'create') return roles.includes('sale') && order.sale_id === actor;
    if (action === 'decide') return roles.includes('manager');
    if (action === 'complete') return roles.includes('accountant');
    return roles.includes('manager') || roles.includes('accountant') || (roles.includes('sale') && order.sale_id === actor);
  };

  const service = createRefundService({
    store: createRefundStore(db),
    authorize,
    verifyEvidence: async () => true,
    assertEligible: async () => {},
    executeIdempotent: async ({ run }) => run(db),
    recordEvents: async () => {},
  });
  const app = mountRouter(createRefundRouter({ service, authenticate: fakeAuth, verifyCsrf: fakeCsrf }));

  for (const denied of [ADMIN, REG_USER]) {
    assert.equal((await dispatch(app, 'GET', '/api/v1/refunds', undefined, { 'x-user-id': denied })).status, 403);
  }
  for (const fullViewer of [MANAGER, ACCOUNTANT]) {
    const res = await dispatch(app, 'GET', '/api/v1/refunds', undefined, { 'x-user-id': fullViewer });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 2);
    assert.equal(res.body.data[0].amount, '50000000.00');
    assert.equal(typeof res.body.data[0].amount, 'string');
    assert.equal(res.body.data[0].orderCode, 'SO-001');
    assert.equal(res.body.data[0].saleName, 'Sale 1');
  }
  const saleRes = await dispatch(app, 'GET', '/api/v1/refunds?status=pending', undefined, { 'x-user-id': SALE_1 });
  assert.equal(saleRes.status, 200);
  assert.equal(saleRes.body.data.length, 1);
  assert.equal(saleRes.body.data[0].id, REFUND_1);

  assert.equal((await dispatch(app, 'GET', '/api/v1/refunds?status=invalid', undefined, { 'x-user-id': ACCOUNTANT })).status, 422);
  assert.equal((await dispatch(app, 'GET', '/api/v1/refunds?pageSize=200', undefined, { 'x-user-id': ACCOUNTANT })).status, 422);
});

test('GET /vehicle-proposals list & proposeForLockedVehicle behave cleanly', async () => {
  const proposalRows = [{
    id: PROPOSAL_1,
    vehicle_id: VEHICLE_1,
    order_id: ORDER_1,
    status: 'exception_pending',
    proposed_at: '2026-12-01T08:00:00.000Z',
    processed_by: ADMIN,
    processed_at: null,
    reason: null,
    created_at: '2026-12-01T08:00:00.000Z',
    updated_at: '2026-12-01T08:05:00.000Z',
    vehicle_internal_code: 'PMF-100',
    vehicle_vin: 'VIN123',
    vehicle_variant_id: VARIANT_1,
    vehicle_color_id: COLOR_1,
    order_code: 'SO-001',
    exception_id: EXCEPTION_1,
    exception_target_order_id: ORDER_2,
    exception_target_order_code: 'SO-002',
    exception_status: 'pending',
    exception_reason: 'Khach gap',
  }];

  let vehicleRow = { id: VEHICLE_1, variant_id: VARIANT_1, color_id: COLOR_1, availability_status: 'available' };
  let claimed = false;
  let candidateRow = { id: ORDER_1 };
  const events = [];
  let txCount = 0;

  const db = {
    async query(sql, params = []) {
      if (/SELECT COUNT\(\*\)::int AS total/i.test(sql) && /vehicle_proposals/i.test(sql)) {
        const filtered = proposalRows.filter(r => !params[0] || r.status === params[0]);
        return { rows: [{ total: filtered.length }], rowCount: 1 };
      }
      if (/ORDER BY vp\.proposed_at DESC/i.test(sql)) {
        const filtered = proposalRows.filter(r => !params[0] || r.status === params[0]);
        return { rows: filtered, rowCount: filtered.length };
      }
      if (/pg_advisory_xact_lock/i.test(sql)) return { rows: [], rowCount: 0 };
      if (/FROM public\.vehicles WHERE id=\$1/i.test(sql)) return { rows: vehicleRow ? [vehicleRow] : [], rowCount: vehicleRow ? 1 : 0 };
      if (/FROM public\.sales_orders WHERE id=\$1 FOR UPDATE/i.test(sql)) return { rows: [{ id: params[0] }], rowCount: 1 };
      if (/FROM public\.vehicle_holds WHERE vehicle_id=\$1/i.test(sql)) return { rows: claimed ? [{ '?column?': 1 }] : [], rowCount: claimed ? 1 : 0 };
      if (/FROM public\.sales_orders o/i.test(sql) && /LIMIT 1/i.test(sql)) return { rows: candidateRow ? [candidateRow] : [], rowCount: candidateRow ? 1 : 0 };
      if (/INSERT INTO public\.vehicle_proposals/i.test(sql)) {
        return { rows: [{ id: PROPOSAL_1, vehicle_id: params[0], order_id: params[1], status: 'pending', updated_at: '2026-12-01T09:00:00.000Z' }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) { txCount++; return fn(db); },
  };

  const service = createProposalService({
    db,
    store: createProposalStore(db),
    authorize: async (actor, action) => {
      const roles = USER_ROLES.get(actor) || [];
      if (action === 'decideException') return roles.includes('manager');
      if (['queue', 'read'].includes(action)) return roles.includes('admin') || roles.includes('manager');
      return roles.includes('admin');
    },
    executeIdempotent: async ({ run }) => run(db),
    recordEvents: async (_tx, e) => events.push(e),
  });
  const app = mountRouter(createProposalRouter({ service, authenticate: fakeAuth, verifyCsrf: fakeCsrf }));

  for (const denied of [SALE_1, ACCOUNTANT, REG_USER]) {
    assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-proposals', undefined, { 'x-user-id': denied })).status, 403);
  }
  for (const okUser of [ADMIN, MANAGER]) {
    const res = await dispatch(app, 'GET', '/api/v1/vehicle-proposals?status=exception_pending', undefined, { 'x-user-id': okUser });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.length, 1);
    assert.equal(res.body.data[0].vehicleInternalCode, 'PMF-100');
    assert.equal(res.body.data[0].vin, 'VIN123');
    assert.equal(res.body.data[0].orderCode, 'SO-001');
    assert.equal(res.body.data[0].exceptionId, EXCEPTION_1);
    assert.equal(res.body.data[0].targetOrderId, ORDER_2);
    assert.equal(res.body.data[0].targetOrderCode, 'SO-002');
    assert.equal(res.body.data[0].exceptionStatus, 'pending');
    assert.equal(res.body.data[0].exceptionReason, 'Khach gap');
  }
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-proposals?status=bad', undefined, { 'x-user-id': ADMIN })).status, 422);
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-proposals?pageSize=101', undefined, { 'x-user-id': ADMIN })).status, 422);

  // proposeForLockedVehicle: uses provided client without extra transaction
  const created = await service.proposeForLockedVehicle(db, { vehicleId: VEHICLE_1, actor: ADMIN });
  assert.equal(txCount, 0);
  assert.equal(created.data.status, 'pending');
  assert.equal(created.data.order_id, ORDER_1);
  assert.equal(events.at(-1).type, 'vehicle_proposal.created');

  // Falls back to db.transaction when client is null
  const createdViaTx = await service.proposeForLockedVehicle(null, { vehicleId: VEHICLE_1, actor: null });
  assert.equal(txCount, 1);
  assert.equal(createdViaTx.data.id, PROPOSAL_1);

  // Returns null when vehicle claimed, no candidate, or not available
  claimed = true;
  assert.equal(await service.proposeForLockedVehicle(db, { vehicleId: VEHICLE_1, actor: ADMIN }), null);
  claimed = false; candidateRow = null;
  assert.equal(await service.proposeForLockedVehicle(db, { vehicleId: VEHICLE_1, actor: ADMIN }), null);
  candidateRow = { id: ORDER_1 }; vehicleRow = { ...vehicleRow, availability_status: 'held' };
  assert.equal(await service.proposeForLockedVehicle(db, { vehicleId: VEHICLE_1, actor: ADMIN }), null);
});

test('orders summary() enriches workflow & payment fields when permitted and stays backward-compatible', async () => {
  const db = {
    async query(sql) {
      if (/FROM public\.sales_orders o WHERE o\.id=\$1/i.test(sql)) {
        return {
          rows: [{
            id: ORDER_1, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
            order_code: 'SO-001', customer_id: CUST_1, deal_id: null, sale_id: SALE_1,
            purchase_type: 'cash', variant_id: VARIANT_1, color_id: COLOR_1,
            sale_price: '800000000.00', status: 'new', estimated_delivery_date: null, note: null, version: '1',
          }],
          rowCount: 1,
        };
      }
      if (/AS balance_without_adjustments/i.test(sql)) {
        return {
          rows: [{
            id: ORDER_1, vehicle_amount: '800000000.00', items_amount: '0.00',
            total_due: '800000000.00', confirmed_paid: '0.00',
            balance_without_adjustments: '800000000.00', adjustment_count: 0,
            as_of: '2026-12-01T01:00:00Z',
          }],
          rowCount: 1,
        };
      }
      if (/FROM public\.order_approval_steps/i.test(sql)) {
        return { rows: [{ step_no: 1, status: 'approved', decided_by: ACCOUNTANT, decided_at: '2026-12-01T01:00:00Z', reason: null }], rowCount: 1 };
      }
      if (/FROM public\.vehicle_holds h/i.test(sql)) {
        return {
          rows: [{
            id: HOLD_1, vehicle_id: VEHICLE_1, order_id: ORDER_1, vehicle_internal_code: 'PMF-1',
            started_at: '2026-12-01T01:00:00Z', expires_at: '2026-12-01T01:30:00Z',
            ended_at: null, end_reason: null, server_time: '2026-12-01T01:10:00Z',
          }],
          rowCount: 1,
        };
      }
      if (/FROM public\.approval_requests a/i.test(sql)) {
        return {
          rows: [{
            id: DEL_REQ_1, order_id: ORDER_1, requested_by: SALE_1, status: 'pending',
            reason: 'Doi xe', decision_by: null, decision_reason: null, decided_at: null,
            created_at: '2026-12-01T02:00:00Z', version: '1',
          }],
          rowCount: 1,
        };
      }
      if (/FROM public\.refund_requests r/i.test(sql)) {
        return {
          rows: [{
            id: REFUND_1, order_id: ORDER_1, requested_by: SALE_1, reason: 'Hoan coc',
            amount: '50000000.00', status: 'pending', decided_by: null, decided_at: null,
            decision_reason: null, completed_by: null, completed_at: null, evidence_file_id: null,
            created_at: '2026-12-01T02:30:00Z', updated_at: '2026-12-01T02:30:00Z',
          }],
          rowCount: 1,
        };
      }
      if (/AS unverified_payment_count/i.test(sql)) {
        return { rows: [{ unverified_payment_count: 2 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) { return fn(db); },
  };

  const service = createOrderService({
    store: createOrderStore(db),
    db,
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async ({ run }) => run(db),
  });

  // Sale/Manager with paymentSummary enabled gets workflow + refundRequests + unverifiedPaymentCount
  const full = await service.summary({
    scope: { kind: 'sale', userId: SALE_1 },
    canViewPrice: true,
    canEditPrice: false,
    sections: { items: true, allocation: true, paymentSummary: true, loan: true, documents: true, registration: true, handover: true },
  }, ORDER_1);
  assert.equal(full.approvalSteps.length, 1);
  assert.equal(full.approvalSteps[0].stepNo, 1);
  assert.equal(full.activeHold.id, HOLD_1);
  assert.equal(full.activeHold.serverTime, '2026-12-01T01:10:00Z');
  assert.equal(full.deletionRequests.length, 1);
  assert.equal(full.deletionRequests[0].id, DEL_REQ_1);
  assert.equal(full.refundRequests.length, 1);
  assert.equal(full.refundRequests[0].amount, '50000000.00');
  assert.equal(full.unverifiedPaymentCount, 2);

  // Admin without paymentSummary does NOT get refundRequests or unverifiedPaymentCount
  const adminSummary = await service.summary({
    scope: { kind: 'all' },
    canViewPrice: true,
    canEditPrice: false,
    sections: { items: true, allocation: true, paymentSummary: false, loan: false, documents: true, registration: true, handover: true },
  }, ORDER_1);
  assert.equal(adminSummary.approvalSteps.length, 1);
  assert.equal(Object.hasOwn(adminSummary, 'refundRequests'), false);
  assert.equal(Object.hasOwn(adminSummary, 'unverifiedPaymentCount'), false);

  // Backward compatibility with legacy store mock that omits summarySections workflow fields
  const legacyService = createOrderService({
    store: {
      async get() {
        return {
          id: ORDER_1, created_at: 't', updated_at: 't', order_code: 'SO-1',
          customer_id: CUST_1, deal_id: null, sale_id: SALE_1, purchase_type: 'cash',
          variant_id: VARIANT_1, color_id: COLOR_1, sale_price: '1.00', status: 'new',
          estimated_delivery_date: null, note: null,
        };
      },
      async summarySections() { return { items: [] }; },
    },
    db,
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async ({ run }) => run(db),
  });
  const legacyOut = await legacyService.summary({ scope: { kind: 'all' }, canViewPrice: false, canEditPrice: false }, ORDER_1);
  assert.equal(Object.hasOwn(legacyOut, 'approvalSteps'), false);
  assert.equal(Object.hasOwn(legacyOut, 'activeHold'), false);
  assert.equal(Object.hasOwn(legacyOut, 'deletionRequests'), false);
});

test('adapters.buildDomainNotification handles order.approval.reject payment warning and all vehicle_proposal.* events', async () => {
  const inserted = [];
  let hasPayments = false;
  const roleUsers = {
    admin: [ADMIN],
    manager: [MANAGER],
    quanly: [MANAGER],
  };

  const client = {
    async query(sql, params = []) {
      if (/FROM public\.users u/i.test(sql) && /LOWER\(r\.code\) = ANY/i.test(sql)) {
        const codes = params[0] || [];
        const ids = [...new Set(codes.flatMap(c => roleUsers[c] || []))];
        return { rows: ids.map(id => ({ id })), rowCount: ids.length };
      }
      if (/SELECT u\.is_active, LOWER\(r\.code\) AS role_code/i.test(sql)) {
        const roles = USER_ROLES.get(params[0]) || [];
        return { rows: roles.map(r => ({ is_active: true, role_code: r })), rowCount: roles.length };
      }
      if (/SELECT id, order_code, sale_id FROM public\.sales_orders/i.test(sql) || /SELECT sale_id FROM public\.sales_orders/i.test(sql)) {
        return { rows: [{ id: ORDER_1, order_code: 'SO-001', sale_id: SALE_1 }], rowCount: 1 };
      }
      if (/FROM public\.payment_requests WHERE order_id = \$1 AND status IN \('pending', 'confirmed'\)/i.test(sql)) {
        return { rows: hasPayments ? [{ '?column?': 1 }] : [], rowCount: hasPayments ? 1 : 0 };
      }
      if (/INSERT INTO public\.notifications/i.test(sql)) {
        inserted.push({ recipientId: params[0], eventType: params[1], eventKey: params[2], title: params[3], body: params[4], targetType: params[5], targetId: params[6] });
        return { rows: [{ id: params[0] }], rowCount: 1 };
      }
      if (/INSERT INTO public\.audit_logs/i.test(sql)) {
        return { rows: [{ id: ORDER_1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };

  const adapters = createSharedAdapters({
    db: { query: client.query, transaction: fn => fn(client) },
    config: { idempotencySecret: 's'.repeat(32), storage: {} },
    auditPolicy: { scope: async () => ({ kind: 'all' }), canRead: async () => true, canViewReason: async () => true },
  });

  // 1. order.approval.reject WITHOUT payment -> no refund warning
  hasPayments = false;
  await adapters.recordEvents(client, { type: 'order.approval.reject', actor: ACCOUNTANT, orderId: ORDER_1, stepNo: 1, reason: 'Sai thong tin' });
  const rejectNoPay = inserted.at(-1);
  assert.equal(rejectNoPay.recipientId, SALE_1);
  assert.equal(rejectNoPay.body, 'Sai thong tin');

  // 2. order.approval.reject WITH pending/confirmed payment -> appends refund warning
  hasPayments = true;
  await adapters.recordEvents(client, { type: 'order.approval.reject', actor: MANAGER, orderId: ORDER_1, stepNo: 3, reason: 'Khong du dieu kien' });
  const rejectWithPay = inserted.at(-1);
  assert.equal(rejectWithPay.recipientId, SALE_1);
  assert.equal(rejectWithPay.body, 'Khong du dieu kien Đơn hàng đã có khoản tiền; hãy đối soát và tạo yêu cầu hoàn tiền.');

  // 3. vehicle_proposal.created -> admin
  await adapters.recordEvents(client, { type: 'vehicle_proposal.created', actor: ADMIN, proposal: { id: PROPOSAL_1 }, orderId: ORDER_1 });
  const vpCreated = inserted.at(-1);
  assert.equal(vpCreated.recipientId, ADMIN);
  assert.equal(vpCreated.title, 'Đề xuất phân bổ xe mới');
  assert.equal(vpCreated.body, 'Có đề xuất phân bổ xe theo thứ tự chờ duyệt.');
  assert.equal(vpCreated.targetType, 'order');
  assert.equal(vpCreated.targetId, ORDER_1);

  // 4. vehicle_proposal.exception_requested -> manager
  await adapters.recordEvents(client, { type: 'vehicle_proposal.exception_requested', actor: ADMIN, proposal: { id: PROPOSAL_1 }, exception: { id: EXCEPTION_1 }, orderId: ORDER_1, reason: 'Uu tien giao gap' });
  const vpExReq = inserted.at(-1);
  assert.equal(vpExReq.recipientId, MANAGER);
  assert.equal(vpExReq.title, 'Yêu cầu duyệt ngoại lệ phân bổ xe');
  assert.equal(vpExReq.body, 'Uu tien giao gap');
  assert.equal(vpExReq.targetType, 'order');
  assert.equal(vpExReq.targetId, ORDER_1);

  // 5. vehicle_proposal.exception_approved -> admin
  await adapters.recordEvents(client, { type: 'vehicle_proposal.exception_approved', actor: MANAGER, proposal: { id: PROPOSAL_1 }, exception: { id: EXCEPTION_1 }, orderId: ORDER_1 });
  const vpExApp = inserted.at(-1);
  assert.equal(vpExApp.recipientId, ADMIN);
  assert.equal(vpExApp.title, 'Đã duyệt ngoại lệ phân bổ xe');
  assert.equal(vpExApp.targetType, 'order');
  assert.equal(vpExApp.targetId, ORDER_1);

  // 6. vehicle_proposal.exception_rejected -> admin with reason
  await adapters.recordEvents(client, { type: 'vehicle_proposal.exception_rejected', actor: MANAGER, proposal: { id: PROPOSAL_1 }, exception: { id: EXCEPTION_1 }, orderId: ORDER_1, reason: 'Khong hop ly' });
  const vpExRej = inserted.at(-1);
  assert.equal(vpExRej.recipientId, ADMIN);
  assert.equal(vpExRej.title, 'Từ chối ngoại lệ phân bổ xe');
  assert.equal(vpExRej.body, 'Khong hop ly');
  assert.equal(vpExRej.targetType, 'order');
  assert.equal(vpExRej.targetId, ORDER_1);

  // 7. vehicle_proposal.approved -> manager
  await adapters.recordEvents(client, { type: 'vehicle_proposal.approved', actor: ADMIN, proposal: { id: PROPOSAL_1 }, orderId: ORDER_1 });
  const vpApp = inserted.at(-1);
  assert.equal(vpApp.recipientId, MANAGER);
  assert.equal(vpApp.title, 'Đơn hàng chờ Giám đốc duyệt');
  assert.equal(vpApp.body, 'Admin đã phân bổ xe và duyệt đơn; chờ Giám đốc duyệt.');
  assert.equal(vpApp.targetType, 'order');
  assert.equal(vpApp.targetId, ORDER_1);
});

test('createApiRouter wires new queue and hold recovery endpoints cleanly end-to-end', async () => {
  const db = {
    async query(sql) {
      if (/COUNT\(\*\)::int AS total/i.test(sql) || /count\(\*\)::integer AS total/i.test(sql)) {
        return { rows: [{ total: 0 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) { return fn(db); },
  };
  const authStore = {
    async getSession() { return null; },
    async getRolesAndPermissions(userId) { return { roles: USER_ROLES.get(userId) || [], permissions: [] }; },
  };
  const config = loadConfig({
    DATABASE_URL: 'postgres://localhost:5432/test',
    CSRF_SECRET: 'c'.repeat(32),
    ALLOWED_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
  });
  const api = createApiRouter({
    db,
    authStore,
    config,
    overrides: { disableRealtime: true },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1', fakeAuth, api);
  app.use(errorHandler);

  // Mounted and RBAC-enforced through real src/api/index.js wiring
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': ACCOUNTANT })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-approval-queue', undefined, { 'x-user-id': SALE_1 })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-holds/active', undefined, { 'x-user-id': SALE_1 })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-holds/active', undefined, { 'x-user-id': ADMIN })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-deletion-requests', undefined, { 'x-user-id': SALE_1 })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/order-deletion-requests', undefined, { 'x-user-id': ADMIN })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/refunds', undefined, { 'x-user-id': SALE_1 })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/refunds', undefined, { 'x-user-id': ADMIN })).status, 403);
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-proposals', undefined, { 'x-user-id': ADMIN })).status, 200);
  assert.equal((await dispatch(app, 'GET', '/api/v1/vehicle-proposals', undefined, { 'x-user-id': SALE_1 })).status, 403);
});
