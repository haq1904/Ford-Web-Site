'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { Session, validateBase, expectStatus } = require('./client');

const RUN = process.env.PMF_RUN_API === '1';
const ALLOW_WRITES = process.env.PMF_ALLOW_WRITES === '1';

function roleCreds(prefix) {
  const username = process.env[`PMF_${prefix}_USERNAME`];
  const password = process.env[`PMF_${prefix}_PASSWORD`];
  return username && password ? { username, password } : null;
}

function loadOptionalFixtures() {
  const p = process.env.PMF_FIXTURES_PATH;
  if (!p || !fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8')) || {};
  } catch {
    return {};
  }
}

test('K04-API: GET /api/v1/stock trả về 4 KPI summary nhất quán và phân quyền chuẩn', { skip: !RUN }, async (t) => {
  const base = validateBase(process.env.PMF_BASE_URL);
  const saleCreds = roleCreds('SALE');
  const adminCreds = roleCreds('ADMIN');
  assert.ok(saleCreds || adminCreds, 'At least SALE or ADMIN credentials required');

  const creds = adminCreds || saleCreds;
  const client = new Session(base);
  await client.login(creds.username, creds.password);
  try {
    const res = await client.call('GET', '/api/v1/stock');
    expectStatus(res, 200, 'GET /api/v1/stock (primary)');
    assert.ok(res.data && res.data.summary, 'stock response must include data.summary');
    const s = res.data.summary;
    assert.equal(typeof s.available, 'number');
    assert.equal(typeof s.sourceReady, 'number');
    assert.equal(typeof s.held, 'number');
    assert.equal(typeof s.onHand, 'number');
    assert.equal(typeof s.incoming, 'number');
    assert.equal(typeof s.unknown, 'number');
    assert.ok(s.sourceReady >= s.available, 'sourceReady (all Sẵn) must be >= available (unclaimed Sẵn)');
    assert.ok(s.onHand >= s.sourceReady, 'onHand must be >= sourceReady');
    t.diagnostic(`STOCK_SUMMARY available=${s.available} sourceReady=${s.sourceReady} held=${s.held} onHand=${s.onHand} incoming=${s.incoming} unknown=${s.unknown}`);
  } finally {
    await client.logout();
  }

  if (saleCreds && adminCreds) {
    const sale = new Session(base);
    await sale.login(saleCreds.username, saleCreds.password);
    try {
      const saleRes = await sale.call('GET', '/api/v1/stock');
      expectStatus(saleRes, 200, 'GET /api/v1/stock (SALE)');
      assert.ok(saleRes.data && saleRes.data.summary, 'SALE stock response must include data.summary');
      assert.equal(typeof saleRes.data.summary.available, 'number');
      assert.equal(typeof saleRes.data.summary.onHand, 'number');
    } finally {
      await sale.logout();
    }
  }
});

test('B04-API & F04-F05-API: /api/v1/dealer-vehicle-imports và POST /api/v1/vehicles idempotency', async (t) => {
  const adminCreds = roleCreds('ADMIN');
  if (!RUN || !ALLOW_WRITES || !adminCreds) {
    t.skip('BLOCKED: PMF_RUN_API=1, PMF_ALLOW_WRITES=1, and ADMIN credentials required');
    return;
  }

  const fixtures = loadOptionalFixtures();
  const dealerXlsxPath = process.env.PMF_API_DEALER_IMPORT_XLSX_PATH || fixtures.dealerImportXlsxPath;
  const dealerVin = process.env.PMF_API_DEALER_IMPORT_VIN || fixtures.dealerImportVin;

  if (!dealerXlsxPath || !dealerVin || !fs.existsSync(dealerXlsxPath) || fixtures.dealerImportQueueDedicated !== true) {
    t.skip('BLOCKED: Dedicated dealer import fixture (dealerImportXlsxPath, dealerImportVin, dealerImportQueueDedicated=true) is not configured');
    return;
  }

  const base = validateBase(process.env.PMF_BASE_URL);
  const admin = new Session(base);
  await admin.login(adminCreds.username, adminCreds.password);
  try {
    const pre = await admin.call('GET', `/api/v1/vehicles?vin=${encodeURIComponent(dealerVin)}`);
    expectStatus(pre, 200, 'Pre-check dedicated dealer import VIN');
    assert.equal(Array.isArray(pre.data) ? pre.data.length : 0, 0, 'Dedicated dealer import VIN must not already exist');

    const buf = fs.readFileSync(dealerXlsxPath);
    const fd = new FormData();
    fd.append('file', new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), 'dealer.xlsx');

    const preview = await admin.call('POST', '/api/v1/dealer-vehicle-imports/preview', { body: fd });
    expectStatus(preview, 201, 'Preview dealer import');
    const imp = preview.data;
    assert.equal(imp.canCommit, true);
    assert.ok(preview.etag, 'Preview must return ETag');

    const idemKey = randomUUID();
    const c1 = await admin.call('POST', `/api/v1/dealer-vehicle-imports/${imp.importId}/commit`, {
      body: {},
      ifMatch: preview.etag,
      key: idemKey,
    });
    expectStatus(c1, 200, 'Commit dealer import #1');
    const c2 = await admin.call('POST', `/api/v1/dealer-vehicle-imports/${imp.importId}/commit`, {
      body: {},
      ifMatch: preview.etag,
      key: idemKey,
    });
    expectStatus(c2, 200, 'Commit dealer import replay #2');
    assert.equal(c1.data.createdCount, c2.data.createdCount);

    const after = await admin.call('GET', `/api/v1/vehicles?vin=${encodeURIComponent(dealerVin)}`);
    expectStatus(after, 200, 'Post-check dedicated dealer import VIN');
    assert.equal(after.data.length, 1);
  } finally {
    await admin.logout();
  }
});
