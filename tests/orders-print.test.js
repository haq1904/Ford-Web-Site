require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const express = require('express');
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
  const managerToken = 'm'.repeat(43);
  const managerTokenHash = createHash('sha256').update(managerToken).digest('hex');
  const managerUserId = '00000000-0000-4000-8000-000000000003';
  const store = {
    ...rawStore,
    async getSession(hash) {
      if (hash === testTokenHash || hash === adminTokenHash || hash === managerTokenHash) {
        const isAdmin = hash === adminTokenHash;
        const isManager = hash === managerTokenHash;
        return {
          id: isAdmin ? adminUserId : (isManager ? managerUserId : testUserId),
          username: isAdmin ? 'admin_test' : (isManager ? 'manager_test' : 'sale_test'),
          full_name: isAdmin ? 'Quản Trị Test' : (isManager ? 'Quản Lý Test' : 'Nhân Viên Sale Test'),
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
      if (userId === managerUserId) {
        return { roles: ['manager'], permissions: [] };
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
  const managerAuthHeaders = { Cookie: `pmf_session=${managerToken}` };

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
    assert.match(htmlFordOrder, /id="btn-export-dpr-excel"/, 'Admin must see XLSX export button on /print/ford-order');

    const rFordOrderManager = await fetch(`${baseUrl}/print/ford-order/DPR-2026-0045`, { headers: managerAuthHeaders });
    assert.equal(rFordOrderManager.status, 403, 'Manager must not access Admin-only /print/ford-order');

  } finally {
    server.close();
    await db.close();
  }
});

test('Orders UUID detail loading state and mocked DB contract/handover print routes', async () => {
  const config = loadConfig();
  const saleToken = 'x'.repeat(43);
  const saleTokenHash = createHash('sha256').update(saleToken).digest('hex');
  const saleUserId = '11111111-1111-4111-8111-111111111111';
  const orderUuid = '00000000-0000-4000-8000-000000000001';
  const custUuid = '33333333-3333-4333-8333-333333333333';
  const varUuid = '44444444-4444-4444-8444-444444444444';
  const colUuid = '55555555-5555-4555-8555-555555555555';
  const vehUuid = '66666666-6666-4666-8666-666666666666';

  const mockStore = {
    async getSession(hash) {
      if (hash !== saleTokenHash) return null;
      return {
        id: saleUserId,
        username: 'sale_print_mock',
        full_name: 'Nhân Viên Sale Mock',
        is_active: true,
        must_change_password: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        last_login_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    },
    async getRolesAndPermissions(userId) {
      if (userId === saleUserId) {
        return { roles: ['sale'], permissions: ['customers.view_sensitive'] };
      }
      return { roles: [], permissions: [] };
    },
  };

  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM public.sales_orders WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: orderUuid,
            order_code: 'PMF-DH-261202',
            purchase_type: 'bank_loan',
            sale_price: '1250000000.00',
            customer_id: custUuid,
            variant_id: varUuid,
            color_id: colUuid,
            sale_id: saleUserId,
          }],
        };
      }
      if (sql.includes('FROM public.customers WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: custUuid,
            customer_type: 'company',
            legal_name: 'CÔNG TY CỔ PHẦN VẬN TẢI MINH ANH',
            phone: '0909888777',
            email: 'contact@minhanh.vn',
            address: '45 Lê Lợi, Q1, TP.HCM',
            identity_number: null,
            tax_code: '0309998887',
            representative_name: 'Lê Minh Anh',
            representative_title: 'Giám đốc',
          }],
        };
      }
      if (sql.includes('FROM public.vehicle_variants WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: varUuid, name: 'Ford Territory Titanium X' }] };
      }
      if (sql.includes('FROM public.colors WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: colUuid, name: 'Đen Huyền Bí' }] };
      }
      if (sql.includes('FROM public.vehicle_allocations va')) {
        return {
          rowCount: 1,
          rows: [{
            id: vehUuid,
            internal_code: 'PMF-XE-2026-099',
            vin: 'RLL99988877766655',
            engine_number: 'ENG-2026-099',
          }],
        };
      }
      if (sql.includes('FROM public.users WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: saleUserId, username: 'sale_print_mock', full_name: 'Nhân Viên Sale Mock' }] };
      }
      if (sql.includes('FROM public.bank_loans WHERE order_id = $1')) {
        return {
          rowCount: 1,
          rows: [{ bank_name: 'Vietcombank', status: 'tbct_issued', expected_financed_amount: '800000000.00' }],
        };
      }
      if (sql.includes('FROM public.documents d')) {
        return {
          rowCount: 1,
          rows: [{
            id: '77777777-7777-4777-8777-777777777777',
            document_number: 'HD-2026-099',
            document_type: 'contract',
            status: 'draft',
            version_number: 1,
            template_code: 'company_bank_loan',
            is_signed: false,
          }],
        };
      }
      if (sql.includes('FROM public.order_items')) {
        return {
          rowCount: 2,
          rows: [
            {
              item_type: 'accessory',
              description: 'Phim cách nhiệt 3M Crystalline',
              quantity: '1',
              unit_price: '15000000.00',
              amount: '15000000.00',
            },
            {
              item_type: 'insurance',
              description: 'Bảo hiểm vật chất Liberty',
              quantity: '1',
              unit_price: '18500000.00',
              amount: '18500000.00',
            },
          ],
        };
      }
      if (sql.includes('FROM public.registration_cases')) {
        return { rowCount: 1, rows: [{ license_plate: '51K-888.99', status: 'completed' }] };
      }
      if (sql.includes('FROM public.handovers')) {
        return { rowCount: 1, rows: [{ id: 'ho-1', status: 'completed', handover_at: '2026-12-01T10:00:00Z', note: 'OK' }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };

  const app = createApp({ config, store: mockStore, db: mockDb, apiRouter: express.Router() });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHeaders = { Cookie: `pmf_session=${saleToken}` };

  try {
    // 1. UUID order detail route renders .pmf-spinner loading state without PMF-DH-260312
    const rUuidDetail = await fetch(`${baseUrl}/orders/${orderUuid}`, { headers: authHeaders });
    assert.equal(rUuidDetail.status, 200);
    const htmlUuidDetail = await rUuidDetail.text();
    assert.ok(htmlUuidDetail.includes('pmf-spinner'), 'UUID order detail must render .pmf-spinner loading state');
    assert.equal(htmlUuidDetail.includes('PMF-DH-260312'), false, 'UUID order detail must not flash PMF-DH-260312');

    // 2. /print/contract/:uuid locks template for company + bank_loan + company_bank_loan
    const rLockedContract = await fetch(`${baseUrl}/print/contract/${orderUuid}`, { headers: authHeaders });
    assert.equal(rLockedContract.status, 200);
    const htmlLockedContract = await rLockedContract.text();
    assert.ok(htmlLockedContract.includes('data-locked-template="true"'), 'Locked contract must set data-locked-template="true"');
    assert.ok(htmlLockedContract.includes('Mẫu cố định do hệ thống chọn'), 'Locked contract must display locked template label');
    assert.ok(htmlLockedContract.includes('company_bank_loan'), 'Locked contract must display company_bank_loan templateCode');
    assert.equal(htmlLockedContract.includes('class="contract-type-pill"'), false, 'Locked contract must hide arbitrary mode switching pills');
    assert.equal(htmlLockedContract.includes('onclick="switchContractMode('), false, 'Locked contract must hide mode switching click handlers');
    assert.ok(htmlLockedContract.includes('Ông Trần Minh Quân'), 'Contract must render seller representative without placeholder');
    assert.ok(htmlLockedContract.includes('0000-DEMO-PMF-2026'), 'Contract must render non-transactable demo seller bank account');
    assert.equal(htmlLockedContract.includes('<span class="doc-info-label">Thông tin tài khoản:</span>\n          <span class="doc-info-value">[Chưa có dữ liệu hồ sơ]</span>'), false, 'Seller bank account must no longer use placeholder');

    // 3. /print/handover/:uuid renders real items, vehicle.internalCode, and registration.plateNumber
    const rRealHandover = await fetch(`${baseUrl}/print/handover/${orderUuid}`, { headers: authHeaders });
    assert.equal(rRealHandover.status, 200);
    const htmlRealHandover = await rRealHandover.text();
    assert.ok(htmlRealHandover.includes('PMF-XE-2026-099'), 'Handover print must render vehicle.internalCode');
    assert.ok(htmlRealHandover.includes('51K-888.99'), 'Handover print must render registration.plateNumber');
    assert.ok(htmlRealHandover.includes('Phim cách nhiệt 3M Crystalline'), 'Handover print must render first order item');
    assert.ok(htmlRealHandover.includes('Bảo hiểm vật chất Liberty'), 'Handover print must render second order item');
    assert.ok(htmlRealHandover.includes('33.500.000 VNĐ'), 'Handover print must render summed items total');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('contract print preserves historical data_snapshot seller profile and escapes long/special seller values', async () => {
  const config = loadConfig();
  const saleToken = 'h'.repeat(43);
  const saleTokenHash = createHash('sha256').update(saleToken).digest('hex');
  const saleUserId = '11111111-1111-4111-8111-111111111111';
  const orderUuid = '00000000-0000-4000-8000-000000000009';
  const mockStore = {
    async getSession(hash) {
      return hash === saleTokenHash
        ? { id: saleUserId, username: 'sale', full_name: 'Sale', is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600_000).toISOString() }
        : null;
    },
    async getRolesAndPermissions() {
      return { roles: ['sale'], permissions: [] };
    },
  };
  const historicalSeller = {
    companyName: 'CÔNG TY CỔ PHẦN PHÚ MỸ FORD <LỊCH SỬ>',
    address: 'Địa chỉ cũ đã chốt trên hợp đồng ký 01/2026',
    representativeName: 'Ông Nguyễn Văn Cũ',
    representativeTitle: 'Phó Giám đốc',
    bankName: 'Ngân hàng Demo Cổ Điển',
    bankBranch: 'Chi nhánh Q7',
    accountHolder: 'PHÚ MỸ FORD',
    accountNumber: '0000-OLD-SNAPSHOT',
  };
  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM public.sales_orders WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: orderUuid, order_code: 'PMF-DH-HIST', purchase_type: 'cash', sale_price: '900000000.00', customer_id: 'c1', variant_id: 'v1', color_id: 'col1', sale_id: saleUserId }] };
      }
      if (sql.includes('FROM public.customers WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: 'c1', customer_type: 'individual', legal_name: 'Khách Cá Nhân', phone: '0901000222', address: 'TP.HCM' }] };
      }
      if (sql.includes('FROM public.documents d')) {
        return { rowCount: 1, rows: [{ id: 'd1', document_number: 'HD-HIST-1', document_type: 'contract', status: 'signed', version_number: 2, template_code: 'individual_cash', is_signed: true, data_snapshot: { seller: historicalSeller } }] };
      }
      return { rowCount: 0, rows: [] };
    },
  };
  const server = createApp({ config, store: mockStore, db: mockDb, apiRouter: express.Router() }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}/print/contract/${orderUuid}`, {
      headers: { Cookie: `pmf_session=${saleToken}` },
    });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('&lt;LỊCH SỬ&gt;'), 'Seller company HTML special characters must be escaped');
    assert.ok(html.includes('Ông Nguyễn Văn Cũ'), 'Historical signed contract snapshot seller must be preserved');
    assert.ok(html.includes('0000-OLD-SNAPSHOT'), 'Historical signed contract bank account must not be overwritten by current config');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
