const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadClient({ fetchImpl }) {
  const code = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');
  const windowObj = {
    crypto: require('node:crypto').webcrypto,
  };
  const sandbox = {
    window: windowObj,
    globalThis: windowObj,
    fetch: fetchImpl,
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
    /chưa được doanh nghiệp phê duyệt/i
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
