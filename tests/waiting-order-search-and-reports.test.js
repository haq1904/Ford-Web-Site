'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { chromium } = require('@playwright/test');
const { createApp } = require('../src/app');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('waiting order vehicle combobox searches >100 variants, resists stale responses, updates color/price without wsPrice or holds', { skip: !fs.existsSync(chrome), timeout: 45000 }, async () => {
  const token = 'w'.repeat(43);
  const hash = createHash('sha256').update(token).digest('hex');
  const saleUid = '11111111-1111-4111-8111-111111111111';
  const model1Id = '22222222-2222-4222-8222-222222222201';
  const model2Id = '22222222-2222-4222-8222-222222222202';
  const color1Id = '33333333-3333-4333-8333-333333333301';
  const color2Id = '33333333-3333-4333-8333-333333333302';

  // Generate 105 variants so the target variant (#105) sits strictly outside the initial page-1 100-item slice
  const allVariants = Array.from({ length: 105 }, (_, i) => {
    const idx = i + 1;
    const isTarget = idx === 105;
    return {
      id: `44444444-4444-4444-8444-${String(idx).padStart(12, '0')}`,
      modelId: isTarget ? model2Id : model1Id,
      modelName: isTarget ? 'Ford Everest' : 'Ford Ranger',
      modelCode: isTarget ? 'EV-PLAT-105' : `RNG-${idx}`,
      name: isTarget ? 'Platinum V6 3.0L 4WD' : `Ranger Trim ${idx}`,
      isActive: true,
    };
  });
  const targetVariant = allVariants[104];

  const store = {
    async getSession(h) {
      return h === hash ? { id: saleUid, username: 'sale', full_name: 'Sale Test', is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600_000).toISOString() } : null;
    },
    async getRolesAndPermissions() {
      return { roles: ['sale'], permissions: [] };
    },
  };

  const server = createApp({
    config: { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 },
    store,
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  const searchQueries = [];
  const holdCalls = [];

  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext();
    await context.addCookies([{ name: 'pmf_session', value: token, url: base }]);
    const page = await context.newPage();

    await page.route('**/api/v1/**', async route => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.pathname.endsWith('/auth/me')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { user: { id: saleUid, fullName: 'Sale Test' }, roles: ['sale'], permissions: [], csrfToken: 'test' } }) });
      }
      if (url.pathname.endsWith('/customers')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) });
      }
      if (url.pathname.endsWith('/vehicle-models')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: model1Id, code: 'RANGER', name: 'Ford Ranger', isActive: true }, { id: model2Id, code: 'EVEREST', name: 'Ford Everest', isActive: true }], meta: { total: 2 } }) });
      }
      if (url.pathname.endsWith('/vehicle-variants')) {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        searchQueries.push(q);
        // Simulate out-of-order response: slow stale 'ran' query resolves after fast 'everest' query
        if (q === 'ran') {
          await new Promise(r => setTimeout(r, 180));
        }
        const filtered = q
          ? allVariants.filter(v => `${v.modelName} ${v.name} ${v.modelCode}`.toLowerCase().includes(q))
          : allVariants.slice(0, 100);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: filtered.slice(0, 30), meta: { page: 1, pageSize: 30, total: filtered.length, totalPages: Math.ceil(filtered.length / 30) } }) });
      }
      if (url.pathname.endsWith('/colors')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: color1Id, code: 'WHT', name: 'Trắng', isActive: true }, { id: color2Id, code: 'BLK', name: 'Đen Panther', isActive: true }], meta: { total: 2 } }) });
      }
      if (url.pathname.endsWith('/variant-colors')) {
        const vId = url.searchParams.get('variantId');
        const rows = vId === targetVariant.id
          ? [{ variantId: targetVariant.id, colorId: color2Id, isActive: true, approvedRetailPrice: '1799000000.00' }]
          : [{ variantId: allVariants[0].id, colorId: color1Id, isActive: true, approvedRetailPrice: '979000000.00' }];
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: rows, meta: { total: rows.length } }) });
      }
      if (url.pathname.endsWith('/stock')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { items: [] } }) });
      }
      if (url.pathname.endsWith('/vehicles')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0 } }) });
      }
      if (url.pathname.includes('/holds')) {
        holdCalls.push(url.pathname);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
    });

    await page.goto(`${base}/orders/create?mode=waiting`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#wizard-step-1', { state: 'visible', timeout: 10000 });
    await page.locator('#cust-name').fill('Nguyễn Văn A');
    await page.locator('#cust-phone').fill('0909123456');
    await page.locator('#cust-idcard').fill('079088001122');
    await page.locator('#cust-address').fill('123 Lê Lợi, Q1');
    await page.locator('#wizard-btn-next').click();
    await page.waitForSelector('#wizard-step-2', { state: 'visible', timeout: 10000 });

    // Free-typed unconfirmed text must block Step 2 advance
    const searchInput = page.locator('#vehicle-variant-search');
    await searchInput.fill('Xe tu go khong ton tai');
    await page.waitForTimeout(320);
    assert.match(await page.locator('#vehicle-variant-listbox').innerText(), /Không tìm thấy dòng xe/);
    await page.locator('#wizard-btn-next').click();
    assert.equal(await page.locator('#wizard-step-3').isVisible(), false, 'Unselected freetext must not advance to step 3');
    assert.match(await page.locator('#err-variantId').innerText(), /hợp lệ từ danh sách gợi ý/);

    // Quick chip click fills & queries without waiting
    await page.locator('[data-quick-chip="Everest"]').click();
    await page.waitForFunction(() => document.querySelector('#vehicle-variant-listbox')?.innerText?.includes('Platinum V6'), { timeout: 5000 });
    assert.ok((await page.locator('#vehicle-variant-listbox mark.pmf-search-mark').count()) > 0);

    // Rapid typing: slow 'ran' response must NOT overwrite fast 'everest' response
    await searchInput.fill('ran');
    await page.waitForTimeout(270);
    await searchInput.fill('everest');
    await page.waitForTimeout(450);
    const listboxText = await page.locator('#vehicle-variant-listbox').innerText();
    assert.match(listboxText, /Platinum V6 3\.0L 4WD/);
    assert.equal(listboxText.includes('Ranger Trim 1'), false, 'Stale Ranger response must not overwrite Everest suggestions');

    // Select with keyboard Enter
    await searchInput.press('Enter');
    await page.waitForFunction(() => document.getElementById('vehicle-model-select')?.value?.endsWith('000000000105'), { timeout: 5000 });
    assert.equal(await page.locator('#vehicle-model-select').inputValue(), targetVariant.id);
    assert.equal(await page.locator('#vehicle-color-select').inputValue(), color2Id);
    assert.match(await page.locator('#display-list-price').innerText(), /1\.799\.000\.000/);
    assert.equal(holdCalls.length, 0, 'Waiting order search must never call vehicle holds API');

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('admin and manager view delivered vehicle sales report with top models and BigInt totals', { skip: !fs.existsSync(chrome), timeout: 45000 }, async () => {
  const token = 'r'.repeat(43);
  const hash = createHash('sha256').update(token).digest('hex');
  const adminUid = '11111111-1111-4111-8111-111111111111';
  const store = {
    async getSession(h) {
      return h === hash ? { id: adminUid, username: 'admin', full_name: 'Nguyễn Minh Quân', is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600_000).toISOString() } : null;
    },
    async getRolesAndPermissions() {
      return { roles: ['admin'], permissions: [] };
    },
  };
  const server = createApp({
    config: { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 },
    store,
  }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext();
    await context.addCookies([{ name: 'pmf_session', value: token, url: base }]);
    const page = await context.newPage();

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/me')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { user: { id: adminUid, fullName: 'Nguyễn Minh Quân' }, roles: ['admin'], permissions: [], csrfToken: 'test' } }) });
      }
      if (url.pathname.endsWith('/reports/sales')) {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              period: { from: '2026-12-01', to: '2026-12-31', timeZone: 'Asia/Ho_Chi_Minh' },
              summary: {
                deliveredVehicles: 3,
                deliveredSalesAmount: '4448500000.00',
                missingCompletedAtCount: 0,
              },
              rows: [
                { saleId: 's1', saleName: 'Phạm Hoàng Nam', orderCount: 2, completedVehicles: 2, salesAmount: '3497000000.00', commissionAmount: null },
                { saleId: 's2', saleName: 'Võ Thanh Tùng', orderCount: 1, completedVehicles: 1, salesAmount: '951500000.00', commissionAmount: null },
              ],
              byModel: [
                { modelId: 'm1', modelCode: 'EVEREST', modelName: 'Ford Everest', deliveredCount: 2, salesAmount: '3497000000.00' },
                { modelId: 'm2', modelCode: 'TRANSIT', modelName: 'Ford Transit', deliveredCount: 1, salesAmount: '951500000.00' },
              ],
              byVariant: [
                { modelId: 'm1', modelName: 'Ford Everest', variantId: 'v1', variantCode: 'EV-PLAT', variantName: 'Platinum 4x4', colorId: 'c1', colorName: 'Trắng Ngọc Trai', deliveredCount: 2, salesAmount: '3497000000.00' },
              ],
              generatedAt: '2026-12-04T07:00:00.000Z',
            },
          }),
        });
      }
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
    });

    await page.goto(`${base}/reports/sales`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=4.448.500.000', { timeout: 10000 });
    assert.match(await page.locator('#kpi-sales-vehicles').innerText(), /3 Xe/);
    assert.match(await page.locator('#kpi-sales-orders').innerText(), /Ford Everest/);
    assert.match(await page.locator('#model-distribution-container').innerText(), /Ford Everest/);
    assert.match(await page.locator('#variant-breakdown-container').innerText(), /Platinum 4x4/);
    assert.match(await page.locator('#leaderboard-table-body').innerText(), /Phạm Hoàng Nam/);
    assert.match(await page.locator('#reports-metric-notice').innerText(), /không khẳng định là tiền công ty đã thực thu/);

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
