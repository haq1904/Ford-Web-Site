'use strict';

const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, login } = require('./helpers');

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(90000);

test('PROD-UI: Admin 5 KPI + tab Xe Đang Về + bộ lọc tháng/quý, bỏ OK2S thủ công, và Sale tab lazy Xe Đang Về không lộ số lượng/giá sỉ', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('ADMIN') || !credentials('SALE'), 'BLOCKED: PMF_BASE_URL, ADMIN and SALE credentials required');

  const adminSess = await login(browser, 'ADMIN', testInfo);
  const adminErrors = [];
  adminSess.page.on('pageerror', err => adminErrors.push(err.message));

  try {
    const admin = adminSess.page;
    await admin.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await expect(admin.locator('#kpi-card-overview-incoming')).toBeVisible({ timeout: 20000 });
    await expect(admin.locator('#kpi-overview-incoming')).toContainText(/\d+\s*Xe|Chưa có thông tin/, { timeout: 15000 });
    await expect(admin.locator('#stock-overview-aux')).not.toContainText(/OK2S/i);
    await expect(admin.locator('#tab-stock-incoming-orders')).toBeVisible({ timeout: 20000 });

    // Switch to Admin Incoming Orders tab & check period filter controls
    await admin.locator('#tab-stock-incoming-orders').click();
    await expect(admin.locator('#panel-stock-incoming-orders')).toBeVisible();
    await expect(admin.locator('#incoming-orders-period-type')).toBeVisible();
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
    await admin.locator('#btn-close-create-vehicle').click();

    // Open first model tile -> lazy tab #tab-line-incoming switches cleanly (model-specific variant/color filter)
    const adminFirstTile = admin.locator('#sales-model-grid .sales-model-tile').first();
    if (await adminFirstTile.count()) {
      await adminFirstTile.click();
      await expect(admin.locator('#tab-line-vehicles')).toBeVisible({ timeout: 10000 });
      await expect(admin.locator('#tab-line-incoming')).toBeVisible();
      await admin.locator('#tab-line-incoming').click();
      await expect(admin.locator('#panel-line-incoming')).toBeVisible();
      await expect(admin.locator('#line-incoming-variant-filter')).toBeVisible();
      await expect(admin.locator('#line-incoming-content')).toBeVisible({ timeout: 15000 });
    }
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
    await expect(sale.locator('#sales-incoming-section')).toHaveCount(0);
    await expect(sale.locator('#kpi-card-overview-incoming')).toHaveCount(0);

    const saleFirstTile = sale.locator('#sales-model-grid .sales-model-tile').first();
    if (await saleFirstTile.count()) {
      await saleFirstTile.click();
      await expect(sale.locator('#tab-line-vehicles')).toBeVisible({ timeout: 10000 });
      await expect(sale.locator('#tab-line-incoming')).toBeVisible();
      await sale.locator('#tab-line-incoming').click();
      await expect(sale.locator('#panel-line-incoming')).toBeVisible();
      await expect(sale.locator('#line-incoming-content')).toBeVisible({ timeout: 15000 });
      const lineIncomingText = await sale.locator('#line-incoming-content').innerText();
      expect(lineIncomingText).not.toMatch(/wsPrice|Giá sỉ|Còn trống:|FORD-/i);
    }

    await sale.goto(`${baseUrl()}/orders/create?mode=waiting`, { waitUntil: 'domcontentloaded' });
    await expect(sale.locator('#order-wizard-form')).toBeVisible({ timeout: 20000 });
    expect(saleErrors).toEqual([]);
  } finally {
    await saleSess.context.close();
  }
});
