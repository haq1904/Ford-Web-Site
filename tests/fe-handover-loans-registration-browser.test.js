'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const ROOT = path.join(__dirname, '..');

function makeSsrAuth(roles = ['sale', 'accountant', 'registration', 'manager']) {
  return {
    authenticated: true,
    userId: 'aaaa1111-1111-4111-8111-111111111111',
    role: roles[0],
    roles,
    permissions: [],
    capabilities: {
      canReadOrders: true,
      canReadCustomers: true,
      canReadPayments: true,
      canConfirmPayments: true,
      canReadLoans: true,
      canWriteAnyLoan: true,
      canReadHandover: true,
      canReadRegistration: true,
      canCreateRegistration: true,
    },
    displayName: 'Kiểm thử Viên',
  };
}

function sendJson(res, status, payload, etag) {
  const body = JSON.stringify(payload);
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  };
  if (etag) headers.ETag = etag;
  res.writeHead(status, headers);
  res.end(body);
}

async function startMockAppServer(apiHandler) {
  const server = http.createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url, 'http://127.0.0.1');
      const pathname = parsed.pathname;

      if (pathname.startsWith('/css/') || pathname.startsWith('/js/')) {
        const rel = pathname.replace(/^\/+/, '');
        const filePath = path.join(ROOT, 'public', rel);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath);
          const contentType = ext === '.css'
            ? 'text/css; charset=utf-8'
            : ext === '.js'
              ? 'application/javascript; charset=utf-8'
              : 'application/octet-stream';
          const content = fs.readFileSync(filePath);
          res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': content.length });
          res.end(content);
          return;
        }
        res.writeHead(404);
        res.end('Not found');
        return;
      }

      const viewMap = {
        '/handover/checklist': 'views/handover/checklist.ejs',
        '/finance/loans': 'views/finance/loans.ejs',
        '/registration': 'views/registration/index.ejs',
      };

      if (viewMap[pathname]) {
        const html = await ejs.renderFile(path.join(ROOT, viewMap[pathname]), {
          title: 'Test Page',
          ssrAuth: makeSsrAuth(),
        });
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/api/v1/auth/me') {
        sendJson(res, 200, {
          user: { id: 'aaaa1111-1111-4111-8111-111111111111', fullName: 'Kiểm thử Viên', username: 'tester' },
          roles: ['sale', 'accountant', 'registration', 'manager'],
          permissions: [],
          capabilities: makeSsrAuth().capabilities,
          csrfToken: 'test-csrf-token',
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          mustChangePassword: false,
        });
        return;
      }

      if (pathname.startsWith('/api/v1/notifications')) {
        sendJson(res, 200, { data: [], meta: { total: 0, page: 1, pageSize: 20, totalPages: 1 } });
        return;
      }

      if (pathname.startsWith('/api/v1/')) {
        const handled = await apiHandler(pathname, parsed.searchParams, req, res);
        if (handled !== false) return;
      }

      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Không tìm thấy endpoint.' });
    } catch (err) {
      sendJson(res, 500, { code: 'INTERNAL_ERROR', message: err.message });
    }
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

test('Handover checklist: ?orderId outside first 50 opens directly and missing ?orderId shows error without fallback', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const saleId = 'aaaa1111-1111-4111-8111-111111111111';
  const order1 = { id: '11111111-1111-4111-8111-111111111101', orderCode: 'DH-0001', saleId, status: 'contract_signed' };
  const order51 = { id: '11111111-1111-4111-8111-111111111151', orderCode: 'DH-0051', saleId, status: 'contract_signed' };
  const missingOrderId = '99999999-9999-4999-8999-999999999999';

  const ho1 = {
    id: '22222222-2222-4222-8222-222222222201',
    orderId: order1.id,
    saleId,
    vehicleId: '33333333-3333-4333-8333-333333333301',
    vehicleVin: 'RL0F1234567890001',
    vehicleInternalCode: 'XF-001',
    status: 'not_prepared',
    note: 'Bàn giao xe đơn 1',
  };
  const ho51 = {
    id: '22222222-2222-4222-8222-222222222251',
    orderId: order51.id,
    saleId,
    vehicleId: '33333333-3333-4333-8333-333333333351',
    vehicleVin: 'RL0F1234567890051',
    vehicleInternalCode: 'XF-051',
    status: 'not_prepared',
    note: 'Bàn giao xe đơn 51',
  };

  const server = await startMockAppServer((pathname, _qs, _req, res) => {
    if (pathname === '/api/v1/orders') {
      sendJson(res, 200, { data: [order1], meta: { total: 51, page: 1, pageSize: 50, totalPages: 2 } });
      return true;
    }
    if (pathname === `/api/v1/orders/${order1.id}`) {
      sendJson(res, 200, { data: order1 }, `"${order1.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/orders/${order51.id}`) {
      sendJson(res, 200, { data: order51 }, `"${order51.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/orders/${order1.id}/handover`) {
      sendJson(res, 200, { data: ho1 }, `"${ho1.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/orders/${order51.id}/handover`) {
      sendJson(res, 200, { data: ho51 }, `"${ho51.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/orders/${missingOrderId}/handover`) {
      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Khong tim thay don.' });
      return true;
    }
    if (pathname === `/api/v1/orders/${missingOrderId}`) {
      sendJson(res, 404, { code: 'NOT_FOUND', message: 'Khong tim thay don.' });
      return true;
    }
    if (pathname === `/api/v1/handovers/${ho1.id}`) {
      sendJson(res, 200, { data: ho1 }, `"${ho1.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/handovers/${ho51.id}`) {
      sendJson(res, 200, { data: ho51 }, `"${ho51.id}:1"`);
      return true;
    }
    if (pathname.endsWith('/readiness')) {
      sendJson(res, 200, { data: { ready: false, blockers: [] } });
      return true;
    }
    if (pathname.endsWith('/checklist')) {
      sendJson(res, 200, { data: [] });
      return true;
    }
    if (pathname.endsWith('/documents') || pathname.startsWith('/api/v1/registration-cases')) {
      sendJson(res, 200, { data: [] });
      return true;
    }
    return false;
  });

  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();

    // 1) ?orderId=<order51> outside first 50 orders opens order51 directly
    await page.goto(`${server.baseUrl}/handover/checklist?orderId=${order51.id}`);
    await page.waitForFunction(() => (document.getElementById('pdi-banner-order')?.textContent || '').includes('DH-0051'));

    assert.equal(await page.locator('#select-handover-target').inputValue(), ho51.id);
    assert.equal(await page.locator('#pdi-banner-vin').textContent(), 'RL0F1234567890051');
    assert.match(await page.locator('#pdi-banner-engine').textContent(), /XF-051/);
    assert.equal(await page.locator('#handover-checklist-api-banner').isVisible(), false);

    // 2) ?orderId=<missing> returning 404 shows error + retry and NEVER falls back to order1
    await page.goto(`${server.baseUrl}/handover/checklist?orderId=${missingOrderId}`);
    await page.locator('#handover-checklist-api-banner').waitFor({ state: 'visible' });
    const retryBtn = page.locator('#btn-retry-handover-target');
    await retryBtn.waitFor({ state: 'visible' });
    assert.equal(await retryBtn.textContent(), 'Thử tải lại');
    const retryBox = await retryBtn.boundingBox();
    assert.ok(retryBox && retryBox.height >= 44, 'Retry button height should be >= 44px');

    const selectedText = await page.evaluate(() => {
      const sel = document.getElementById('select-handover-target');
      return sel && sel.selectedOptions[0] ? sel.selectedOptions[0].textContent : null;
    });
    assert.equal(selectedText, '-- Không mở được hồ sơ theo liên kết --');
    assert.equal(await page.locator('#pdi-banner-order').textContent(), 'Đơn hàng: —');
    assert.doesNotMatch(await page.locator('#pdi-banner-vehicle').textContent(), /Bàn giao xe đơn 1/);
    assert.equal(await page.locator('#stage-b-actions').isVisible(), false);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Handover checklist: resolves VIN via getVehicle and never displays vehicleId UUID on 403', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const saleId = 'aaaa1111-1111-4111-8111-111111111111';
  const orderId = '11111111-1111-4111-8111-111111111102';
  const vehAllowedUuid = '33333333-3333-4333-8333-333333333302';
  const vehDeniedUuid = '33333333-3333-4333-8333-333333333303';
  const hoAllowed = { id: '22222222-2222-4222-8222-222222222202', orderId, saleId, vehicleId: vehAllowedUuid, status: 'not_prepared', note: 'Xe đủ quyền' };
  const hoDenied = { id: '22222222-2222-4222-8222-222222222203', orderId, saleId, vehicleId: vehDeniedUuid, status: 'not_prepared', note: 'Xe bị 403' };

  const server = await startMockAppServer((pathname, _qs, _req, res) => {
    if (pathname === '/api/v1/orders') {
      sendJson(res, 200, { data: [{ id: orderId, orderCode: 'DH-0002', saleId, status: 'contract_signed' }], meta: { total: 1, page: 1, pageSize: 50, totalPages: 1 } });
      return true;
    }
    if (pathname === `/api/v1/orders/${orderId}`) {
      sendJson(res, 200, { data: { id: orderId, orderCode: 'DH-0002', saleId, status: 'contract_signed' } }, `"${orderId}:1"`);
      return true;
    }
    if (pathname === `/api/v1/orders/${orderId}/handover`) {
      sendJson(res, 200, { data: hoAllowed }, `"${hoAllowed.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/handovers/${hoAllowed.id}`) {
      sendJson(res, 200, { data: hoAllowed }, `"${hoAllowed.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/handovers/${hoDenied.id}`) {
      sendJson(res, 200, { data: hoDenied }, `"${hoDenied.id}:1"`);
      return true;
    }
    if (pathname === `/api/v1/vehicles/${vehAllowedUuid}`) {
      sendJson(res, 200, { data: { id: vehAllowedUuid, vin: 'RL0F9999888877776', internalCode: 'XF-999' } });
      return true;
    }
    if (pathname === `/api/v1/vehicles/${vehDeniedUuid}`) {
      sendJson(res, 403, { code: 'FORBIDDEN', message: 'Khong co quyen xem xe.' });
      return true;
    }
    if (pathname.endsWith('/readiness')) {
      sendJson(res, 200, { data: { ready: false, blockers: [] } });
      return true;
    }
    if (pathname.endsWith('/checklist') || pathname.endsWith('/documents') || pathname.startsWith('/api/v1/registration-cases')) {
      sendJson(res, 200, { data: [] });
      return true;
    }
    return false;
  });

  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();

    // 1) Vehicle fetched via getVehicle when handover DTO has no vehicleVin
    await page.goto(`${server.baseUrl}/handover/checklist?handoverId=${hoAllowed.id}`);
    await page.waitForFunction(() => document.getElementById('pdi-banner-vin')?.textContent === 'RL0F9999888877776');
    assert.doesNotMatch(await page.locator('#pdi-banner-vin').textContent(), new RegExp(vehAllowedUuid, 'i'));
    assert.match(await page.locator('#pdi-banner-engine').textContent(), /Mã nội bộ: XF-999/);

    // 2) getVehicle returns 403 -> shows 'Chưa có thông tin VIN', NEVER UUID
    await page.goto(`${server.baseUrl}/handover/checklist?handoverId=${hoDenied.id}`);
    await page.waitForFunction(() => document.getElementById('pdi-banner-vin')?.textContent === 'Chưa có thông tin VIN');
    assert.doesNotMatch(await page.locator('#pdi-banner-vin').textContent(), new RegExp(vehDeniedUuid, 'i'));
    assert.match(await page.locator('#pdi-banner-engine').textContent(), /Mã nội bộ: Chưa có thông tin/);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Finance loans: shows unknown/error states instead of fake zero on 500 and recovers on retry', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const saleId = 'aaaa1111-1111-4111-8111-111111111111';
  const orderId = '11111111-1111-4111-8111-111111111103';
  const custId = '44444444-4444-4444-8444-444444444401';
  const varId = '55555555-5555-4555-8555-555555555501';
  let shouldFailApis = true;

  const server = await startMockAppServer((pathname, _qs, _req, res) => {
    if (pathname === '/api/v1/orders') {
      sendJson(res, 200, {
        data: [{ id: orderId, orderCode: 'DH-LOAN-01', saleId, customerId: custId, variantId: varId, purchaseType: 'bank_loan', salePrice: '1000000000.00', status: 'contract_signed' }],
        meta: { total: 1, page: 1, pageSize: 100, totalPages: 1 },
      });
      return true;
    }
    if (pathname === '/api/v1/customers') {
      sendJson(res, 200, { data: [{ id: custId, legalName: 'Nguyễn Văn Vay', phone: '0901234567' }], meta: { total: 1, page: 1, pageSize: 100, totalPages: 1 } });
      return true;
    }
    if (pathname === '/api/v1/vehicle-variants') {
      sendJson(res, 200, { data: [{ id: varId, name: 'Ford Ranger Wildtrak' }], meta: { total: 1, page: 1, pageSize: 100, totalPages: 1 } });
      return true;
    }
    if (pathname === '/api/v1/payment-requests') {
      if (shouldFailApis) {
        sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Loi may chu giai ngan' });
      } else {
        sendJson(res, 200, {
          data: [{ id: '66666666-6666-4666-8666-666666666601', orderId, paymentType: 'bank_disbursement', status: 'confirmed', amount: '700000000.00' }],
          meta: { total: 1, page: 1, pageSize: 100, totalPages: 1 },
        });
      }
      return true;
    }
    if (pathname === `/api/v1/orders/${orderId}/bank-loan`) {
      if (shouldFailApis) {
        sendJson(res, 500, { code: 'INTERNAL_ERROR', message: 'Loi may chu ho so vay' });
      } else {
        sendJson(res, 200, {
          data: { id: '77777777-7777-4777-8777-777777777701', orderId, status: 'approved', bankName: 'Vietcombank', expectedFinancedAmount: '700000000.00', approvalNoticeDate: '2026-12-01' },
        }, '"77777777-7777-4777-8777-777777777701:1"');
      }
      return true;
    }
    return false;
  });

  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${server.baseUrl}/finance/loans`);
    await page.locator('#loans-partial-error-banner').waitFor({ state: 'visible' });

    assert.equal(await page.locator('#kpi-loans-disbursed-amount').textContent(), 'Không xác định');
    assert.equal(await page.locator('#kpi-loans-pending-amount').textContent(), 'Không xác định');
    assert.equal(await page.locator('#kpi-loans-approved-count').textContent(), 'Không xác định');

    const tbodyText = await page.locator('#loans-table-body').textContent();
    assert.match(tbodyText, /Lỗi tải hồ sơ vay/);
    assert.match(tbodyText, /Không xác định \(lỗi tải giải ngân\)/);
    assert.doesNotMatch(tbodyText, /Chưa có phiếu thu giải ngân/);

    const retryRowBtn = page.locator('.btn-retry-loan-row').first();
    await retryRowBtn.waitFor({ state: 'visible' });
    const btnBox = await retryRowBtn.boundingBox();
    assert.ok(btnBox && btnBox.height >= 44, 'Row retry button height should be >= 44px');

    // Recover APIs and click retry
    shouldFailApis = false;
    await retryRowBtn.click();
    await page.locator('#loans-partial-error-banner').waitFor({ state: 'hidden' });

    await page.waitForFunction(() => (document.getElementById('kpi-loans-disbursed-amount')?.textContent || '').includes('700.000.000'));
    const recoveredTbody = await page.locator('#loans-table-body').textContent();
    assert.match(recoveredTbody, /Vietcombank/);
    assert.match(recoveredTbody, /Đã thu giải ngân:\s*700\.000\.000/);
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Registration table renders VIN: or Mã xe: label and never Mã ĐH: on the vehicle line', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const server = await startMockAppServer((pathname, _qs, _req, res) => {
    if (pathname === '/api/v1/registration-cases') {
      sendJson(res, 200, {
        data: [
          {
            id: '88888888-8888-4888-8888-888888888801',
            orderId: '11111111-1111-4111-8111-111111111111',
            orderCode: 'DH-REG-01',
            customerName: 'Khách Có VIN',
            customerPhone: '0901111111',
            vin: 'RL0F1111222233334',
            vehicleInternalCode: 'XF-101',
            status: 'pending',
          },
          {
            id: '88888888-8888-4888-8888-888888888802',
            orderId: '11111111-1111-4111-8111-111111111112',
            orderCode: 'DH-REG-02',
            customerName: 'Khách Chỉ Có Mã Xe',
            customerPhone: '0902222222',
            vin: null,
            vehicleInternalCode: 'XF-102',
            status: 'pending',
          },
        ],
        meta: { total: 2, page: 1, pageSize: 100, totalPages: 1 },
      });
      return true;
    }
    if (pathname === '/api/v1/orders') {
      sendJson(res, 200, { data: [], meta: { total: 0, page: 1, pageSize: 100, totalPages: 1 } });
      return true;
    }
    if (pathname.endsWith('/checklist')) {
      sendJson(res, 200, { data: [] });
      return true;
    }
    return false;
  });

  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    await page.goto(`${server.baseUrl}/registration`);
    await page.waitForFunction(() => {
      const rows = document.querySelectorAll('#registrations-table-body tr');
      return rows.length === 2 && !rows[0].classList.contains('pmf-loading-row');
    });

    const rowTexts = await page.locator('#registrations-table-body tr').allTextContents();
    assert.match(rowTexts[0], /VIN:\s*RL0F1111222233334/);
    assert.doesNotMatch(rowTexts[0], /Mã ĐH:/);
    assert.match(rowTexts[1], /Mã xe:\s*XF-102/);
    assert.doesNotMatch(rowTexts[1], /Mã ĐH:/);
  } finally {
    await browser.close();
    await server.close();
  }
});
