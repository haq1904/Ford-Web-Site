const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');

const v = require('../src/modules/reporting/validation');
const { createReportingStore } = require('../src/modules/reporting/store');
const { createReportingService } = require('../src/modules/reporting/service');
const { createReportingRouter } = require('../src/modules/reporting/router');
const { ApiError } = require('../src/shared/errors');

const SALE_A = '11111111-1111-4111-8111-111111111111';
const SALE_B = '22222222-2222-4222-8222-222222222222';
const MANAGER_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const CUST_ID = '55555555-5555-4555-8555-555555555555';

function makeFakeDb(handler) {
  const calls = [];
  return {
    calls,
    async query(sql, params = []) {
      calls.push({ sql, params });
      if (handler) return handler(sql, params, calls.length);
      return { rows: [], rowCount: 0 };
    },
  };
}

function makePolicies(overrides = {}) {
  return {
    dashboardCapabilities: async (actor) => {
      if (actor.role === 'sale') {
        return {
          stock: false,
          orders: 'sale',
          pendingPayments: 'sale',
          overdueRegistrations: 'sale',
          taskKinds: ['draft_handovers'],
        };
      }
      return {
        stock: true,
        orders: 'all',
        pendingPayments: 'all',
        overdueRegistrations: 'all',
        taskKinds: ['pending_allocations', 'pending_payments', 'pending_approvals'],
      };
    },
    searchScopes: async (actor) => {
      if (actor.role === 'sale') {
        return {
          order: { kind: 'sale', userId: actor.id },
          customer: { kind: 'sale', userId: actor.id },
          vehicle: false,
          model: 'all',
        };
      }
      return {
        order: 'all',
        customer: 'all',
        vehicle: 'all',
        model: 'all',
      };
    },
    salesReportScope: async (actor) => {
      if (actor.role === 'sale') return { kind: 'sale', userId: actor.id };
      if (actor.role === 'manager') return { kind: 'all' };
      return null;
    },
    personalSalesStatsScope: async (actor) => {
      if (actor.role === 'sale') return { kind: 'sale', userId: actor.id };
      return null;
    },
    canViewOperationsReport: async (actor) => actor.role === 'manager',
    ...overrides,
  };
}

function httpRequest(app, method, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _encoding, cb) {
        chunks.push(Buffer.from(chunk));
        cb();
      },
    });
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { ...headers };
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const rawBuffer = Buffer.concat(chunks);
      const separator = Buffer.from('\r\n\r\n');
      const idx = rawBuffer.indexOf(separator);
      const headerText = idx >= 0 ? rawBuffer.subarray(0, idx).toString('utf8') : '';
      const bodyBuffer = idx >= 0 ? rawBuffer.subarray(idx + 4) : Buffer.alloc(0);
      socket.destroy();
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        headerText,
        bodyBuffer,
        text: bodyBuffer.toString('utf8'),
      });
    });
    app(req, res);
    req.complete = true;
    req.push(null);
  });
}

test('validation rejects invalid dates, ranges, UUIDs, search queries, types, pagination, and reportType', () => {
  assert.deepEqual(v.validateDashboardQuery({ from: '2026-01-01', to: '2026-01-31' }), {
    from: '2026-01-01',
    to: '2026-01-31',
  });
  assert.throws(() => v.validateDashboardQuery({ from: '2026-02-30' }), (e) => e.status === 422);
  assert.throws(() => v.validateDashboardQuery({ from: '2025-02-29' }), (e) => e.status === 422);
  assert.throws(() => v.validateDashboardQuery({ from: '2026-02-02', to: '2026-02-01' }), (e) => e.status === 422);
  assert.throws(() => v.validateDashboardQuery({ extra: '1' }), (e) => e.status === 422);

  assert.equal(v.uuid(SALE_A, 'saleId'), SALE_A);
  assert.throws(() => v.uuid('not-a-uuid', 'saleId'), (e) => e.status === 422);

  assert.equal(v.searchQuery('  Ranger 100%  '), 'Ranger 100%');
  assert.throws(() => v.searchQuery('   '), (e) => e.status === 422);
  assert.throws(() => v.searchQuery('a'.repeat(101)), (e) => e.status === 422);
  assert.throws(() => v.searchQuery('abc\0def'), (e) => e.status === 422);
  assert.throws(() => v.searchQuery('đ'.repeat(300)), (e) => e.status === 422);

  assert.deepEqual(v.searchTypes(undefined), ['order', 'customer', 'vehicle', 'model']);
  assert.deepEqual(v.searchTypes('order, model, order'), ['order', 'model']);
  assert.throws(() => v.searchTypes('order,deal'), (e) => e.status === 422);
  assert.throws(() => v.searchTypes('order,'), (e) => e.status === 422);

  assert.deepEqual(v.validateSearchParams({ q: 'ORD' }), {
    q: 'ORD',
    types: ['order', 'customer', 'vehicle', 'model'],
    page: 1,
    pageSize: 20,
  });
  assert.throws(() => v.validateSearchParams({ q: 'ORD', page: '0' }), (e) => e.status === 422);
  assert.throws(() => v.validateSearchParams({ q: 'ORD', page: '10001' }), (e) => e.status === 422);
  assert.throws(() => v.validateSearchParams({ q: 'ORD', pageSize: '101' }), (e) => e.status === 422);

  assert.equal(v.reportType('sales'), 'sales');
  assert.equal(v.reportType('operations'), 'operations');
  assert.throws(() => v.reportType('finance'), (e) => e.status === 422);

  assert.equal(v.escapeLike('100%_test\\path'), '100\\%\\_test\\\\path');
});

test('store uses parameterized SQL, exact schema columns, escaping, and non-sensitive projections', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('AS delivered') && !sql.includes('AS delivered_count')) {
      return { rows: [{ delivered: 7 }] };
    }
    if (sql.includes('GROUP BY o.status')) {
      return { rows: [{ status: 'new', count: 3 }] };
    }
    if (sql.includes('FROM public.payment_requests pr')) {
      return { rows: [{ count: 2, total_amount: '250000000.00' }] };
    }
    if (sql.includes('FROM public.registration_cases rc')) {
      return { rows: [{ count: 1 }] };
    }
    if (sql.includes('FROM public.handovers h') && !sql.includes('FROM public.sales_orders o')) {
      return { rows: [{ id: ORDER_ID, order_code: 'ORD-001', status: 'draft' }] };
    }
    if (sql.includes('WITH results AS')) {
      return {
        rows: [
          {
            total: 2,
            type: 'order',
            id: ORDER_ID,
            label: 'ORD-100%',
            status: 'new',
            target_path: `/orders/${ORDER_ID}`,
          },
          {
            total: 2,
            type: 'customer',
            id: CUST_ID,
            label: 'Cong ty ABC',
            status: null,
            target_path: `/customers/${CUST_ID}`,
          },
        ],
      };
    }
    if (sql.includes('GROUP BY o.sale_id')) {
      return {
        rows: [
          {
            sale_id: SALE_A,
            sale_name: 'Phạm Hoàng Nam',
            order_count: 2,
            completed_vehicles: 2,
            sales_amount: '3200000000.00',
          },
        ],
      };
    }
    if (sql.includes('GROUP BY vm.id, vm.code, vm.name')) {
      return {
        rows: [
          {
            model_id: ORDER_ID,
            model_code: 'RANGER',
            model_name: 'Ford Ranger',
            delivered_count: 2,
            sales_amount: '3200000000.00',
          },
        ],
      };
    }
    if (sql.includes('GROUP BY vm.id, vm.name, vv.id')) {
      return {
        rows: [
          {
            model_id: ORDER_ID,
            model_name: 'Ford Ranger',
            variant_id: CUST_ID,
            variant_code: 'RANGER-WT',
            variant_name: 'Wildtrak 4x4',
            color_id: SALE_B,
            color_code: 'BLK',
            color_name: 'Đen Panther',
            delivered_count: 2,
            sales_amount: '3200000000.00',
          },
        ],
      };
    }
    if (sql.includes('AS missing_count')) {
      return { rows: [{ missing_count: 0 }] };
    }
    if (sql.includes('GROUP BY availability_status')) {
      return { rows: [{ status: 'delivered', count: 7 }] };
    }
    return { rows: [] };
  });

  const store = createReportingStore(db);

  const stock = await store.stockSummary(db);
  assert.equal(stock.delivered, 7);
  assert.match(stock.asOf, /^\d{4}-\d{2}-\d{2}T/);

  const orders = await store.ordersByStatus(db, {
    scope: { kind: 'sale', userId: SALE_A },
    from: '2026-01-01',
    to: '2026-01-31',
  });
  assert.deepEqual(orders, [{ status: 'new', count: 3 }]);
  assert.match(db.calls[1].sql, /o\.created_at::date >= \$2::date/);
  assert.deepEqual(db.calls[1].params, [SALE_A, '2026-01-01', '2026-01-31']);

  const payments = await store.pendingPayments(db, {
    scope: { kind: 'sale', userId: SALE_A },
  });
  assert.deepEqual(payments, { count: 2, totalAmount: '250000000.00' });

  const overdue = await store.overdueRegistrations(db, {
    scope: { kind: 'assigned', userId: SALE_A },
  });
  assert.deepEqual(overdue, { count: 1 });
  assert.match(db.calls[3].sql, /rc\.assigned_to = \$1::uuid/);

  const tasks = await store.myTasks(db, {
    actorId: SALE_A,
    taskKinds: ['draft_handovers'],
    limit: 15,
  });
  assert.deepEqual(tasks, [
    { type: 'draft_handovers', id: ORDER_ID, title: 'ORD-001', status: 'draft' },
  ]);
  assert.deepEqual(db.calls[4].params, [SALE_A, 15]);

  const searchRes = await store.search(db, {
    q: '100%_test\\x',
    allowedTypes: ['order', 'customer'],
    scopes: {
      order: { kind: 'sale', userId: SALE_A },
      customer: { kind: 'sale', userId: SALE_A },
    },
    page: 2,
    pageSize: 10,
  });
  assert.equal(searchRes.total, 2);
  assert.equal(searchRes.rows.length, 2);
  const searchCall = db.calls[5];
  assert.equal(searchCall.params[0], '%100\\%\\_test\\\\x%');
  assert.equal(searchCall.params[1], SALE_A);
  assert.equal(searchCall.params[2], SALE_A);
  assert.equal(searchCall.params[3], 10);
  assert.equal(searchCall.params[4], 10);
  assert.match(searchCall.sql, /ESCAPE '\\'/);
  assert.doesNotMatch(searchCall.sql, /identity_number|phone|email|tax_code/i);

  const report = await store.salesReport(db, {
    scope: { kind: 'sale', userId: SALE_A },
    from: '2026-01-01',
    to: '2026-01-31',
    saleId: SALE_B,
  });
  assert.deepEqual(report, {
    rows: [
      {
        saleId: SALE_A,
        saleName: 'Phạm Hoàng Nam',
        orderCount: 2,
        completedVehicles: 2,
        salesAmount: '3200000000.00',
      },
    ],
    byModel: [
      {
        modelId: ORDER_ID,
        modelCode: 'RANGER',
        modelName: 'Ford Ranger',
        deliveredCount: 2,
        salesAmount: '3200000000.00',
      },
    ],
    byVariant: [
      {
        modelId: ORDER_ID,
        modelName: 'Ford Ranger',
        variantId: CUST_ID,
        variantCode: 'RANGER-WT',
        variantName: 'Wildtrak 4x4',
        colorId: SALE_B,
        colorCode: 'BLK',
        colorName: 'Đen Panther',
        deliveredCount: 2,
        salesAmount: '3200000000.00',
      },
    ],
    summary: {
      deliveredVehicles: 2,
      deliveredSalesAmount: '3200000000.00',
      missingCompletedAtCount: 0,
    },
  });
  // Store enforces scope.userId when scope.kind === 'sale', delivered-only, and Asia/Ho_Chi_Minh bounds
  assert.equal(db.calls[6].params[0], SALE_A);
  assert.match(db.calls[6].sql, /o\.status = 'delivered'/);
  assert.match(db.calls[6].sql, /o\.completed_at IS NOT NULL/);
  assert.match(db.calls[6].sql, /Asia\/Ho_Chi_Minh/);
  const callsAfterReport = db.calls.length;

  const byStatus = await store.stockByStatus(db);
  assert.deepEqual(byStatus, [{ status: 'delivered', count: 7 }]);
  void callsAfterReport;

  // Verify index offsets shifted cleanly after adding extra queries inside salesReport
  assert.equal(db.calls[6].params[1], '2026-01-01');
  assert.equal(db.calls[6].params[2], '2026-01-31');
  const allTasksDb = makeFakeDb((sql) => {
    if (sql.includes('FROM public.allocation_requests')) {
      return { rows: [{ id: ORDER_ID, order_code: 'ORD-A', status: 'pending' }] };
    }
    if (sql.includes('FROM public.payment_requests pr')) {
      return { rows: [{ id: ORDER_ID, order_code: 'ORD-P', payment_type: 'deposit', status: 'pending' }] };
    }
    if (sql.includes('FROM public.approval_requests')) {
      return { rows: [{ id: ORDER_ID, request_type: 'discount', order_code: 'ORD-AP', status: 'pending' }] };
    }
    if (sql.includes('FROM public.registration_cases')) {
      return { rows: [{ id: ORDER_ID, order_code: 'ORD-R', status: 'in_progress' }] };
    }
    if (sql.includes('FROM public.handovers')) {
      return { rows: [{ id: ORDER_ID, order_code: 'ORD-H', status: 'draft' }] };
    }
    return { rows: [] };
  });
  const allTasksStore = createReportingStore(allTasksDb);
  const allTasks = await allTasksStore.myTasks(allTasksDb, {
    actorId: SALE_A,
    taskKinds: [
      'pending_allocations',
      'pending_payments',
      'pending_approvals',
      'assigned_registrations',
      'draft_handovers',
    ],
    limit: 5,
  });
  assert.equal(allTasks.length, 5);
  for (const call of allTasksDb.calls) {
    assert.match(call.sql, /LIMIT \$\d+/);
    assert.doesNotMatch(call.sql, /license_plate|identity_number|phone|pr\.amount|a\.reason/i);
  }

  // Verify search handles empty paged rows (page past end) while preserving total
  const beyondPageDb = makeFakeDb(() => ({
    rows: [{ total: 5, type: null, id: null, label: null, status: null, target_path: null }],
  }));
  const beyondPageStore = createReportingStore(beyondPageDb);
  const beyondPageRes = await beyondPageStore.search(beyondPageDb, {
    q: 'VIN01',
    allowedTypes: ['vehicle', 'model'],
    scopes: { vehicle: { kind: 'all' }, model: { kind: 'all' } },
    page: 10,
    pageSize: 20,
  });
  assert.deepEqual(beyondPageRes, { rows: [], total: 5 });
  assert.match(beyondPageDb.calls[0].sql, /FROM public\.vehicles v/);
  // Stock summary call checks
  assert.equal(db.calls.length >= 11, true);
});

test('service fails closed on missing dependencies or invalid policy capabilities', async () => {
  assert.throws(() => createReportingStore(null), TypeError);
  assert.throws(() => createReportingService({ db: makeFakeDb(), store: {}, policy: {} }), TypeError);
  assert.throws(() => createReportingRouter({ service: {}, authenticate: () => {} }), TypeError);

  const db = makeFakeDb();
  const store = createReportingStore(db);
  const brokenPolicy = makePolicies({
    dashboardCapabilities: async () => ({ stock: 'yes' }),
  });
  const service = createReportingService({ db, store, policy: brokenPolicy });
  await assert.rejects(
    service.dashboard({ id: SALE_A, role: 'sale' }, {}),
    (e) => e instanceof ApiError && e.status === 403 && e.code === 'FORBIDDEN'
  );
});

test('dashboard omits unauthorized sections and returns null for unverified stock buckets', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('AS delivered')) return { rows: [{ delivered: 12 }] };
    if (sql.includes('GROUP BY o.status')) return { rows: [{ status: 'confirmed', count: 5 }] };
    if (sql.includes('FROM public.payment_requests pr')) return { rows: [{ count: 1, total_amount: '50000000.00' }] };
    if (sql.includes('FROM public.registration_cases rc')) return { rows: [{ count: 0 }] };
    if (sql.includes('FROM public.handovers h')) return { rows: [{ id: ORDER_ID, order_code: 'ORD-9', status: 'draft' }] };
    return { rows: [] };
  });
  const store = createReportingStore(db);
  const service = createReportingService({ db, store, policy: makePolicies() });

  const saleDash = await service.dashboard({ id: SALE_A, role: 'sale' }, {});
  assert.equal('stock' in saleDash, false);
  assert.deepEqual(saleDash.ordersByStatus, [{ status: 'confirmed', count: 5 }]);
  assert.deepEqual(saleDash.pendingPayments, { count: 1, totalAmount: '50000000.00' });
  assert.deepEqual(saleDash.overdueRegistrations, { count: 0 });
  assert.equal(saleDash.myTasks.length, 1);

  const mgrDash = await service.dashboard({ id: MANAGER_ID, role: 'manager' }, {});
  assert.equal(mgrDash.stock.available, null);
  assert.equal(mgrDash.stock.incoming, null);
  assert.equal(mgrDash.stock.held, null);
  assert.equal(mgrDash.stock.delivered, 12);
  assert.match(mgrDash.stock.asOf, /^\d{4}-\d{2}-\d{2}T/);

  const customService = createReportingService({
    db,
    store,
    policy: makePolicies(),
    stockCalculator: async () => ({ available: 10, incoming: 4, held: 2, delivered: 12, asOf: '2026-01-01T00:00:00.000Z' }),
  });
  const customDash = await customService.dashboard({ id: MANAGER_ID, role: 'manager' }, {});
  assert.deepEqual(customDash.stock, {
    available: 10,
    incoming: 4,
    held: 2,
    delivered: 12,
    asOf: '2026-01-01T00:00:00.000Z',
  });
});

test('search intersects requested types with policy scopes and preserves privacy', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('WITH results AS')) {
      return {
        rows: [
          {
            total: 1,
            type: 'model',
            id: ORDER_ID,
            label: 'RANGER - Ford Ranger',
            status: 'active',
            target_path: `/vehicle-models/${ORDER_ID}`,
          },
        ],
      };
    }
    return { rows: [] };
  });
  const store = createReportingStore(db);
  const service = createReportingService({ db, store, policy: makePolicies() });

  // Sale requests only 'vehicle', which policy disables -> empty short-circuit without querying DB
  const emptyRes = await service.search({ id: SALE_A, role: 'sale' }, { q: 'VIN', types: 'vehicle' });
  assert.deepEqual(emptyRes, {
    data: [],
    meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
  });
  assert.equal(db.calls.length, 0);

  // Sale requests 'vehicle,model' -> intersects to ['model']
  const res = await service.search({ id: SALE_A, role: 'sale' }, { q: 'Ranger%_\\', types: 'vehicle,model' });
  assert.equal(res.meta.total, 1);
  assert.equal(res.data[0].type, 'model');
  assert.equal(db.calls.length, 1);
  assert.equal(db.calls[0].params[0], '%Ranger\\%\\_\\\\%');
  assert.doesNotMatch(db.calls[0].sql, /FROM public\.vehicles/i);
});

test('salesReport & operationsReport enforce role scopes and keep commissionAmount null unless configured', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('GROUP BY o.sale_id')) {
      return {
        rows: [
          {
            sale_id: SALE_A,
            order_count: 2,
            completed_vehicles: 1,
            sales_amount: '1500000000.00',
          },
        ],
      };
    }
    if (sql.includes('GROUP BY availability_status')) {
      return { rows: [{ status: 'delivered', count: 3 }] };
    }
    if (sql.includes('GROUP BY o.status')) return { rows: [] };
    if (sql.includes('FROM public.payment_requests pr')) return { rows: [{ count: 0, total_amount: '0.00' }] };
    if (sql.includes('FROM public.registration_cases rc')) return { rows: [{ count: 0 }] };
    return { rows: [] };
  });
  const store = createReportingStore(db);
  const service = createReportingService({ db, store, policy: makePolicies() });

  // Sale blocked from querying another Sale's report -> 403
  await assert.rejects(
    service.salesReport({ id: SALE_A, role: 'sale' }, { saleId: SALE_B }),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );

  // Sale allowed own report -> commissionAmount is null
  const ownReport = await service.salesReport({ id: SALE_A, role: 'sale' }, {});
  assert.equal(ownReport.rows.length, 1);
  assert.equal(ownReport.rows[0].saleId, SALE_A);
  assert.equal(ownReport.rows[0].salesAmount, '1500000000.00');
  assert.equal(ownReport.rows[0].commissionAmount, null);

  // Sale blocked from operations report -> 403
  await assert.rejects(
    service.operationsReport({ id: SALE_A, role: 'sale' }, {}),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );

  // Manager allowed operations report
  const ops = await service.operationsReport({ id: MANAGER_ID, role: 'manager' }, {});
  assert.deepEqual(ops.stockByStatus, [{ status: 'delivered', count: 3 }]);

  // Configured commission hook works
  const withCommission = createReportingService({
    db,
    store,
    policy: makePolicies(),
    computeCommission: async () => '15000000.00',
  });
  const commReport = await withCommission.salesReport({ id: MANAGER_ID, role: 'manager' }, {});
  assert.equal(commReport.rows[0].commissionAmount, '15000000.00');
});

test('exportReport enforces 404, 403 before 422 unconfigured, and returns XLSX when configured', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('GROUP BY o.sale_id')) {
      return {
        rows: [{ sale_id: SALE_A, order_count: 1, completed_vehicles: 1, sales_amount: '900000000.00' }],
      };
    }
    return { rows: [] };
  });
  const store = createReportingStore(db);
  const unconfigured = createReportingService({ db, store, policy: makePolicies() });

  await assert.rejects(
    unconfigured.exportReport({ id: MANAGER_ID, role: 'manager' }, 'unknown', {}),
    (e) => e.status === 404 && e.code === 'NOT_FOUND'
  );

  // Unauthorized sale gets 403 even when exportXlsx is unconfigured
  await assert.rejects(
    unconfigured.exportReport({ id: SALE_A, role: 'sale' }, 'operations', {}),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );

  // Only dealer-wide roles may export the sales report.
  await assert.rejects(
    unconfigured.exportReport({ id: SALE_A, role: 'sale' }, 'sales', {}),
    (e) => e.status === 403 && e.code === 'FORBIDDEN'
  );
  await assert.rejects(
    unconfigured.exportReport({ id: MANAGER_ID, role: 'manager' }, 'sales', {}),
    (e) => e.status === 422 && e.code === 'BUSINESS_RULE_UNCONFIGURED'
  );

  const payload = Buffer.from('PK\x03\x04fake-xlsx-content');
  const configured = createReportingService({
    db,
    store,
    policy: makePolicies(),
    exportXlsx: async ({ type }) => ({
      buffer: payload,
      filename: `${type}"\r\n-2026.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  });
  const exported = await configured.exportReport({ id: MANAGER_ID, role: 'manager' }, 'sales', {});
  assert.equal(Buffer.compare(exported.buffer, payload), 0);
  assert.equal(exported.filename, 'sales_-2026.xlsx');
});

test('HTTP router enforces authentication, Cache-Control: no-store, scopes, and binary export', async () => {
  const db = makeFakeDb((sql) => {
    if (sql.includes('AS delivered')) return { rows: [{ delivered: 4 }] };
    if (sql.includes('GROUP BY o.status')) return { rows: [{ status: 'new', count: 2 }] };
    if (sql.includes('FROM public.payment_requests pr')) return { rows: [{ count: 1, total_amount: '10000000.00' }] };
    if (sql.includes('FROM public.registration_cases rc')) return { rows: [{ count: 0 }] };
    if (sql.includes('GROUP BY o.sale_id')) {
      return {
        rows: [{ sale_id: SALE_A, order_count: 1, completed_vehicles: 0, sales_amount: '800000000.00' }],
      };
    }
    if (sql.includes('GROUP BY availability_status')) return { rows: [{ status: 'delivered', count: 4 }] };
    if (sql.includes('WITH results AS')) {
      return {
        rows: [
          {
            total: 1,
            type: 'order',
            id: ORDER_ID,
            label: 'ORD-001',
            status: 'new',
            target_path: `/orders/${ORDER_ID}`,
          },
        ],
      };
    }
    return { rows: [] };
  });

  const store = createReportingStore(db);
  const authenticate = (req, _res, next) => {
    const auth = req.headers.authorization;
    if (!auth) return next(new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.'));
    if (auth === 'sale') req.auth = { user: { id: SALE_A, role: 'sale' } };
    else if (auth === 'manager') req.auth = { user: { id: MANAGER_ID, role: 'manager' } };
    else return next(new ApiError(401, 'UNAUTHENTICATED', 'Token khong hop le.'));
    return next();
  };

  const buildApp = (exportXlsx = null) => {
    const service = createReportingService({
      db,
      store,
      policy: makePolicies(),
      exportXlsx,
    });
    const app = express();
    app.use('/api/v1', createReportingRouter({ service, authenticate }));
    app.use((err, _req, res, _next) => {
      res.status(err.status || 500).json({ error: { code: err.code || 'INTERNAL_ERROR', message: err.message } });
    });
    return app;
  };

  const appUnconfigured = buildApp();

  // 401 unauthenticated across all 5 routes
  for (const path of [
    '/api/v1/dashboard',
    '/api/v1/search?q=ORD',
    '/api/v1/reports/sales',
    '/api/v1/reports/operations',
    '/api/v1/reports/sales/export',
  ]) {
    const res = await httpRequest(appUnconfigured, 'GET', path);
    assert.equal(res.status, 401);
    assert.equal(res.headers['cache-control'], 'no-store');
  }

  // Dashboard
  const dashRes = await httpRequest(appUnconfigured, 'GET', '/api/v1/dashboard', { authorization: 'manager' });
  assert.equal(dashRes.status, 200);
  assert.equal(dashRes.headers['cache-control'], 'no-store');
  const dashBody = JSON.parse(dashRes.text);
  assert.equal(dashBody.data.stock.available, null);
  assert.equal(dashBody.data.stock.delivered, 4);

  // Search
  const searchRes = await httpRequest(appUnconfigured, 'GET', '/api/v1/search?q=ORD&types=order', {
    authorization: 'sale',
  });
  assert.equal(searchRes.status, 200);
  const searchBody = JSON.parse(searchRes.text);
  assert.equal(searchBody.data.length, 1);
  assert.equal(searchBody.meta.total, 1);

  // Sales report: Sale blocked from other Sale -> 403
  const forbiddenSales = await httpRequest(
    appUnconfigured,
    'GET',
    `/api/v1/reports/sales?saleId=${SALE_B}`,
    { authorization: 'sale' }
  );
  assert.equal(forbiddenSales.status, 403);

  // Operations report: Sale blocked -> 403, Manager allowed -> 200
  const forbiddenOps = await httpRequest(appUnconfigured, 'GET', '/api/v1/reports/operations', {
    authorization: 'sale',
  });
  assert.equal(forbiddenOps.status, 403);
  const okOps = await httpRequest(appUnconfigured, 'GET', '/api/v1/reports/operations', {
    authorization: 'manager',
  });
  assert.equal(okOps.status, 200);
  assert.deepEqual(JSON.parse(okOps.text).data.stockByStatus, [{ status: 'delivered', count: 4 }]);

  // Export unconfigured -> 422, unknown type -> 404
  const exportUnconfigured = await httpRequest(appUnconfigured, 'GET', '/api/v1/reports/sales/export', {
    authorization: 'manager',
  });
  assert.equal(exportUnconfigured.status, 422);
  assert.equal(JSON.parse(exportUnconfigured.text).error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const exportUnknown = await httpRequest(appUnconfigured, 'GET', '/api/v1/reports/other/export', {
    authorization: 'manager',
  });
  assert.equal(exportUnknown.status, 404);

  // Export configured -> 200 binary XLSX
  const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x01, 0x02]);
  const appConfigured = buildApp(async ({ type }) => ({
    buffer: xlsxBytes,
    filename: `${type}-report.xlsx`,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }));
  const exportOk = await httpRequest(appConfigured, 'GET', '/api/v1/reports/operations/export', {
    authorization: 'manager',
  });
  assert.equal(exportOk.status, 200);
  assert.equal(exportOk.headers['cache-control'], 'no-store');
  assert.equal(
    exportOk.headers['content-type'],
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(exportOk.headers['content-disposition'], 'attachment; filename="operations-report.xlsx"');
  assert.equal(Buffer.compare(exportOk.bodyBuffer, xlsxBytes), 0);
});
