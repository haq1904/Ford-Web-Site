require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('Subagent 2: Vehicles & Customers Frontend Views (5 Screens)', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const store = createAuthStore(db);
  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Kiểm tra Trang 4: Kho xe & Quản lý VIN (/vehicles)
    const rVehicles = await fetch(`${baseUrl}/vehicles`);
    assert.equal(rVehicles.status, 200, 'Route /vehicles must return 200');
    const htmlVehicles = await rVehicles.text();
    assert.match(htmlVehicles, /Kho Xe & Quản Lý Số Khung \(VIN\)/);
    assert.match(htmlVehicles, /id="inventory-kpi-grid"/);
    assert.match(htmlVehicles, /id="vin-search-input"/);
    assert.match(htmlVehicles, /id="vin-table"/);
    assert.match(htmlVehicles, /data-label="Số VIN"/);
    assert.match(htmlVehicles, /id="modal-vin-detail"/);
    assert.match(htmlVehicles, /id="modal-import-excel"/);
    assert.match(htmlVehicles, /Nhập Excel VIN/);

    // 2. Kiểm tra Trang 5: Tra cứu Stock bán hàng đa chiều (/stock)
    const rStock = await fetch(`${baseUrl}/stock`);
    assert.equal(rStock.status, 200, 'Route /stock must return 200');
    const htmlStock = await rStock.text();
    assert.match(htmlStock, /Tra Cứu Stock Bán Hàng Đa Chiều/);
    assert.match(htmlStock, /BƯỚC 1: CHỌN DÒNG XE FORD/);
    assert.match(htmlStock, /id="model-selector-grid"/);
    assert.match(htmlStock, /id="stock-matrix-table"/);
    assert.match(htmlStock, /data-label="Màu Sắc Ngoại Thất"/);
    assert.match(htmlStock, /id="ready-vin-list"/);

    // 3. Kiểm tra Trang 6: Đề nghị đặt xe Ford VN (/ford-orders)
    const rFordOrders = await fetch(`${baseUrl}/ford-orders`);
    assert.equal(rFordOrders.status, 200, 'Route /ford-orders must return 200');
    const htmlFordOrders = await rFordOrders.text();
    assert.match(htmlFordOrders, /Đề Nghị Đặt Xe Ford Việt Nam/);
    assert.match(htmlFordOrders, /id="ford-orders-table"/);
    assert.match(htmlFordOrders, /data-label="Mã Đợt Đặt"/);
    assert.match(htmlFordOrders, /id="modal-create-ford-order"/);
    assert.match(htmlFordOrders, /btn-export-payment-form/);

    // 4. Kiểm tra Trang 7: Quản lý khách hàng (/customers)
    const rCustomers = await fetch(`${baseUrl}/customers`);
    assert.equal(rCustomers.status, 200, 'Route /customers must return 200');
    const htmlCustomers = await rCustomers.text();
    assert.match(htmlCustomers, /Quản Lý Khách Hàng & Hồ Sơ CRM/);
    assert.match(htmlCustomers, /id="customers-table"/);
    assert.match(htmlCustomers, /data-label="Tên Khách Hàng"/);
    assert.match(htmlCustomers, /id="modal-create-customer"/);
    assert.match(htmlCustomers, /id="modal-cust-detail"/);

    // 5. Kiểm tra Trang 8: Kiểm tra chống trùng Deal LMS (/customers/check-deal)
    const rCheckDeal = await fetch(`${baseUrl}/customers/check-deal`);
    assert.equal(rCheckDeal.status, 200, 'Route /customers/check-deal must return 200');
    const htmlCheckDeal = await rCheckDeal.text();
    assert.match(htmlCheckDeal, /Kiểm Tra Chống Trùng Deal LMS/);
    assert.match(htmlCheckDeal, /id="check-phone-input"/);
    assert.match(htmlCheckDeal, /id="check-result-container"/);
    assert.match(htmlCheckDeal, /id="history-check-table"/);
    assert.match(htmlCheckDeal, /id="modal-dispute"/);
    assert.match(htmlCheckDeal, /Gửi Yêu Cầu Giải Quyết Tranh Chấp Deal/);

  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
});
