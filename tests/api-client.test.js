const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadClient({ fetchImpl, eventSourceImpl } = {}) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');
  const windowObj = {
    crypto: require('node:crypto').webcrypto,
  };
  if (eventSourceImpl) {
    windowObj.EventSource = eventSourceImpl;
  }
  const sandbox = {
    window: windowObj,
    globalThis: windowObj,
    fetch: fetchImpl || (async () => ({ ok: true, status: 200, headers: new Map(), async text() { return '{}'; } })),
    URLSearchParams,
    Headers,
    FormData,
    Blob,
    Error,
    Number,
    String,
    Object,
    Array,
    Promise,
    Uint8Array,
    Math,
    parseInt,
    setTimeout,
  };
  vm.runInNewContext(code, sandbox, { filename: 'public/js/api.js' });
  return windowObj;
}

test('approval intent includes the entity, payload and ETag', () => {
  const win = loadClient();
  const source = fs.readFileSync(path.join(__dirname, '..', 'views', 'management', 'approvals.ejs'), 'utf8');
  const start = source.indexOf('    function makeIntentKey(');
  const end = source.indexOf('\n    function showBanner(', start);
  assert.ok(start >= 0 && end > start);
  const makeIntentKey = vm.runInNewContext(`${source.slice(start, end)}\nmakeIntentKey`, { window: win });
  const first = makeIntentKey('approve', '1', { reason: 'a', etag: 'v1' });
  assert.equal(first, makeIntentKey('approve', '1', { reason: 'a', etag: 'v1' }));
  assert.notEqual(first, makeIntentKey('approve', '1', { reason: 'b', etag: 'v1' }));
  assert.notEqual(first, makeIntentKey('approve', '1', { reason: 'a', etag: 'v2' }));
  assert.notEqual(first, makeIntentKey('approve', '2', { reason: 'a', etag: 'v1' }));
  win.pmfApi.clearIntentKey('approve:1');
  assert.notEqual(first, makeIntentKey('approve', '1', { reason: 'a', etag: 'v1' }));
});

test('pmfApi attaches credentials, X-CSRF-Token, If-Match, and Idempotency-Key UUID v4', async () => {
  const calls = [];
  const win = loadClient({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url === '/api/v1/auth/login') {
        return {
          ok: true,
          status: 200,
          headers: new Headers([['content-type', 'application/json']]),
          async text() {
            return JSON.stringify({
              data: {
                user: { id: '11111111-1111-4111-8111-111111111111', username: 'sale' },
                roles: ['sale'],
                permissions: [],
                csrfToken: 'csrf-secret-token',
              },
            });
          },
        };
      }
      return {
        ok: true,
        status: 201,
        headers: new Headers([
          ['content-type', 'application/json'],
          ['etag', '"22222222-2222-4222-8222-222222222222:1"'],
        ]),
        async text() {
          return JSON.stringify({ data: { id: '22222222-2222-4222-8222-222222222222' } });
        },
      };
    },
  });

  await win.authClient.login('sale', 'pass123');
  const res = await win.pmfApi.createOrder({ customerId: '33333333-3333-4333-8333-333333333333' });
  assert.equal(res.status, 201);
  assert.equal(res.etag, '"22222222-2222-4222-8222-222222222222:1"');

  const orderCall = calls[1];
  assert.equal(orderCall.options.credentials, 'include');
  assert.equal(orderCall.options.headers['X-CSRF-Token'], 'csrf-secret-token');
  assert.match(
    orderCall.options.headers['Idempotency-Key'],
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

  await win.pmfApi.updateOrder('22222222-2222-4222-8222-222222222222', { note: 'ok' }, res.etag);
  assert.equal(calls[2].options.headers['If-Match'], '"22222222-2222-4222-8222-222222222222:1"');
});

test('pmfApi handles 204, blob downloads, error translation, and exact numeric(18,2) formatMoney', async () => {
  const win = loadClient({
    fetchImpl: async url => {
      if (url === '/api/v1/auth/logout') {
        return { ok: true, status: 204, headers: new Map(), async text() { return ''; } };
      }
      if (url === '/api/v1/reports/sales/export') {
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]),
          async blob() { return new Blob(['xlsx']); },
        };
      }
      return {
        ok: false,
        status: 422,
        headers: new Map([['content-type', 'application/json'], ['retry-after', '30']]),
        async text() {
          return JSON.stringify({
            error: { code: 'BUSINESS_RULE_UNCONFIGURED', message: 'Chua cau hinh.', details: [] },
          });
        },
      };
    },
  });

  // 204 No Content
  await win.authClient.logout();

  // Blob download
  const exportRes = await win.pmfApi.exportReport('sales');
  assert.ok(exportRes.data instanceof Blob);

  // 422 error translation & ensureSession 401 safety
  await assert.rejects(
    win.pmfApi.getDashboard(),
    err => err.status === 422 && err.code === 'BUSINESS_RULE_UNCONFIGURED'
  );
  assert.match(
    win.pmfApi.formatApiError({ code: 'BUSINESS_RULE_UNCONFIGURED', message: 'raw' }),
    /Chưa có thông tin quy tắc nghiệp vụ cho thao tác này\./
  );
  assert.equal(
    win.pmfApi.formatApiError({ code: 'PRECONDITION_REQUIRED', message: 'raw' }),
    'Thiếu phiên bản dữ liệu. Vui lòng tải lại bản ghi.'
  );

  // Exact string formatting for large VND amounts without JS float precision loss
  assert.equal(win.pmfApi.formatMoney('9999999999999999.99'), '9.999.999.999.999.999,99 ₫');
  assert.equal(win.pmfApi.formatMoney('50000000.00'), '50.000.000 ₫');
});

test('pmfApi.ensureSession returns null on 401 and memoizes active session', async () => {
  let hits = 0;
  let authed = false;
  const win = loadClient({
    fetchImpl: async () => {
      hits++;
      if (!authed) {
        return {
          ok: false,
          status: 401,
          headers: new Map([['content-type', 'application/json']]),
          async text() { return JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Can dang nhap.' } }); },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json']]),
        async text() {
          return JSON.stringify({
            data: { user: { id: '11111111-1111-4111-8111-111111111111' }, roles: ['sale'], permissions: [], csrfToken: 't1' },
          });
        },
      };
    },
  });

  assert.equal(await win.pmfApi.ensureSession(), null);
  authed = true;
  const s1 = await win.pmfApi.ensureSession();
  const s2 = await win.pmfApi.ensureSession();
  assert.equal(s1.csrfToken, 't1');
  assert.equal(s2.csrfToken, 't1');
  assert.equal(hits, 2); // 1 for initial 401 + 1 for authenticated getMe(), then cached
});

test('pmfApi Vietnamese translation helpers and formatDateVi work safely', () => {
  const win = loadClient({ fetchImpl: async () => ({ ok: true, status: 200, headers: new Map(), async text() { return '{}'; } }) });
  const api = win.pmfApi;

  assert.equal(api.translateStatus('PENDING_DEPOSIT'), 'Chờ đặt cọc');
  assert.equal(api.translateStatus('tbct_issued'), 'Đã có thông báo cho vay');
  assert.equal(api.translateStatus('available'), 'Sẵn sàng bán');
  assert.equal(api.translateStatus(''), 'Chưa rõ');
  assert.equal(api.translateStatus('custom_code'), 'custom_code');

  assert.equal(api.translatePaymentType('deposit'), 'Đặt cọc');
  assert.equal(api.translatePaymentType('registration_fee'), 'Phí đăng ký');
  assert.equal(api.translatePaymentMethod('bank_transfer'), 'Chuyển khoản');
  assert.equal(api.translatePaymentMethod('pos'), 'Thẻ ngân hàng');
  assert.equal(api.translateMatchType('identity_number'), 'CCCD');
  assert.equal(api.translateEntityType('ford_order'), 'Đặt xe nhà máy');

  assert.equal(
    api.translateTaskTitle('Thu tiền (deposit) - discount_exception & vin_hold_extension'),
    'Thu tiền (Đặt cọc) - Hỗ trợ giảm giá & Gia hạn giữ xe'
  );

  assert.equal(api.formatDateVi('2026-12-02'), '02/12/2026');
  assert.equal(api.formatDateVi('2026-12-02', true), '00:00 02/12/2026');
  assert.equal(api.formatDateVi(null), '—');
  assert.equal(api.formatDateVi('invalid-date'), 'invalid-date');
  assert.match(api.formatDateVi('2026-12-02T17:00:00.000Z'), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.match(api.formatDateVi('2026-12-02T17:00:00.000Z', true), /^\d{2}:\d{2} \d{2}\/\d{2}\/\d{4}$/);
});

test('pmfApi workflow wrappers route accurately, forward explicit idempotency keys, and translate new error codes', async () => {
  const calls = [];
  const win = loadClient({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url === '/api/v1/vehicles/import-template') {
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']]),
          async blob() { return new Blob(['xlsx']); },
        };
      }
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json'], ['etag', '"1:1"']]),
        async text() { return JSON.stringify({ data: { ok: true } }); },
      };
    },
  });

  const api = win.pmfApi;
  const fixedKey = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  await api.startVehicleHold('v-1', fixedKey);
  await api.getActiveVehicleHolds();
  await api.downloadVehicleImportTemplate();
  await api.commitVehicleImport('imp-1', {}, fixedKey);
  await api.submitOrderForApproval('o-1', '"o-1:1"', fixedKey);
  await api.decideOrderApprovalStep('o-1', 2, 'reject', { reason: 'Sai gia' }, '"o-1:2"', fixedKey);
  await api.getOrderApprovalQueue({ step: 1, page: 1 });
  await api.createOrderDeletionRequest('o-1', { reason: 'Khach doi mau' }, '"o-1:3"', fixedKey);
  await api.getRefundQueue({ status: 'pending' });
  await api.completeRefund('ref-1', { evidenceFileId: 'f-1' }, '"ref-1:approved"', fixedKey);
  await api.getVehicleProposals({ status: 'pending' });
  await api.requestProposalException('prop-1', { targetOrderId: 'o-2', reason: 'Uu tien' }, '"prop-1:1"', fixedKey);
  await api.decideProposalException('prop-1', 'ex-1', 'approved', {}, '"prop-1:2"', fixedKey);
  await api.submitFordOrderRequest('fo-1', '"fo-1:1"', fixedKey);
  await api.decideFordOrderRequest('fo-1', 'approve', {}, '"fo-1:2"', fixedKey);
  await api.createDocumentVersion('doc-1', {}, '"doc-1:1"', fixedKey);
  await api.previewDocumentVersion('ver-1');
  await api.attachSignedDocumentVersion('doc-1', { fileId: 'f-2', sourceVersionId: 'ver-1' }, '"doc-1:2"', fixedKey);
  await api.confirmHandoverInspection('ho-1', { fileId: 'f-3' }, '"ho-1:1"', fixedKey);
  await api.getOrderItem('item-1');

  assert.equal(calls[0].url, '/api/v1/vehicles/v-1/holds');
  assert.equal(calls[0].options.headers['Idempotency-Key'], fixedKey);
  assert.equal(calls[1].url, '/api/v1/vehicle-holds/active');
  assert.equal(calls[2].url, '/api/v1/vehicles/import-template');
  assert.equal(calls[3].url, '/api/v1/vehicle-imports/imp-1/commit');
  assert.equal(calls[4].url, '/api/v1/orders/o-1/submit');
  assert.equal(calls[5].url, '/api/v1/orders/o-1/approval-steps/2/reject');
  assert.equal(calls[6].url, '/api/v1/order-approval-queue?step=1&page=1');
  assert.equal(calls[7].url, '/api/v1/orders/o-1/deletion-requests');
  assert.equal(calls[8].url, '/api/v1/refunds?status=pending');
  assert.equal(calls[9].url, '/api/v1/refunds/ref-1/complete');
  assert.equal(calls[10].url, '/api/v1/vehicle-proposals?status=pending');
  assert.equal(calls[11].url, '/api/v1/vehicle-proposals/prop-1/exceptions');
  assert.equal(calls[12].url, '/api/v1/vehicle-proposals/prop-1/exceptions/ex-1/approved');
  assert.equal(calls[13].url, '/api/v1/ford-order-requests/fo-1/submit');
  assert.equal(calls[14].url, '/api/v1/ford-order-requests/fo-1/approve');
  assert.equal(calls[15].url, '/api/v1/documents/doc-1/versions');
  assert.equal(calls[16].url, '/api/v1/document-versions/ver-1/preview');
  assert.equal(calls[17].url, '/api/v1/documents/doc-1/signed-versions');
  assert.equal(calls[18].url, '/api/v1/handovers/ho-1/inspection');
  assert.equal(calls[19].url, '/api/v1/order-items/item-1');

  assert.match(api.formatApiError({ code: 'HOLD_EXPIRED', message: 'raw' }), /30 phút đã hết hạn/);
  assert.match(api.formatApiError({ code: 'DEPOSIT_ALREADY_CONFIRMED', message: 'raw' }), /một lần/);
  assert.match(api.formatApiError({ code: 'CONTRACT_OUTDATED', message: 'raw' }), /ký lại/);
  assert.equal(api.formatApiError({ code: 'BUSINESS_RULE_UNMET', message: 'Can ho so vay.' }), 'Can ho so vay.');
});

test('pmfApi Wave 0 helpers: intent keys, role aliases, BigInt money math, and escapeHtml', async () => {
  let activeRoles = ['accountant'];
  const win = loadClient({
    fetchImpl: async url => {
      if (url === '/api/v1/auth/me') {
        return {
          ok: true,
          status: 200,
          headers: new Map([['content-type', 'application/json']]),
          async text() {
            return JSON.stringify({
              data: { user: { id: 'u-1' }, roles: activeRoles, permissions: [], csrfToken: 't-role' },
            });
          },
        };
      }
      return { ok: true, status: 200, headers: new Map(), async text() { return '{}'; } };
    },
  });
  const api = win.pmfApi;
  const uuidV4Re = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

  // createIntentKey & clearIntentKey
  const key1 = api.createIntentKey('order-create', { customerId: 'c1', price: '1000.00' });
  const key2 = api.createIntentKey('order-create', { customerId: 'c1', price: '1000.00' });
  const keyChanged = api.createIntentKey('order-create', { customerId: 'c1', price: '2000.00' });
  const otherScopeKey = api.createIntentKey('other-scope', { customerId: 'c1' });
  assert.match(key1, uuidV4Re);
  assert.equal(key1, key2);
  assert.notEqual(key1, keyChanged);

  api.clearIntentKey('order-create');
  const keyAfterClear = api.createIntentKey('order-create', { customerId: 'c1', price: '1000.00' });
  assert.match(keyAfterClear, uuidV4Re);
  assert.notEqual(keyAfterClear, key1);
  assert.equal(api.createIntentKey('other-scope', { customerId: 'c1' }), otherScopeKey);

  // normalizeRole & hasRole
  assert.equal(api.normalizeRole('accountant'), 'ketoan');
  assert.equal(api.normalizeRole('ketoan'), 'ketoan');
  assert.equal(api.normalizeRole('manager'), 'quanly');
  assert.equal(api.normalizeRole('quanly'), 'quanly');
  assert.equal(api.normalizeRole('registration'), 'dangky');
  assert.equal(api.normalizeRole('dangky'), 'dangky');
  assert.equal(api.normalizeRole(' ADMIN '), 'admin');

  await win.authClient.getMe(true);
  assert.equal(api.hasRole('ketoan'), true);
  assert.equal(api.hasRole('accountant'), true);
  assert.equal(api.hasRole(['sale', 'ketoan']), true);
  assert.equal(api.hasRole(['sale', 'manager']), false);

  activeRoles = ['quanly', 'dangky'];
  await win.authClient.getMe(true);
  assert.equal(api.hasRole('manager'), true);
  assert.equal(api.hasRole('quanly'), true);
  assert.equal(api.hasRole('registration'), true);
  assert.equal(api.hasRole('dangky'), true);
  assert.equal(api.hasRole(['sale', 'registration']), true);
  assert.equal(api.hasRole(['sale', 'ketoan']), false);

  // Exact BigInt money helpers
  assert.equal(api.moneyToCents('900000000.50'), 90000000050n);
  assert.equal(api.moneyToCents('0'), 0n);
  assert.equal(api.moneyToCents('-123.45'), -12345n);
  assert.equal(api.moneyToCents(null), 0n);

  assert.equal(api.centsToMoney(90000000050n), '900000000.50');
  assert.equal(api.centsToMoney(0n), '0.00');
  assert.equal(api.centsToMoney(-12345n), '-123.45');

  assert.equal(api.addMoney('900000000.50', '100000000.75'), '1000000001.25');
  assert.equal(api.subMoney('900000000.50', '900000000.50'), '0.00');
  assert.equal(api.subMoney('100.00', '900000000.50'), '-899999900.50');
  assert.equal(api.mulMoneyQty('900000000.50', 3), '2700000001.50');
  assert.equal(api.mulMoneyQty('900000000.50', 0), '0.00');
  assert.equal(api.compareMoney('900000000.50', '900000000.49'), 1);
  assert.equal(api.compareMoney('900000000.50', '900000000.50'), 0);
  assert.equal(api.compareMoney('0', '900000000.50'), -1);
  assert.equal(api.compareMoney('-10.00', '0.00'), -1);

  // escapeHtml
  assert.equal(
    api.escapeHtml('<div class="x" data-q=\'a\'>1 & 2</div>'),
    '&lt;div class=&quot;x&quot; data-q=&#39;a&#39;&gt;1 &amp; 2&lt;/div&gt;'
  );
  assert.equal(api.escapeHtml(null), '');
  assert.equal(api.escapeHtml(undefined), '');
});

test('pmfApi uploads, convenience wrappers, notification stream, and explicit idempotency forwarding', async () => {
  const calls = [];
  const listeners = new Map();
  class MockEventSource {
    constructor(url, opts) {
      this.url = url;
      this.opts = opts;
    }
    addEventListener(evt, handler) {
      listeners.set(evt, handler);
    }
  }

  const winNoEs = loadClient({});
  assert.equal(winNoEs.pmfApi.connectNotificationStream({}), null);

  const win = loadClient({
    eventSourceImpl: MockEventSource,
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return {
        ok: true,
        status: 200,
        headers: new Map([['content-type', 'application/json'], ['etag', '"1:1"']]),
        async text() { return JSON.stringify({ data: { id: 'ok-1' } }); },
      };
    },
  });
  const api = win.pmfApi;
  const fixedKey = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  // File upload & vehicle import file preview
  const sampleBlob = new Blob(['pdf-bytes'], { type: 'application/pdf' });
  await api.uploadFile(sampleBlob, 'contract');
  const xlsxBlob = new Blob(['xlsx-bytes']);
  await api.previewVehicleImportFile(xlsxBlob);

  assert.equal(calls[0].url, '/api/v1/files');
  assert.equal(calls[0].options.method, 'POST');
  assert.ok(calls[0].options.body instanceof FormData);
  assert.equal(calls[0].options.body.get('accessScope'), 'contract');
  assert.ok(calls[0].options.body.get('file'));

  assert.equal(calls[1].url, '/api/v1/vehicle-imports/preview');
  assert.equal(calls[1].options.method, 'POST');
  assert.ok(calls[1].options.body instanceof FormData);
  assert.ok(calls[1].options.body.get('file'));

  // New convenience wrappers
  await api.assignRegistrationCase('reg-1', 'u-reg', '"reg-1:1"', fixedKey);
  await api.acceptRegistrationCase('reg-1', '"reg-1:2"', fixedKey);
  await api.createRegistrationChecklistItem('reg-1', { documentName: 'Hóa đơn VAT' }, fixedKey);
  await api.submitRegistrationChecklistDocument('chk-1', 'file-1', 'Đã nộp đủ', '"chk-1:1"', fixedKey);
  await api.getRegistrationChecklistItem('chk-1');
  await api.updateRegistrationChecklistItem('chk-1', { status: 'valid' }, '"chk-1:2"', fixedKey);
  await api.updateOrderItem('oi-1', { quantity: 2 }, '"oi-1:1"');
  await api.getOrderInvoices('ord-1', { page: 2 });
  await api.getInvoiceRequest('inv-1');

  assert.equal(calls[2].url, '/api/v1/registration-cases/reg-1/assign');
  assert.equal(calls[2].options.method, 'POST');
  assert.equal(calls[2].options.headers['If-Match'], '"reg-1:1"');
  assert.equal(calls[2].options.headers['Idempotency-Key'], fixedKey);

  assert.equal(calls[3].url, '/api/v1/registration-cases/reg-1/accept');
  assert.equal(calls[3].options.method, 'POST');
  assert.equal(calls[3].options.headers['If-Match'], '"reg-1:2"');
  assert.equal(calls[3].options.headers['Idempotency-Key'], fixedKey);

  assert.equal(calls[4].url, '/api/v1/registration-cases/reg-1/checklist');
  assert.equal(calls[4].options.method, 'POST');
  assert.equal(calls[4].options.headers['Idempotency-Key'], fixedKey);

  assert.equal(calls[5].url, '/api/v1/registration-checklist-items/chk-1/submit-document');
  assert.equal(calls[5].options.method, 'POST');
  assert.equal(calls[5].options.headers['If-Match'], '"chk-1:1"');
  assert.equal(calls[5].options.headers['Idempotency-Key'], fixedKey);

  assert.equal(calls[6].url, '/api/v1/registration-checklist-items/chk-1');
  assert.equal(calls[6].options.method, 'GET');

  assert.equal(calls[7].url, '/api/v1/registration-checklist-items/chk-1');
  assert.equal(calls[7].options.method, 'PATCH');
  assert.equal(calls[7].options.headers['If-Match'], '"chk-1:2"');
  assert.equal(calls[7].options.headers['Idempotency-Key'], fixedKey);

  assert.equal(calls[8].url, '/api/v1/order-items/oi-1');
  assert.equal(calls[8].options.method, 'PATCH');
  assert.equal(calls[8].options.headers['If-Match'], '"oi-1:1"');

  assert.equal(calls[9].url, '/api/v1/orders/ord-1/invoices?page=2');
  assert.equal(calls[10].url, '/api/v1/invoice-requests/inv-1');

  assert.equal(api.getFileDownloadUrl('file/1'), '/api/v1/files/file%2F1/download');
  assert.equal(api.getFilePreviewUrl('file/1'), '/api/v1/files/file%2F1/preview');

  // connectNotificationStream
  const received = [];
  let opened = false;
  let errored = false;
  const es = api.connectNotificationStream({
    onOpen: () => { opened = true; },
    onError: () => { errored = true; },
    onNotification: payload => { received.push(payload); },
  });
  assert.equal(es.url, '/api/v1/notifications/events');
  assert.equal(es.opts.withCredentials, true);
  listeners.get('open')();
  listeners.get('error')();
  listeners.get('notification')({ data: JSON.stringify({ id: 'n-1', title: 'New' }) });
  listeners.get('notification')({ data: 'not-json' });
  assert.equal(opened, true);
  assert.equal(errored, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].id, 'n-1');
  assert.equal(received[0].title, 'New');

  // Explicit idempotencyKey forwarding for core mutations
  const startIdx = calls.length;
  await api.createOrder({ customerId: 'c-1' }, fixedKey);
  await api.createCustomer({ legalName: 'Test' }, fixedKey);
  await api.createPaymentRequest('ord-1', { amount: '50000000.00' }, fixedKey);
  await api.confirmPaymentRequest('pay-1', {}, '"pay-1:1"', fixedKey);
  await api.createHandover('ord-1', {}, '"ord-1:1"', fixedKey);
  await api.completeHandover('ho-1', {}, '"ho-1:1"', fixedKey);

  const expectedForwardCalls = [
    { url: '/api/v1/orders', method: 'POST' },
    { url: '/api/v1/customers', method: 'POST' },
    { url: '/api/v1/orders/ord-1/payment-requests', method: 'POST' },
    { url: '/api/v1/payment-requests/pay-1/confirm', method: 'POST' },
    { url: '/api/v1/orders/ord-1/handover', method: 'POST' },
    { url: '/api/v1/handovers/ho-1/complete', method: 'POST' },
  ];
  expectedForwardCalls.forEach((exp, idx) => {
    const call = calls[startIdx + idx];
    assert.equal(call.url, exp.url);
    assert.equal(call.options.method, exp.method);
    assert.equal(call.options.headers['Idempotency-Key'], fixedKey);
  });
});

test('pmfApi mutating requests await in-flight getMe() so X-CSRF-Token is never omitted', async () => {
  let resolveMe;
  const meDeferred = new Promise(resolve => { resolveMe = resolve; });
  const calls = [];
  const win = loadClient({
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      if (url === '/api/v1/auth/me') {
        await meDeferred;
        return {
          ok: true,
          status: 200,
          headers: new Headers([['content-type', 'application/json']]),
          async text() {
            return JSON.stringify({
              data: {
                user: { id: '11111111-1111-4111-8111-111111111111', username: 'admin' },
                roles: ['admin'],
                permissions: [],
                csrfToken: 'hydrated-csrf-token',
              },
            });
          },
        };
      }
      return {
        ok: true,
        status: 201,
        headers: new Headers([['content-type', 'application/json']]),
        async text() {
          return JSON.stringify({ data: { importId: 'imp-1', canCommit: true, rows: [] } });
        },
      };
    },
  });

  const mePromise = win.authClient.getMe();
  const previewPromise = win.pmfApi.previewDealerVehicleImport({ fake: true });
  // previewDealerVehicleImport must wait for getMe before issuing fetch
  await new Promise(r => setTimeout(r, 10));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/v1/auth/me');

  resolveMe();
  const [, previewRes] = await Promise.all([mePromise, previewPromise]);
  assert.equal(previewRes.status, 201);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, '/api/v1/dealer-vehicle-imports/preview');
  assert.equal(calls[1].options.headers['X-CSRF-Token'], 'hydrated-csrf-token');
});
