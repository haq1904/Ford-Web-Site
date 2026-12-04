'use strict';
const { test, expect } = require('@playwright/test');
const { existsSync } = require('node:fs');
const { baseUrl, credentials, login } = require('./helpers');

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(120000);

test('B04: Admin xem trước rồi xác nhận nhập xe từ file đại lý trên /stock', async ({ browser }, testInfo) => {
  const path = process.env.PMF_UI_DEALER_IMPORT_XLSX_PATH || process.env.PMF_UI_IMPORT_XLSX_PATH;
  const vin = process.env.PMF_UI_DEALER_IMPORT_VIN || process.env.PMF_UI_IMPORT_VIN;
  test.skip(
    !process.env.PMF_BASE_URL ||
      !process.env.PMF_RUN_ID ||
      process.env.PMF_UI_ALLOW_WRITES !== '1' ||
      process.env.PMF_UI_IMPORT_DEDICATED !== '1' ||
      !credentials('ADMIN') ||
      !path ||
      !vin,
    'BLOCKED: write flag, isolated import declaration, ADMIN, RUN_ID, XLSX path and authorized test VIN required'
  );
  expect(existsSync(path), 'XLSX fixture must exist on the test runner').toBe(true);
  const { context, page } = await login(browser, 'ADMIN', testInfo);
  try {
    const lookupByVin = async () => {
      const res = await page.request.get(`${baseUrl()}/api/v1/vehicles?vin=${encodeURIComponent(vin)}&pageSize=20`);
      expect(res.status()).toBe(200);
      return (await res.json()).data;
    };
    expect(await lookupByVin(), 'test VIN must not already exist before import').toHaveLength(0);

    await page.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await page.locator('#btn-open-dealer-import').click();
    await page.locator('#dealer-import-file').setInputFiles(path);

    const previewResponse = page.waitForResponse(
      r => new URL(r.url()).pathname === '/api/v1/dealer-vehicle-imports/preview' && r.request().method() === 'POST'
    );
    await page.locator('#dealer-import-preview').click();
    const response = await previewResponse;
    expect(response.status()).toBe(201);
    const preview = (await response.json()).data;
    expect(preview.canCommit).toBe(true);
    expect(preview.rows.length).toBeGreaterThanOrEqual(1);
    await expect(page.locator('#dealer-import-rows [data-dealer-field="vin"]').first()).toHaveValue(vin);
    expect(await lookupByVin(), 'preview must not persist vehicle in DB').toHaveLength(0);

    const commitPath = `/api/v1/dealer-vehicle-imports/${preview.importId}/commit`;
    const commitResponsePromise = page.waitForResponse(
      r => new URL(r.url()).pathname === commitPath && r.request().method() === 'POST'
    );
    await page.locator('#dealer-import-commit').click();
    const commitResponse = await commitResponsePromise;
    expect(commitResponse.status()).toBe(200);

    await expect(page.locator('#modal-dealer-import')).not.toHaveClass(/is-open/);
    const vehicles = await lookupByVin();
    expect(vehicles).toHaveLength(1);
    expect(vehicles[0].vin).toBe(vin);
  } finally {
    await context.close();
  }
});

test('B04: file .xlsx đại lý không hợp lệ bị từ chối khi xem trước trên /stock', async ({ browser }, testInfo) => {
  test.skip(
    !process.env.PMF_BASE_URL || !process.env.PMF_RUN_ID || process.env.PMF_UI_ALLOW_WRITES !== '1' || !credentials('ADMIN'),
    'BLOCKED: production URL, write flag, RUN_ID and ADMIN required for dealer import preview'
  );
  const { context, page } = await login(browser, 'ADMIN', testInfo);
  try {
    await page.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await page.locator('#btn-open-dealer-import').click();
    await page.locator('#dealer-import-file').setInputFiles({
      name: `${process.env.PMF_RUN_ID}-invalid.xlsx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: Buffer.from('not an excel file'),
    });
    const response = page.waitForResponse(
      r => new URL(r.url()).pathname === '/api/v1/dealer-vehicle-imports/preview' && r.request().method() === 'POST'
    );
    await page.locator('#dealer-import-preview').click();
    expect((await response).status()).toBeGreaterThanOrEqual(400);
    await expect(page.locator('#dealer-import-message')).toBeVisible();
    await expect(page.locator('#dealer-import-commit')).toBeDisabled();
  } finally {
    await context.close();
  }
});
