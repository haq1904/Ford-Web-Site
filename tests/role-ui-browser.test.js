'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const { createApp } = require('../src/app');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const uid = '11111111-1111-4111-8111-111111111111';
const orderId = '22222222-2222-4222-8222-222222222222';
const paymentId = '33333333-3333-4333-8333-333333333333';

test('payment actions are visible to accountants but not to managers', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const app = createApp({ config });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, expected] of [['accountant', 1], ['manager', 0]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Test' }, roles: [role], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/payment-requests')) data = [{ id: paymentId, orderId, amount: '100.00', paymentType: 'deposit', status: 'pending' }];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/finance/receipts`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector(`text=PR-${paymentId.slice(0, 8)}`, { timeout: 10000 });
      assert.equal(await page.locator('.btn-confirm-receipt').count(), expected, role);
      assert.equal(await page.locator('.btn-reject-receipt').count(), expected, role);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('registration checklist separates sale submission from assigned staff review', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, assignedTo, saleId, submit, review, capabilities] of [
      ['sale', paymentId, uid, 1, 0], ['sale', paymentId, paymentId, 0, 0],
      ['registration', uid, paymentId, 0, 1], ['registration', paymentId, paymentId, 0, 1],
      ['registration', uid, paymentId, 0, 0, { review: false, submit: false }],
    ]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const itemId = '44444444-4444-4444-8444-444444444444';
      const reg = { id: paymentId, orderId, assignedTo, status: 'accepted' };
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Test' }, roles: [role], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/registration-cases')) data = [reg];
        else if (url.pathname.endsWith(`/registration-cases/${paymentId}/checklist`)) data = [{ id: itemId, documentType: 'Giấy tờ giả lập', status: role === 'sale' ? 'missing' : 'submitted', ...(capabilities ? { actionCapabilities: capabilities } : {}) }];
        else if (url.pathname.endsWith(`/registration-cases/${paymentId}`)) data = reg;
        else if (url.pathname.endsWith(`/orders/${orderId}`)) data = { id: orderId, saleId };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/registration/checklist?caseId=${paymentId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=Giấy tờ giả lập', { timeout: 10000 });
      assert.equal(await page.locator('.btn-submit-cl-doc').count(), submit, `${role} submission`);
      assert.equal(await page.locator('.btn-mark-cl-valid').count(), review, `${role} review`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('user management follows the separate user.manage permission', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [roles, permissions, expected] of [[['admin'], [], false], [['sale'], ['user.manage'], true]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        const data = url.pathname.endsWith('/auth/me')
          ? { user: { id: uid, fullName: 'Test' }, roles, permissions, csrfToken: 'test' } : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: 0 } }) });
      });
      await page.goto(`${base}/admin/users`, { waitUntil: 'domcontentloaded' });
      if (expected) await page.waitForSelector('#btn-create-user:visible');
      else await page.waitForSelector('#admin-access-denied-banner:visible');
      assert.equal(await page.locator('#btn-create-user').isVisible(), expected, roles.join(','));
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('handover action belongs to the assigned sale', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, saleId, expected] of [['sale', uid, 1], ['sale', paymentId, 0], ['manager', uid, 0]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Test' }, roles: [role], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/orders')) data = [{ id: orderId, orderCode: 'HANDOVER-TEST', saleId, status: 'approved' }];
        else if (url.pathname.endsWith(`/orders/${orderId}/handover`)) data = { id: paymentId, orderId, saleId, status: 'draft' };
        else if (url.pathname.endsWith(`/orders/${orderId}`)) data = { id: orderId, orderCode: 'HANDOVER-TEST', saleId, status: 'approved' };
        else if (url.pathname.endsWith(`/handovers/${paymentId}`)) data = { id: paymentId, orderId, saleId, status: 'draft' };
        else if (url.pathname.endsWith('/readiness')) data = { ready: false, blockers: [{ code: 'HANDOVER_PAYMENT_UNMET', message: 'Chưa đủ tiền' }] };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/handover`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=HANDOVER-TEST', { timeout: 10000 });
      assert.equal(await page.locator('.btn-confirm-handover').count(), expected, `${role}, ${saleId}`);
      await page.goto(`${base}/handover/checklist?handoverId=${paymentId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#stage-a-status-badge .pmf-badge', { timeout: 10000 });
      assert.equal(await page.locator('#btn-confirm-inspection').isVisible(), Boolean(expected), `${role} inspection, ${saleId}`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('approval tabs and queue requests follow roles, including combined roles', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const cases = [
      { roles: ['sale'], visible: ['deletions', 'refunds'], denied: ['/order-approval-queue', '/vehicle-proposals', '/ford-order-requests'] },
      { roles: ['admin'], visible: ['orders', 'proposals'], denied: ['/refunds', '/order-deletion-requests', '/ford-order-requests'] },
      { roles: ['admin', 'accountant'], visible: ['orders', 'proposals', 'refunds'], denied: ['/order-deletion-requests', '/ford-order-requests'] },
    ];
    for (const tc of cases) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const requested = [];
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        requested.push(url.pathname);
        const data = url.pathname.endsWith('/auth/me')
          ? { user: { id: uid, fullName: 'Test' }, roles: tc.roles, permissions: [], csrfToken: 'test' }
          : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: 0 } }) });
      });
      await page.goto(`${base}/approvals`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => [...document.querySelectorAll('#hub-tabs button')].some(x => !x.hidden));
      assert.equal(await page.locator('#tab-procurement').count(), 0);
      assert.equal(await page.locator('#tab-other').count(), 0);
      for (const name of ['orders', 'proposals', 'deletions', 'refunds']) {
        assert.equal(await page.locator(`#tab-${name}`).isVisible(), tc.visible.includes(name), `${tc.roles}: ${name}`);
      }
      for (const endpoint of tc.denied) assert.equal(requested.some(p => p.endsWith(endpoint)), false, `${tc.roles}: ${endpoint}`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('registration actions follow role and assignment', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, assignedTo, expected] of [['registration', uid, 1], ['registration', orderId, 0], ['manager', uid, 0], ['admin', orderId, 0]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Test' }, roles: [role], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/registration-cases')) data = [{ id: paymentId, orderId, assignedTo, status: 'pending' }];
        else if (url.pathname.endsWith('/orders')) data = [{ id: orderId, orderCode: 'ORDER-TEST', saleId: uid }];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/registration`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=ORDER-TEST', { timeout: 10000 });
      assert.equal(await page.locator('.btn-update-plate').count(), expected, `${role}, ${assignedTo}`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('profile hides personal sales for non-sale roles without calling personal sales endpoint', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, expectSalesVisible] of [['accountant', false], ['admin', false], ['sale', true]]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      const requested = [];
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        requested.push(url.pathname);
        if (url.pathname.endsWith('/auth/me')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { user: { id: uid, username: `${role}_u`, fullName: `User ${role}`, isActive: true }, roles: [role], permissions: [], csrfToken: 'test' } }),
          });
        }
        if (url.pathname.endsWith('/profile')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            headers: { ETag: '"prof-1"' },
            body: JSON.stringify({ data: { id: uid, username: `${role}_u`, fullName: `User ${role}`, roles: [role], email: 'u@pmf.vn', phone: '0909' } }),
          });
        }
        if (url.pathname.endsWith('/reports/sales/personal')) {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { period: { label: 'Tháng 12/2026' }, scope: { description: 'Cá nhân' }, generatedAt: new Date().toISOString(), metrics: { ordersCreated: 2, listedOrderAmount: '1000.00', netReceipts: '500.00', handoversDelivered: 1 }, definitions: [], unconfiguredMetrics: [] } }),
          });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [] }) });
      });
      await page.goto(`${base}/admin/profile`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(r => document.getElementById('profile-full-name')?.textContent?.includes(`User ${r}`), role);
      assert.equal((await page.content()).includes('Nguyễn Văn Hùng'), false, `${role} profile must never contain fake name`);
      assert.equal(await page.locator('#profile-personal-sales').isVisible(), expectSalesVisible, `${role} personal sales visibility`);
      assert.equal(requested.some(p => p.endsWith('/reports/sales/personal')), expectSalesVisible, `${role} personal sales API call`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('finance loans and invoices enforce role and ownership actions, reject rules, and view-only labels', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, saleId, expectLoanBtn, expectRejectOpt, expectIssueBtn] of [
      ['sale', uid, 1, 0, 0],
      ['accountant', paymentId, 1, 1, 1],
      ['manager', paymentId, 0, 0, 0],
    ]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Test' }, roles: [role], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/orders')) data = [{ id: orderId, orderCode: 'FIN-ORD-1', purchaseType: 'bank_loan', salePrice: '900000000.00', saleId, status: 'approved' }];
        else if (url.pathname.endsWith(`/orders/${orderId}/bank-loan`)) data = { id: paymentId, orderId, bankName: 'Vietcombank', expectedFinancedAmount: '600000000.00', status: 'reviewing' };
        else if (url.pathname.endsWith('/invoice-requests')) data = [{ id: paymentId, orderId, status: 'pending', note: 'Xuất HĐ' }];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/finance/loans`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=FIN-ORD-1', { timeout: 10000 });
      assert.equal(await page.locator('.btn-update-loan').count(), expectLoanBtn, `${role} .btn-update-loan`);
      if (expectLoanBtn) {
        await page.locator('.btn-update-loan').first().click();
        await page.waitForSelector('#modal-loan-status', { timeout: 5000 });
        assert.equal(await page.locator('#modal-loan-status option[value="rejected"]').count(), expectRejectOpt, `${role} loan reject option`);
      } else {
        await page.waitForSelector('text=Chỉ xem', { timeout: 5000 });
      }
      await page.goto(`${base}/finance/invoices`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=FIN-ORD-1', { timeout: 10000 });
      assert.equal(await page.locator('.btn-issue-invoice').count(), expectIssueBtn, `${role} .btn-issue-invoice`);
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('approvals procurement tab links /print/ford-order, handover checklist syncs sign button guard, zero spurious /users calls, mobile & no-role safety', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;

    // 1. /approvals removes procurement/other tabs; Manager views procurement at /ford-orders & orders on mobile
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Manager' }, roles: ['manager'], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/ford-order-requests')) data = [{ id: paymentId, requestNumber: 'DPR-TEST-1', status: 'submitted', items: [{ variantId: 'v1', quantity: 2 }], createdAt: '2026-12-01T00:00:00Z' }];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/approvals#procurement`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => [...document.querySelectorAll('#hub-tabs button')].some(x => !x.hidden));
      assert.equal(await page.locator('#tab-procurement').count(), 0);
      assert.equal(await page.locator('#tab-other').count(), 0);
      await page.goto(`${base}/ford-orders`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=DPR-TEST-1', { timeout: 10000 });
      await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      assert.equal(await page.locator('#btn-create-order').isVisible(), false, 'Mobile manager must not see create order button');
      assert.deepEqual(errors, []);
      await context.close();
    }

    // 2. Handover checklist syncs #btn-sign-pdi disabled state with #btn-complete-handover & avoids /users calls
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const requested = [];
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        requested.push(url.pathname);
        let data = [];
        if (url.pathname.endsWith('/auth/me')) data = { user: { id: uid, fullName: 'Sale Owner' }, roles: ['sale'], permissions: [], csrfToken: 'test' };
        else if (url.pathname.endsWith('/orders')) data = [{ id: orderId, orderCode: 'HO-CHK-1', saleId: uid, status: 'approved' }];
        else if (url.pathname.endsWith(`/orders/${orderId}/handover`)) data = { id: paymentId, orderId, saleId: uid, status: 'draft' };
        else if (url.pathname.endsWith(`/orders/${orderId}`)) data = { id: orderId, orderCode: 'HO-CHK-1', saleId: uid, status: 'approved' };
        else if (url.pathname.endsWith(`/handovers/${paymentId}`)) data = { id: paymentId, orderId, saleId: uid, status: 'draft' };
        else if (url.pathname.endsWith('/readiness')) data = { ready: false, blockers: [{ code: 'HANDOVER_PAYMENT_UNMET', message: 'Chưa đủ tiền' }] };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: Array.isArray(data) ? data.length : 0 } }) });
      });
      await page.goto(`${base}/handover`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('text=HO-CHK-1', { timeout: 10000 });
      await page.goto(`${base}/handover/checklist?handoverId=${paymentId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#btn-complete-handover:visible', { timeout: 10000 });
      assert.equal(await page.locator('#btn-complete-handover').isDisabled(), true);
      assert.equal(await page.locator('#btn-sign-pdi').isDisabled(), true);
      assert.equal(requested.some(p => p.endsWith('/users')), false, 'Handover must not call /users without user.manage');
      await context.close();
    }

    // 3. No spurious /users calls on /registration/checklist for admin without user.manage
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const requested = [];
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        requested.push(url.pathname);
        const data = url.pathname.endsWith('/auth/me')
          ? { user: { id: uid, fullName: 'Admin' }, roles: ['admin'], permissions: [], csrfToken: 'test' }
          : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: 0 } }) });
      });
      await page.goto(`${base}/registration/checklist`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#reg-authenticated-workspace:visible', { timeout: 10000 });
      assert.equal(requested.some(p => p.endsWith('/users')), false, 'Registration checklist must not call /users without user.manage');
      await context.close();
    }

    // 4. Authenticated no-role user fails closed on / and /approvals
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.route('**/api/v1/**', async route => {
        const url = new URL(route.request().url());
        const data = url.pathname.endsWith('/auth/me')
          ? { user: { id: uid, fullName: 'No Role' }, roles: [], permissions: [], csrfToken: 'test' }
          : [];
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data, meta: { total: 0 } }) });
      });
      await page.goto(`${base}/`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(300);
      assert.equal(await page.locator('#qa-btn-new-order').isVisible(), false, 'No-role must not fall back to sale quick actions');
      await page.goto(`${base}/approvals`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('#approvals-api-banner:visible', { timeout: 10000 });
      for (const tab of ['orders', 'proposals', 'deletions', 'refunds', 'procurement', 'other']) {
        assert.equal(await page.locator(`#tab-${tab}`).isVisible(), false);
      }
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
