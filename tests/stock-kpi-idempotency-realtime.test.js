'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { chromium } = require('@playwright/test');
const { createApp } = require('../src/app');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createNotificationStream } = require('../src/modules/notifications/stream');
const { createSharedAdapters } = require('../src/api/adapters');
const { createPolicies } = require('../src/api/policies');
const { buildXlsxFromRows } = require('../src/modules/vehicles/import-xlsx');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function makeAuthServer(tokensMap, extras = {}) {
  const store = {
    async getSession(hash) {
      const u = tokensMap[hash];
      return u
        ? {
            id: u.id,
            username: u.username,
            full_name: u.fullName,
            is_active: true,
            must_change_password: false,
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }
        : null;
    },
    async getRolesAndPermissions(uid) {
      for (const u of Object.values(tokensMap)) {
        if (u.id === uid) return { roles: u.roles, permissions: u.permissions || [] };
      }
      return { roles: [], permissions: [] };
    },
  };
  return createApp({
    config: { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 },
    store,
    ...extras,
  });
}

test('F04-F05 Backend: manual vehicle creation uses executeIdempotent atomically and rolls back when FIFO hook throws unexpectedly', async () => {
  const actor = { id: randomUUID() };
  const vid = randomUUID();
  const cid = randomUUID();
  const createdRows = [];
  const idemStore = new Map();
  let shouldThrowHook = false;

  const store = {
    async get() { return null; },
    async list() { return { rows: [], total: 0 }; },
    async create(_r, input) {
      const row = { id: randomUUID(), variant_id: input.variantId, color_id: input.colorId, vin: input.vin, source_status: input.sourceStatus, availability_status: input.availabilityStatus, version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      createdRows.push(row);
      return row;
    },
    async createWithClient(_client, _r, input) {
      const row = { id: randomUUID(), variant_id: input.variantId, color_id: input.colorId, vin: input.vin, source_status: input.sourceStatus, availability_status: input.availabilityStatus, version: 1, created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      createdRows.push(row);
      return row;
    },
    async update() { return null; },
    async history() { return { rows: [], total: 0 }; },
    async stock() { return []; },
  };
  const policy = {
    canRead: async () => true,
    canListAll: async () => true,
    canCreate: async () => true,
    canUpdate: async () => true,
    allowTransition: async () => true,
    allowBatchQuantity: async () => true,
    canReadHistory: async () => true,
    canViewStock: async () => true,
  };
  const executeIdempotent = async ({ actor: a, key, operation, payload, run }) => {
    const cacheKey = `${a}:${operation}:${key}`;
    const snap = JSON.stringify(payload);
    if (idemStore.has(cacheKey)) {
      const prev = idemStore.get(cacheKey);
      if (prev.snap !== snap) {
        const err = new Error('conflict');
        err.status = 409;
        err.code = 'IDEMPOTENCY_CONFLICT';
        throw err;
      }
      return prev.out;
    }
    const txLen = createdRows.length;
    try {
      const out = await run({ __tx: true });
      idemStore.set(cacheKey, { snap, out });
      return out;
    } catch (err) {
      createdRows.length = txLen; // simulate DB rollback
      throw err;
    }
  };

  const syncCalls = [];
  const service = createVehicleService({
    store,
    policy,
    executeIdempotent,
    onVehicleCreated: async () => {
      if (shouldThrowHook) throw new Error('FIFO_UNEXPECTED_FAILURE');
      return null;
    },
    onInventoryChanged: async (_c, evt) => { syncCalls.push(evt); },
  });

  const k1 = randomUUID();
  const payload = { variantId: vid, colorId: cid, vin: 'VNTEST20260000001', sourceStatus: 'Sẵn', availabilityStatus: 'available' };
  const first = await service.create(actor, 'vehicles', payload, k1);
  const replay = await service.create(actor, 'vehicles', payload, k1);
  assert.equal(first.data.id, replay.data.id);
  assert.equal(createdRows.length, 1);
  assert.equal(syncCalls.length, 1);

  await assert.rejects(
    service.create(actor, 'vehicles', { ...payload, vin: 'VNTEST20260000002' }, k1),
    e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT'
  );

  // Hook failure must roll back vehicle insert and skip sync
  shouldThrowHook = true;
  await assert.rejects(
    service.create(actor, 'vehicles', { ...payload, vin: 'VNTEST20260000003' }, randomUUID()),
    /FIFO_UNEXPECTED_FAILURE/
  );
  assert.equal(createdRows.length, 1);
  assert.equal(syncCalls.length, 1);
});

test('RT08 Security & Rollback: broadcastSync isolates roles, never leaks wsPrice/PII, and rolled-back tx emits nothing', async () => {
  const stream = createNotificationStream({ heartbeatMs: 60000 });
  const saleRes = Object.assign(new EventEmitter(), { chunks: [], status() {}, setHeader() {}, write(c) { this.chunks.push(c); } });
  const adminRes = Object.assign(new EventEmitter(), { chunks: [], status() {}, setHeader() {}, write(c) { this.chunks.push(c); } });
  const saleReq = new EventEmitter();
  const adminReq = new EventEmitter();

  await stream.subscribe(saleReq, saleRes, randomUUID(), ['sale']);
  await stream.subscribe(adminReq, adminRes, randomUUID(), ['admin']);

  stream.broadcastSync(['admin'], { eventType: 'pricing.wholesale_updated', resourceType: 'pricing', resourceId: 'v1' });
  assert.equal(saleRes.chunks.some(c => c.includes('pricing.wholesale_updated')), false, 'Sale must not receive Admin wholesale update sync');
  assert.equal(adminRes.chunks.some(c => c.includes('pricing.wholesale_updated')), true);

  stream.broadcastSync(['sale', 'admin', 'manager'], { eventType: 'vehicles.created', resourceType: 'vehicle', resourceId: 'v2' });
  const saleSync = saleRes.chunks.find(c => c.includes('vehicles.created'));
  assert.ok(saleSync);
  assert.equal(/wsPrice|identityNumber|cccd/i.test(saleSync), false);

  // Rolled-back transaction hooks never fire emitSync
  const mockDb = {
    async query() { return { rows: [], rowCount: 0 }; },
    async transaction() { return null; },
  };
  const adapters = createSharedAdapters({
    db: mockDb,
    config: { idempotencySecret: 'k'.repeat(32) },
    auditPolicy: { scope: async () => 'all', canRead: async () => true, canViewReason: async () => true },
    notificationStream: stream,
  });
  const countBefore = adminRes.chunks.length;
  const hooks = [];
  await adapters.emitSync({ onCommit: fn => hooks.push(fn) }, { roles: ['admin'], eventType: 'dealer_import.confirmed', resourceType: 'vehicle', resourceId: 'imp1' });
  assert.equal(adminRes.chunks.length, countBefore, 'Before commit nothing may be emitted');
  assert.equal(hooks.length, 1);
  hooks[0]();
  assert.equal(adminRes.chunks.length, countBefore + 1, 'Only commit hook emits sync event');

  stream.close();
});

test('K01-K08, F01-F11, RT01-RT09, V01-V02 Browser E2E: default showrooms, 4 KPIs, responsive create modal, real XLSX import & live in-place sync', { skip: !fs.existsSync(chrome), timeout: 60000 }, async () => {
  const adminToken = 'a'.repeat(43);
  const saleToken = 's'.repeat(43);
  const adminUid = '11111111-1111-4111-8111-111111111111';
  const saleUid = '22222222-2222-4222-8222-222222222222';
  const modelId = '33333333-3333-4333-8333-333333333301';
  const variantId = '44444444-4444-4444-8444-444444444401';
  const colorId = '55555555-5555-4555-8555-555555555501';

  const tokensMap = {
    [createHash('sha256').update(adminToken).digest('hex')]: { id: adminUid, username: 'admin', fullName: 'Admin PMF', roles: ['admin'] },
    [createHash('sha256').update(saleToken).digest('hex')]: { id: saleUid, username: 'sale', fullName: 'Sale PMF', roles: ['sale'] },
  };
  const server = makeAuthServer(tokensMap).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;

  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });

    // 1. Admin checks default showrooms (K01, K02, K07) & sidebar label
    const adminCtx = await browser.newContext();
    await adminCtx.addCookies([{ name: 'pmf_session', value: adminToken, url: base }]);
    const adminPage = await adminCtx.newPage();

    const dealerState = {
      createRequests: 0,
      createKeys: [],
      importCommitted: false,
      summary: { available: 1, sourceReady: 3, held: 2, onHand: 3, incoming: 1, unknown: 0, scope: 'dealer_inventory' },
      sseSenders: [],
      shouldFailStockRefreshOnce: false,
    };

    const routeHandler = async (route, role) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname === '/api/v1/auth/me') {
        const uid = role === 'admin' ? adminUid : saleUid;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { user: { id: uid, fullName: role }, roles: [role], permissions: [], csrfToken: 'test-csrf' } }) });
      }
      if (url.pathname === '/api/v1/notifications') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
      }
      if (url.pathname === '/api/v1/notifications/unread-count') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { count: 0 } }) });
      }
      if (url.pathname === '/api/v1/vehicle-models') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: modelId, code: 'RANGER', name: 'Ford Ranger', isActive: true }], meta: { total: 1, page: 1, totalPages: 1 } }) });
      }
      if (url.pathname === '/api/v1/vehicle-variants') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: variantId, modelId, modelCode: 'RNG-WT', name: 'Wildtrak 2.0L', isActive: true }], meta: { total: 1, page: 1, totalPages: 1 } }) });
      }
      if (url.pathname === '/api/v1/colors') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: colorId, code: 'BLK', name: 'Đen', isActive: true }], meta: { total: 1, page: 1, totalPages: 1 } }) });
      }
      if (url.pathname === '/api/v1/variant-colors') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: randomUUID(), variantId, colorId, isActive: true, approvedRetailPrice: '979000000.00' }], meta: { total: 1, page: 1, totalPages: 1 } }) });
      }
      if (url.pathname === '/api/v1/ford-order-requests/incoming-summary') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              asOf: new Date().toISOString(),
              filters: { modelId: null, periodType: 'all', year: null, month: null, quarter: null },
              availableYears: [2026],
              totals: { itemCount: 0, openItemCount: 1, availableSlotItemCount: 1, soldOutItemCount: 0, totalOrdered: 1, totalReceived: 0, totalPendingArrival: 1, totalRemainingSlots: 1 },
              configs: [],
              items: [],
            },
          }),
        });
      }
      if (url.pathname === '/api/v1/sales-stock/incoming') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) });
      }
      if (url.pathname === '/api/v1/stock') {
        if (dealerState.shouldFailStockRefreshOnce) {
          dealerState.shouldFailStockRefreshOnce = false;
          return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Co so du lieu tam thoi qua tai, vui long thu lai.' } }) });
        }
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              asOf: new Date().toISOString(),
              summary: dealerState.summary,
              items: [{ modelId, variantId, colorId, available: dealerState.summary.available, incoming: dealerState.summary.incoming, held: dealerState.summary.held, unknown: dealerState.summary.unknown }],
            },
          }),
        });
      }
      if (url.pathname === '/api/v1/vehicles' && req.method() === 'POST') {
        dealerState.createRequests++;
        dealerState.createKeys.push(req.headers()['idempotency-key'] || null);
        // First click slow to verify 10-click lock; subsequent updates available KPI
        await new Promise(r => setTimeout(r, 120));
        dealerState.summary = { ...dealerState.summary, available: dealerState.summary.available + 1, sourceReady: dealerState.summary.sourceReady + 1, onHand: dealerState.summary.onHand + 1 };
        return route.fulfill({
          status: 201,
          headers: { etag: `"${randomUUID()}:1"` },
          contentType: 'application/json',
          body: JSON.stringify({ data: { id: randomUUID(), vin: 'VNTEST2026WT00111', variantId, colorId, availabilityStatus: 'available', sourceStatus: 'Sẵn' } }),
        });
      }
      if (url.pathname === '/api/v1/dealer-vehicle-imports/preview') {
        return route.fulfill({
          status: 201,
          headers: { etag: '"imp-1:1"' },
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              importId: '11111111-1111-4111-8111-111111111199',
              status: 'preview',
              revision: '1',
              totalRows: 1,
              errorRows: 0,
              canCommit: true,
              rows: [{ rowNumber: 4, parsedData: { variantCode: 'RNG-WT', variantName: 'Ranger Wildtrak', vin: 'MNCRXMAWRTM466029', colorCode: 'BLK', colorName: 'Đen', quantity: '1', familyCode: 'RANGER', familyName: 'Ford Ranger', wsPrice: '900000000.00', suggestedPrice: '990000000.00', approvedPrice: '990000000.00' }, validationErrors: [] }],
            },
          }),
        });
      }
      if (url.pathname.endsWith('/rows') && req.method() === 'PUT') {
        return route.fulfill({
          status: 200,
          headers: { etag: '"imp-1:2"' },
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              importId: '11111111-1111-4111-8111-111111111199',
              status: 'preview',
              revision: '2',
              totalRows: 1,
              errorRows: 0,
              canCommit: true,
              rows: [{ rowNumber: 4, parsedData: { variantCode: 'RNG-WT', variantName: 'Ranger Wildtrak', vin: 'MNCRXMAWRTM466029', colorCode: 'BLK', colorName: 'Đen', quantity: '1', familyCode: 'RANGER', familyName: 'Ford Ranger', wsPrice: '910000000.00', suggestedPrice: '1001000000.00', approvedPrice: '1001000000.00' }, validationErrors: [] }],
            },
          }),
        });
      }
      if (url.pathname.endsWith('/commit') && req.method() === 'POST') {
        dealerState.importCommitted = true;
        dealerState.summary = { ...dealerState.summary, available: dealerState.summary.available + 1, sourceReady: dealerState.summary.sourceReady + 1, onHand: dealerState.summary.onHand + 1 };
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { importId: '11111111-1111-4111-8111-111111111199', status: 'confirmed', createdCount: 1 } }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, totalPages: 1 } }) });
    };

    await adminPage.route('**/api/v1/**', r => routeHandler(r, 'admin'));
    await adminPage.goto(`${base}/vehicles`, { waitUntil: 'domcontentloaded' });

    // K01: Default list shows immediately without typing
    await adminPage.waitForSelector('#other-showrooms-table tbody tr', { timeout: 10000 });
    assert.equal(await adminPage.locator('#other-showrooms-table tbody tr').count(), 20);
    await adminPage.locator('#other-showrooms-toggle-all').click();
    assert.equal(await adminPage.locator('#other-showrooms-table tbody tr').count(), 40);
    // Sidebar Admin label must match Manager
    assert.match(await adminPage.locator('.pmf-role-section[data-role="admin"]').innerText(), /Báo Cáo Doanh Số/);
    assert.equal((await adminPage.locator('.pmf-role-section[data-role="admin"]').innerText()).includes('Báo Cáo Xe Đã Giao'), false);
    // Search & clear restores default list
    await adminPage.locator('#other-showrooms-search').fill('wt');
    assert.match(await adminPage.locator('#other-showrooms-results').innerText(), /Wildtrak/);
    await adminPage.locator('#other-showrooms-clear').click();
    assert.equal(await adminPage.locator('#other-showrooms-table tbody tr').count(), 40);

    // 2. /stock 4-KPI visibility + Responsive Modal Thêm Xe (F01-F04) + Real XLSX Dealer Import (F06-F10)
    await adminPage.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });
    await adminPage.waitForFunction(() => document.getElementById('kpi-overview-available')?.textContent?.includes('1 Xe'), { timeout: 10000 });
    assert.match(await adminPage.locator('#kpi-overview-source-ready').innerText(), /3 Xe/);
    assert.match(await adminPage.locator('#kpi-overview-held').innerText(), /2 Xe/);
    assert.match(await adminPage.locator('#kpi-overview-onhand').innerText(), /3 Xe/);
    await adminPage.waitForFunction(() => document.getElementById('kpi-overview-incoming')?.textContent?.includes('1 Xe'), { timeout: 10000 });
    assert.equal((await adminPage.locator('#stock-overview-aux').innerText()).includes('OK2S'), false);

    // Check Add Vehicle modal bounding-box non-overlap & zero horizontal overflow at 320, 375, 768, 1280px
    await adminPage.locator('#btn-open-create-vehicle').click();
    for (const width of [320, 375, 768, 1280]) {
      await adminPage.setViewportSize({ width, height: 812 });
      const layoutOk = await adminPage.evaluate(() => {
        const dialog = document.querySelector('#modal-vehicle-create .pmf-modal-dialog');
        const inputs = Array.from(dialog.querySelectorAll('input, select, textarea'));
        for (let i = 0; i < inputs.length; i++) {
          const r1 = inputs[i].getBoundingClientRect();
          if (r1.width <= 0 || r1.height <= 0) return { ok: false, reason: 'zero-rect' };
          for (let j = i + 1; j < inputs.length; j++) {
            const r2 = inputs[j].getBoundingClientRect();
            const overlap = !(r1.right <= r2.left + 1 || r1.left >= r2.right - 1 || r1.bottom <= r2.top + 1 || r1.top >= r2.bottom - 1);
            if (overlap) return { ok: false, reason: `overlap-${inputs[i].id}-${inputs[j].id}` };
          }
        }
        return { ok: dialog.scrollWidth <= window.innerWidth + 2 };
      });
      assert.equal(layoutOk.ok, true, `Create modal layout failed at width ${width}: ${JSON.stringify(layoutOk)}`);
    }
    await adminPage.setViewportSize({ width: 1280, height: 800 });

    // Multi-click submit protection & Idempotency-Key header verification
    await adminPage.locator('#create-veh-vin').fill('VNTEST2026WT00111');
    await adminPage.evaluate(() => {
      const btn = document.getElementById('btn-submit-create-vehicle');
      for (let i = 0; i < 10; i++) btn.click();
    });
    await adminPage.waitForFunction(() => !document.getElementById('modal-vehicle-create').classList.contains('is-open'), { timeout: 10000 });
    assert.equal(dealerState.createRequests, 1, '10 rapid clicks must issue exactly 1 POST /api/v1/vehicles');
    assert.match(String(dealerState.createKeys[0]), /^[0-9a-f-]{36}$/i);
    await adminPage.waitForFunction(() => document.getElementById('kpi-overview-available')?.textContent?.includes('2 Xe'), { timeout: 5000 });

    // Real XLSX dealer import -> dirty edit -> revalidate -> commit auto-closes modal & handles refresh failure separately
    const realXlsx = buildXlsxFromRows([
      ['No', 'Model code', 'Description', 'Số VIN', 'Color code', 'Color Description', 'Quantity', 'Ship to', 'Document send to', 'WS price', 'Total amount'],
      [1, 'RNG-WT', 'Ford Ranger Wildtrak', 'MNCRXMAWRTM466029', 'BLK', 'Đen', 1, '', '', '900000000', '900000000'],
    ]);
    await adminPage.locator('#btn-open-dealer-import').click();
    await adminPage.locator('#dealer-import-file').setInputFiles({
      name: 'dealer-real.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: realXlsx,
    });
    await adminPage.locator('#dealer-import-preview').click();
    await adminPage.waitForSelector('[data-dealer-field="wsPrice"]', { timeout: 5000 });
    await adminPage.locator('[data-dealer-field="wsPrice"]').fill('910000000.00');
    assert.equal(await adminPage.locator('#dealer-import-commit').isDisabled(), true, 'Dirty wsPrice edit must disable commit until revalidated');
    await adminPage.locator('#dealer-import-revalidate').click();
    await adminPage.waitForFunction(() => !document.getElementById('dealer-import-commit').disabled, { timeout: 5000 });

    dealerState.shouldFailStockRefreshOnce = true; // F10: commit succeeds, stock refresh fails
    await adminPage.locator('#dealer-import-commit').click();
    await adminPage.waitForFunction(() => !document.getElementById('modal-dealer-import').classList.contains('is-open'), { timeout: 10000 });
    assert.equal(dealerState.importCommitted, true);
    await adminPage.waitForSelector('#stock-refresh-warning-banner', { state: 'visible', timeout: 5000 });
    assert.match(await adminPage.locator('#stock-refresh-warning-banner').innerText(), /Đã nhập 1 xe vào kho thành công/);
    await adminPage.locator('#btn-postcommit-refresh-stock').click();
    await adminPage.waitForFunction(() => document.getElementById('kpi-overview-available')?.textContent?.includes('3 Xe'), { timeout: 5000 });

    // V01-V02: verify accented Vietnamese translation of unaccented 503 message
    const formatted503 = await adminPage.evaluate(() => window.pmfApi.formatApiError({ code: 'SERVICE_UNAVAILABLE', message: 'Co so du lieu tam thoi qua tai, vui long thu lai.' }));
    assert.equal(/Cơ sở dữ liệu|không khả dụng/i.test(formatted503), true);

    // 3. Sale realtime in-place update without document reload (RT01, RT03)
    const saleCtx = await browser.newContext();
    await saleCtx.addCookies([{ name: 'pmf_session', value: saleToken, url: base }]);
    const salePage = await saleCtx.newPage();
    await salePage.route('**/api/v1/**', r => routeHandler(r, 'sale'));

    await salePage.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });
    await salePage.waitForFunction(() => document.getElementById('kpi-overview-available')?.textContent?.includes('3 Xe'), { timeout: 10000 });

    const navState = await salePage.evaluate(() => {
      window.__pmfDocToken = 'same-doc-' + Math.random();
      window.scrollTo(0, 120);
      return { token: window.__pmfDocToken, y: window.scrollY };
    });

    // Server updates summary & dispatches sync event to Sale browser without document navigation
    dealerState.summary = { ...dealerState.summary, available: 4, sourceReady: 6, onHand: 6 };
    await salePage.evaluate(() => {
      window.pmfRealtime.dispatch({ id: 'sync-evt-1', eventType: 'vehicles.created', resourceType: 'vehicle', resourceId: 'v-new' });
    });
    await salePage.waitForFunction(() => document.getElementById('kpi-overview-available')?.textContent?.includes('4 Xe'), { timeout: 5000 });
    const afterSync = await salePage.evaluate(() => ({ token: window.__pmfDocToken, y: window.scrollY }));
    assert.equal(afterSync.token, navState.token, 'In-place sync must never trigger full document reload');
    assert.ok(Math.abs(afterSync.y - navState.y) <= 4, 'Scroll position must stay stable within 4px');

    await saleCtx.close();
    await adminCtx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('vehicles.allowTransition policy allows consistent Admin manual creation and rejects mismatches/non-admin/updates', async () => {
  const adminId = '11111111-1111-4111-8111-111111111111';
  const saleId = '22222222-2222-4222-8222-222222222222';
  const policies = createPolicies({
    db: { async query() { return { rows: [], rowCount: 0 }; } },
    authStore: {
      async getRolesAndPermissions(userId) {
        if (userId === adminId) return { roles: ['admin'], permissions: [] };
        return { roles: ['sale'], permissions: [] };
      },
    },
  });

  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, null, { sourceStatus: 'Sẵn', availabilityStatus: 'available' }), true);
  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, null, { sourceStatus: 'OK2S', availabilityStatus: 'incoming' }), false);
  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, null, { sourceStatus: 'Sẵn', availabilityStatus: 'incoming' }), false);
  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, null, { sourceStatus: 'OK2S', availabilityStatus: 'available' }), false);
  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, null, { sourceStatus: 'Sẵn', availabilityStatus: 'allocated' }), false);
  assert.equal(await policies.vehicles.allowTransition({ id: saleId }, null, { sourceStatus: 'Sẵn', availabilityStatus: 'available' }), false);
  assert.equal(await policies.vehicles.allowTransition({ id: adminId }, { id: 'veh-1' }, { sourceStatus: 'Sẵn', availabilityStatus: 'available' }), false);
});

test('Admin create-vehicle modal on /stock filters active variants and active variant-color pairs', { skip: !fs.existsSync(chrome), timeout: 60000 }, async () => {
  const adminToken = 'b'.repeat(43);
  const adminUid = '11111111-1111-4111-8111-111111111112';
  const modelActiveId = '33333333-3333-4333-8333-333333333311';
  const modelDiscontinuedId = '33333333-3333-4333-8333-333333333312';
  const varAId = '44444444-4444-4444-8444-444444444411';
  const varBId = '44444444-4444-4444-8444-444444444412';
  const varCId = '44444444-4444-4444-8444-444444444413';
  const varDId = '44444444-4444-4444-8444-444444444414';
  const varEId = '44444444-4444-4444-8444-444444444415';
  const col1Id = '55555555-5555-4555-8555-555555555511';
  const col2Id = '55555555-5555-4555-8555-555555555512';
  const col3Id = '55555555-5555-4555-8555-555555555513';
  const col4Id = '55555555-5555-4555-8555-555555555514';

  const tokensMap = {
    [createHash('sha256').update(adminToken).digest('hex')]: { id: adminUid, username: 'admin', fullName: 'Admin PMF', roles: ['admin'] },
  };
  const server = makeAuthServer(tokensMap).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;

  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const ctx = await browser.newContext();
    await ctx.addCookies([{ name: 'pmf_session', value: adminToken, url: base }]);
    const page = await ctx.newPage();

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/v1/auth/me') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { user: { id: adminUid, fullName: 'Admin PMF' }, roles: ['admin'], permissions: [], csrfToken: 'test-csrf' } }),
        });
      }
      if (url.pathname === '/api/v1/vehicle-models') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: modelActiveId, code: 'RANGER', name: 'Ford Ranger', catalogStatus: 'active', isActive: true },
              { id: modelDiscontinuedId, code: 'FIESTA', name: 'Ford Fiesta', catalogStatus: 'discontinued', isActive: false },
            ],
            meta: { total: 2, page: 1, totalPages: 1 },
          }),
        });
      }
      if (url.pathname === '/api/v1/vehicle-variants') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: varAId, modelId: modelActiveId, modelCode: 'RNG-A', name: 'Variant A', catalogStatus: 'active', isActive: true },
              { id: varBId, modelId: modelActiveId, modelCode: 'RNG-B', name: 'Variant B', catalogStatus: 'active', isActive: true },
              { id: varCId, modelId: modelActiveId, modelCode: 'RNG-C', name: 'Variant C (No Color)', catalogStatus: 'active', isActive: true },
              { id: varDId, modelId: modelActiveId, modelCode: 'RNG-D', name: 'Variant D (Procurement)', catalogStatus: 'procurement_only', isActive: false },
              { id: varEId, modelId: modelDiscontinuedId, modelCode: 'FIE-E', name: 'Variant E (Discontinued Model)', catalogStatus: 'active', isActive: true },
            ],
            meta: { total: 5, page: 1, totalPages: 1 },
          }),
        });
      }
      if (url.pathname === '/api/v1/colors') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: col1Id, code: 'C1', name: 'Trắng', isActive: true },
              { id: col2Id, code: 'C2', name: 'Đỏ', isActive: true },
              { id: col3Id, code: 'C3', name: 'Xám (Ngừng)', isActive: false },
              { id: col4Id, code: 'C4', name: 'Xanh', isActive: true },
            ],
            meta: { total: 4, page: 1, totalPages: 1 },
          }),
        });
      }
      if (url.pathname === '/api/v1/variant-colors') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: randomUUID(), variantId: varAId, colorId: col1Id, catalogStatus: 'active', isActive: true },
              { id: randomUUID(), variantId: varAId, colorId: col2Id, catalogStatus: 'discontinued', isActive: false },
              { id: randomUUID(), variantId: varAId, colorId: col3Id, catalogStatus: 'active', isActive: true },
              { id: randomUUID(), variantId: varBId, colorId: col4Id, catalogStatus: 'active', isActive: true },
              { id: randomUUID(), variantId: varDId, colorId: col1Id, catalogStatus: 'active', isActive: true },
              { id: randomUUID(), variantId: varEId, colorId: col1Id, catalogStatus: 'active', isActive: true },
            ],
            meta: { total: 6, page: 1, totalPages: 1 },
          }),
        });
      }
      if (url.pathname === '/api/v1/ford-order-requests/incoming-summary') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              asOf: new Date().toISOString(),
              filters: { modelId: null, periodType: 'all', year: null, month: null, quarter: null },
              availableYears: [2026],
              totals: { itemCount: 0, openItemCount: 1, availableSlotItemCount: 1, soldOutItemCount: 0, totalOrdered: 1, totalReceived: 0, totalPendingArrival: 1, totalRemainingSlots: 1 },
              configs: [],
              items: [],
            },
          }),
        });
      }
      if (url.pathname === '/api/v1/sales-stock/incoming') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) });
      }
      if (url.pathname === '/api/v1/stock') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ data: { asOf: new Date().toISOString(), summary: { available: 0, sourceReady: 0, held: 0, onHand: 0, incoming: 0, unknown: 0 }, items: [] } }),
        });
      }
      if (url.pathname === '/api/v1/notifications/unread-count') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { count: 0 } }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, totalPages: 1 } }) });
    });

    const getSelectValues = sel => page.locator(sel).evaluate(el => Array.from(el.options).map(o => o.value));

    // 1. /stock modal
    await page.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#btn-open-create-vehicle', { timeout: 10000 });
    await page.waitForFunction(() => Boolean(document.querySelector('#kpi-overview-available')), { timeout: 10000 });
    await page.locator('#btn-open-create-vehicle').click();
    await page.waitForSelector('#modal-vehicle-create.is-open', { timeout: 5000 });

    assert.deepEqual(await getSelectValues('#create-veh-variant'), [varAId, varBId]);
    assert.deepEqual(await getSelectValues('#create-veh-color'), [col1Id]);
    assert.equal(await page.locator('#create-veh-color').inputValue(), col1Id);

    await page.locator('#create-veh-variant').selectOption(varBId);
    assert.deepEqual(await getSelectValues('#create-veh-color'), [col4Id]);
    assert.equal(await page.locator('#create-veh-color').inputValue(), col4Id);

    await ctx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
