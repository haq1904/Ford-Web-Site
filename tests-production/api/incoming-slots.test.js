'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Session, validateBase, expectStatus, id, etag } = require('./client');

const enabled = process.env.PMF_RUN_API === '1';
const writing = process.env.PMF_ALLOW_WRITES === '1';
const evidenceAllowed = process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS === '1';
const day = () => new Date().toISOString().slice(0, 10);

function role(name) {
  return {
    username: process.env[`PMF_${name}_USERNAME`],
    password: process.env[`PMF_${name}_PASSWORD`],
  };
}

const runSuite = enabled ? test : test.skip;

runSuite('production API: incoming Ford order slots RBAC, zero-leak, procurement_only min 50M, and exhaustion guards', async t => {
  const base = validateBase(process.env.PMF_BASE_URL);
  const runId = process.env.PMF_RUN_ID || `TEST-INC-${Date.now()}`;
  const sessions = {};
  t.after(async () => Promise.all(Object.values(sessions).map(s => s.logout())));

  for (const name of ['SALE', 'ACCOUNTANT', 'ADMIN', 'MANAGER']) {
    const creds = role(name);
    sessions[name] = new Session(base);
    await sessions[name].login(creds.username, creds.password);
  }
  if (role('REGISTRATION').username && role('REGISTRATION').password) {
    sessions.REGISTRATION = new Session(base);
    await sessions.REGISTRATION.login(role('REGISTRATION').username, role('REGISTRATION').password);
  }

  const call = (r, method, path, body, opts = {}) => sessions[r].call(method, `/api/v1${path}`, { body, ...opts });

  // 1. Unauthenticated access must fail 401
  const unauthRes = await fetch(`${base}/api/v1/sales-stock/incoming`, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
  assert.equal(unauthRes.status, 401, 'unauthenticated /sales-stock/incoming must return 401');

  // 2. Sale /sales-stock/incoming returns boolean status without leaking counts, wsPrice, or requestNumber
  const saleIncoming = await call('SALE', 'GET', '/sales-stock/incoming');
  expectStatus(saleIncoming, 200, 'SALE GET /sales-stock/incoming');
  assert.ok(Array.isArray(saleIncoming.data), 'incoming list must be an array');
  const forbiddenSaleFields = ['quantity', 'receivedQuantity', 'remainingSlots', 'confirmedWaitingDeposits', 'wsPrice', 'requestNumber', 'bankDetails'];
  for (const row of saleIncoming.data) {
    assert.equal(typeof row.hasIncomingSlot, 'boolean', 'hasIncomingSlot must be boolean');
    assert.ok(['available', 'exhausted'].includes(row.incomingStatus), 'incomingStatus must be available or exhausted');
    for (const k of forbiddenSaleFields) {
      assert.equal(Object.hasOwn(row, k), false, `Sale incoming DTO must never leak ${k}`);
    }
  }

  // 3. RBAC on Admin incoming summary & close item
  for (const deniedRole of ['SALE', 'ACCOUNTANT', ...(sessions.REGISTRATION ? ['REGISTRATION'] : [])]) {
    const res = await call(deniedRole, 'GET', '/ford-order-requests/incoming-summary');
    assert.equal(res.status, 403, `${deniedRole} must get 403 on /ford-order-requests/incoming-summary`);
  }
  const adminSummary = await call('ADMIN', 'GET', '/ford-order-requests/incoming-summary');
  expectStatus(adminSummary, 200, 'ADMIN GET /ford-order-requests/incoming-summary');
  assert.ok(adminSummary.data && adminSummary.data.totals && Array.isArray(adminSummary.data.items), 'Admin summary must return totals and items');

  const mgrSummary = await call('MANAGER', 'GET', '/ford-order-requests/incoming-summary');
  expectStatus(mgrSummary, 200, 'MANAGER GET /ford-order-requests/incoming-summary');

  const closeDenied = await call('SALE', 'POST', `/ford-order-requests/items/${randomUUID()}/close`, { reason: 'unauthorized' });
  assert.equal(closeDenied.status, 403, 'SALE must get 403 on close incoming item');

  // 4. Manual OK2S / incoming vehicle creation is blocked (422)
  const sampleVariant = saleIncoming.data[0]?.variantId || adminSummary.data.items[0]?.variantId;
  const sampleColor = saleIncoming.data[0]?.colorId || adminSummary.data.items[0]?.colorId;
  if (sampleVariant && sampleColor) {
    const ok2sAttempt = await call('ADMIN', 'POST', '/vehicles', {
      variantId: sampleVariant,
      colorId: sampleColor,
      vin: `TSTOK2S${randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`,
      sourceStatus: 'OK2S',
      availabilityStatus: 'incoming',
    });
    assert.equal(ok2sAttempt.status, 422, 'Manual OK2S/incoming vehicle creation must be rejected');
  }

  // 5. Write-gated end-to-end incoming slot lifecycle (tagged with PMF_RUN_ID)
  if (!writing || !/^TEST-[A-Za-z0-9_-]{4,40}$/.test(runId)) {
    return t.diagnostic('Skipping write-gated production incoming slot lifecycle (requires PMF_ALLOW_WRITES=1 and TEST-* PMF_RUN_ID)');
  }

  const tag = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const cfgRes = await call('ADMIN', 'POST', '/vehicle-catalog/configs', {
    modelCode: `INC-M-${tag}`,
    modelName: `${runId} Incoming Model ${tag}`,
    variantCode: `INC-V-${tag}`,
    variantName: `${runId} Incoming Variant ${tag}`,
    colorCode: `INC-C-${tag}`,
    colorName: `TEST Incoming Color ${tag}`,
    catalogStatus: 'procurement_only',
    wsPrice: '600000000.00',
  });
  expectStatus(cfgRes, 201, 'Create tagged procurement_only config');
  const variantId = cfgRes.data.variant.id;
  const colorId = cfgRes.data.color.id;

  const draft = await call('ADMIN', 'POST', '/ford-order-requests', {
    requestDate: day(),
    note: `${runId} incoming slot production test`,
    items: [{ variantId, colorId, quantity: 1, wsPrice: '600000000.00' }],
  });
  expectStatus(draft, 201, 'Create Ford procurement request');
  const requestId = id(draft, 'ford order');
  const itemId = draft.data.items[0].id;

  let itemClosed = false;
  t.after(async () => {
    if (!itemClosed && itemId) {
      await call('ADMIN', 'POST', `/ford-order-requests/items/${itemId}/close`, { reason: `${runId} cleanup` }).catch(() => {});
    }
  });

  const submitted = await call('ADMIN', 'POST', `/ford-order-requests/${requestId}/submit`, {}, { ifMatch: etag(draft, 'draft') });
  expectStatus(submitted, 200, 'Submit Ford order');
  const mgrView = await call('MANAGER', 'GET', `/ford-order-requests/${requestId}`);
  const mgrApp = await call('MANAGER', 'POST', `/ford-order-requests/${requestId}/approve`, {}, { ifMatch: etag(mgrView, 'mgr') });
  expectStatus(mgrApp, 200, 'Manager approve Ford order');
  const accView = await call('ACCOUNTANT', 'GET', `/ford-order-requests/${requestId}`);
  const accApp = await call('ACCOUNTANT', 'POST', `/ford-order-requests/${requestId}/approve`, {}, { ifMatch: etag(accView, 'acc') });
  expectStatus(accApp, 200, 'Accountant approve Ford order');

  // Sale now sees hasIncomingSlot: true for this procurement_only pair
  const saleAfterApprove = await call('SALE', 'GET', '/sales-stock/incoming');
  expectStatus(saleAfterApprove, 200, 'Sale reads incoming after approval');
  const visibleRow = saleAfterApprove.data.find(r => r.variantId === variantId && r.colorId === colorId);
  assert.ok(visibleRow, 'Sale must see approved procurement_only incoming config');
  assert.equal(visibleRow.hasIncomingSlot, true);
  assert.equal(visibleRow.incomingStatus, 'available');

  // Sale creates test customer & tests 50M min salePrice validation
  const cust = await call('SALE', 'POST', '/customers', { customerType: 'individual', legalName: `${runId} KHACH INCOMING ${tag}` });
  expectStatus(cust, 201, 'Create customer');
  const customerId = id(cust, 'customer');

  const underMin = await call('SALE', 'POST', '/orders', {
    customerId,
    purchaseType: 'cash',
    variantId,
    colorId,
    salePrice: '49000000.00',
    note: `${runId} should fail <50M`,
  });
  assert.ok([400, 422].includes(underMin.status), 'Order below 50,000,000 for unpriced procurement_only must be rejected');

  const ord1 = await call('SALE', 'POST', '/orders', {
    customerId,
    purchaseType: 'cash',
    variantId,
    colorId,
    salePrice: '50000000.00',
    note: `${runId} incoming order 1`,
  });
  expectStatus(ord1, 201, 'Create waiting order 1 with 50M');

  if (evidenceAllowed) {
    const cust2 = await call('SALE', 'POST', '/customers', { customerType: 'individual', legalName: `${runId} KHACH INCOMING B ${tag}` });
    expectStatus(cust2, 201, 'Create customer 2');
    const ord2 = await call('SALE', 'POST', '/orders', {
      customerId: id(cust2, 'customer 2'),
      purchaseType: 'cash',
      variantId,
      colorId,
      salePrice: '50000000.00',
      note: `${runId} competing incoming order 2`,
    });
    expectStatus(ord2, 201, 'Create competing waiting order 2 while slot still unconfirmed');

    // Deposit < 50M blocked
    const depSmall = await call('SALE', 'POST', `/orders/${ord1.data.id}/payment-requests`, {
      paymentType: 'deposit',
      amount: '10000000.00',
      method: 'test',
      note: `${runId} SIMULATED ONLY`,
    });
    expectStatus(depSmall, 201, 'Create <50M deposit request');
    const confirmSmall = await call('ACCOUNTANT', 'POST', `/payment-requests/${depSmall.data.id}/confirm`, { confirmedAmount: '10000000.00' }, { ifMatch: etag(depSmall, 'depSmall') });
    assert.equal(confirmSmall.status, 422, 'Confirming deposit <50M on unpriced incoming order must fail 422');
    const rejectSmall = await call('ACCOUNTANT', 'POST', `/payment-requests/${depSmall.data.id}/reject`, { reason: `${runId} under 50M` }, { ifMatch: etag(depSmall, 'depSmall') });
    expectStatus(rejectSmall, 200, 'Accountant rejects under-50M deposit request');

    // Confirm 50M deposit on order 1 -> consumes the single incoming slot
    const dep1 = await call('SALE', 'POST', `/orders/${ord1.data.id}/payment-requests`, {
      paymentType: 'deposit',
      amount: '50000000.00',
      method: 'test',
      note: `${runId} SIMULATED ONLY`,
    });
    expectStatus(dep1, 201, 'Create 50M deposit request 1');
    const confirm1 = await call('ACCOUNTANT', 'POST', `/payment-requests/${dep1.data.id}/confirm`, { confirmedAmount: '50000000.00' }, { ifMatch: etag(dep1, 'dep1') });
    expectStatus(confirm1, 200, 'Confirm 50M deposit on order 1');

    // Sale must now see exhausted
    const saleAfterDep = await call('SALE', 'GET', '/sales-stock/incoming');
    const rowAfterDep = saleAfterDep.data.find(r => r.variantId === variantId && r.colorId === colorId);
    assert.ok(rowAfterDep);
    assert.equal(rowAfterDep.hasIncomingSlot, false);
    assert.equal(rowAfterDep.incomingStatus, 'exhausted');

    // Admin summary must show sold_out
    const adminAfterDep = await call('ADMIN', 'GET', '/ford-order-requests/incoming-summary');
    const itemRow = adminAfterDep.data.items.find(x => x.id === itemId);
    assert.equal(itemRow?.slotStatus, 'sold_out');
    assert.equal(itemRow?.remainingSlots, 0);

    // 2nd order deposit confirmation must be blocked 409 INCOMING_SLOTS_EXHAUSTED
    const dep2 = await call('SALE', 'POST', `/orders/${ord2.data.id}/payment-requests`, {
      paymentType: 'deposit',
      amount: '50000000.00',
      method: 'test',
      note: `${runId} SIMULATED ONLY`,
    });
    expectStatus(dep2, 201, 'Create deposit request 2');
    const confirm2 = await call('ACCOUNTANT', 'POST', `/payment-requests/${dep2.data.id}/confirm`, { confirmedAmount: '50000000.00' }, { ifMatch: etag(dep2, 'dep2') });
    assert.equal(confirm2.status, 409, 'Confirming 2nd waiting deposit when slot exhausted must return 409');
    assert.equal(confirm2.errorCode, 'INCOMING_SLOTS_EXHAUSTED');

    // New waiting order creation must be blocked
    const ord3 = await call('SALE', 'POST', '/orders', {
      customerId,
      purchaseType: 'cash',
      variantId,
      colorId,
      salePrice: '50000000.00',
      note: `${runId} should fail exhausted`,
    });
    assert.ok([409, 422].includes(ord3.status), 'New waiting order when incoming slots exhausted must be blocked');
  }

  // Close the incoming item cleanly
  const closed = await call('ADMIN', 'POST', `/ford-order-requests/items/${itemId}/close`, { reason: `${runId} production test completed` });
  expectStatus(closed, 200, 'Admin closes incoming item');
  itemClosed = true;
});
