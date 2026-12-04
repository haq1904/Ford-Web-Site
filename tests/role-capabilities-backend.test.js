'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPolicies } = require('../src/api/policies');
const { createAuthService } = require('../src/modules/auth/service');
const { createOrderPrintLoader } = require('../src/app');

const actor = { id: '11111111-1111-4111-8111-111111111111' };
const makePolicy = roles => createPolicies({ db: {}, authStore: { getRolesAndPermissions: async () => ({ roles, permissions: [] }) } });
const request = () => ({ auth: { user: actor } });

test('combined roles retain managerial reads while sale writes remain scoped to owner', async () => {
  for (const role of ['manager', 'admin']) {
    const policy = makePolicy(['sale', role]);
    for (const action of ['get', 'checklist', 'getItem', 'readiness']) {
      assert.deepEqual((await policy.handovers.resolvePolicy(request(), action)).scope, { kind: 'all' });
    }
    for (const action of ['create', 'update', 'inspection', 'complete']) {
      assert.deepEqual((await policy.handovers.resolvePolicy(request(), action)).scope, { kind: 'sale', userId: actor.id });
    }
    assert.deepEqual((await policy.documents.resolvePolicy(request(), 'listDocuments')).scope, { kind: 'all' });
    assert.deepEqual((await policy.documents.resolvePolicy(request(), 'createVersion')).scope, { kind: 'sale', userId: actor.id });
  }
  await assert.rejects(makePolicy(['manager']).documents.resolvePolicy(request(), 'createVersion'), { status: 403 });
  await assert.rejects(makePolicy(['admin']).handovers.resolvePolicy(request(), 'complete'), { status: 403 });
});

test('shared registration staff update plate and result and admin is blocked; only accountants reject loans', async () => {
  const row = { assigned_to: actor.id, status: 'accepted' };
  const registration = makePolicy(['registration']).registration;
  const admin = makePolicy(['admin']).registration;
  assert.equal(await registration.canUpdate(actor, row, 'update', { licensePlate: '51A-12345' }), true);
  assert.equal(await registration.canUpdate(actor, { ...row, assigned_to: 'another' }, 'update', { resultFileId: 'file' }), true);
  assert.equal(await admin.canUpdate(actor, row, 'update', { licensePlate: '51A-12345' }), false);
  assert.equal(await admin.canUpdate(actor, row, 'update', { resultFileId: 'file' }), false);
  assert.equal(await admin.canUpdate(actor, row, 'update', { status: 'completed' }), false);
  assert.equal(await admin.canUpdate(actor, row, 'update', { note: 'test' }), false);
  assert.equal(await makePolicy(['sale']).finance.authorize(actor.id, 'loan.reject'), null);
  assert.equal(await makePolicy(['manager']).finance.authorize(actor.id, 'loan.reject'), null);
  assert.equal(await makePolicy(['accountant']).finance.authorize(actor.id, 'loan.reject'), 'all');
});

test('print data limits financial and customer fields by role and order ownership', async () => {
  const saleId = '22222222-2222-4222-8222-222222222222';
  const orderId = '33333333-3333-4333-8333-333333333333';
  const db = { async query(sql) {
    if (sql.includes('SELECT * FROM public.sales_orders')) return { rows: [{ id: orderId, sale_id: saleId, customer_id: 'customer', sale_price: '123.00' }] };
    if (sql.includes('SELECT 1 FROM public.registration_cases')) return { rows: [{}], rowCount: 1 };
    if (sql.includes('SELECT * FROM public.customers')) return { rows: [{ legal_name: 'Test', phone: '0900', email: 'private@example.test', address: 'Test', identity_number: 'ID-TEST', representative_name: 'Representative' }] };
    if (sql.includes('FROM public.bank_loans')) return { rows: [{ bank_name: 'Test bank' }] };
    if (sql.includes('FROM public.payment_requests')) return { rows: [{ amount: '100.00', status: 'confirmed' }] };
    return { rows: [], rowCount: 0 };
  } };
  const load = createOrderPrintLoader({ db });
  const regSale = await load('contract', orderId, { authenticated: true, userId: actor.id, roles: ['sale', 'dangky'], permissions: [] });
  assert.equal(regSale.status, 200);
  assert.equal(regSale.data.order.salePrice, null);
  assert.equal(regSale.data.customer.email, null);
  assert.equal(regSale.data.customer.representativeName, null);
  assert.equal(regSale.data.bankLoan, null);
  assert.equal(regSale.data.payment, null);
  const adminSale = await load('contract', orderId, { authenticated: true, userId: actor.id, roles: ['sale', 'admin'], permissions: [] });
  assert.equal(adminSale.data.order.salePrice, '123.00');
  assert.equal(adminSale.data.bankLoan, null);
  assert.equal(adminSale.data.payment, null);
  const owner = await load('contract', orderId, { authenticated: true, userId: saleId, roles: ['sale'], permissions: [] });
  assert.equal(owner.data.bankLoan.bankName, 'Test bank');
  assert.equal(owner.data.customer.identityNumber, 'ID-TEST');
});

test('session exposes coarse UI capabilities and suppresses them during mandatory password change', async () => {
  const store = { getRolesAndPermissions: async () => ({ roles: ['sale', 'ketoan'], permissions: ['user.manage'] }) };
  const service = createAuthService({ store, config: { csrfSecret: 'test-only' } });
  const user = { ...actor, username: 'test', is_active: true, must_change_password: false };
  const session = await service.sessionResponse(user, 'test-token');
  assert.equal(session.capabilities.canCreateOrder, true);
  assert.equal(session.capabilities.canConfirmPayments, true);
  assert.equal(session.capabilities.canManageUsers, true);
  const restricted = await service.sessionResponse({ ...user, must_change_password: true }, 'test-token');
  assert.equal(restricted.capabilities.canCreateOrder, false);
  assert.equal(restricted.capabilities.canManageUsers, false);
});

test('admin can read registration section in order summary while remaining blocked from registration cases queue', async () => {
  const policy = makePolicy(['admin']);
  const summaryPolicy = await policy.orders.resolvePolicy(request(), 'summary');
  assert.equal(summaryPolicy.sections.registration, true);
  assert.equal(summaryPolicy.sections.paymentSummary, false);
  assert.equal(summaryPolicy.sections.loan, false);
  assert.equal(await policy.registration.canRead(actor, { order_id: '33333333-3333-4333-8333-333333333333' }), false);
  await assert.rejects(policy.registration.listScope(actor), { status: 403 });
});

test('reporting salesReportScope grants dealer-wide read to manager and admin while scoping sale and denying others', async () => {
  assert.deepEqual(await makePolicy(['manager']).reporting.salesReportScope(actor), { kind: 'all' });
  assert.deepEqual(await makePolicy(['admin']).reporting.salesReportScope(actor), { kind: 'all' });
  assert.deepEqual(await makePolicy(['sale']).reporting.salesReportScope(actor), { kind: 'sale', userId: actor.id });
  await assert.rejects(makePolicy(['accountant']).reporting.salesReportScope(actor), { status: 403 });
  await assert.rejects(makePolicy(['registration']).reporting.salesReportScope(actor), { status: 403 });
});
