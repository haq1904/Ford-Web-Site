'use strict';

const { test, expect } = require('@playwright/test');
const { randomUUID } = require('node:crypto');
const { baseUrl, credentials, login, openOrder } = require('./helpers');
const { buildXlsxFromRows } = require('../../src/modules/vehicles/import-xlsx');

const DEALER_HEADERS = ['Model code', 'Description', 'Số VIN', 'Color code', 'Color Description', 'Quantity', 'WS price'];
const PDF = Buffer.from('%PDF-1.4\n% TEST ONLY UI WORKSTREAMS ABCD\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

test.use({ trace: process.env.PMF_SAVE_TRACE === '1' ? 'retain-on-failure' : 'off', screenshot: 'off', video: 'off' });
test.setTimeout(240000);

function writesEnabled() {
  return Boolean(
    process.env.PMF_BASE_URL &&
    (process.env.PMF_ALLOW_WRITES === '1' || process.env.PMF_UI_ALLOW_WRITES === '1') &&
    credentials('SALE') &&
    credentials('ADMIN') &&
    credentials('ACCOUNTANT')
  );
}

function makeVin(prefix, seed) {
  const clean = `${prefix}${seed}`.toUpperCase().replace(/[^A-HJ-NPR-Z0-9]/g, 'X');
  return clean.slice(0, 17).padEnd(17, '8');
}

async function apiSession(page) {
  const me = await page.request.get(`${baseUrl()}/api/v1/auth/me`);
  expect(me.status()).toBe(200);
  const data = (await me.json()).data;
  const csrf = data.csrfToken;
  return async function call(method, path, body, ifMatch) {
    const headers = { origin: baseUrl() };
    if (method !== 'GET') {
      headers['x-csrf-token'] = csrf;
      headers['idempotency-key'] = randomUUID();
    }
    if (ifMatch) headers['if-match'] = ifMatch;
    const opts = { headers };
    if (body !== undefined) {
      if (body && body.multipart) {
        opts.multipart = body.multipart;
      } else {
        headers['content-type'] = 'application/json';
        opts.data = JSON.stringify(body);
      }
    }
    const res = await page.request.fetch(`${baseUrl()}/api/v1${path}`, { method, ...opts });
    const ct = res.headers()['content-type'] || '';
    const json = ct.includes('application/json') ? await res.json().catch(() => null) : null;
    return { status: res.status(), data: json?.data, errorCode: json?.error?.code, etag: res.headers().etag };
  };
}

test('UI-B: Sale cập nhật care_status Khác + lọc trên /customers; Admin chỉ xem read-only', async ({ browser }, testInfo) => {
  test.skip(!writesEnabled(), 'BLOCKED: requires PMF_BASE_URL, writes flag, and SALE/ADMIN credentials');
  const tag = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const runId = process.env.PMF_RUN_ID || `TEST-20261204-${tag}`;
  const customerName = `${runId} UI CARE ${tag}`;
  const customerPhone = `09${String(parseInt(tag, 16)).padStart(10, '0').slice(-8)}`;

  const saleSess = await login(browser, 'SALE', testInfo);
  let custId;
  try {
    const saleApi = await apiSession(saleSess.page);
    const created = await saleApi('POST', '/customers', { customerType: 'individual', legalName: customerName, phone: customerPhone });
    expect(created.status).toBe(201);
    custId = created.data.id;

    const sale = saleSess.page;
    await sale.goto(`${baseUrl()}/customers`, { waitUntil: 'domcontentloaded' });
    await sale.locator('#cust-search-input').fill(customerPhone.slice(2, 8));
    await expect(sale.locator('#customers-tbody')).toContainText(customerName, { timeout: 30000 });
    await sale.locator('#cust-search-input').fill(customerName);
    await expect(sale.locator(`.cust-inline-care-select[data-id="${custId}"]`)).toBeVisible({ timeout: 30000 });

    await sale.locator(`.cust-inline-care-select[data-id="${custId}"]`).selectOption('other');
    const noteInput = sale.locator(`.cust-inline-care-note[data-id="${custId}"]`);
    await expect(noteInput).toBeVisible();
    await noteInput.fill(`Ghi chú UI test ${tag}`);

    const patchWait = sale.waitForResponse(
      r => new URL(r.url()).pathname === `/api/v1/customers/${custId}` && r.request().method() === 'PATCH'
    );
    await sale.locator(`.cust-inline-care-save[data-id="${custId}"]`).click();
    const patchRes = await patchWait;
    expect(patchRes.status()).toBe(200);

    const filterWait = sale.waitForResponse(
      r => new URL(r.url()).pathname === '/api/v1/customers' && new URL(r.url()).searchParams.get('careStatus') === 'other' && r.status() === 200
    );
    await sale.locator('#cust-filter-status').selectOption('other');
    await filterWait;
    await expect(sale.locator('#customers-tbody')).toContainText(customerName);
    await expect(sale.locator(`.cust-inline-care-select[data-id="${custId}"]`)).toHaveValue('other');
    await expect(sale.locator(`.cust-inline-care-note[data-id="${custId}"]`)).toHaveValue(`Ghi chú UI test ${tag}`);
  } finally {
    await saleSess.context.close();
  }

  const adminSess = await login(browser, 'ADMIN', testInfo);
  try {
    const admin = adminSess.page;
    await admin.goto(`${baseUrl()}/customers`, { waitUntil: 'domcontentloaded' });
    await admin.locator('#cust-search-input').fill(customerName);
    await expect(admin.locator('#customers-tbody')).toContainText(customerName, { timeout: 30000 });
    await expect(admin.locator('#customers-tbody')).toContainText(`Ghi chú UI test ${tag}`);
    await expect(admin.locator(`.cust-inline-care-save[data-id="${custId}"]`)).toHaveCount(0);
    await expect(admin.locator(`.cust-inline-care-select[data-id="${custId}"]`)).toHaveCount(0);
  } finally {
    await adminSess.context.close();
  }
});

test('UI-C & UI-A: /ford-orders tạo cấu hình đặt mới + lifecycle modal; /vehicles tạo xe để trống mã nội bộ', async ({ browser }, testInfo) => {
  test.skip(!writesEnabled(), 'BLOCKED: requires PMF_BASE_URL, writes flag, and ADMIN credentials');
  const tag = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const adminSess = await login(browser, 'ADMIN', testInfo);
  try {
    const admin = adminSess.page;
    await Promise.all([
      admin.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/ford-order-requests' && r.status() === 200, { timeout: 30000 }),
      admin.goto(`${baseUrl()}/ford-orders`, { waitUntil: 'domcontentloaded' }),
    ]);
    await expect(admin.locator('#btn-open-catalog-lifecycle')).toBeVisible({ timeout: 30000 });
    await admin.locator('#btn-open-create-ford-order').click();
    await expect(admin.locator('#modal-create-ford-order')).toHaveAttribute('aria-hidden', 'false');

    await admin.locator('#btn-toggle-inline-procurement').click();
    await admin.locator('#proc-family-code').fill(`UIM-${tag}`);
    await admin.locator('#proc-family-name').fill(`TEST-20261204 UI Model ${tag}`);
    await admin.locator('#proc-variant-code').fill(`UIV-${tag}`);
    await admin.locator('#proc-variant-name').fill(`TEST-20261204 UI Variant ${tag}`);
    await admin.locator('#proc-color-code').fill(`UIC-${tag}`);
    await admin.locator('#proc-color-name').fill(`TEST Silver ${tag}`);
    await admin.locator('#proc-ws-price').fill('825000000');

    const procWait = admin.waitForResponse(
      r => new URL(r.url()).pathname === '/api/v1/vehicle-catalog/procurement-configs' && r.request().method() === 'POST'
    );
    await admin.locator('#btn-save-inline-procurement').click();
    const procRes = await procWait;
    expect(procRes.status()).toBe(201);
    const procBody = (await procRes.json()).data;
    expect(procBody.variant.catalogStatus).toBe('procurement_only');

    await Promise.all([
      admin.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/stock' && r.status() === 200, { timeout: 30000 }),
      admin.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' }),
    ]);
    await expect(admin.locator('#btn-open-create-vehicle')).toBeVisible({ timeout: 30000 });
    await admin.locator('#btn-open-create-vehicle').click();
    await expect(admin.locator('#create-veh-internal-code')).toBeVisible();
    await expect(admin.locator('#create-veh-internal-code')).toHaveValue('');
    const requiredAttr = await admin.locator('#create-veh-internal-code').getAttribute('required');
    expect(requiredAttr).toBeNull();
  } finally {
    await adminSess.context.close();
  }
});

test('UI-D: /orders/:id, /approvals & /vehicles hiển thị FIFO vị trí #1, khóa VIN, chặn Duyệt B1 trước khi Accountant duyệt', async ({ browser }, testInfo) => {
  test.skip(
    !writesEnabled() || process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS !== '1' || !credentials('MANAGER'),
    'BLOCKED: requires PMF_BASE_URL, writes flag, simulated finance flag, and SALE/ACCOUNTANT/ADMIN/MANAGER credentials'
  );
  const tag = randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase();
  const runId = process.env.PMF_RUN_ID || `TEST-20261204-${tag}`;

  const [saleSess, accSess, adminSess, mgrSess] = await Promise.all([
    login(browser, 'SALE', testInfo),
    login(browser, 'ACCOUNTANT', testInfo),
    login(browser, 'ADMIN', testInfo),
    login(browser, 'MANAGER', testInfo),
  ]);

  try {
    const saleApi = await apiSession(saleSess.page);
    const accApi = await apiSession(accSess.page);
    const adminApi = await apiSession(adminSess.page);
    const mgrApi = await apiSession(mgrSess.page);

    const modelCode = `UIDM-${tag}`;
    const variantCode = `UIDV-${tag}`;
    const colorCode = `UIDC-${tag}`;
    const cfg = await adminApi('POST', '/vehicle-catalog/procurement-configs', {
      modelCode,
      modelName: `${runId} UI D Model ${tag}`,
      variantCode,
      variantName: `${runId} UI D Variant ${tag}`,
      colorCode,
      colorName: `TEST Blue ${tag}`,
      wsPrice: '800000000.00',
    });
    expect(cfg.status).toBe(201);
    const { variant, color } = cfg.data;

    // Promote config via dealer XLSX & park V0 as incoming so queue starts with 0 available vehicles
    const vin0 = makeVin('RL0U0', `${tag}0`);
    const xlsxBuf = buildXlsxFromRows([DEALER_HEADERS, [variantCode, `${runId} UI D Variant ${tag}`, vin0, colorCode, `TEST Blue ${tag}`, '1', '800000000.00']]);
    const prev = await adminApi('POST', '/dealer-vehicle-imports/preview', {
      multipart: { file: { name: 'ui-d.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsxBuf } },
    });
    expect(prev.status).toBe(201);
    const comm = await adminApi('POST', `/dealer-vehicle-imports/${prev.data.importId}/commit`, {}, prev.etag);
    expect(comm.status).toBe(200);

    const veh0List = await adminApi('GET', `/vehicles?vin=${encodeURIComponent(vin0)}`);
    expect(veh0List.status).toBe(200);
    const veh0 = veh0List.data[0];
    const v0Hold = await saleApi('POST', `/vehicles/${veh0.id}/holds`, {});
    expect(v0Hold.status).toBe(201);

    // Create & approve 1 incoming Ford order slot so waiting order creation succeeds while V0 is held
    const fordD = await adminApi('POST', '/ford-order-requests', {
      requestDate: new Date().toISOString().slice(0, 10),
      note: `${runId} incoming slot for UI-D`,
      items: [{ variantId: variant.id, colorId: color.id, quantity: 1, wsPrice: '800000000.00' }],
    });
    expect(fordD.status).toBe(201);
    const fordSub = await adminApi('POST', `/ford-order-requests/${fordD.data.id}/submit`, {}, fordD.etag);
    expect(fordSub.status).toBe(200);
    const fordMgrView = await mgrApi('GET', `/ford-order-requests/${fordD.data.id}`);
    expect(fordMgrView.status).toBe(200);
    const fordMgrApp = await mgrApi('POST', `/ford-order-requests/${fordD.data.id}/approve`, {}, fordMgrView.etag);
    expect(fordMgrApp.status).toBe(200);
    const fordAccView = await accApi('GET', `/ford-order-requests/${fordD.data.id}`);
    expect(fordAccView.status).toBe(200);
    const fordAccApp = await accApi('POST', `/ford-order-requests/${fordD.data.id}/approve`, {}, fordAccView.etag);
    expect(fordAccApp.status).toBe(200);

    // Sale creates waiting order & contract -> Accountant confirms deposit BEFORE submit / Step 1
    const cust = await saleApi('POST', '/customers', { customerType: 'individual', legalName: `${runId} UI FIFO CUST ${tag}` });
    expect(cust.status).toBe(201);
    const ord = await saleApi('POST', '/orders', {
      customerId: cust.data.id,
      purchaseType: 'cash',
      variantId: variant.id,
      colorId: color.id,
      salePrice: '880000000.00',
      note: `${runId} UI FIFO Order`,
    });
    expect(ord.status).toBe(201);
    const orderId = ord.data.id;

    const doc = await saleApi('POST', `/orders/${orderId}/documents`, { documentType: 'contract' }, ord.etag);
    expect(doc.status).toBe(201);
    const ver = await saleApi('POST', `/documents/${doc.data.id}/versions`, {}, doc.etag);
    expect(ver.status).toBe(201);
    const up = await saleApi('POST', '/files', {
      multipart: {
        accessScope: 'contract',
        file: { name: `${runId}-uid.pdf`, mimeType: 'application/pdf', buffer: PDF },
      },
    });
    expect(up.status).toBe(201);
    const sign = await saleApi('POST', `/documents/${doc.data.id}/signed-versions`, { fileId: up.data.id, sourceVersionId: ver.data.id }, doc.etag);
    expect(sign.status).toBe(201);

    const dep = await saleApi('POST', `/orders/${orderId}/payment-requests`, {
      paymentType: 'deposit',
      amount: '50000000.00',
      method: 'transfer',
      note: `${runId} UI FIFO deposit`,
    });
    expect(dep.status).toBe(201);
    const depConf = await accApi('POST', `/payment-requests/${dep.data.id}/confirm`, { confirmedAmount: '50000000.00' }, dep.etag);
    expect(depConf.status).toBe(200);

    // 1. /orders/:id shows FIFO queue position #1 before VIN arrives
    await openOrder(saleSess.page, orderId);
    await expect(saleSess.page.locator('#approvals-section-body')).toContainText('Hàng chờ phân bổ FIFO: Vị trí #1', { timeout: 30000 });

    // 2. Admin creates Sẵn VIN V1 -> auto-proposal locks V1 while Step 1 still unsubmitted
    const vin1 = makeVin('RL0U1', `${tag}1`);
    const veh1 = await adminApi('POST', '/vehicles', {
      variantId: variant.id,
      colorId: color.id,
      vin: vin1,
      engineNumber: `ENG-${tag}-U1`,
      sourceStatus: 'Sẵn',
      availabilityStatus: 'available',
      note: `${runId} UI FIFO VIN1`,
    });
    expect(veh1.status).toBe(201);
    const props = await adminApi('GET', '/vehicle-proposals?status=pending&pageSize=50');
    const prop = props.data.find(p => p.orderId === orderId && p.vehicleId === veh1.data.id);
    expect(prop).toBeTruthy();

    await openOrder(saleSess.page, orderId);
    await expect(saleSess.page.locator('#approvals-section-body')).toContainText(vin1, { timeout: 30000 });

    // 3. /approvals#proposals blocks Admin proposal approval until Step 1 approved
    await adminSess.page.goto(`${baseUrl()}/approvals#proposals`, { waitUntil: 'domcontentloaded' });
    await expect(adminSess.page.locator('#tab-proposals')).toBeVisible({ timeout: 30000 });
    await adminSess.page.locator('#tab-proposals').click({ timeout: 30000 });
    const approveHubBtn = adminSess.page.locator(`.btn-prop-approve[data-id="${prop.id}"]`);
    await expect(approveHubBtn).toBeVisible({ timeout: 30000 });
    await expect(approveHubBtn).toBeDisabled({ timeout: 30000 });

    // 4. Submit order + Accountant approves Step 1 -> Admin approves proposal via /approvals UI
    const ordFresh = await saleApi('GET', `/orders/${orderId}`);
    const ordSub = await saleApi('POST', `/orders/${orderId}/submit`, {}, ordFresh.etag);
    expect(ordSub.status).toBe(200);
    const s1 = await accApi('POST', `/orders/${orderId}/approval-steps/1/approve`, {}, ordSub.etag);
    expect(s1.status).toBe(200);

    await adminSess.page.goto(`${baseUrl()}/approvals#proposals`, { waitUntil: 'domcontentloaded' });
    await expect(adminSess.page.locator('#tab-proposals')).toBeVisible({ timeout: 30000 });
    await adminSess.page.locator('#tab-proposals').click({ timeout: 30000 });
    await expect(approveHubBtn).toBeEnabled({ timeout: 30000 });

    const approveWait = adminSess.page.waitForResponse(
      r => new URL(r.url()).pathname === `/api/v1/vehicle-proposals/${prop.id}/approve` && r.request().method() === 'POST',
      { timeout: 30000 }
    );
    await approveHubBtn.click({ timeout: 30000 });
    await adminSess.page.locator('#pmf-modal-confirm-btn').click({ timeout: 30000 });
    const approveRes = await approveWait;
    expect(approveRes.status()).toBe(200);
    await saleApi('POST', `/vehicle-holds/${v0Hold.data.id}/cancel`, {});
  } finally {
    await Promise.all([saleSess.context.close(), accSess.context.close(), adminSess.context.close(), mgrSess.context.close()]);
  }
});
