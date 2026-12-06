'use strict';

const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, login } = require('./helpers');

test('Admin có thể cuộn bảng ngừng kinh doanh trên desktop và điện thoại', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('ADMIN'), 'BLOCKED: production URL and Admin test account required');
  for (const viewport of [{ width: 1280, height: 720 }, { width: 375, height: 667 }]) {
    const { context, page } = await login(browser, 'ADMIN', testInfo);
    try {
      await page.setViewportSize(viewport);
      await Promise.all([
        page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/ford-order-requests' && response.status() === 200, { timeout: 30000 }),
        page.goto(`${baseUrl()}/ford-orders`, { waitUntil: 'domcontentloaded' }),
      ]);
      await page.locator('#btn-open-catalog-lifecycle').click();
      const dialog = page.locator('#modal-catalog-lifecycle');
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute('aria-hidden', 'false');
      await expect(dialog.locator('.btn-toggle-catalog-status').first()).toBeVisible({ timeout: 30000 });
      const body = dialog.locator('.pmf-modal-body');
      await body.evaluate(element => { element.scrollTop = element.scrollHeight; });
      const dimensions = await body.evaluate(element => ({
        scrollTop: element.scrollTop,
        scrollHeight: element.scrollHeight,
        clientHeight: element.clientHeight,
      }));
      expect(dimensions.scrollHeight).toBeGreaterThan(dimensions.clientHeight);
      expect(dimensions.scrollTop).toBeGreaterThan(0);
      await expect(dialog.locator('#btn-cancel-catalog-lifecycle')).toBeVisible();
      await dialog.locator('#btn-cancel-catalog-lifecycle').click();
      await expect(dialog).toHaveAttribute('aria-hidden', 'true');
    } finally {
      await context.close();
    }
  }
});
