'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const holdId = '11111111-1111-4111-8111-111111111111';
const vehicleId = '22222222-2222-4222-8222-222222222222';
const variantId = '33333333-3333-4333-8333-333333333333';
const colorId = '44444444-4444-4444-8444-444444444444';
const orderId = '55555555-5555-4555-8555-555555555555';

async function fixture(browser, template, viewport = { width: 1280, height: 900 }) {
  const html = await ejs.renderFile(template, { title: 'Kiểm thử', ssrAuth: { authenticated: false, capabilities: {} } });
  const page = await browser.newPage({ viewport });
  await page.addInitScript(({ holdId, vehicleId, variantId, colorId, orderId }) => {
    const future = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const hold = { id: holdId, vehicleId, orderId: null, endedAt: null, expiresAt: future, serverTime: new Date().toISOString(), vehicleInternalCode: 'TEST-01' };
    const attached = { ...hold, id: '66666666-6666-4666-8666-666666666666', orderId, vehicleInternalCode: 'TEST-02' };
    const vehicle = { id: vehicleId, variantId, colorId, internalCode: 'TEST-01', vin: 'TESTVIN1234567890', availabilityStatus: 'available', sourceStatus: 'Sẵn' };
    const keys = new Map();
    window.__holdTest = { failNext: false, calls: [], active: true, hold };
    window.pmfApi = {
      ensureSession: async () => ({ user: { id: 'sale', fullName: 'Sale' }, roles: ['sale'] }),
      getCapabilities: () => ({ canCreateOrder: true, canHoldVehicle: true }),
      getVehicleModels: async () => ({ data: [{ id: 'm1', name: 'Ranger' }] }),
      getVehicleVariants: async () => ({ data: [{ id: variantId, modelId: 'm1', name: 'Ranger', approvedRetailPrice: '100000.00' }] }),
      getColors: async () => ({ data: [{ id: colorId, name: 'Trắng' }] }),
      getVariantColors: async () => ({ data: [{ variantId, colorId, approvedRetailPrice: '100000.00' }] }),
      getCustomers: async () => ({ data: [] }), getStock: async () => ({ data: { items: [] } }),
      getVehicles: async () => ({ data: [], meta: { total: 0, totalPages: 1 } }),
      getSalesStockVehicles: async () => ({ data: [
        { ...vehicle, salesStatus: 'available' },
        { ...vehicle, id: '77777777-7777-4777-8777-777777777777', internalCode: 'HELD-01', vin: 'VIN-HELD', salesStatus: 'held' },
      ], meta: { total: 2, totalPages: 1 } }),
      getVehicleHold: async () => ({ data: { ...hold } }), getVehicle: async () => ({ data: vehicle }),
      getActiveVehicleHolds: async () => ({ data: [...(window.__holdTest.active ? [hold] : []), attached] }),
      createIntentKey: scope => { if (!keys.has(scope)) keys.set(scope, `key-${scope}`); return keys.get(scope); },
      clearIntentKey: scope => keys.delete(scope),
      cancelVehicleHold: async (id, key) => {
        window.__holdTest.calls.push({ id, key });
        if (window.__holdTest.failNext) { window.__holdTest.failNext = false; throw new Error('Mất kết nối'); }
        window.__holdTest.active = false;
        return { data: { ...hold, endedAt: new Date().toISOString(), endReason: 'cancelled' } };
      },
      formatApiError: e => e.message || String(e), formatMoney: value => String(value || '0'),
      addMoney: (a, b) => String(Number(a || 0) + Number(b || 0)),
      subMoney: (a, b) => String(Number(a || 0) - Number(b || 0)),
      mulMoneyQty: (a, b) => String(Number(a || 0) * Number(b || 0)),
      compareMoney: (a, b) => Math.sign(Number(a || 0) - Number(b || 0)),
      formatDateVi: value => String(value || ''), normalizeRole: value => value,
    };
  }, { holdId, vehicleId, variantId, colorId, orderId });
  await page.route('http://preview.local/**', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/stock' || url.pathname === '/orders/create') return route.fulfill({ body: html, contentType: 'text/html' });
    if (url.pathname === '/js/api.js') return route.fulfill({ body: '', contentType: 'text/javascript' });
    const file = path.join(process.cwd(), 'public', decodeURIComponent(url.pathname));
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file });
    return route.fulfill({ status: 404, body: '' });
  });
  return page;
}

test('Sale có thể hủy giữ xe chưa gắn đơn từ tồn kho, retry cùng key và không hủy xe đã gắn đơn', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await fixture(browser, 'views/vehicles/stock.ejs');
  try {
    await page.goto('http://preview.local/stock');
    await page.locator('.sales-cancel-hold').waitFor({ state: 'visible' });
    assert.equal(await page.locator('.sales-cancel-hold').count(), 1);
    assert.equal(await page.locator('#sales-active-holds-list a[href^="/orders/"]').count(), 2);
    await page.locator('.sales-cancel-hold').click();
    await page.locator('#pmf-modal-cancel-btn').click();
    assert.equal(await page.evaluate(() => window.__holdTest.calls.length), 0);
    await page.evaluate(() => { window.__holdTest.failNext = true; });
    await page.locator('.sales-cancel-hold').click();
    await page.locator('#pmf-modal-confirm-btn').click();
    await page.waitForFunction(() => window.__holdTest.calls.length === 1);
    await page.locator('#pmf-modal-confirm-btn').click();
    await page.waitForFunction(() => window.__holdTest.calls.length === 2);
    await page.waitForFunction(() => !window.__holdTest.active);
    const calls = await page.evaluate(() => window.__holdTest.calls);
    assert.equal(calls[0].id, holdId);
    assert.equal(calls[0].key, calls[1].key);
    await page.waitForFunction(() => document.querySelectorAll('.sales-cancel-hold').length === 0);
  } finally { await page.close(); await browser.close(); }
});

test('Hủy giữ xe khi tạo đơn giữ lại nội dung đã nhập', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await fixture(browser, 'views/orders/create.ejs', { width: 390, height: 844 });
  page.setDefaultTimeout(5000);
  try {
    await page.goto(`http://preview.local/orders/create?holdId=${holdId}`);
    try { await page.locator('#btn-cancel-vehicle-hold').waitFor({ state: 'visible' }); }
    catch (err) { throw new Error(`${err.message}: ${await page.locator('#creation-error-banner').textContent()}`); }
    await page.locator('#cust-name').fill('Khách thử nghiệm');
    await page.locator('#btn-cancel-vehicle-hold').click();
    await page.locator('#pmf-modal-confirm-btn').click();
    await page.waitForFunction(() => !window.__holdTest.active);
    await page.waitForFunction(() => !document.getElementById('btn-cancel-vehicle-hold'));
    assert.equal(await page.locator('#cust-name').inputValue(), 'Khách thử nghiệm');
    assert.equal(new URL(page.url()).searchParams.get('mode'), 'waiting');
  } finally { await page.close(); await browser.close(); }
});

test('Tồn kho Sale hiển thị xe đang giữ và không cho giữ lại', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await fixture(browser, 'views/vehicles/stock.ejs');
  try {
    await page.goto('http://preview.local/stock');
    await page.locator('.sales-model-tile').first().click();
    const held = page.locator('#sales-vehicle-body tr').filter({ hasText: 'HELD-01' });
    await held.waitFor({ state: 'visible' });
    assert.equal(await held.locator('.sales-held-badge').textContent(), 'Đang được giữ');
    assert.equal(await held.locator('.sales-hold').count(), 0);
    assert.equal(await page.locator('#sales-vehicle-body tr').filter({ hasText: 'TEST-01' }).locator('.sales-hold').count(), 1);
    await held.locator('.sales-view').click();
    assert.match(await page.locator('#pmf-modal-body').textContent(), /Đang được giữ/);
    assert.match(await page.locator('#pmf-modal-body').textContent(), /100000\.00/);
  } finally { await page.close(); await browser.close(); }
});
