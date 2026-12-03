const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');

const { createOrderStore } = require('../src/modules/orders/store');
const { createOrderService } = require('../src/modules/orders/service');
const { createOrderRouter } = require('../src/modules/orders/router');
const { createPaymentStore } = require('../src/modules/payments/store');
const { createPaymentService } = require('../src/modules/payments/service');
const { createPaymentRouter } = require('../src/modules/payments/router');
const { ApiError } = require('../src/shared/errors');

function errorHandler(err, _req, res, _next) {
  const error = err instanceof ApiError
    ? err
    : new ApiError(500, 'INTERNAL_ERROR', err?.message || 'Internal error');
  res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details } });
}

const SALE_1 = '11111111-1111-4111-8111-111111111111';
const SALE_2 = '22222222-2222-4222-8222-222222222222';
const ACCOUNTANT = '33333333-3333-4333-8333-333333333333';
const MANAGER = '44444444-4444-4444-8444-444444444444';
const ADMIN = '55555555-5555-4555-8555-555555555555';
const REG_USER = '66666666-6666-4666-8666-666666666666';
const ORDER_1 = '77777777-7777-4777-8777-777777777777';
const PAY_REQ_1 = '88888888-8888-4888-8888-888888888888';
const PAY_REQ_2 = '99999999-9999-4999-8999-999999999999';
const PAY_REQ_3 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ADJ_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CUST_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const VAR_1 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const COL_1 = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const VEH_1 = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const DOC_1 = '12121212-1212-4121-8121-121212121212';
const REG_CASE_1 = '13131313-1313-4131-8131-131313131313';
const HANDOVER_1 = '14141414-1414-4141-8141-141414141414';
const LOAN_1 = '15151515-1515-4151-8151-151515151515';
const ALLOC_1 = '16161616-1616-4161-8161-161616161616';

function cents(decimalStr) {
  const [w, f = ''] = String(decimalStr).split('.');
  return BigInt(w) * 100n + BigInt(f.padEnd(2, '0'));
}

function formatCents(val) {
  const neg = val < 0n;
  const abs = neg ? -val : val;
  return `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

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

function createFixtureDb() {
  const state = {
    orders: [
      {
        id: ORDER_1,
        created_at: new Date('2026-11-28T10:00:00.000Z'),
        updated_at: new Date('2026-11-28T10:05:00.000Z'),
        order_code: 'SO-2026-0001',
        customer_id: CUST_1,
        deal_id: null,
        sale_id: SALE_1,
        purchase_type: 'bank_loan',
        variant_id: VAR_1,
        color_id: COL_1,
        sale_price: '9999999999.99',
        status: 'confirmed',
        estimated_delivery_date: new Date(2026, 11, 15), // local midnight as pg returns
        note: null,
        version: '1',
      },
    ],
    items: [
      {
        id: '17171717-1717-4171-8171-171717171717',
        created_at: new Date('2026-11-28T10:01:00.000Z'),
        updated_at: new Date('2026-11-28T10:01:00.000Z'),
        order_id: ORDER_1,
        item_type: 'accessory',
        description: 'Film cach nhiet',
        quantity: '1.00',
        unit_price: '123456.01',
        amount: '123456.01',
        note: null,
        version: '1',
      },
    ],
    paymentRequests: [
      {
        id: PAY_REQ_1,
        order_id: ORDER_1,
        payment_type: 'deposit',
        amount: '50000000.00',
        status: 'confirmed',
        requested_by: SALE_1,
      },
      {
        id: PAY_REQ_2,
        order_id: ORDER_1,
        payment_type: 'installment',
        amount: '100000000.00',
        status: 'pending',
        requested_by: SALE_1,
      },
      {
        id: PAY_REQ_3,
        order_id: ORDER_1,
        payment_type: 'installment',
        amount: '25000000.00',
        status: 'rejected',
        requested_by: SALE_1,
      },
    ],
    paymentConfirmations: [
      {
        id: '18181818-1818-4181-8181-181818181818',
        payment_request_id: PAY_REQ_1,
        decision: 'confirmed',
        confirmed_amount: '50000000.00',
      },
      {
        id: '19191919-1919-4191-8191-191919191919',
        payment_request_id: PAY_REQ_3,
        decision: 'rejected',
        confirmed_amount: '25000000.00',
      },
    ],
    paymentAdjustments: [],
    loans: [
      {
        id: LOAN_1,
        created_at: new Date('2026-11-28T11:00:00.000Z'),
        updated_at: new Date('2026-11-28T11:00:00.000Z'),
        order_id: ORDER_1,
        bank_name: 'Vietcombank',
        status: 'approved',
        approval_notice_file_id: null,
        approval_notice_date: new Date('2026-11-28T00:00:00.000Z'),
        expected_financed_amount: '700000000.00',
        note: 'Thong bao cho vay khong phai giai ngan',
      },
    ],
    allocations: [
      {
        id: ALLOC_1,
        created_at: new Date('2026-11-28T10:30:00.000Z'),
        updated_at: new Date('2026-11-28T10:30:00.000Z'),
        request_id: null,
        order_id: ORDER_1,
        vehicle_id: VEH_1,
        status: 'held',
        allocated_by: ADMIN,
        allocated_at: new Date('2026-11-28T10:30:00.000Z'),
        released_at: null,
        release_reason: null,
      },
    ],
    documents: [
      {
        id: DOC_1,
        created_at: new Date('2026-11-28T10:40:00.000Z'),
        updated_at: new Date('2026-11-28T10:40:00.000Z'),
        order_id: ORDER_1,
        document_type: 'contract',
        document_number: 'HD-001',
        status: 'draft',
        created_by: SALE_1,
      },
    ],
    registrations: [
      {
        id: REG_CASE_1,
        created_at: new Date('2026-11-28T12:00:00.000Z'),
        updated_at: new Date('2026-11-28T12:00:00.000Z'),
        order_id: ORDER_1,
        assigned_to: REG_USER,
        status: 'in_progress',
        estimated_completion_date: new Date('2026-12-20T00:00:00.000Z'),
        license_plate: '51K-999.99',
        result_file_id: null,
        note: null,
      },
    ],
    handovers: [
      {
        id: HANDOVER_1,
        created_at: new Date('2026-11-28T13:00:00.000Z'),
        updated_at: new Date('2026-11-28T13:00:00.000Z'),
        order_id: ORDER_1,
        vehicle_id: VEH_1,
        sale_id: SALE_1,
        status: 'not_prepared',
        handover_at: null,
        signed_document_id: null,
        note: null,
      },
    ],
  };

  const queries = [];
  const db = {
    queries,
    state,
    async query(sql, params = []) {
      queries.push({ sql, params });
      const orderId = params[0];
      const hasSaleScope = /o\.sale_id\s*=\s*\$(\d+)/i.exec(sql);
      const saleScopeUser = hasSaleScope ? params[Number(hasSaleScope[1]) - 1] : null;

      const matchingOrders = state.orders.filter(
        o => (!orderId || o.id === orderId) && (!saleScopeUser || o.sale_id === saleScopeUser)
      );

      if (/AS balance_without_adjustments/i.test(sql)) {
        const order = matchingOrders[0];
        if (!order) return { rows: [], rowCount: 0 };
        const itemsSum = state.items
          .filter(i => i.order_id === order.id)
          .reduce((acc, i) => acc + cents(i.amount), 0n);
        const vehicleCents = cents(order.sale_price);
        const totalDue = vehicleCents + itemsSum;
        const confirmedPaid = state.paymentConfirmations
          .filter(pc => {
            if (pc.decision !== 'confirmed') return false;
            const pr = state.paymentRequests.find(r => r.id === pc.payment_request_id);
            return pr && pr.order_id === order.id && pr.status === 'confirmed';
          })
          .reduce((acc, pc) => acc + cents(pc.confirmed_amount), 0n);
        const adjCount = state.paymentAdjustments.filter(pa => {
          const pr = state.paymentRequests.find(r => r.id === pa.payment_request_id);
          return pr && pr.order_id === order.id;
        }).length;
        return {
          rows: [
            {
              id: order.id,
              vehicle_amount: formatCents(vehicleCents),
              items_amount: formatCents(itemsSum),
              total_due: formatCents(totalDue),
              confirmed_paid: formatCents(confirmedPaid),
              balance_without_adjustments: formatCents(totalDue - confirmedPaid),
              adjustment_count: adjCount,
              as_of: new Date('2026-11-29T01:00:00.000Z'),
            },
          ],
          rowCount: 1,
        };
      }

      if (/FROM public\.sales_orders o WHERE o\.id=\$1/i.test(sql)) {
        return { rows: matchingOrders.slice(0, 1), rowCount: matchingOrders.length ? 1 : 0 };
      }
      if (/FROM public\.order_items i/i.test(sql)) {
        const rows = matchingOrders.length ? state.items.filter(i => i.order_id === orderId) : [];
        return { rows, rowCount: rows.length };
      }
      if (/FROM public\.vehicle_allocations va/i.test(sql)) {
        const rows = matchingOrders.length
          ? state.allocations.filter(a => a.order_id === orderId && a.released_at === null)
          : [];
        return { rows: rows.slice(0, 1), rowCount: rows.length ? 1 : 0 };
      }
      if (/FROM public\.bank_loans l/i.test(sql)) {
        const rows = matchingOrders.length ? state.loans.filter(l => l.order_id === orderId) : [];
        return { rows: rows.slice(0, 1), rowCount: rows.length ? 1 : 0 };
      }
      if (/FROM public\.documents d/i.test(sql)) {
        const rows = matchingOrders.length ? state.documents.filter(d => d.order_id === orderId) : [];
        return { rows, rowCount: rows.length };
      }
      if (/FROM public\.registration_cases rc/i.test(sql)) {
        const assignedMatch = /rc\.assigned_to\s*=\s*\$(\d+)/i.exec(sql);
        const assignedUser = assignedMatch ? params[Number(assignedMatch[1]) - 1] : null;
        const rows = matchingOrders.length
          ? state.registrations.filter(
              rc => rc.order_id === orderId && (!assignedUser || rc.assigned_to === assignedUser)
            )
          : [];
        return { rows: rows.slice(0, 1), rowCount: rows.length ? 1 : 0 };
      }
      if (/FROM public\.handovers h/i.test(sql)) {
        const rows = matchingOrders.length ? state.handovers.filter(h => h.order_id === orderId) : [];
        return { rows: rows.slice(0, 1), rowCount: rows.length ? 1 : 0 };
      }
      if (/FROM public\.payment_adjustments pa/i.test(sql)) {
        const [actor, reqIdFilter, ordIdFilter, statusFilter] = params;
        const ownScope = /o\.sale_id=\$1/i.test(sql);
        const filtered = state.paymentAdjustments.filter(pa => {
          const pr = state.paymentRequests.find(r => r.id === pa.payment_request_id);
          const ord = pr ? state.orders.find(o => o.id === pr.order_id) : null;
          if (!pr || !ord) return false;
          if (ownScope && ord.sale_id !== actor) return false;
          if (reqIdFilter && pa.payment_request_id !== reqIdFilter) return false;
          if (ordIdFilter && pr.order_id !== ordIdFilter) return false;
          if (statusFilter && pa.status !== statusFilter) return false;
          return true;
        });
        if (/SELECT count\(\*\)::int AS n/i.test(sql)) {
          return { rows: [{ n: filtered.length }], rowCount: 1 };
        }
        const limit = params[4];
        const offset = params[5];
        return { rows: filtered.slice(offset, offset + limit), rowCount: filtered.length };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) {
      return fn(db);
    },
  };

  return db;
}

function buildOrderApp(db, resolvePolicy, calculateAdjustments) {
  const store = createOrderStore(db);
  const service = createOrderService({
    store,
    db,
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async ({ run }) => run(db),
    calculateAdjustments,
  });
  const router = createOrderRouter({
    service,
    authenticate: (req, _res, next) => {
      req.auth = { user: { id: req.headers['x-user-id'] || SALE_1 } };
      next();
    },
    verifyCsrf: (_req, _res, next) => next(),
    resolvePolicy,
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1', router);
  app.use(errorHandler);
  return app;
}

function buildPaymentApp(db, authorizeImpl, adjustmentWorkflow) {
  const store = createPaymentStore(db);
  const service = createPaymentService({
    store,
    authorize: authorizeImpl,
    authorizeOrder: async () => true,
    verifyFile: async () => true,
    idempotency: { run: async (_ctx, fn) => fn(db) },
    recordAudit: async () => {},
    recordEvent: async () => {},
    canViewEvidence: async () => false,
    adjustmentWorkflow,
  });
  const router = createPaymentRouter({
    service,
    authenticate: (req, _res, next) => {
      req.auth = { user: { id: req.headers['x-user-id'] || SALE_1 } };
      next();
    },
    verifyCsrf: (req, res, next) => {
      if (!req.headers['x-csrf-token']) {
        return res.status(403).json({ error: { code: 'CSRF_INVALID', message: 'CSRF invalid' } });
      }
      next();
    },
  });
  const app = express();
  app.use(express.json());
  app.use('/api/v1', router);
  app.use(errorHandler);
  return app;
}

test('GET /orders/:id/payment-summary computes exact NUMERIC(18,2) strings, excludes pending/rejected and bank_loans.expected_financed_amount', async () => {
  const db = createFixtureDb();
  const app = buildOrderApp(db, async () => ({
    scope: { kind: 'sale', userId: SALE_1 },
    canViewPrice: true,
    canEditPrice: true,
  }));

  const res = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_1}/payment-summary`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    currency: 'VND',
    vehicleAmount: '9999999999.99',
    itemsAmount: '123456.01',
    totalDue: '10000123456.00',
    confirmedPaid: '50000000.00',
    pendingRequested: '0.00',
    remainingRequestable: '9950123456.00',
    approvedAdjustments: '0.00',
    balance: '9950123456.00',
    asOf: '2026-11-29T01:00:00.000Z',
  });

  // Verify SQL uses PostgreSQL NUMERIC(18,2) and confirmed-only filter
  const balanceQuery = db.queries.find(q => /balance_without_adjustments/i.test(q.sql));
  assert.ok(balanceQuery, 'Expected balance query to run in PostgreSQL');
  assert.match(balanceQuery.sql, /::numeric\(18,2\)::text/i);
  assert.match(balanceQuery.sql, /pr\.status = 'confirmed'/i);
  assert.match(balanceQuery.sql, /pc\.decision = 'confirmed'/i);
  assert.doesNotMatch(balanceQuery.sql, /expected_financed_amount/i);
});

test('payment-summary fails closed with 422 BUSINESS_RULE_UNCONFIGURED when adjustments exist and rule is unconfigured; summary returns paymentSummary: null', async () => {
  const db = createFixtureDb();
  db.state.paymentAdjustments.push({
    id: ADJ_1,
    created_at: new Date('2026-11-28T14:00:00.000Z'),
    updated_at: new Date('2026-11-28T14:00:00.000Z'),
    payment_request_id: PAY_REQ_1,
    order_id: ORDER_1,
    amount: '1000000.00',
    adjustment_type: 'refund',
    reason: 'Khach doi mau xe',
    approved_by: null,
    accountant_id: null,
    status: 'pending',
  });

  const app = buildOrderApp(db, async () => ({
    scope: { kind: 'all' },
    canViewPrice: true,
    canEditPrice: false,
  }));

  const paySummaryRes = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_1}/payment-summary`);
  assert.equal(paySummaryRes.status, 422);
  assert.equal(paySummaryRes.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const summaryRes = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_1}/summary`);
  assert.equal(summaryRes.status, 200);
  assert.equal(summaryRes.body.data.paymentSummary, null);
  assert.equal(summaryRes.body.data.order.estimatedDeliveryDate, '2026-12-15');
  assert.equal(summaryRes.body.data.order.createdAt, '2026-11-28T10:00:00.000Z');
  assert.equal(summaryRes.body.data.loan.expectedFinancedAmount, '700000000.00');
  assert.equal(summaryRes.body.data.loan.approvalNoticeDate, '2026-11-28');
  assert.equal(summaryRes.body.data.allocation.id, ALLOC_1);
  assert.equal(summaryRes.body.data.documents.length, 1);
  assert.equal(summaryRes.body.data.registration.id, REG_CASE_1);
  assert.equal(summaryRes.body.data.handover.id, HANDOVER_1);
});

test('role and scope checks on payment-summary and summary (canViewPrice: false, sale scope, registration assignedTo scope)', async () => {
  const db = createFixtureDb();

  // 1. Role with canViewPrice: false (e.g. registration) -> 403 on /payment-summary
  const regApp = buildOrderApp(db, async (req, action) => {
    const userId = req.headers['x-user-id'];
    if (action === 'summary') {
      return {
        scope: { kind: 'all' },
        canViewPrice: false,
        canEditPrice: false,
        sections: {
          items: false,
          allocation: true,
          paymentSummary: false,
          loan: false,
          documents: false,
          registration: { assignedTo: userId },
          handover: false,
        },
      };
    }
    return { scope: { kind: 'all' }, canViewPrice: false, canEditPrice: false };
  });

  const denied = await dispatch(regApp, 'GET', `/api/v1/orders/${ORDER_1}/payment-summary`, undefined, { 'x-user-id': REG_USER });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.error.code, 'FORBIDDEN');

  // Assigned registration user sees allocation + own registration, but NO financial fields
  const regAssigned = await dispatch(regApp, 'GET', `/api/v1/orders/${ORDER_1}/summary`, undefined, { 'x-user-id': REG_USER });
  assert.equal(regAssigned.status, 200);
  assert.equal(Object.hasOwn(regAssigned.body.data.order, 'salePrice'), false);
  assert.equal(Object.hasOwn(regAssigned.body.data, 'paymentSummary'), false);
  assert.equal(Object.hasOwn(regAssigned.body.data, 'loan'), false);
  assert.equal(Object.hasOwn(regAssigned.body.data, 'items'), false);
  assert.equal(regAssigned.body.data.allocation.id, ALLOC_1);
  assert.equal(regAssigned.body.data.registration.id, REG_CASE_1);

  // Different registration user does NOT see unassigned registration case
  const regOther = await dispatch(regApp, 'GET', `/api/v1/orders/${ORDER_1}/summary`, undefined, { 'x-user-id': ADMIN });
  assert.equal(regOther.status, 200);
  assert.equal(regOther.body.data.registration, null);

  // 2. Other Sale cannot access Sale 1's order summary/payment-summary -> 404
  const otherSaleApp = buildOrderApp(db, async () => ({
    scope: { kind: 'sale', userId: SALE_2 },
    canViewPrice: true,
    canEditPrice: true,
  }));
  const otherPaySummary = await dispatch(otherSaleApp, 'GET', `/api/v1/orders/${ORDER_1}/payment-summary`);
  assert.equal(otherPaySummary.status, 404);
  const otherSummary = await dispatch(otherSaleApp, 'GET', `/api/v1/orders/${ORDER_1}/summary`);
  assert.equal(otherSummary.status, 404);
});

test('payment-adjustments endpoints enforce role separation, pagination/filter validation, CSRF, and 422 fail-closed rules', async () => {
  const db = createFixtureDb();
  db.state.paymentAdjustments.push({
    id: ADJ_1,
    created_at: new Date('2026-11-28T14:00:00.000Z'),
    updated_at: new Date('2026-11-28T14:00:00.000Z'),
    payment_request_id: PAY_REQ_1,
    order_id: ORDER_1,
    amount: '1000000.00',
    adjustment_type: 'refund',
    reason: 'Khach doi mau xe',
    approved_by: null,
    accountant_id: null,
    status: 'pending',
  });

  const authorize = async (actor, action) => {
    if (actor === ACCOUNTANT && ['read', 'confirm', 'reject', 'adjust.settle'].includes(action)) return 'all';
    if (actor === MANAGER && ['read', 'adjust.decide'].includes(action)) return 'all';
    if (actor === SALE_1 && ['read', 'create', 'adjust.create'].includes(action)) return 'own';
    if (actor === SALE_2 && ['read', 'create', 'adjust.create'].includes(action)) return 'own';
    return null;
  };
  const app = buildPaymentApp(db, authorize);

  // Admin & Registration denied (403) on GET /payment-adjustments
  for (const deniedActor of [ADMIN, REG_USER]) {
    const res = await dispatch(app, 'GET', '/api/v1/payment-adjustments', undefined, { 'x-user-id': deniedActor });
    assert.equal(res.status, 403);
    assert.equal(res.body.error.code, 'FORBIDDEN');
  }

  // Sale 2 gets own scope (0 items), Sale 1 gets 1 item, Accountant & Manager get all (1 item)
  const sale2List = await dispatch(app, 'GET', '/api/v1/payment-adjustments', undefined, { 'x-user-id': SALE_2 });
  assert.equal(sale2List.status, 200);
  assert.equal(sale2List.body.data.length, 0);

  const sale1List = await dispatch(app, 'GET', `/api/v1/payment-adjustments?orderId=${ORDER_1}&status=pending`, undefined, { 'x-user-id': SALE_1 });
  assert.equal(sale1List.status, 200);
  assert.equal(sale1List.body.data.length, 1);
  assert.equal(sale1List.body.data[0].amount, '1000000.00');
  assert.equal(sale1List.body.data[0].createdAt, '2026-11-28T14:00:00.000Z');

  // Invalid UUID query filter -> 422
  const badFilter = await dispatch(app, 'GET', '/api/v1/payment-adjustments?orderId=not-a-uuid', undefined, { 'x-user-id': ACCOUNTANT });
  assert.equal(badFilter.status, 422);

  // CSRF enforced on mutations
  const noCsrf = await dispatch(app, 'POST', `/api/v1/payment-requests/${PAY_REQ_1}/adjustments`, {}, { 'x-user-id': SALE_1 });
  assert.equal(noCsrf.status, 403);
  assert.equal(noCsrf.body.error.code, 'CSRF_INVALID');

  // Role separation on adjustment mutations: unauthorized actor -> 403 FORBIDDEN
  const acctCreate = await dispatch(app, 'POST', `/api/v1/payment-requests/${PAY_REQ_1}/adjustments`, {}, { 'x-user-id': ACCOUNTANT, 'x-csrf-token': 'ok' });
  assert.equal(acctCreate.status, 403);
  const saleApprove = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/approve`, {}, { 'x-user-id': SALE_1, 'x-csrf-token': 'ok' });
  assert.equal(saleApprove.status, 403);
  const saleSettle = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/settle`, {}, { 'x-user-id': SALE_1, 'x-csrf-token': 'ok' });
  assert.equal(saleSettle.status, 403);
  const mgrSettle = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/settle`, {}, { 'x-user-id': MANAGER, 'x-csrf-token': 'ok' });
  assert.equal(mgrSettle.status, 403);

  // Authorized role + bad UUID -> 422 VALIDATION_ERROR
  const badId = await dispatch(app, 'POST', '/api/v1/payment-adjustments/bad-id/approve', {}, { 'x-user-id': MANAGER, 'x-csrf-token': 'ok' });
  assert.equal(badId.status, 422);
  assert.equal(badId.body.error.code, 'VALIDATION_ERROR');

  // Authorized mutations remain disabled until the refund workflow is explicitly enabled.
  const createUnconf = await dispatch(app, 'POST', `/api/v1/payment-requests/${PAY_REQ_1}/adjustments`, {}, { 'x-user-id': SALE_1, 'x-csrf-token': 'ok' });
  assert.equal(createUnconf.status, 422);
  assert.equal(createUnconf.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const approveUnconf = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/approve`, {}, { 'x-user-id': MANAGER, 'x-csrf-token': 'ok' });
  assert.equal(approveUnconf.status, 422);
  assert.equal(approveUnconf.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const rejectUnconf = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/reject`, {}, { 'x-user-id': MANAGER, 'x-csrf-token': 'ok' });
  assert.equal(rejectUnconf.status, 422);
  assert.equal(rejectUnconf.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const settleUnconf = await dispatch(app, 'POST', `/api/v1/payment-adjustments/${ADJ_1}/settle`, {}, { 'x-user-id': ACCOUNTANT, 'x-csrf-token': 'ok' });
  assert.equal(settleUnconf.status, 422);
  assert.equal(settleUnconf.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');
});

test('payments service normalizes Date objects in payment dto and confirmation', async () => {
  const row = {
    id: PAY_REQ_1,
    created_at: new Date('2026-11-28T08:00:00.000Z'),
    updated_at: new Date('2026-11-28T09:00:00.000Z'),
    order_id: ORDER_1,
    payment_type: 'deposit',
    amount: '50000000.00',
    payment_date: new Date(2026, 10, 28), // local midnight as pg returns
    method: 'transfer',
    evidence_file_id: null,
    requested_by: SALE_1,
    status: 'confirmed',
    note: null,
    version: '1',
  };
  const conf = {
    id: '20202020-2020-4202-8202-202020202020',
    created_at: new Date('2026-11-28T09:05:00.000Z'),
    payment_request_id: PAY_REQ_1,
    decision: 'confirmed',
    confirmed_amount: '50000000.00',
    actor_id: ACCOUNTANT,
    reason: null,
    evidence_note: null,
    decided_at: new Date('2026-11-28T09:05:00.000Z'),
  };
  const service = createPaymentService({
    store: {
      async get() { return row; },
      async confirmations() { return { rows: [conf], total: 1 }; },
    },
    authorize: async () => 'all',
    authorizeOrder: async () => true,
    verifyFile: async () => true,
    idempotency: { run: async () => {} },
    recordAudit: async () => {},
    recordEvent: async () => {},
    canViewEvidence: async () => false,
  });

  const got = await service.get(ACCOUNTANT, PAY_REQ_1);
  assert.equal(got.data.createdAt, '2026-11-28T08:00:00.000Z');
  assert.equal(got.data.updatedAt, '2026-11-28T09:00:00.000Z');
  assert.equal(got.data.paymentDate, '2026-11-28');

  const list = await service.confirmations(ACCOUNTANT, PAY_REQ_1, {});
  assert.equal(list.data[0].createdAt, '2026-11-28T09:05:00.000Z');
  assert.equal(list.data[0].decidedAt, '2026-11-28T09:05:00.000Z');
});

test('default summary sections without p.sections fail closed for canViewPrice: false and validate UUIDs', async () => {
  const db = createFixtureDb();
  const app = buildOrderApp(db, async (req) => ({
    scope: { kind: 'all' },
    canViewPrice: req.headers['x-view-price'] === 'true',
    canEditPrice: false,
  }));

  const badSummary = await dispatch(app, 'GET', '/api/v1/orders/not-a-uuid/summary', undefined, { 'x-view-price': 'true' });
  assert.equal(badSummary.status, 422);
  const badPay = await dispatch(app, 'GET', '/api/v1/orders/not-a-uuid/payment-summary', undefined, { 'x-view-price': 'true' });
  assert.equal(badPay.status, 422);

  const hidden = await dispatch(app, 'GET', `/api/v1/orders/${ORDER_1}/summary`, undefined, { 'x-view-price': 'false' });
  assert.equal(hidden.status, 200);
  assert.equal(Object.hasOwn(hidden.body.data.order, 'salePrice'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'items'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'paymentSummary'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'loan'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'documents'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'registration'), false);
  assert.equal(Object.hasOwn(hidden.body.data, 'handover'), false);
  assert.equal(hidden.body.data.allocation.id, ALLOC_1);
});
