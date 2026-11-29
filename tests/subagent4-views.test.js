require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('Subagent 4 Views: Finance, Registration, Handover, Approvals, Reports and Admin routes render 200 OK', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const store = createAuthStore(db);
  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const endpoints = [
      { url: '/finance/receipts', title: 'Hàng Chờ Duyệt Cọc & Thu Tiền', keyText: 'Duyệt Cọc & Thu Tiền' },
      { url: '/finance/loans', title: 'Theo Dõi Vay & Giải Ngân', keyText: 'Vay & Giải Ngân Ngân Hàng' },
      { url: '/finance/invoices', title: 'Đề Nghị Xuất Hóa Đơn VAT', keyText: 'Hóa Đơn GTGT' },
      { url: '/registration', title: 'Tiến Độ Đăng Ký Biển Số', keyText: 'Đăng Ký Biển Số' },
      { url: '/registration/checklist', title: 'Checklist Hồ Sơ Đăng Ký', keyText: 'Hồ Sơ Đăng Ký Xe' },
      { url: '/handover', title: 'Hàng Chờ Bàn Giao Xe', keyText: 'Bàn Giao Xe' },
      { url: '/handover/checklist', title: 'Checklist Kiểm Tra PDI', keyText: 'Kiểm Tra Xe Trước Giao' },
      { url: '/approvals', title: 'Trung Tâm Duyệt Ngoại Lệ', keyText: 'Duyệt Ngoại Lệ' },
      { url: '/reports/sales', title: 'Báo Cáo Doanh Số', keyText: 'Báo Cáo Doanh Số' },
      { url: '/admin/users', title: 'Quản Trị Người Dùng', keyText: 'Tài Khoản & Phân Quyền' },
      { url: '/admin/profile', title: 'Hồ Sơ Cá Nhân', keyText: 'Hồ Sơ Cá Nhân' }
    ];

    for (const ep of endpoints) {
      const res = await fetch(`${baseUrl}${ep.url}`);
      assert.equal(res.status, 200, `Expected 200 OK for ${ep.url}`);

      const html = await res.text();
      assert.ok(html.includes('pmf-app-layout'), `Layout missing in ${ep.url}`);
      assert.ok(html.includes('pmf-sidebar'), `Sidebar missing in ${ep.url}`);
      assert.ok(html.includes('pmf-header'), `Header missing in ${ep.url}`);
      assert.ok(html.includes('pmf-modal-root'), `Modal missing in ${ep.url}`);
      assert.ok(html.includes('pmf-toast-container'), `Toast missing in ${ep.url}`);
      assert.ok(html.includes(ep.keyText), `Expected text "${ep.keyText}" in ${ep.url}`);
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
});
