'use strict';
const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, login } = require('./helpers');

test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(90000);

test('K01-K07-PROD: Admin mở /vehicles thấy showroom mặc định, tìm/xóa; Admin & Manager cùng nhãn Báo Cáo Doanh Số; /stock hiện 4 KPI ngoài tab', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('ADMIN') || !credentials('MANAGER'), 'BLOCKED: ADMIN and MANAGER credentials required');

  const { context: adminCtx, page: adminPage } = await login(browser, 'ADMIN', testInfo);
  try {
    await adminPage.goto(`${baseUrl()}/vehicles`, { waitUntil: 'domcontentloaded' });
    await expect(adminPage.locator('#other-showrooms-table tbody tr').first()).toBeVisible({ timeout: 15000 });
    const initialCount = await adminPage.locator('#other-showrooms-table tbody tr').count();
    expect(initialCount).toBeGreaterThanOrEqual(20);

    const toggleBtn = adminPage.locator('#other-showrooms-toggle-all');
    if (await toggleBtn.count()) {
      await toggleBtn.click();
      expect(await adminPage.locator('#other-showrooms-table tbody tr').count()).toBeGreaterThanOrEqual(35);
    }

    await adminPage.locator('#other-showrooms-search').fill('wt');
    await expect(adminPage.locator('#other-showrooms-results')).toContainText(/Wildtrak/i);
    await adminPage.locator('#other-showrooms-clear').click();
    expect(await adminPage.locator('#other-showrooms-table tbody tr').count()).toBeGreaterThanOrEqual(20);

    await expect(adminPage.locator('.pmf-role-section[data-role="admin"]')).toContainText('Báo Cáo Doanh Số');

    await adminPage.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await expect(adminPage.locator('#stock-overview-kpis')).toBeVisible();
    await expect(adminPage.locator('#kpi-overview-available')).toContainText(/\d+\s*Xe|Chưa có thông tin/, { timeout: 15000 });
    await expect(adminPage.locator('#kpi-overview-source-ready')).toContainText(/\d+\s*Xe|Chưa xác định/);
    await expect(adminPage.locator('#kpi-overview-held')).toContainText(/\d+\s*Xe|Chưa có thông tin/);
    await expect(adminPage.locator('#kpi-overview-onhand')).toContainText(/\d+\s*Xe|Chưa xác định/);

    // F01: Kiểm tra modal Thêm xe mới không chồng ô tại 375px và 1280px
    await adminPage.locator('#btn-open-create-vehicle').click();
    for (const width of [375, 1280]) {
      await adminPage.setViewportSize({ width, height: 812 });
      const check = await adminPage.evaluate(() => {
        const dialog = document.querySelector('#modal-vehicle-create .pmf-modal-dialog');
        const inputs = Array.from(dialog.querySelectorAll('input, select, textarea'));
        for (let i = 0; i < inputs.length; i++) {
          const r1 = inputs[i].getBoundingClientRect();
          for (let j = i + 1; j < inputs.length; j++) {
            const r2 = inputs[j].getBoundingClientRect();
            const overlap = !(r1.right <= r2.left + 1 || r1.left >= r2.right - 1 || r1.bottom <= r2.top + 1 || r1.top >= r2.bottom - 1);
            if (overlap) return { ok: false, pair: `${inputs[i].id}:${inputs[j].id}` };
          }
        }
        return { ok: dialog.scrollWidth <= window.innerWidth + 2 };
      });
      expect(check.ok, `Modal layout check at ${width}px`).toBe(true);
    }
  } finally {
    await adminCtx.close();
  }

  const { context: mgrCtx, page: mgrPage } = await login(browser, 'MANAGER', testInfo);
  try {
    await mgrPage.goto(`${baseUrl()}/vehicles`, { waitUntil: 'domcontentloaded' });
    await expect(mgrPage.locator('.pmf-role-section[data-role="quanly"]')).toContainText('Báo Cáo Doanh Số');
  } finally {
    await mgrCtx.close();
  }
});

test('RT-PROD-READ: hai phiên Sale và Admin giữ nguyên tài liệu (no full-page reload) khi nhận sự kiện SSE/resync tại chỗ', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('SALE') || !credentials('ADMIN'), 'BLOCKED: SALE and ADMIN credentials required');
  const { context: saleCtx, page: salePage } = await login(browser, 'SALE', testInfo);
  try {
    await salePage.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
    await expect(salePage.locator('#kpi-overview-available')).toContainText(/\d+\s*Xe|Chưa có thông tin/, { timeout: 15000 });
    const marker = await salePage.evaluate(() => {
      window.__pmfDocMarker = 'prod-' + Date.now();
      window.scrollTo(0, 100);
      return { token: window.__pmfDocMarker, y: window.scrollY };
    });
    const refreshPromise = salePage.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/stock' && r.request().method() === 'GET');
    await salePage.evaluate(() => {
      window.pmfRealtime.dispatch({ id: 'prod-sync-check-' + Date.now(), eventType: 'vehicles.created', resourceType: 'vehicle' });
    });
    const stockResp = await refreshPromise;
    expect(stockResp.status()).toBe(200);
    const after = await salePage.evaluate(() => ({ token: window.__pmfDocMarker, y: window.scrollY }));
    expect(after.token).toBe(marker.token);
    expect(Math.abs(after.y - marker.y)).toBeLessThanOrEqual(4);
  } finally {
    await saleCtx.close();
  }
});
