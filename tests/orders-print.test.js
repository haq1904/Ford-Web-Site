require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

test('Subagent 3: Orders & Printable Documents Frontend Views (7 Screens)', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const rawStore = createAuthStore(db);

  const testToken = 'p'.repeat(43);
  const testTokenHash = createHash('sha256').update(testToken).digest('hex');
  const testUserId = '00000000-0000-4000-8000-000000000001';
  const adminToken = 'q'.repeat(43);
  const adminTokenHash = createHash('sha256').update(adminToken).digest('hex');
  const adminUserId = '00000000-0000-4000-8000-000000000002';
  const store = {
    ...rawStore,
    async getSession(hash) {
      if (hash === testTokenHash || hash === adminTokenHash) {
        const isAdmin = hash === adminTokenHash;
        return {
          id: isAdmin ? adminUserId : testUserId,
          username: isAdmin ? 'admin_test' : 'sale_test',
          full_name: isAdmin ? 'Quản Trị Test' : 'Nhân Viên Sale Test',
          is_active: true,
          must_change_password: false,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          last_login_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      }
      return rawStore.getSession(hash);
    },
    async getRolesAndPermissions(userId) {
      if (userId === testUserId) {
        return { roles: ['sale'], permissions: [] };
      }
      if (userId === adminUserId) {
        return { roles: ['admin'], permissions: [] };
      }
      return rawStore.getRolesAndPermissions(userId);
    },
  };

  const app = createApp({ config, store });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHeaders = { Cookie: `pmf_session=${testToken}` };
  const adminAuthHeaders = { Cookie: `pmf_session=${adminToken}` };

  try {
    // 1. Kiểm tra Trang 9: Danh sách đơn hàng (/orders)
    const rOrders = await fetch(`${baseUrl}/orders`, { headers: authHeaders });
    assert.equal(rOrders.status, 200, 'Route /orders must return 200');
    const htmlOrders = await rOrders.text();
    assert.match(htmlOrders, /Đơn Hàng & Hợp Đồng/);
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
    const rCreate = await fetch(`${baseUrl}/orders/create`, { headers: authHeaders });
    assert.equal(rCreate.status, 200, 'Route /orders/create must return 200');
    const htmlCreate = await rCreate.text();
    assert.match(htmlCreate, /Tạo Đơn Hàng Mới/);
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
    const rDetail = await fetch(`${baseUrl}/orders/ORD-2026-0312`, { headers: authHeaders });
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
    assert.match(htmlDetail, /Tiến Độ Thanh Toán & Dòng Tiền Đơn Hàng/);
    assert.match(htmlDetail, /getOrderPaymentSummary/);
    assert.match(htmlDetail, /Không có quyền xem công nợ/);
    assert.match(htmlDetail, /Chưa xác định \(chờ quy tắc điều chỉnh\/hoàn tiền\)/);
    assert.match(htmlDetail, /\/print\/contract\/ORD-2026-0312/);
    assert.match(htmlDetail, /\/print\/receipt\/ORD-2026-0312/);
    assert.match(htmlDetail, /\/print\/handover\/ORD-2026-0312/);
    assert.match(htmlDetail, /Nhật Ký & Lịch Sử Liên Phòng Ban/);

    // 4. Kiểm tra Mẫu P1: In biên nhận cọc (/print/receipt/ORD-2026-0312)
    const rReceipt = await fetch(`${baseUrl}/print/receipt/ORD-2026-0312`, { headers: authHeaders });
    assert.equal(rReceipt.status, 200, 'Route /print/receipt must return 200');
    const htmlReceipt = await rReceipt.text();
    assert.match(htmlReceipt, /BIÊN NHẬN ĐẶT CỌC XE Ô TÔ/);
    assert.match(htmlReceipt, /CÔNG TY CỔ PHẦN PHÚ MỸ FORD/);
    assert.match(htmlReceipt, /\[Chưa có dữ liệu biên nhận\]/);
    assert.equal(htmlReceipt.includes('NGUYỄN THÀNH LONG'), false, 'Receipt must not hardcode fake customer');
    assert.equal(htmlReceipt.includes('50.000.000 VNĐ'), false, 'Receipt must not hardcode fake deposit');
    assert.match(htmlReceipt, /NGƯỜI NỘP TIỀN \(BÊN B\)/);
    assert.match(htmlReceipt, /TƯ VẤN BÁN HÀNG/);
    assert.match(htmlReceipt, /KẾ TOÁN \/ THỦ QUỸ/);

    // 5. Kiểm tra Mẫu P2: Hợp đồng mua bán 4 trang (/print/contract/ORD-2026-0312)
    const rContract = await fetch(`${baseUrl}/print/contract/ORD-2026-0312`, { headers: authHeaders });
    assert.equal(rContract.status, 200, 'Route /print/contract must return 200');
    const htmlContract = await rContract.text();
    assert.match(htmlContract, /HỢP ĐỒNG MUA BÁN XE Ô TÔ/);
    assert.match(htmlContract, /CHỜ MẪU GỐC ĐƯỢC DUYỆT/);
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
    assert.match(htmlContract, /\[Chưa có dữ liệu hồ sơ\]/);
    assert.equal(htmlContract.includes('NGUYỄN THÀNH LONG'), false, 'Contract must not hardcode fake buyer');

    // 6. Kiểm tra Mẫu P3: Biên bản bàn giao xe 5 trang (/print/handover/ORD-2026-0298)
    const rHandover = await fetch(`${baseUrl}/print/handover/ORD-2026-0298`, { headers: authHeaders });
    assert.equal(rHandover.status, 200, 'Route /print/handover must return 200');
    const htmlHandover = await rHandover.text();
    assert.match(htmlHandover, /BIÊN BẢN BÀN GIAO XE Ô TÔ/);
    assert.match(htmlHandover, /CHỜ MẪU GỐC 5 TRANG ĐƯỢC DUYỆT/);
    assert.match(htmlHandover, /Trang 1 \/ 5/);
    assert.match(htmlHandover, /Trang 2 \/ 5/);
    assert.match(htmlHandover, /Trang 3 \/ 5/);
    assert.match(htmlHandover, /Trang 4 \/ 5/);
    assert.match(htmlHandover, /Trang 5 \/ 5/);
    assert.match(htmlHandover, /PHIẾU KIỂM TRA CHẤT LƯỢNG TRƯỚC GIAO XE/);
    assert.match(htmlHandover, /DANH MỤC TRANG BỊ THEO XE & PHỤ KIỆN BÀN GIAO/);
    assert.match(htmlHandover, /KỸ THUẬT VIÊN KIỂM TRA/);
    assert.match(htmlHandover, /KHÁCH HÀNG NHẬN XE/);
    assert.equal(htmlHandover.includes('pdi-check-box checked'), false, 'PDI checkboxes must not be pre-checked');
    assert.match(htmlHandover, /xử lý dữ liệu cá nhân/);
    assert.match(htmlHandover, /nhận thông tin khuyến mại/);
    assert.equal(htmlHandover.includes('TRẦN QUỐC BẢO'), false, 'Handover must not hardcode fake customer');

    // Unauthenticated /print/* must redirect to /login without leaking demo data
    for (const printPath of ['/print/receipt', '/print/contract', '/print/handover', '/print/ford-order']) {
      const unauthPrint = await fetch(`${baseUrl}${printPath}`, { redirect: 'manual' });
      assert.equal(unauthPrint.status, 302, `Expected 302 redirect on unauthenticated ${printPath}`);
      assert.match(unauthPrint.headers.get('location') || '', /^\/login\?next=/);
    }

    // 7. Kiểm tra Mẫu P4: Dealer Payment Request Ford VN (/print/ford-order/DPR-2026-0045)
    const rFordOrderSaleDenied = await fetch(`${baseUrl}/print/ford-order/DPR-2026-0045`, { headers: authHeaders });
    assert.equal(rFordOrderSaleDenied.status, 403, 'Sale must be denied access to /print/ford-order');

    const rFordOrder = await fetch(`${baseUrl}/print/ford-order/DPR-2026-0045`, { headers: adminAuthHeaders });
    assert.equal(rFordOrder.status, 200, 'Route /print/ford-order must return 200 for admin');
    const htmlFordOrder = await rFordOrder.text();
    assert.match(htmlFordOrder, /DEALER PAYMENT REQUEST & VEHICLE ALLOCATION REQUISITION/);
    assert.match(htmlFordOrder, /CHỜ MẪU DEALER PAYMENT FORM REQUEST ĐƯỢC DUYỆT/);
    assert.match(htmlFordOrder, /DEALER CODE: VN0048/);
    assert.match(htmlFordOrder, /FORD VIETNAM LIMITED/);
    assert.match(htmlFordOrder, /excel-grid/);
    assert.equal(htmlFordOrder.includes('Số VIN Dự Kiến Cấp'), false, 'DPR must not include fake VIN column');
    assert.equal(htmlFordOrder.includes("alert('Đang tạo"), false, 'DPR must not use fake alert export');
    assert.match(htmlFordOrder, /\[Chưa có dữ liệu phiếu\]/);
    assert.match(htmlFordOrder, /ORDERING SPECIALIST/);
    assert.match(htmlFordOrder, /CHIEF ACCOUNTANT/);
    assert.match(htmlFordOrder, /DEALER PRINCIPAL/);

  } finally {
    server.close();
    await db.close();
  }
});
