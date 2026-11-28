require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('Subagent 3: Orders & Printable Documents Frontend Views (7 Screens)', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const store = createAuthStore(db);
  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Kiểm tra Trang 9: Danh sách đơn hàng (/orders)
    const rOrders = await fetch(`${baseUrl}/orders`);
    assert.equal(rOrders.status, 200, 'Route /orders must return 200');
    const htmlOrders = await rOrders.text();
    assert.match(htmlOrders, /Danh Sách Đơn Hàng & Hợp Đồng Bán Xe/);
    assert.match(htmlOrders, /id="kpi-total-orders"/);
    assert.match(htmlOrders, /id="kpi-pending-deposit"/);
    assert.match(htmlOrders, /id="kpi-processing"/);
    assert.match(htmlOrders, /id="kpi-ready-delivery"/);
    assert.match(htmlOrders, /id="order-search-input"/);
    assert.match(htmlOrders, /id="order-status-filter"/);
    assert.match(htmlOrders, /id="orders-table"/);
    assert.match(htmlOrders, /data-label="Mã Đơn \/ Ngày"/);
    assert.match(htmlOrders, /data-label="Tiền Cọc & Giá Trị"/);
    assert.match(htmlOrders, /Tạo Đơn Hàng Mới/);

    // 2. Kiểm tra Trang 10: Wizard tạo đơn hàng 4 bước (/orders/create)
    const rCreate = await fetch(`${baseUrl}/orders/create`);
    assert.equal(rCreate.status, 200, 'Route /orders/create must return 200');
    const htmlCreate = await rCreate.text();
    assert.match(htmlCreate, /Khởi Tạo Đơn Hàng Mới \(Wizard 4 Bước\)/);
    assert.match(htmlCreate, /id="wizard-stepper"/);
    assert.match(htmlCreate, /id="wizard-step-1"/);
    assert.match(htmlCreate, /id="wizard-step-2"/);
    assert.match(htmlCreate, /id="wizard-step-3"/);
    assert.match(htmlCreate, /id="wizard-step-4"/);
    assert.match(htmlCreate, /id="cust-phone"/);
    assert.match(htmlCreate, /checkLmsDuplicate/);
    assert.match(htmlCreate, /id="vehicle-model-select"/);
    assert.match(htmlCreate, /id="vehicle-color-select"/);
    assert.match(htmlCreate, /id="vehicle-vin-select"/);
    assert.match(htmlCreate, /id="order-deposit-amount"/);
    assert.match(htmlCreate, /id="calc-remaining-price"/);
    assert.match(htmlCreate, /id="wizard-btn-submit"/);

    // 3. Kiểm tra Trang 11: Chi tiết đơn hàng (/orders/ORD-2026-0312)
    const rDetail = await fetch(`${baseUrl}/orders/ORD-2026-0312`);
    assert.equal(rDetail.status, 200, 'Route /orders/ORD-2026-0312 must return 200');
    const htmlDetail = await rDetail.text();
    assert.match(htmlDetail, /Đơn Hàng: PMF-DH-260312/);
    assert.match(htmlDetail, /pmf-lifecycle-stepper/);
    assert.match(htmlDetail, /1\. Đặt Cọc/);
    assert.match(htmlDetail, /2\. Khóa Giữ VIN/);
    assert.match(htmlDetail, /3\. HĐ & Vay NH/);
    assert.match(htmlDetail, /4\. Đăng Ký Biển/);
    assert.match(htmlDetail, /5\. Bàn Giao Xe/);
    assert.match(htmlDetail, /Thông Tin Khách Hàng & Pháp Nhân/);
    assert.match(htmlDetail, /VNPMF2026WT00189/);
    assert.match(htmlDetail, /Tiến Độ Thanh Toán & Dòng Tiền Đơn Hàng/);
    assert.match(htmlDetail, /\/print\/contract\/ORD-2026-0312/);
    assert.match(htmlDetail, /\/print\/receipt\/ORD-2026-0312/);
    assert.match(htmlDetail, /\/print\/handover\/ORD-2026-0312/);
    assert.match(htmlDetail, /Nhật Ký & Lịch Sử Liên Phòng Ban/);

    // 4. Kiểm tra Mẫu P1: In biên nhận cọc (/print/receipt/ORD-2026-0312)
    const rReceipt = await fetch(`${baseUrl}/print/receipt/ORD-2026-0312`);
    assert.equal(rReceipt.status, 200, 'Route /print/receipt must return 200');
    const htmlReceipt = await rReceipt.text();
    assert.match(htmlReceipt, /BIÊN NHẬN ĐẶT CỌC XE Ô TÔ/);
    assert.match(htmlReceipt, /CÔNG TY CỔ PHẦN PHÚ MỸ FORD/);
    assert.match(htmlReceipt, /NGUYỄN THÀNH LONG/);
    assert.match(htmlReceipt, /50\.000\.000 VNĐ/);
    assert.match(htmlReceipt, /Năm mươi triệu đồng chẵn\./);
    assert.match(htmlReceipt, /NGƯỜI NỘP TIỀN \(BÊN B\)/);
    assert.match(htmlReceipt, /TƯ VẤN BÁN HÀNG \(SALE\)/);
    assert.match(htmlReceipt, /KẾ TOÁN \/ THỦ QUỸ/);

    // 5. Kiểm tra Mẫu P2: Hợp đồng mua bán 4 trang (/print/contract/ORD-2026-0312)
    const rContract = await fetch(`${baseUrl}/print/contract/ORD-2026-0312`);
    assert.equal(rContract.status, 200, 'Route /print/contract must return 200');
    const htmlContract = await rContract.text();
    assert.match(htmlContract, /HỢP ĐỒNG MUA BÁN XE Ô TÔ/);
    assert.match(htmlContract, /contract-page-1/);
    assert.match(htmlContract, /contract-page-2/);
    assert.match(htmlContract, /contract-page-3/);
    assert.match(htmlContract, /contract-page-4/);
    assert.match(htmlContract, /switchContractMode/);
    assert.match(htmlContract, /ĐIỀU 1: ĐỐI TƯỢNG HỢP ĐỒNG/);
    assert.match(htmlContract, /ĐIỀU 2: GIÁ CẢ VÀ PHƯƠNG THỨC THANH TOÁN/);
    assert.match(htmlContract, /ĐIỀU 3: THỜI GIAN, ĐỊA ĐIỂM VÀ PHƯƠNG THỨC GIAO XE/);
    assert.match(htmlContract, /ĐIỀU 4: TIÊU CHUẨN BẢO HÀNH/);
    assert.match(htmlContract, /ĐIỀU 5: QUYỀN VÀ NGHĨA VỤ/);
    assert.match(htmlContract, /ĐIỀU 6: GIẢI QUYẾT TRANH CHẤP/);
    assert.match(htmlContract, /ĐIỀU 7: HIỆU LỰC HỢP ĐỒNG/);
    assert.match(htmlContract, /TỔNG GIÁM ĐỐC: NGUYỄN VĂN AN/);

    // 6. Kiểm tra Mẫu P3: Biên bản bàn giao xe 5 trang (/print/handover/ORD-2026-0298)
    const rHandover = await fetch(`${baseUrl}/print/handover/ORD-2026-0298`);
    assert.equal(rHandover.status, 200, 'Route /print/handover must return 200');
    const htmlHandover = await rHandover.text();
    assert.match(htmlHandover, /BIÊN BẢN BÀN GIAO XE Ô TÔ/);
    assert.match(htmlHandover, /Trang 1 \/ 5/);
    assert.match(htmlHandover, /Trang 2 \/ 5/);
    assert.match(htmlHandover, /Trang 3 \/ 5/);
    assert.match(htmlHandover, /Trang 4 \/ 5/);
    assert.match(htmlHandover, /Trang 5 \/ 5/);
    assert.match(htmlHandover, /PDI CHECKLIST/);
    assert.match(htmlHandover, /DANH MỤC TRANG BỊ THEO XE & PHỤ KIỆN BÀN GIAO/);
    assert.match(htmlHandover, /KỸ THUẬT VIÊN PDI/);
    assert.match(htmlHandover, /KHÁCH HÀNG NHẬN XE/);

    // 7. Kiểm tra Mẫu P4: Dealer Payment Request Ford VN (/print/ford-order/DPR-2026-0045)
    const rFordOrder = await fetch(`${baseUrl}/print/ford-order/DPR-2026-0045`);
    assert.equal(rFordOrder.status, 200, 'Route /print/ford-order must return 200');
    const htmlFordOrder = await rFordOrder.text();
    assert.match(htmlFordOrder, /DEALER PAYMENT REQUEST & VEHICLE ALLOCATION REQUISITION/);
    assert.match(htmlFordOrder, /DEALER CODE: VN0048/);
    assert.match(htmlFordOrder, /FORD VIETNAM LIMITED/);
    assert.match(htmlFordOrder, /excel-grid/);
    assert.match(htmlFordOrder, /4\.790\.500\.000đ/);
    assert.match(htmlFordOrder, /ORDERING SPECIALIST/);
    assert.match(htmlFordOrder, /CHIEF ACCOUNTANT/);
    assert.match(htmlFordOrder, /DEALER PRINCIPAL/);

  } finally {
    server.close();
    await db.close();
  }
});
