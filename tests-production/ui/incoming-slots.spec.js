'use strict';

const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, login } = require('./helpers');

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(90000);

test('PROD-UI: Admin tab Xe Đang Về trên /stock, bỏ OK2S thủ công, và Sale xem Xe Đang Về không lộ số lượng/giá sỉ', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('ADMIN') || !credentials('SALE'), 'BLOCKED: PMF_BASE_URL, ADMIN and SALE credentials required');

  const adminSess = await login(browser, 'ADMIN', testInfo);
  const adminErrors = [];
  adminSess.page.on('pageerror', err => adminErrors.push(err.message));

  try {
    const admin = adminSess.page;
    await admin.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await expect(admin.locator('#tab-stock-incoming-orders')).toBeVisible({ timeout: 20000 });

    // Switch to Admin Incoming Orders tab
    await admin.locator('#tab-stock-incoming-orders').click();
    await expect(admin.locator('#panel-stock-incoming-orders')).toBeVisible();
    await expect(admin.locator('#incoming-orders-summary-cards')).toBeVisible({ timeout: 15000 });
    await expect(admin.locator('#incoming-orders-tbody')).toBeVisible({ timeout: 15000 });

    // Switch back to Overview and verify OK2S / incoming removed from manual Create Vehicle modal
    await admin.locator('#tab-stock-overview').click();
    await admin.locator('#btn-open-create-vehicle').click();
    await expect(admin.locator('#modal-vehicle-create')).toHaveClass(/is-open/);
    const statusVals = await admin.locator('#create-veh-status option').evaluateAll(opts => opts.map(o => o.value));
    const sourceVals = await admin.locator('#create-veh-source option').evaluateAll(opts => opts.map(o => o.value));
    expect(statusVals).not.toContain('incoming');
    expect(sourceVals).not.toContain('OK2S');
    expect(adminErrors).toEqual([]);
  } finally {
    await adminSess.context.close();
  }

  const saleSess = await login(browser, 'SALE', testInfo);
  const saleErrors = [];
  saleSess.page.on('pageerror', err => saleErrors.push(err.message));

  try {
    const sale = saleSess.page;
    await sale.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await expect(sale.locator('#tab-stock-incoming-orders')).toHaveCount(0);
    await expect(sale.locator('#sales-incoming-section')).toBeVisible({ timeout: 20000 });
    await expect(sale.locator('#sales-incoming-list')).toBeVisible({ timeout: 15000 });

    const sectionText = await sale.locator('#sales-incoming-section').innerText();
    expect(sectionText).not.toMatch(/wsPrice|Giá sỉ|Còn trống:/i);

    await sale.goto(`${baseUrl()}/orders/create?mode=waiting`, { waitUntil: 'domcontentloaded' });
    await expect(sale.locator('#order-wizard-form')).toBeVisible({ timeout: 20000 });
    expect(saleErrors).toEqual([]);
  } finally {
    await saleSess.context.close();
  }
});
