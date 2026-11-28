require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('E2E: Frontend routes and Real database authentication flow', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const store = createAuthStore(db);
  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Kiểm tra render các trang giao diện (EJS)
    const rLogin = await fetch(`${baseUrl}/login`);
    assert.equal(rLogin.status, 200);
    const htmlLogin = await rLogin.text();
    assert.match(htmlLogin, /ĐĂNG NHẬP|Đăng Nhập/);
    assert.match(htmlLogin, /Phú Mỹ Ford/);

    const rIndex = await fetch(`${baseUrl}/`);
    assert.equal(rIndex.status, 200);
    const htmlIndex = await rIndex.text();
    assert.match(htmlIndex, /Hệ Thống Quản Lý Xe & Đơn Hàng/);

    const rChange = await fetch(`${baseUrl}/change-password`);
    assert.equal(rChange.status, 200);
    const htmlChange = await rChange.text();
    assert.match(htmlChange, /Đổi Mật Khẩu/);

    // 2. Kiểm tra static assets
    const rCss = await fetch(`${baseUrl}/css/style.css`);
    assert.equal(rCss.status, 200);
    const rJs = await fetch(`${baseUrl}/js/api.js`);
    assert.equal(rJs.status, 200);

    // 3. Đăng nhập thành công với tài khoản 'sale' (Real Supabase DB)
    await db.query("DELETE FROM auth_login_limits");
    const rLoginApi = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:3000'
      },
      body: JSON.stringify({ username: 'sale', password: 'PhuMyFord@2026!' })
    });
    assert.equal(rLoginApi.status, 200);
    const loginData = await rLoginApi.json();
    assert.equal(loginData.data.user.username, 'sale');
    assert.ok(loginData.data.roles.includes('sale'));
    assert.ok(loginData.data.csrfToken);

    // Lấy cookie phiên
    const setCookie = rLoginApi.headers.get('set-cookie');
    assert.match(setCookie, /pmf_session=/);
    const cookie = setCookie.split(';')[0];
    const csrfToken = loginData.data.csrfToken;

    // 4. Lấy phiên hiện tại qua /api/v1/auth/me
    const rMe = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { 'Cookie': cookie }
    });
    assert.equal(rMe.status, 200);
    const meData = await rMe.json();
    assert.equal(meData.data.user.username, 'sale');
    assert.equal(meData.data.csrfToken, csrfToken);

    // 5. Đăng xuất (yêu cầu X-CSRF-Token và body {})
    const rLogout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:3000',
        'Cookie': cookie,
        'X-CSRF-Token': csrfToken
      },
      body: JSON.stringify({})
    });
    assert.equal(rLogout.status, 204);

    // 6. Phiên đã bị hủy -> gọi /me phải trả 401
    const rMeRevoked = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { 'Cookie': cookie }
    });
    assert.equal(rMeRevoked.status, 401);

    // 7. Đăng nhập thất bại khi tài khoản bị khóa
    const rLocked = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'http://localhost:3000'
      },
      body: JSON.stringify({ username: 'user_locked', password: 'PhuMyFord@2026!' })
    });
    assert.equal(rLocked.status, 401);

  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
});
