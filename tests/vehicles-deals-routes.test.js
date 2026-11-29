const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');

const { ApiError } = require('../src/shared/errors');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');
const { createVehiclesRouter } = require('../src/modules/vehicles/router');
const { createDealService } = require('../src/modules/deals/service');
const { createDealRouter } = require('../src/modules/deals/router');
const { createFordOrderService } = require('../src/modules/ford-orders/service');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const SALE_ID = '22222222-2222-4222-8222-222222222222';
const MANAGER_ID = '33333333-3333-4333-8333-333333333333';
const REG_ID = '44444444-4444-4444-8444-444444444444';
const ITEM_ID = '55555555-5555-4555-8555-555555555555';

async function startServer(t, { vehicleOverrides = {}, dealOverrides = {} } = {}) {
  let currentRole = 'admin';
  const actorForRole = () => ({
    id:
      currentRole === 'admin'
        ? ADMIN_ID
        : currentRole === 'manager'
          ? MANAGER_ID
          : currentRole === 'registration'
            ? REG_ID
            : SALE_ID,
    role: currentRole,
  });

  const vehicleStore = {
    async get() { return null; },
    async list() { return { rows: [], total: 0 }; },
    async create() { return {}; },
    async update() { return {}; },
    async history() { return { rows: [], total: 0 }; },
    async stock() { return [{ model_id: ITEM_ID, variant_id: ITEM_ID, color_id: ITEM_ID }]; },
  };

  const vehiclePolicy = {
    canRead: async actor => actor.role !== 'sale',
    canListAll: async actor => ['admin', 'manager'].includes(actor.role),
    canCreate: async actor => actor.role === 'admin',
    canUpdate: async actor => actor.role === 'admin',
    allowTransition: async () => false,
    allowBatchQuantity: async () => false,
    canReadHistory: async actor => ['admin', 'manager'].includes(actor.role),
    canViewStock: async () => true,
    ...vehicleOverrides.policy,
  };

  const vehicleService = createVehicleService({
    store: vehicleOverrides.store || vehicleStore,
    policy: vehiclePolicy,
    exportImportTemplate: vehicleOverrides.exportImportTemplate,
    exportStockXlsx: vehicleOverrides.exportStockXlsx,
  });

  const dealService = createDealService({
    store: {
      async get() { return null; },
      async list() { return { rows: [], total: 0 }; },
      async duplicate() { return { count: 0, own: false }; },
      async create() { return {}; },
      async change() { return { kind: 'ok' }; },
      async history() { return { rows: [], total: 0 }; },
    },
    authorize: async (actorId, action) => {
      if (action === 'transfer') return actorId === MANAGER_ID ? 'all' : null;
      return 'own';
    },
    verifyCustomer: async () => true,
    ...dealOverrides,
  });

  const app = express();
  app.use(express.json());
  const authenticate = (req, _res, next) => {
    req.auth = { user: actorForRole() };
    next();
  };
  const verifyCsrf = (req, _res, next) => {
    if (req.get('x-csrf-token') !== 'ok') return next(new ApiError(403, 'CSRF_INVALID', 'Invalid CSRF'));
    return next();
  };
  const idempotency = (req, _res, next) => {
    if (!req.get('Idempotency-Key')) return next(new ApiError(422, 'VALIDATION_ERROR', 'Missing Idempotency-Key'));
    return next();
  };

  app.use('/api/v1', createVehiclesRouter({ service: vehicleService, authenticate, verifyCsrf }));
  app.use('/api/v1', createDealRouter({ service: dealService, authenticate, verifyCsrf, idempotency }));
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));

  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/api/v1`,
    setRole(role) {
      currentRole = role;
    },
    vehicleService,
  };
}

test('GET /vehicles/import-template matches static route before :id, enforces 403 for sale, and returns 422 BUSINESS_RULE_UNCONFIGURED for admin', async t => {
  const srv = await startServer(t);

  srv.setRole('sale');
  const saleRes = await fetch(`${srv.baseUrl}/vehicles/import-template`);
  assert.equal(saleRes.status, 403);
  const saleJson = await saleRes.json();
  assert.equal(saleJson.error.code, 'FORBIDDEN');

  srv.setRole('admin');
  const adminRes = await fetch(`${srv.baseUrl}/vehicles/import-template`);
  assert.equal(adminRes.status, 422);
  const adminJson = await adminRes.json();
  assert.equal(adminJson.error.code, 'BUSINESS_RULE_UNCONFIGURED');
  assert.notEqual(adminJson.error.code, 'VALIDATION_ERROR');
});

test('GET /vehicles/import-template streams XLSX when exportImportTemplate is configured', async t => {
  const srv = await startServer(t, {
    vehicleOverrides: {
      exportImportTemplate: async () => ({
        buffer: Buffer.from('TEMPLATE-XLSX'),
        filename: 'import-template.xlsx',
      }),
    },
  });

  srv.setRole('admin');
  const res = await fetch(`${srv.baseUrl}/vehicles/import-template`);
  assert.equal(res.status, 200);
  assert.equal(
    res.headers.get('content-type'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(res.headers.get('content-disposition'), 'attachment; filename="import-template.xlsx"');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.toString(), 'TEMPLATE-XLSX');
});

test('POST /vehicle-imports/preview and /vehicle-imports/:id/commit enforce CSRF, role 403, and fail-closed 422', async t => {
  const srv = await startServer(t);

  srv.setRole('sale');
  const salePreview = await fetch(`${srv.baseUrl}/vehicle-imports/preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'ok' },
    body: JSON.stringify({}),
  });
  assert.equal(salePreview.status, 403);

  const saleCommit = await fetch(`${srv.baseUrl}/vehicle-imports/not-a-uuid/commit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'ok' },
    body: JSON.stringify({}),
  });
  assert.equal(saleCommit.status, 403);

  srv.setRole('admin');
  const csrfFail = await fetch(`${srv.baseUrl}/vehicle-imports/preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(csrfFail.status, 403);

  const adminPreview = await fetch(`${srv.baseUrl}/vehicle-imports/preview`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'ok' },
    body: JSON.stringify({ rows: [] }),
  });
  assert.equal(adminPreview.status, 422);
  assert.equal((await adminPreview.json()).error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const badIdCommit = await fetch(`${srv.baseUrl}/vehicle-imports/bad-id/commit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'ok' },
    body: JSON.stringify({}),
  });
  assert.equal(badIdCommit.status, 422);
  assert.equal((await badIdCommit.json()).error.code, 'VALIDATION_ERROR');

  const adminCommit = await fetch(`${srv.baseUrl}/vehicle-imports/${ITEM_ID}/commit`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'ok',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({}),
  });
  assert.equal(adminCommit.status, 422);
  assert.equal((await adminCommit.json()).error.code, 'BUSINESS_RULE_UNCONFIGURED');
});

test('GET /stock/export validates filters, enforces policy, and fails closed 422 or exports XLSX when configured', async t => {
  const srv = await startServer(t, {
    vehicleOverrides: {
      policy: {
        canExportStock: async actor => actor.role !== 'registration',
      },
    },
  });

  srv.setRole('admin');
  const badFilter = await fetch(`${srv.baseUrl}/stock/export?unknown=1`);
  assert.equal(badFilter.status, 422);

  const badUuid = await fetch(`${srv.baseUrl}/stock/export?variantId=bad`);
  assert.equal(badUuid.status, 422);

  srv.setRole('registration');
  const regRes = await fetch(`${srv.baseUrl}/stock/export`);
  assert.equal(regRes.status, 403);

  srv.setRole('admin');
  const unconfigured = await fetch(`${srv.baseUrl}/stock/export?modelId=${ITEM_ID}`);
  assert.equal(unconfigured.status, 422);
  assert.equal((await unconfigured.json()).error.code, 'BUSINESS_RULE_UNCONFIGURED');

  const srvConfigured = await startServer(t, {
    vehicleOverrides: {
      exportStockXlsx: async ({ stock }) => ({
        buffer: Buffer.from(`STOCK:${stock.items.length}`),
        filename: 'stock-export.xlsx',
      }),
    },
  });
  srvConfigured.setRole('admin');
  const okRes = await fetch(`${srvConfigured.baseUrl}/stock/export`);
  assert.equal(okRes.status, 200);
  assert.equal(
    okRes.headers.get('content-type'),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  assert.equal(okRes.headers.get('content-disposition'), 'attachment; filename="stock-export.xlsx"');
  assert.equal(Buffer.from(await okRes.arrayBuffer()).toString(), 'STOCK:1');
});

test('POST /deals/:id/transfer enforces CSRF, idempotency, manager role 403/all, and fail-closed 422', async t => {
  const srv = await startServer(t);

  srv.setRole('sale');
  const saleRes = await fetch(`${srv.baseUrl}/deals/${ITEM_ID}/transfer`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'ok',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ assignedSaleId: ADMIN_ID }),
  });
  assert.equal(saleRes.status, 403);
  assert.equal((await saleRes.json()).error.code, 'FORBIDDEN');

  srv.setRole('manager');
  const managerRes = await fetch(`${srv.baseUrl}/deals/${ITEM_ID}/transfer`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'ok',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({ assignedSaleId: ADMIN_ID }),
  });
  assert.equal(managerRes.status, 422);
  assert.equal((await managerRes.json()).error.code, 'BUSINESS_RULE_UNCONFIGURED');
});

test('vehicles.create, fordOrders.create, and fordOrders.update return 403 before 422 for unauthorized role even with invalid body', async () => {
  const vehicleService = createVehicleService({
    store: {
      async get() { return null; },
      async list() { return { rows: [], total: 0 }; },
      async create() { throw new Error('must not create'); },
      async update() { return {}; },
      async history() { return { rows: [], total: 0 }; },
      async stock() { return []; },
    },
    policy: {
      canRead: async () => false,
      canListAll: async () => false,
      canCreate: async () => false,
      canUpdate: async () => false,
      allowTransition: async () => true,
      allowBatchQuantity: async () => true,
      canReadHistory: async () => false,
      canViewStock: async () => false,
    },
  });

  await assert.rejects(
    vehicleService.create({ id: SALE_ID }, 'vehicles', { invalidField: true }),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );

  const fordOrderService = createFordOrderService({
    db: { transaction: async fn => fn({}) },
    store: {
      async list() { return { rows: [], total: 0 }; },
      async get() {
        return {
          id: ITEM_ID,
          version: '1',
          created_at: '2026-11-28T00:00:00Z',
          updated_at: '2026-11-28T00:00:00Z',
          request_date: '2026-11-28',
          exported_at: null,
        };
      },
      async getItems() { return []; },
      async resolveVariantColor() { return null; },
      async create() { throw new Error('must not create'); },
      async update() { throw new Error('must not update'); },
      async markExported() { return {}; },
    },
    policy: {
      canList: async () => false,
      canRead: async () => false,
      canCreate: async () => false,
      canUpdate: async () => false,
      canExport: async () => false,
      canViewBankDetails: async () => false,
      canViewWsPrice: async () => false,
      allowEditAfterExport: async () => false,
    },
    executeIdempotent: async () => { throw new Error('must not execute idempotency'); },
    recordAudit: async () => {},
  });

  await assert.rejects(
    fordOrderService.create({ id: SALE_ID }, randomUUID(), { invalid: 'payload' }),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );

  const { buildEtag } = require('../src/modules/ford-orders/validation');
  const validEtag = buildEtag({ id: ITEM_ID, version: '1' }, { canViewBankDetails: false, canViewWsPrice: false });
  await assert.rejects(
    fordOrderService.update({ id: SALE_ID }, ITEM_ID, validEtag, { invalid: 'payload' }),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );
});

test('vehicles listScope supports assignedRegistration and vehicle store joins active allocations and registration_cases', async () => {
  const queries = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      return { rows: sql.includes('count(') ? [{ total: 0 }] : [] };
    },
    async transaction(fn) {
      return fn(db);
    },
  };
  const store = createVehicleStore(db, async () => {});
  const service = createVehicleService({
    store,
    policy: {
      canRead: async () => true,
      canListAll: async () => false,
      listScope: async actor =>
        actor.id === REG_ID ? { kind: 'assignedRegistration', userId: REG_ID } : null,
      canCreate: async () => false,
      canUpdate: async () => false,
      allowTransition: async () => false,
      allowBatchQuantity: async () => false,
      canReadHistory: async () => false,
      canViewStock: async () => false,
    },
  });

  await service.list({ id: REG_ID }, 'vehicles', {});
  assert.equal(queries.length, 2);
  assert.match(queries[0].sql, /vehicle_allocations/);
  assert.match(queries[0].sql, /registration_cases rc/);
  assert.match(queries[0].sql, /rc\.assigned_to = \$1/);
  assert.deepEqual(queries[0].params, [REG_ID]);

  await assert.rejects(
    service.list({ id: REG_ID }, 'batches', {}),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );
  await assert.rejects(
    service.list({ id: SALE_ID }, 'vehicles', {}),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );
});
