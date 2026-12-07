'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Session, validateBase, expectStatus, id, etag, uploadForm } = require('./client');
const { buildXlsxFromRows } = require('../../src/modules/vehicles/import-xlsx');

const RUN = process.env.PMF_RUN_API === '1';
const WRITES = process.env.PMF_ALLOW_WRITES === '1';
const FINANCE = process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS === '1';

const DEALER_HEADERS = ['Model code', 'Description', 'Số VIN', 'Color code', 'Color Description', 'Quantity', 'WS price'];
const PDF = Buffer.from('%PDF-1.4\n% TEST ONLY - WORKSTREAMS ABCD\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

function role(name) {
  const key = name === 'SALE2' ? 'SALE_B' : name;
  return { username: process.env[`PMF_${key}_USERNAME`], password: process.env[`PMF_${key}_PASSWORD`] };
}

function makeVin(prefix, seed) {
  const clean = `${prefix}${seed}`.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, 'X');
  return clean.slice(0, 17).padEnd(17, '7');
}

const activeTest = RUN ? test : test.skip;

activeTest('Workstreams A-D Production API: internalCode, careStatus, 3-state catalog & FIFO Step 1 gate', async t => {
  if (!WRITES) {
    t.skip('BLOCKED: Set PMF_ALLOW_WRITES=1 to run isolated Workstreams A-D write tests');
    return;
  }

  const base = validateBase(process.env.PMF_BASE_URL);
  const runId = process.env.PMF_RUN_ID || `TEST-20261204-${randomUUID().slice(0, 6).toUpperCase()}`;
  const tag = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const sessions = {};
  t.after(async () => Promise.all(Object.values(sessions).map(s => s.logout())));

  for (const name of ['SALE', 'SALE2', 'ACCOUNTANT', 'ADMIN', 'MANAGER']) {
    const creds = role(name);
    if (!creds.username || !creds.password) {
      t.skip(`BLOCKED: Missing credentials for ${name}`);
      return;
    }
    sessions[name] = new Session(base);
    await sessions[name].login(creds.username, creds.password);
  }

  const call = async (roleName, method, path, body, opts = {}) =>
    sessions[roleName].call(method, `/api/v1${path}`, { body, ...opts });
  const ok = (res, status, step) => {
    expectStatus(res, status, step);
    return res;
  };
  const diag = (label, value) => t.diagnostic(`${runId} ${label}=${value}`);

  async function attachSignedContract(orderRes) {
    const doc = ok(await call('SALE', 'POST', `/orders/${orderRes.data.id}/documents`, { documentType: 'contract' }, { ifMatch: etag(orderRes, 'order') }), 201, 'create contract doc');
    const ver = ok(await call('SALE', 'POST', `/documents/${doc.data.id}/versions`, {}, { ifMatch: etag(doc, 'doc') }), 201, 'generate contract version');
    const fileRes = ok(await call('SALE', 'POST', '/files', uploadForm('contract', `${runId}-contract-${tag}.pdf`, 'application/pdf', PDF)), 201, 'upload signed PDF');
    ok(await call('SALE', 'POST', `/documents/${doc.data.id}/signed-versions`, { fileId: fileRes.data.id, sourceVersionId: ver.data.id }, { ifMatch: etag(doc, 'doc') }), 201, 'attach signed contract');
  }

  async function createAndConfirmDeposit(orderId, amount = '50000000.00') {
    const req = ok(
      await call('SALE', 'POST', `/orders/${orderId}/payment-requests`, {
        paymentType: 'deposit',
        amount,
        method: 'transfer',
        note: `${runId} TEST-20261204 deposit`,
      }),
      201,
      'request deposit'
    );
    const conf = ok(
      await call('ACCOUNTANT', 'POST', `/payment-requests/${req.data.id}/confirm`, { confirmedAmount: amount }, { ifMatch: etag(req, 'payment request') }),
      200,
      'confirm deposit'
    );
    return conf;
  }

  async function createPromotedConfig(labelSuffix, vinSeed) {
    const modelCode = `T26M-${tag}-${labelSuffix}`.slice(0, 32);
    const variantCode = `T26V-${tag}-${labelSuffix}`.slice(0, 40);
    const colorCode = `T26C-${tag}-${labelSuffix}`.slice(0, 24);
    const cfg = ok(
      await call('ADMIN', 'POST', '/vehicle-catalog/procurement-configs', {
        modelCode,
        modelName: `TEST-20261204 Model ${tag} ${labelSuffix}`,
        variantCode,
        variantName: `TEST-20261204 Variant ${tag} ${labelSuffix}`,
        colorCode,
        colorName: `TEST White ${labelSuffix}`,
        wsPrice: '800000000.00',
      }),
      201,
      `create procurement config ${labelSuffix}`
    );
    diag(`variant_${labelSuffix}`, cfg.data.variant.id);
    diag(`color_${labelSuffix}`, cfg.data.color.id);

    const vin0 = makeVin(`RL0T${labelSuffix}`, `${tag}${vinSeed}`);
    const xlsxBuf = buildXlsxFromRows([
      DEALER_HEADERS,
      [variantCode, `TEST-20261204 Variant ${tag} ${labelSuffix}`, vin0, colorCode, `TEST White ${labelSuffix}`, '1', '800000000.00'],
    ]);
    const fd = new FormData();
    fd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `dealer-${labelSuffix}.xlsx`);
    const prev = ok(await call('ADMIN', 'POST', '/dealer-vehicle-imports/preview', fd), 201, `preview dealer import ${labelSuffix}`);
    assert.equal(prev.data.canCommit, true, `dealer preview ${labelSuffix} should be committable`);
    assert.equal(prev.data.rows[0].parsedData.matchStatus, 'procurement_config');

    const comm = ok(
      await call('ADMIN', 'POST', `/dealer-vehicle-imports/${prev.data.importId}/commit`, {}, { ifMatch: etag(prev, 'dealer preview') }),
      200,
      `commit dealer import ${labelSuffix}`
    );
    assert.equal(comm.data.createdCount, 1);

    const vehList = ok(await call('ADMIN', 'GET', `/vehicles?vin=${encodeURIComponent(vin0)}`), 200, `lookup imported VIN ${vin0}`);
    assert.equal(vehList.data.length, 1);
    const vehicle0 = vehList.data[0];
    diag(`imported_vehicle_${labelSuffix}`, `${vehicle0.id}:${vin0}`);
    return {
      model: cfg.data.model,
      variant: cfg.data.variant,
      color: cfg.data.color,
      variantColor: cfg.data.variantColor,
      modelCode,
      variantCode,
      colorCode,
      vin0,
      vehicle0,
    };
  }

  // =========================================================================
  // Workstream C + A: Procurement config -> Sale hidden -> Retail blocked ->
  // Ford order allowed -> Dealer import auto-promotes -> Manual vehicle w/o
  // internalCode -> Sale hold -> Discontinued lifecycle rules
  // =========================================================================
  let cfgPrimary;
  await t.test('Workstream C & A: procurement_only lifecycle, dealer import promotion, PMF-* internalCode & discontinued rules', async () => {
    const modelCode = `T26M-${tag}-C1`.slice(0, 32);
    const variantCode = `T26V-${tag}-C1`.slice(0, 40);
    const colorCode = `T26C-${tag}-C1`.slice(0, 24);

    const createdCfg = ok(
      await call('ADMIN', 'POST', '/vehicle-catalog/procurement-configs', {
        modelCode,
        modelName: `TEST-20261204 Model ${tag} C1`,
        variantCode,
        variantName: `TEST-20261204 Variant ${tag} C1`,
        colorCode,
        colorName: 'TEST Pearl C1',
        wsPrice: '810000000.00',
      }),
      201,
      'create procurement_only config'
    );
    const { model, variant, color, variantColor } = createdCfg.data;
    assert.equal(model.catalogStatus, 'procurement_only');
    assert.equal(variant.catalogStatus, 'procurement_only');
    assert.equal(variantColor.catalogStatus, 'procurement_only');
    diag('c1_variant', variant.id);

    // Sale cannot see procurement_only in catalog or stock
    const saleVarList = ok(await call('SALE', 'GET', `/vehicle-variants?q=${encodeURIComponent(variantCode)}&pageSize=20`), 200, 'sale lists variants');
    assert.equal(saleVarList.data.some(v => v.id === variant.id), false, 'Sale must not see procurement_only variant');

    const saleStock = ok(await call('SALE', 'GET', '/stock'), 200, 'sale stock');
    assert.equal((saleStock.data.rows || []).some(r => r.variantId === variant.id), false, 'Sale stock must exclude procurement_only');

    // Retail price approval blocked before becoming active
    const vcGet = ok(await call('ADMIN', 'GET', `/variant-colors/${variantColor.id}`), 200, 'get variant_color');
    const retailFail = await call(
      'ADMIN',
      'POST',
      `/variant-colors/${variantColor.id}/retail-price/approve`,
      { approvedPrice: '899000000.00' },
      { ifMatch: etag(vcGet, 'get variant_color') }
    );
    assert.equal(retailFail.status, 409, 'retail price approval must fail on procurement_only');

    // Sale waiting order blocked on procurement_only
    const tempCust = ok(await call('SALE', 'POST', '/customers', { customerType: 'individual', legalName: `${runId} KHACH C1` }), 201, 'create customer for procurement block test');
    const orderFail = await call('SALE', 'POST', '/orders', {
      customerId: tempCust.data.id,
      purchaseType: 'cash',
      variantId: variant.id,
      colorId: color.id,
      salePrice: '899000000.00',
      note: `${runId} should fail procurement_only`,
    });
    assert.ok([409, 422].includes(orderFail.status), `expected 409/422 waiting order block, got ${orderFail.status}`);

    // Ford order draft accepts procurement_only
    const fordDraft = ok(
      await call('ADMIN', 'POST', '/ford-order-requests', {
        requestDate: new Date().toISOString().slice(0, 10),
        shipTo: 'Phu My Ford TEST-20261204',
        items: [{ variantId: variant.id, colorId: color.id, quantity: 1, wsPrice: '810000000.00' }],
      }),
      201,
      'admin creates ford order on procurement_only'
    );
    assert.equal(fordDraft.data.items[0].variantId, variant.id);
    diag('ford_order_c1', fordDraft.data.id);

    // Dealer XLSX preview & commit promotes procurement_only -> active
    const vinImported = makeVin('RL0TC1', `${tag}01`);
    const xlsxBuf = buildXlsxFromRows([
      DEALER_HEADERS,
      [variantCode, `TEST-20261204 Variant ${tag} C1`, vinImported, colorCode, 'TEST Pearl C1', '1', '810000000.00'],
    ]);
    const fd = new FormData();
    fd.append('file', new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'dealer-c1.xlsx');
    const prev = ok(await call('ADMIN', 'POST', '/dealer-vehicle-imports/preview', fd), 201, 'preview c1 dealer xlsx');
    assert.equal(prev.data.canCommit, true);
    assert.equal(prev.data.rows[0].parsedData.matchStatus, 'procurement_config');

    const comm = ok(
      await call('ADMIN', 'POST', `/dealer-vehicle-imports/${prev.data.importId}/commit`, {}, { ifMatch: etag(prev, 'preview c1') }),
      200,
      'commit c1 dealer xlsx'
    );
    assert.equal(comm.data.createdCount, 1);

    const varPromoted = ok(await call('ADMIN', 'GET', `/vehicle-variants/${variant.id}`), 200, 'read promoted variant');
    assert.equal(varPromoted.data.catalogStatus, 'active');

    // Workstream A: manual vehicle create with omitted internalCode auto-generates PMF-<20HEX>
    const manVin = makeVin('RL0TMA', `${tag}02`);
    const manVeh = ok(
      await call('ADMIN', 'POST', '/vehicles', {
        variantId: variant.id,
        colorId: color.id,
        vin: manVin,
        engineNumber: `ENG-${tag}-MA`,
        sourceStatus: 'Sẵn',
        availabilityStatus: 'available',
        note: `${runId} Workstream A auto internalCode`,
      }),
      201,
      'admin creates vehicle without internalCode'
    );
    assert.match(manVeh.data.internalCode, /^PMF-[0-9A-F]{20}$/);
    diag('workstream_a_vehicle', manVeh.data.id);

    // Sale can immediately list & hold this auto-coded Sẵn vehicle
    const saleHold = ok(await call('SALE', 'POST', `/vehicles/${manVeh.data.id}/holds`, {}), 201, 'sale holds Workstream A vehicle');
    ok(await call('SALE', 'POST', `/vehicle-holds/${saleHold.data.id}/cancel`, {}), 200, 'sale cancels temporary hold');

    // Workstream C discontinued checks: mark variant discontinued
    const discPatch = ok(
      await call('ADMIN', 'PATCH', `/vehicle-variants/${variant.id}`, { catalogStatus: 'discontinued' }, { ifMatch: etag(varPromoted, 'variant etag') }),
      200,
      'mark variant discontinued'
    );
    assert.equal(discPatch.data.catalogStatus, 'discontinued');

    // Ford order creation blocked on discontinued
    const fordBlocked = await call('ADMIN', 'POST', '/ford-order-requests', {
      requestDate: new Date().toISOString().slice(0, 10),
      items: [{ variantId: variant.id, colorId: color.id, quantity: 1, wsPrice: '810000000.00' }],
    });
    assert.equal(fordBlocked.status, 422, 'ford order must block discontinued variant');

    // Waiting order (no holdId) blocked on discontinued
    const waitBlocked = await call('SALE', 'POST', '/orders', {
      customerId: tempCust.data.id,
      purchaseType: 'cash',
      variantId: variant.id,
      colorId: color.id,
      salePrice: '891000000.00',
      note: `${runId} wait blocked on discontinued`,
    });
    assert.ok([409, 422].includes(waitBlocked.status), 'waiting order must block discontinued variant');

    // Dealer XLSX preview shows discontinued_blocked and canCommit=false
    const discVin = makeVin('RL0TDC', `${tag}03`);
    const discBuf = buildXlsxFromRows([
      DEALER_HEADERS,
      [variantCode, `TEST-20261204 Variant ${tag} C1`, discVin, colorCode, 'TEST Pearl C1', '1', '810000000.00'],
    ]);
    const discFd = new FormData();
    discFd.append('file', new Blob([discBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'dealer-discontinued.xlsx');
    const discPrev = ok(await call('ADMIN', 'POST', '/dealer-vehicle-imports/preview', discFd), 201, 'preview dealer import on discontinued');
    assert.equal(discPrev.data.canCommit, false);
    assert.equal(discPrev.data.rows[0].parsedData.matchStatus, 'discontinued_blocked');

    // Existing in-stock vehicle + retail price approval STILL work for discontinued variant
    const vcDisc = ok(await call('ADMIN', 'GET', `/variant-colors/${variantColor.id}`), 200, 'read pair for retail approval on discontinued');
    ok(
      await call(
        'ADMIN',
        'POST',
        `/variant-colors/${variantColor.id}/retail-price/approve`,
        { approvedPrice: '892000000.00' },
        { ifMatch: etag(vcDisc, 'variant_color discontinued') }
      ),
      200,
      'admin approves retail price on discontinued pair with stock'
    );
    const holdExistingDisc = ok(await call('SALE', 'POST', `/vehicles/${manVeh.data.id}/holds`, {}), 201, 'sale can still hold existing in-stock discontinued vehicle');
    ok(await call('SALE', 'POST', `/vehicle-holds/${holdExistingDisc.data.id}/cancel`, {}), 200, 'cancel hold on discontinued stock');

    cfgPrimary = { model, variant, color };
  });

  // =========================================================================
  // Workstream B: Customer care_status RBAC, validation & filter
  // =========================================================================
  await t.test('Workstream B: Customer careStatus validation, note clearing, filter & owning-Sale-only RBAC', async () => {
    const cust = ok(
      await call('SALE', 'POST', '/customers', { customerType: 'individual', legalName: `${runId} KHACH CARE B` }),
      201,
      'sale creates customer B'
    );
    const cid = cust.data.id;
    let cEtag = etag(cust, 'cust B');
    diag('workstream_b_customer', cid);

    const blankOther = await call('SALE', 'PATCH', `/customers/${cid}`, { careStatus: 'other', careStatusNote: '   ' }, { ifMatch: cEtag });
    assert.equal(blankOther.status, 422, 'other without note must return 422');

    const setOther = ok(
      await call('SALE', 'PATCH', `/customers/${cid}`, { careStatus: 'other', careStatusNote: '  Khach doi xem lai  ' }, { ifMatch: cEtag }),
      200,
      'owning sale sets careStatus=other with note'
    );
    assert.equal(setOther.data.careStatus, 'other');
    assert.equal(setOther.data.careStatusNote, 'Khach doi xem lai');
    cEtag = etag(setOther, 'cust B after other');

    const switchQuoting = ok(
      await call('SALE', 'PATCH', `/customers/${cid}`, { careStatus: 'quoting', careStatusNote: 'ignored' }, { ifMatch: cEtag }),
      200,
      'owning sale switches careStatus to quoting and clears note'
    );
    assert.equal(switchQuoting.data.careStatus, 'quoting');
    assert.equal(switchQuoting.data.careStatusNote, null);
    cEtag = etag(switchQuoting, 'cust B after quoting');

    const filtered = ok(await call('SALE', 'GET', `/customers?careStatus=quoting&q=${encodeURIComponent(runId)}&pageSize=50`), 200, 'filter customers by careStatus=quoting');
    assert.ok(filtered.data.some(x => x.id === cid), 'filtered list must include updated customer');

    // Another Sale cannot even access or mutate owning Sale's customer (404), while global roles get 403 on careStatus
    const sale2Denied = await call('SALE2', 'PATCH', `/customers/${cid}`, { careStatus: 'following' }, { ifMatch: cEtag });
    assert.ok([403, 404].includes(sale2Denied.status), `SALE2 must be blocked from editing careStatus, got ${sale2Denied.status}`);
    for (const otherRole of ['ADMIN', 'MANAGER', 'ACCOUNTANT']) {
      const denied = await call(otherRole, 'PATCH', `/customers/${cid}`, { careStatus: 'following' }, { ifMatch: cEtag });
      assert.equal(denied.status, 403, `${otherRole} must be forbidden from editing careStatus`);
    }
  });

  // =========================================================================
  // Workstream D: Deposit before Step 1 -> Queue & activeProposal VIN lock
  // -> 422 STEP1_APPROVAL_REQUIRED -> Step 1 approve -> Admin allocate
  // -> Reverse reconcileForConfig when vehicle ready before deposit confirm
  // =========================================================================
  await t.test('Workstream D: Deposit-before-Step1 FIFO queue, VIN lock, 422 gate & reconcileForConfig', async () => {
    if (!FINANCE) {
      t.skip('BLOCKED: PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS=1 required');
      return;
    }

    const cfg = await createPromotedConfig('D1', '99');
    // Temporarily claim V0 with a hold by SALE2 so config starts with 0 available vehicles
    const v0Hold = ok(
      await call('SALE2', 'POST', `/vehicles/${cfg.vehicle0.id}/holds`, {}),
      201,
      'hold v0 temporarily so config starts with 0 available vehicles'
    );

    // Create & approve 1 incoming Ford procurement slot so O1 can be created while v0 is temporarily held
    const fordD = ok(
      await call('ADMIN', 'POST', '/ford-order-requests', {
        requestDate: new Date().toISOString().slice(0, 10),
        note: `${runId} incoming slot for Workstream D`,
        items: [{ variantId: cfg.variant.id, colorId: cfg.color.id, quantity: 1, wsPrice: '800000000.00' }],
      }),
      201,
      'create Ford order for Workstream D'
    );
    const fordDSub = ok(await call('ADMIN', 'POST', `/ford-order-requests/${fordD.data.id}/submit`, {}, { ifMatch: etag(fordD, 'fordD') }), 200, 'submit Ford order D');
    const fordDMgrView = ok(await call('MANAGER', 'GET', `/ford-order-requests/${fordD.data.id}`), 200, 'manager reads Ford order D');
    ok(await call('MANAGER', 'POST', `/ford-order-requests/${fordD.data.id}/approve`, {}, { ifMatch: etag(fordDMgrView, 'fordD mgr') }), 200, 'manager approves Ford order D');
    const fordDAccView = ok(await call('ACCOUNTANT', 'GET', `/ford-order-requests/${fordD.data.id}`), 200, 'accountant reads Ford order D');
    ok(await call('ACCOUNTANT', 'POST', `/ford-order-requests/${fordD.data.id}/approve`, {}, { ifMatch: etag(fordDAccView, 'fordD acc') }), 200, 'accountant approves Ford order D');

    const custD = ok(await call('SALE', 'POST', '/customers', { customerType: 'individual', legalName: `${runId} KHACH FIFO D` }), 201, 'create FIFO customer');
    const o1 = ok(
      await call('SALE', 'POST', '/orders', {
        customerId: custD.data.id,
        purchaseType: 'cash',
        variantId: cfg.variant.id,
        colorId: cfg.color.id,
        salePrice: '880000000.00',
        note: `${runId} FIFO O1`,
      }),
      201,
      'create waiting order O1'
    );
    const o1Id = o1.data.id;
    diag('workstream_d_order1', o1Id);
    await attachSignedContract(o1);

    // 1. Accountant confirms deposit BEFORE Sale submits O1 / BEFORE Step 1
    await createAndConfirmDeposit(o1Id, '50000000.00');

    const queueBeforeStep1 = ok(
      await call('ADMIN', 'GET', `/vehicle-proposal-queue?variantId=${cfg.variant.id}&colorId=${cfg.color.id}&pageSize=20`),
      200,
      'queue includes O1 before Step 1'
    );
    const qRow = queueBeforeStep1.data.find(x => x.id === o1Id);
    assert.ok(qRow, 'O1 must appear in FIFO queue right after deposit confirmation');
    assert.equal(qRow.step1_status ?? qRow.step1Status, 'not_submitted');
    assert.equal(qRow.ready_for_allocation ?? qRow.readyForAllocation, false);

    const summaryBeforeVeh = ok(await call('SALE', 'GET', `/orders/${o1Id}/summary`), 200, 'summary while waiting in queue');
    assert.equal(summaryBeforeVeh.data.waitingQueue?.inQueue, true);
    assert.equal(summaryBeforeVeh.data.waitingQueue?.position, 1);
    assert.equal('wsPrice' in summaryBeforeVeh.data.order, false, 'Sale summary must not expose wsPrice');

    // 2. Admin adds a Sẵn available vehicle V1 -> auto-proposes to O1 even though Step 1 not approved
    const vin1 = makeVin('RL0TD1', `${tag}11`);
    const veh1 = ok(
      await call('ADMIN', 'POST', '/vehicles', {
        variantId: cfg.variant.id,
        colorId: cfg.color.id,
        vin: vin1,
        engineNumber: `ENG-${tag}-D1`,
        sourceStatus: 'Sẵn',
        availabilityStatus: 'available',
        note: `${runId} FIFO VIN1`,
      }),
      201,
      'admin creates V1 triggers reconcileForConfig'
    );
    diag('workstream_d_vehicle1', veh1.data.id);

    const props1 = ok(await call('ADMIN', 'GET', '/vehicle-proposals?status=pending&pageSize=50'), 200, 'list pending proposals');
    const prop1 = props1.data.find(p => p.orderId === o1Id && p.vehicleId === veh1.data.id);
    assert.ok(prop1, 'auto-proposal must lock V1 to O1 immediately');
    assert.equal(prop1.step1Status, 'not_submitted');
    assert.equal(prop1.blockerCode, 'STEP1_APPROVAL_REQUIRED');

    const summaryLocked = ok(await call('SALE', 'GET', `/orders/${o1Id}/summary`), 200, 'summary with locked VIN');
    assert.equal(summaryLocked.data.activeProposal?.id, prop1.id);
    assert.equal(summaryLocked.data.activeProposal?.step1Status, 'not_submitted');

    // Second Sale cannot hold V1 while locked by proposal
    const stealHold = await call('SALE2', 'POST', `/vehicles/${veh1.data.id}/holds`, {});
    assert.equal(stealHold.status, 409, 'locked proposal VIN cannot be held by another Sale');

    // Admin approve MUST fail closed with 422 STEP1_APPROVAL_REQUIRED while keeping VIN locked
    const blockedApprove = await call('ADMIN', 'POST', `/vehicle-proposals/${prop1.id}/approve`, {}, { ifMatch: prop1.etag });
    assert.equal(blockedApprove.status, 422);
    assert.equal(blockedApprove.errorCode, 'STEP1_APPROVAL_REQUIRED');

    // 3. Sale submits O1 -> Accountant approves Step 1 -> Admin now succeeds allocating V1
    const o1Fresh = ok(await call('SALE', 'GET', `/orders/${o1Id}`), 200, 'refresh O1');
    const o1Sub = ok(await call('SALE', 'POST', `/orders/${o1Id}/submit`, {}, { ifMatch: etag(o1Fresh, 'O1 before submit') }), 200, 'submit O1');
    ok(await call('ACCOUNTANT', 'POST', `/orders/${o1Id}/approval-steps/1/approve`, {}, { ifMatch: etag(o1Sub, 'O1 after submit') }), 200, 'accountant approves Step 1');

    const propAfterS1 = ok(await call('ADMIN', 'GET', `/vehicle-proposals/${prop1.id}`), 200, 'refresh proposal after Step 1');
    const approvedProp = ok(
      await call('ADMIN', 'POST', `/vehicle-proposals/${prop1.id}/approve`, {}, { ifMatch: etag(propAfterS1, 'prop1 after Step 1') }),
      200,
      'admin approves proposal once Step 1 approved'
    );
    assert.equal(approvedProp.data.allocation.order_id, o1Id);
    assert.equal(approvedProp.data.allocation.vehicle_id, veh1.data.id);

    // 4. Reverse reconcileForConfig: Vehicle V2 arrives BEFORE deposit confirm
    const vin2 = makeVin('RL0TD2', `${tag}22`);
    const veh2 = ok(
      await call('ADMIN', 'POST', '/vehicles', {
        variantId: cfg.variant.id,
        colorId: cfg.color.id,
        vin: vin2,
        engineNumber: `ENG-${tag}-D2`,
        sourceStatus: 'Sẵn',
        availabilityStatus: 'available',
        note: `${runId} FIFO VIN2`,
      }),
      201,
      'admin creates V2 with empty queue'
    );
    diag('workstream_d_vehicle2', veh2.data.id);

    const o2 = ok(
      await call('SALE', 'POST', '/orders', {
        customerId: custD.data.id,
        purchaseType: 'cash',
        variantId: cfg.variant.id,
        colorId: cfg.color.id,
        salePrice: '880000000.00',
        note: `${runId} FIFO O2`,
      }),
      201,
      'create waiting order O2'
    );
    diag('workstream_d_order2', o2.data.id);
    await attachSignedContract(o2);
    await createAndConfirmDeposit(o2.data.id, '50000000.00');

    const propsAfterO2Deposit = ok(await call('ADMIN', 'GET', '/vehicle-proposals?status=pending&pageSize=50'), 200, 'list proposals after O2 deposit confirm');
    const prop2 = propsAfterO2Deposit.data.find(p => p.orderId === o2.data.id && p.vehicleId === veh2.data.id);
    assert.ok(prop2, 'confirming deposit with available V2 in stock must auto-create proposal for O2');
    ok(await call('SALE2', 'POST', `/vehicle-holds/${v0Hold.data.id}/cancel`, {}), 200, 'release temporary V0 hold after D assertions');
  });
});
