'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const { createVehicleStore } = require('../src/modules/vehicles/store');
const { createCustomerService } = require('../src/modules/customers/service');
const { createPolicies } = require('../src/api/policies');
const { createCatalogStore } = require('../src/modules/vehicle-catalog/store');
const { createCatalogService } = require('../src/modules/vehicle-catalog/service');
const { createRetailPricingService } = require('../src/modules/vehicle-catalog/retail-pricing');
const { createFordOrderStore } = require('../src/modules/ford-orders/store');
const { createProposalService } = require('../src/modules/vehicle-proposals/service');
const { createPaymentService } = require('../src/modules/payments/service');
const { createHoldService } = require('../src/modules/order-workflow/hold-service');
const { createOrderApprovalWorkflow } = require('../src/modules/order-workflow/approval-service');
const { createOrderDeletionService } = require('../src/modules/order-deletions/service');
const { createOrderService } = require('../src/modules/orders/service');

const u1 = '11111111-1111-4111-8111-111111111111';
const u2 = '22222222-2222-4222-8222-222222222222';
const v1 = '33333333-3333-4333-8333-333333333333';
const c1 = '44444444-4444-4444-8444-444444444444';
const o1 = '55555555-5555-4555-8555-555555555555';
const k1 = '66666666-6666-4666-8666-666666666666';

test('Workstream A: manual vehicle create auto-generates PMF-* internalCode when omitted', async () => {
  const inserted = [];
  const fakeClient = {
    async query(sql, args) {
      if (sql.includes('FROM public.variant_colors')) return { rowCount: 1, rows: [{ '?column?': 1 }] };
      if (sql.startsWith('INSERT INTO public.vehicles')) {
        inserted.push(args);
        return {
          rows: [{
            id: randomUUID(),
            variant_id: args[0],
            color_id: args[1],
            vin: args[2],
            source_status: args[3],
            availability_status: args[4],
            internal_code: args[5],
          }],
        };
      }
      return { rows: [], rowCount: 1 };
    },
  };
  const store = createVehicleStore({ query: async () => ({ rows: [] }), transaction: async fn => fn(fakeClient) }, async () => {});
  const created = await store.createWithClient(fakeClient, 'vehicles', {
    variantId: v1,
    colorId: c1,
    vin: 'VNPMFAUTO00000001',
    sourceStatus: 'Sẵn',
    availabilityStatus: 'available',
    internalCode: '',
  }, { id: u1 });
  assert.match(created.internal_code, /^PMF-[A-Z0-9]{20}$/);
});

test('Workstream B: Customer care status RBAC restricts writes to owning Sale and validates note on other', async () => {
  const cust = {
    id: randomUUID(),
    customer_type: 'individual',
    legal_name: 'Khach B',
    phone: '0901234567',
    created_by: u1,
    care_status: null,
    care_status_note: null,
    version: 1,
    created_at: new Date(),
    updated_at: new Date(),
  };
  const service = createCustomerService({
    store: {
      async list() { return { rows: [cust], total: 1 }; },
      async get() { return cust; },
      async duplicate() { return { hasPossibleDuplicate: false, matchTypes: [], canOpenCustomer: false }; },
      async create() { return cust; },
      async update(_scope, _id, _v, patch) {
        return { ...cust, ...('careStatus' in patch ? { care_status: patch.careStatus } : {}), ...('careStatusNote' in patch ? { care_status_note: patch.careStatusNote } : {}), version: 2 };
      },
    },
  });

  const makeAuth = (...roles) => ({ getRolesAndPermissions: async () => ({ roles, permissions: [] }) });
  const reqAs = id => ({ auth: { user: { id } } });
  const salePolicy = await createPolicies({ db: {}, authStore: makeAuth('sale') }).customers.resolvePolicy(reqAs(u1), 'update', cust);
  const adminPolicy = await createPolicies({ db: {}, authStore: makeAuth('admin') }).customers.resolvePolicy(reqAs(u2), 'update', cust);
  const otherSalePolicy = await createPolicies({ db: {}, authStore: makeAuth('sale') }).customers.resolvePolicy(reqAs(u2), 'update', cust);

  assert.equal(salePolicy.canWriteCareStatus, true);
  assert.equal(salePolicy.careStatusOwnerId, u1);
  assert.equal(adminPolicy.canWriteCareStatus, false);
  assert.equal(otherSalePolicy.canWriteCareStatus, true);
  assert.equal(otherSalePolicy.careStatusOwnerId, u2);

  const initial = await service.get(salePolicy, cust.id);
  const etag1 = initial.etag;
  await assert.rejects(service.update(adminPolicy, cust.id, { careStatus: 'following' }, etag1), { status: 403 });
  await assert.rejects(service.update(otherSalePolicy, cust.id, { careStatus: 'following' }, etag1), { status: 403 });
  await assert.rejects(service.update(salePolicy, cust.id, { careStatus: 'other', careStatusNote: '   ' }, etag1), { status: 422 });
  const savedOther = await service.update(salePolicy, cust.id, { careStatus: 'other', careStatusNote: 'Hen lai thang sau' }, etag1);
  assert.equal(savedOther.data.careStatus, 'other');
  assert.equal(savedOther.data.careStatusNote, 'Hen lai thang sau');

  const clearedNote = await service.update(salePolicy, cust.id, { careStatus: 'quoting', careStatusNote: 'Ignored' }, savedOther.etag);
  assert.equal(clearedNote.data.careStatus, 'quoting');
  assert.equal(clearedNote.data.careStatusNote, null);
});

test('Workstream C: procurement_only hidden from Sale, ford-orders accepts procurement_only & rejects discontinued, retail-pricing approves discontinued', async () => {
  const seenSql = [];
  const catalogStore = createCatalogStore({
    async query(sql) {
      seenSql.push(sql);
      if (sql.includes('COUNT(*)::int AS total')) return { rows: [{ total: 0 }] };
      return { rows: [] };
    },
    async transaction(fn) { return fn({ query: async () => ({ rows: [] }) }); },
  });
  const catalogSvc = createCatalogService({ store: catalogStore });
  await catalogSvc.list('vehicle-variants', {}, false, { excludeProcurementOnly: true });
  assert.ok(seenSql.some(s => s.includes("catalog_status <> 'procurement_only'")));

  let fordSql = '';
  const fordStore = createFordOrderStore({ async query() { return { rows: [] }; } });
  await fordStore.resolveVariantColor({ async query(sql) { fordSql = sql; return { rows: [] }; } }, v1, c1);
  assert.match(fordSql, /catalog_status IN \('active', 'procurement_only'\)/);

  const pairId = '77777777-7777-4777-8777-777777777777';
  const clientWithProc = {
    async query(sql) {
      if (sql.includes('FROM public.variant_colors')) {
        return { rows: [{ id: pairId, variant_id: v1, color_id: c1, ws_price: '100.00', retail_markup_percent: '10.00', suggested_retail_price: '110.00', approved_retail_price: null, version: 1, catalog_status: 'procurement_only', is_active: false }] };
      }
      return { rows: [] };
    },
    async transaction(fn) { return fn(this); },
  };
  const pricingSvc = createRetailPricingService({ db: clientWithProc, recordAudit: async () => {}, onInventoryChanged: async () => {} });
  await assert.rejects(pricingSvc.approve({ id: u1 }, pairId, { approvedPrice: '120.00' }, `"${pairId}:1:wholesale"`), { status: 409 });

  const makeAuth = (...roles) => ({ getRolesAndPermissions: async () => ({ roles, permissions: [] }) });
  const orderPolicyDb = {
    async query(sql, args) {
      if (sql.includes('FROM public.customers')) return { rowCount: 1, rows: [{ id: 'c', created_by: u1 }] };
      return { rowCount: args[2]?.includes('discontinued') ? 1 : 0, rows: [] };
    },
  };
  const { orders } = createPolicies({ db: orderPolicyDb, authStore: makeAuth('sale') });
  await assert.rejects(
    orders.assertDependencies(orderPolicyDb, { actor: u1, customerId: randomUUID(), dealId: null, variantId: v1, colorId: c1, allowDiscontinued: false }),
    { status: 422 }
  );
  await orders.assertDependencies(orderPolicyDb, { actor: u1, customerId: randomUUID(), dealId: null, variantId: v1, colorId: c1, allowDiscontinued: true });
});

test('Workstream D: reconciliation triggers on payment confirmation, hold cancel/expire, approval/reject, deletion; summary exposes waitingQueue & activeProposal cleanly', async () => {
  let paymentHookCalls = 0;
  const paymentSvc = createPaymentService({
    store: {
      async lockPaymentForFinancialWrite() { return { id: k1, order_id: o1, version: 1, status: 'pending', payment_type: 'deposit', amount: '100.00' }; },
      async hasExpiredOpenHold() { return false; },
      async hasOtherConfirmedDeposit() { return false; },
      async getOrderPaymentBalance() { return { total_due: '1000.00', confirmed_paid: '0.00' }; },
      async decide() { return { request: { id: k1, order_id: o1, version: 2, status: 'confirmed', payment_type: 'deposit', amount: '100.00' }, confirmation: { id: randomUUID() } }; },
    },
    authorize: async () => 'all',
    authorizeOrder: async () => true,
    verifyFile: async () => true,
    idempotency: { run: async (_ctx, fn) => fn({}) },
    recordAudit: async () => {},
    recordEvent: async () => {},
    canViewEvidence: async () => false,
    onPaymentConfirmed: async (_tx, ctx) => { paymentHookCalls += ctx.orderId === o1 ? 1 : 0; },
  });
  await paymentSvc.decide(u1, k1, 'confirm', { confirmedAmount: '100.00' }, `"${k1}:1"`, randomUUID());
  assert.equal(paymentHookCalls, 1);

  let releaseCalls = 0;
  const vehId = randomUUID();
  const holdSvc = createHoldService({
    db: { transaction: async fn => fn({}) },
    store: {
      async readOwned() { return { id: k1, sale_id: u1 }; },
      async reference() { return { id: k1, vehicle_id: vehId, order_id: null, variant_id: v1, color_id: c1 }; },
      async lockVehicle() { return { id: vehId }; },
      async lockHold() { return { id: k1, vehicle_id: vehId, sale_id: u1, order_id: null, ended_at: null, expired: false }; },
      async endCancelled() { return { id: k1, vehicle_id: vehId, ended_at: new Date(), end_reason: 'cancelled' }; },
    },
    authorize: async () => true,
    executeIdempotent: async ({ run }) => run({ query: async () => ({ rows: [] }) }),
    recordEvent: async () => {},
    onVehicleReleased: async () => { releaseCalls++; },
  });
  await holdSvc.cancel(u1, randomUUID(), k1);
  assert.equal(releaseCalls, 1);

  let workflowCalls = 0;
  const wfSvc = createOrderApprovalWorkflow({
    store: {
      async getOrder() { return { id: o1, sale_id: u1, variant_id: v1, color_id: c1, submitted_at: new Date(), status: 'submitted' }; },
      async order() { return { id: o1, sale_id: u1, variant_id: v1, color_id: c1, submitted_at: new Date(), status: 'submitted' }; },
      async steps() { return [{ step_no: 1, status: 'pending' }, { step_no: 2, status: 'pending' }, { step_no: 3, status: 'pending' }]; },
      async decideStep() { return { step_no: 1, status: 'approved' }; },
      async touchOrder() { return { id: o1, variant_id: v1, color_id: c1, status: 'submitted' }; },
    },
    authorizeAction: async () => true,
    authorizeOrder: async () => true,
    assertOrderVersion: async () => {},
    executeIdempotent: async ({ run }) => run({ query: async () => ({ rows: [] }) }),
    beforeSubmit: async () => true,
    beforeApprove: async () => true,
    beforeReject: async () => true,
    recordEvent: async () => {},
    onAfterDecision: async () => { workflowCalls++; },
  });
  await wfSvc.decide(u1, randomUUID(), o1, 1, 'approve', `"${o1}:1"`, {});
  assert.equal(workflowCalls, 1);

  let deletionCalls = 0;
  const delSvc = createOrderDeletionService({
    store: {
      async get() { return { id: k1, order_id: o1, status: 'pending', version: 1, reason: 'Huy' }; },
      async order() { return { id: o1, sale_id: u1, variant_id: v1, color_id: c1, status: 'submitted' }; },
      async softDelete() { return true; },
      async decide() { return { id: k1, order_id: o1, status: 'approved', version: 2 }; },
    },
    authorize: async () => true,
    assertOrderVersion: async () => {},
    releaseClaims: async () => true,
    executeIdempotent: async ({ run }) => run({ query: async () => ({ rows: [] }) }),
    recordEvents: async () => {},
    onOrderDeleted: async () => { deletionCalls++; },
  });
  await delSvc.decide(u1, randomUUID(), k1, `"${k1}:1"`, 'approve', {});
  assert.equal(deletionCalls, 1);

  const ordSvc = createOrderService({
    store: {
      async get() { return { id: o1, customer_id: randomUUID(), sale_id: u1, purchase_type: 'cash', variant_id: v1, color_id: c1, sale_price: '100.00', status: 'new' }; },
      async summarySections() {
        return {
          approvalSteps: [],
          activeHold: null,
          deletionRequests: [],
          activeProposal: { id: k1, vehicle_id: randomUUID(), order_id: o1, status: 'pending', vehicle_internal_code: 'PMF-X', vehicle_vin: 'VINX', step1_status: 'not_submitted', ws_price: '999.00' },
          waitingQueue: { inQueue: true, hasConfirmedDeposit: true, position: 1, totalInQueue: 2, priorityAt: '2026-12-04T00:00:00.000Z', step1Status: 'not_submitted', step2Status: 'not_submitted' },
        };
      },
    },
    db: { query: async () => ({ rows: [] }), transaction: async () => {} },
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async () => {},
  });
  const summary = await ordSvc.summary({ scope: { kind: 'sale', userId: u1 }, canViewPrice: false, canEditPrice: false }, o1);
  assert.equal(summary.waitingQueue.position, 1);
  assert.equal(summary.activeProposal.vehicleVin, undefined);
  assert.equal(summary.activeProposal.vin, 'VINX');
  assert.equal(Object.hasOwn(summary.activeProposal, 'wsPrice'), false);
  assert.equal(Object.hasOwn(summary.activeProposal, 'ws_price'), false);
});

test('Workstream C API routing & policy: authorizeWholesaleWrite permits admin only and dispatches /vehicle-catalog/procurement-configs', async () => {
  const { createPolicies } = require('../src/api/policies');
  const { createApiRouter } = require('../src/api');
  const { loadConfig } = require('../src/config');
  const express = require('express');
  const rolesMap = { admin: ['admin'], sale: ['sale'], accountant: ['accountant'], manager: ['manager'] };
  const authStore = {
    async getRolesAndPermissions(userId) { return { roles: rolesMap[userId] || [], permissions: [] }; },
    async getSession() { return null; },
  };
  const db = { query: async () => ({ rows: [], rowCount: 0 }), transaction: async fn => fn(db) };
  const policies = createPolicies({ db, authStore });
  assert.equal(typeof policies.catalog.authorizeWholesaleWrite, 'function');
  assert.equal(await policies.catalog.authorizeWholesaleWrite({ auth: { user: { id: 'admin' } } }), true);
  for (const r of ['sale', 'accountant', 'manager']) {
    assert.equal(await policies.catalog.authorizeWholesaleWrite({ auth: { user: { id: r } } }), false);
  }

  const config = loadConfig({
    DATABASE_URL: 'postgres://localhost:5432/test',
    CSRF_SECRET: 'c'.repeat(32),
    ALLOWED_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
  });
  const app = express();
  const api = createApiRouter({ db, authStore, config });
  app.use('/api/v1', api);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code } }));
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(resolve => srv.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/v1/vehicle-catalog/procurement-configs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(res.status, 401);
  } finally {
    if (typeof api.close === 'function') api.close();
    await new Promise(resolve => srv.close(resolve));
  }

  const fs = require('node:fs');
  const path = require('node:path');
  const fordOrdersEjs = fs.readFileSync(path.join(__dirname, '../views/vehicles/ford-orders.ejs'), 'utf8');
  assert.match(fordOrdersEjs, /modelCode:\s*familyCode,\s*modelName:\s*familyName/);
  assert.match(fordOrdersEjs, /created\.variantColor/);
  assert.doesNotMatch(fordOrdersEjs, /const payload = \{\s*familyCode,\s*familyName/);
});
