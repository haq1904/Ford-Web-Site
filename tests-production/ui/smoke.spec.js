'use strict';

const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, fixtureId, login, taggedFixture, openOrder } = require('./helpers');

// Disable automatic traces/screenshots/videos: authenticated pages may contain
// customer data or session secrets. Collect sanitized evidence separately.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(90000);
test.skip(!process.env.PMF_BASE_URL, 'BLOCKED: configure the production HTTPS URL before running');

for (const role of ['SALE', 'ACCOUNTANT', 'ADMIN', 'MANAGER', 'REGISTRATION']) {
  test(`P0-01 ${role}: đăng nhập đúng vai trò trên production`, async ({ browser }, testInfo) => {
    test.skip(!process.env.PMF_BASE_URL || !credentials(role), `BLOCKED: PMF_BASE_URL and ${role} credentials required`);
    const { context, page } = await login(browser, role, testInfo);
    try {
      await expect(page).not.toHaveURL(/\/login(?:\?|$)/);
      await expect(page.locator('main')).toBeVisible();
    } finally { await context.close(); }
  });
}

test('V-01: Sale tìm và đọc xe test bằng mã nội bộ', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('SALE') || !process.env.PMF_UI_VEHICLE_ID || !process.env.PMF_RUN_ID,
    'BLOCKED: SALE credentials, PMF_RUN_ID and PMF_UI_VEHICLE_ID are required');
  const id = fixtureId('PMF_UI_VEHICLE_ID');
  const { context, page } = await login(browser, 'SALE', testInfo);
  try {
    const vehicle = await taggedFixture(page, 'vehicles', id);
    expect(vehicle.internalCode, 'Fixture needs an existing internal code').toBeTruthy();
    await page.goto(`${baseUrl()}/vehicles`, { waitUntil: 'domcontentloaded' });
    const filter = page.locator('#vin-filter-internal-code');
    await expect(filter).toBeVisible();
    await filter.fill(vehicle.internalCode);
    await filter.press('Enter');
    await expect(page.getByText(vehicle.internalCode, { exact: true }).first()).toBeVisible({ timeout: 30000 });
  } finally { await context.close(); }
});

for (const [name, code] of [
  ['PMF_UI_CONTRACT_INDIVIDUAL_CASH_ORDER_ID', 'individual_cash'],
  ['PMF_UI_CONTRACT_INDIVIDUAL_LOAN_ORDER_ID', 'individual_bank_loan'],
  ['PMF_UI_CONTRACT_COMPANY_CASH_ORDER_ID', 'company_cash'],
  ['PMF_UI_CONTRACT_COMPANY_LOAN_ORDER_ID', 'company_bank_loan'],
]) {
  test(`C-01: giao diện hiển thị tổ hợp mẫu ${code}`, async ({ browser }, testInfo) => {
    test.skip(!process.env.PMF_BASE_URL || !credentials('SALE') || !process.env.PMF_RUN_ID || !process.env[name],
      `BLOCKED: SALE credentials, PMF_RUN_ID and ${name} are required`);
    const id = fixtureId(name);
    const { context, page } = await login(browser, 'SALE', testInfo);
    try {
      await taggedFixture(page, 'orders', id);
      await openOrder(page, id);
      await expect(page.locator('#contract-section-body')).toContainText(code, { timeout: 30000 });
      await expect(page.locator('#contract-section-body')).toContainText(/không cho phép chỉnh sửa|điều khoản.*cố định/i);
      // This only checks the selected label, not PDF generation or signed terms.
    } finally { await context.close(); }
  });
}

test('SEC-01: Sale B không thể đọc chi tiết đơn test của Sale A', async ({ browser }, testInfo) => {
  test.skip(!process.env.PMF_BASE_URL || !credentials('SALE') || !credentials('SALE_B') || !process.env.PMF_RUN_ID || !process.env.PMF_UI_PRIVATE_ORDER_ID,
    'BLOCKED: two Sale accounts, PMF_RUN_ID and PMF_UI_PRIVATE_ORDER_ID are required');
  const id = fixtureId('PMF_UI_PRIVATE_ORDER_ID');
  const owner = await login(browser, 'SALE', testInfo);
  let other;
  try {
    other = await login(browser, 'SALE_B', testInfo);
    await taggedFixture(owner.page, 'orders', id);
    const ownerMe = await (await owner.page.request.get(`${baseUrl()}/api/v1/auth/me`)).json();
    const otherMe = await (await other.page.request.get(`${baseUrl()}/api/v1/auth/me`)).json();
    expect(ownerMe.data.user.id, 'Sale A and Sale B must be distinct').not.toBe(otherMe.data.user.id);
    const denied = await other.page.request.get(`${baseUrl()}/api/v1/orders/${id}`);
    expect([403, 404]).toContain(denied.status());
    await other.page.goto(`${baseUrl()}/orders/${id}`, { waitUntil: 'domcontentloaded' });
    await expect(other.page.getByText(/không thể mở đơn hàng/i)).toBeVisible({timeout:30000});
  } finally { await Promise.all([owner.context.close(), ...(other ? [other.context.close()] : [])]); }
});
