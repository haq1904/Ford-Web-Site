require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('Design System: Core Shell, Partials, CSS tokens and Mock Adapter', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const store = createAuthStore(db);
  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Kiểm tra tải file components.css
    const rCss = await fetch(`${baseUrl}/css/components.css`);
    assert.equal(rCss.status, 200);
    const cssText = await rCss.text();
    assert.match(cssText, /\.pmf-app-layout/);
    assert.match(cssText, /\.pmf-sidebar/);
    assert.match(cssText, /\.pmf-table-card/);
    assert.match(cssText, /\.pmf-kpi-grid/);
    assert.match(cssText, /\.badge-ok/);
    assert.match(cssText, /\.badge-cho-coc/);
    assert.match(cssText, /100dvh/);
    assert.match(cssText, /44px/); // Touch targets 44px
    assert.match(cssText, /16px/); // Font input 16px chống iOS auto-zoom
    assert.match(cssText, /@media \(hover: hover\) and \(pointer: fine\)/); // Chống sticky hover

    // 2. Kiểm tra tải file mock-data.js
    const rMock = await fetch(`${baseUrl}/js/mock-data.js`);
    assert.equal(rMock.status, 200);
    const mockText = await rMock.text();
    assert.match(mockText, /MockDataAdapter/);
    assert.match(mockText, /ranger-wildtrak/);
    assert.match(mockText, /everest-titanium-plus/);
    assert.match(mockText, /VNPMF2026/);
    assert.match(mockText, /checkDealConflict/);

    // 3. Kiểm tra trang chủ '/' tích hợp đầy đủ Shell components
    const rIndex = await fetch(`${baseUrl}/`);
    assert.equal(rIndex.status, 200);
    const htmlIndex = await rIndex.text();

    // Brand tag
    assert.match(htmlIndex, /Hệ Thống Quản Lý Xe & Đơn Hàng/);

    // Shell Partials
    assert.match(htmlIndex, /id="pmf-sidebar"/);
    assert.match(htmlIndex, /id="pmf-sidebar-backdrop"/);
    assert.match(htmlIndex, /id="pmf-sidebar-toggle-btn"/);
    assert.match(htmlIndex, /id="pmf-noti-bell-btn"/);
    assert.match(htmlIndex, /id="pmf-noti-drawer-backdrop"/);
    assert.match(htmlIndex, /id="pmf-modal-root"/);
    assert.match(htmlIndex, /id="pmf-toast-container"/);

    // 5 vai trò và KPIs
    assert.match(htmlIndex, /data-switch-role="sale"/);
    assert.match(htmlIndex, /data-switch-role="ketoan"/);
    assert.match(htmlIndex, /data-switch-role="quanly"/);
    assert.match(htmlIndex, /data-switch-role="admin"/);
    assert.match(htmlIndex, /data-switch-role="dangky"/);
    assert.match(htmlIndex, /id="kpi-grid-container"/);
    assert.match(htmlIndex, /id="activities-table"/);
    assert.match(htmlIndex, /data-label="Thời Gian"/);

  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
});
