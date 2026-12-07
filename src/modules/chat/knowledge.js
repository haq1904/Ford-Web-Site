'use strict';

/**
 * Normalize Vietnamese text for accent-insensitive keyword matching.
 * Strips diacritics, converts đ/Đ to d, lowercases, and collapses whitespace.
 */
function normalizeViText(text) {
  if (typeof text !== 'string') return '';
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u0111\u0110]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s/_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const SYNONYM_PAIRS = Object.freeze([
  ['coc', 'dat coc'],
  ['tbct', 'thong bao cho vay'],
  ['vay', 'ngan hang giai ngan'],
  ['vin', 'so khung'],
  ['bbbg', 'bien ban ban giao'],
  ['hoan', 'hoan tien'],
  ['xoa don', 'xoa mem huy don'],
  ['duyet don', 'chuoi duyet 3 buoc'],
  ['ton kho', 'xe san sang'],
  ['doanh so', 'bao cao gia ban'],
  ['kpi', 'thong ke ca nhan'],
  ['dat xe ford', 'tong hop nhu cau'],
  ['bien so', 'dang ky xe'],
]);

function expandNormalizedTokens(normalizedQuery) {
  let expanded = normalizedQuery;
  for (const [needle, addition] of SYNONYM_PAIRS) {
    if (expanded.includes(needle)) {
      expanded += ` ${addition}`;
    }
  }
  const tokens = expanded.split(/\s+/).filter(t => t.length >= 2);
  return [...new Set(tokens)];
}

const KNOWLEDGE_ITEMS = Object.freeze([
  Object.freeze({
    id: 'order-onhand-hold-30m',
    title: 'Tạo đơn trên xe có sẵn và giữ tạm 30 phút',
    content:
      'Sale chọn xe cụ thể theo mã nội bộ trong danh sách xe sẵn bán; hệ thống tự động giữ tạm xe tối đa 30 phút để tránh Sale khác tạo trùng đơn. ' +
      'Mỗi đơn chỉ tạo yêu cầu đặt cọc một lần. Nếu Kế toán xác nhận cọc hoặc thanh toán đủ trong 30 phút thì xe tiếp tục giữ cho đơn; ' +
      'nếu Kế toán từ chối hoặc quá 30 phút chưa duyệt, đơn bị hủy và xe tự mở lại. Nếu khách đã chuyển tiền thực tế khi bị từ chối/hết hạn, khoản tiền chuyển sang luồng chờ Kế toán kiểm tra và hoàn tiền.',
    reference: 'Cac_luong_chinh.docx (mục 1.1–1.2); src/api/index.js (holdService, paymentRouter)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'manager', 'accountant', 'admin']),
    relatedModules: Object.freeze(['orders', 'order-workflow', 'payments']),
    keywords: Object.freeze([
      'tao don', 'xe co san', 'xe san', 'giu tam', '30 phut', 'hold', 'ma noi bo', 'huy don het han', 'dat coc',
    ]),
  }),
  Object.freeze({
    id: 'order-approval-chain-3steps',
    title: 'Chuỗi duyệt đơn 3 bước và sửa/xóa mềm sau duyệt',
    content:
      'Đơn hàng đi qua chuỗi duyệt 3 bước theo thứ tự: Bước 1 Kế toán → Bước 2 Admin → Bước 3 Giám đốc. ' +
      'Trước khi gửi/duyệt Bước 1 phải có bản hợp đồng hiện hành đã ký (assertCurrentSignedContract). ' +
      'Khi từ chối ở bất kỳ bước nào, người từ chối bắt buộc nhập lý do để Sale xem và đơn bị hủy (nếu có xe phân bổ thì mở lại xe). ' +
      'Sale chỉ được sửa đơn khi chưa có bước nào trong 3 bước được duyệt; sau khi đã có ít nhất một bước duyệt, muốn thay đổi phải gửi yêu cầu xóa mềm kèm lý do để Giám đốc duyệt rồi lập đơn mới.',
    reference: 'Cac_luong_chinh.docx (mục 1.1, 1.3, 3.1, 3.8); src/api/index.js (approvalWorkflow, deletionService); src/api/policies.js (assertOrderChange)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'manager', 'accountant', 'admin']),
    relatedModules: Object.freeze(['order-workflow', 'order-deletions', 'orders']),
    keywords: Object.freeze([
      'duyet don', '3 buoc', 'ke toan', 'admin', 'giam doc', 'tu choi', 'sua don', 'xoa don', 'xoa mem', 'ly do',
    ]),
  }),
  Object.freeze({
    id: 'order-waiting-fifo',
    title: 'Đơn chờ xe (chưa có xe cụ thể) và thứ tự FIFO',
    content:
      'Khi chưa chọn xe cụ thể trong kho, Sale tạo đơn chờ xe theo phiên bản và màu sắc; đơn chờ không áp dụng thời hạn giữ tạm 30 phút. ' +
      'Thứ tự ưu tiên FIFO được xếp theo thời điểm Kế toán xác nhận khoản đặt cọc (hoặc xác nhận thanh toán đủ 100%). ' +
      'Nếu khách đang chờ xe muốn đổi phiên bản hoặc màu xe sau khi đã duyệt, phải xin Giám đốc duyệt xóa mềm đơn cũ, hoàn tiền theo quy trình rồi tạo đơn mới và xếp lại thứ tự.',
    reference: 'Cac_luong_chinh.docx (mục 2.1, 2.3, 2.5); src/api/policies.js (orders.assertDependencies, incomingSlots)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'manager', 'accountant', 'admin']),
    relatedModules: Object.freeze(['orders', 'allocations', 'ford-orders']),
    keywords: Object.freeze([
      'don cho xe', 'chua co xe', 'fifo', 'thu tu uu tien', 'doi mau', 'doi phien ban', 'xe dang ve', 'incoming',
    ]),
  }),
  Object.freeze({
    id: 'vehicle-proposal-allocation',
    title: 'Đề xuất phân bổ xe và duyệt ngoại lệ ngoài thứ tự FIFO',
    content:
      'Khi xe mới nhập kho khả dụng, hệ thống tự xét đề xuất xe cho đơn chờ khớp phiên bản và màu sắc theo thứ tự FIFO; trong lúc chờ Admin xử lý, xe bị khóa không cho đơn khác giữ. ' +
      'Nếu Admin duyệt đề xuất, xe được phân bổ cho đơn (đồng thời tính bước Admin duyệt đơn) và chuyển tiếp Giám đốc duyệt Bước 3. ' +
      'Nếu muốn phân bổ ngoài thứ tự FIFO cho đơn không đứng đầu, Admin phải nhập lý do gửi Giám đốc duyệt ngoại lệ; nếu Giám đốc duyệt ngoại lệ, Admin tự thao tác phân bổ lại cho đơn được duyệt (hệ thống không tự phân bổ), đơn đầu hàng vẫn giữ nguyên thứ tự cọc.',
    reference: 'Cac_luong_chinh.docx (mục 2.2–2.4); src/api/index.js (proposalService, allocationRouter)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['admin', 'manager']),
    relatedModules: Object.freeze(['vehicle-proposals', 'allocations']),
    keywords: Object.freeze([
      'de xuat xe', 'phan bo', 'ngoai le', 'vuot fifo', 'thu tu coc', 'proposal', 'allocation',
    ]),
  }),
  Object.freeze({
    id: 'ford-procurement-intake',
    title: 'Tổng hợp nhu cầu đặt xe Ford và nhập kho từ Excel',
    content:
      'Admin tổng hợp nhu cầu từ đơn chờ và có thể đề xuất đặt thêm xe dự trữ, gửi Giám đốc duyệt bản tổng hợp đặt xe (tách biệt với việc Giám đốc duyệt từng đơn khách). ' +
      'Khi nhập xe về kho bằng file Excel, hệ thống đọc và hiển thị bản xem trước để Admin kiểm tra; chỉ khi Admin xác nhận commit thì xe mới được tạo vào kho và kích hoạt xét đề xuất cho đơn chờ.',
    reference: 'Cac_luong_chinh.docx (mục 2.2); src/api/index.js (procurementService, vehicleImportService, fordOrderRouter)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['admin', 'manager', 'accountant']),
    relatedModules: Object.freeze(['ford-orders', 'ford-procurement', 'vehicles']),
    keywords: Object.freeze([
      'dat xe ford', 'tong hop nhu cau', 'nhap kho', 'excel', 'xem truoc', 'xe du tru',
    ]),
  }),
  Object.freeze({
    id: 'payment-deposit-vs-confirmed',
    title: 'Yêu cầu thu tiền của Sale và xác nhận thực thu của Kế toán',
    content:
      'Sale là người tạo yêu cầu thu tiền trong phạm vi đơn mình phụ trách; chỉ Kế toán mới có quyền xác nhận hoặc từ chối thực thu. ' +
      'Yêu cầu thu đang chờ duyệt (pending) hoặc đã bị từ chối KHÔNG được tính là tiền thực nhận. ' +
      'Mỗi đơn chỉ cọc một lần; phân bổ xe yêu cầu tối thiểu 50.000.000 VND tiền cọc đã xác nhận và không có điều chỉnh chưa đối soát; ' +
      'xe đang về chưa duyệt giá bán niêm yết cũng yêu cầu khoản cọc tối thiểu 50.000.000 VND.',
    reference: 'Cac_luong_chinh.docx (mục 1.1, 3.3); src/api/policies.js (payments, allocations.assertOrderEligible); src/api/index.js (beforePaymentConfirm)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'accountant', 'manager']),
    relatedModules: Object.freeze(['payments', 'orders', 'allocations']),
    keywords: Object.freeze([
      'thu tien', 'yeu cau thu', 'thuc thu', 'xac nhan coc', '50 trieu', 'dat coc', 'phieu thu', 'ke toan',
    ]),
  }),
  Object.freeze({
    id: 'loan-tbct-vs-disbursement',
    title: 'Hồ sơ vay ngân hàng, TBCT và điều kiện xuất hóa đơn',
    content:
      'Với đơn vay ngân hàng, Sale lập hồ sơ vay trước khi Giám đốc duyệt đơn. Thông báo cho vay (TBCT) KHÔNG đồng nghĩa tiền ngân hàng đã giải ngân. ' +
      'Nếu ngân hàng từ chối cho vay, đơn bị hủy, xe được mở lại và chuyển sang hoàn cọc. ' +
      'Trước khi xuất hóa đơn GTGT và chuyển đăng ký: khách không vay phải được Kế toán xác nhận đủ 100% tiền xe và khoản phát sinh; ' +
      'khách vay phải được Kế toán xác nhận đủ tiền đối ứng, tiền ngân hàng giải ngân thực tế và các khoản phát sinh.',
    reference: 'Cac_luong_chinh.docx (mục 3.2–3.3); src/api/policies.js (finance)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'accountant', 'manager']),
    relatedModules: Object.freeze(['finance', 'payments']),
    keywords: Object.freeze([
      'vay ngan hang', 'tbct', 'thong bao cho vay', 'giai ngan', 'doi ung', 'xuat hoa don', 'gtgt', 'tu choi vay',
    ]),
  }),
  Object.freeze({
    id: 'refund-workflow',
    title: 'Quy trình yêu cầu, duyệt và xác nhận hoàn tiền',
    content:
      'Khi đơn bị hủy/xóa mềm và khách đã có tiền xác nhận, Sale tạo yêu cầu hoàn tiền (hoàn toàn bộ tiền cọc và tiền đã thanh toán theo quy định). ' +
      'Giám đốc là người duyệt yêu cầu hoàn tiền (tách biệt với lần duyệt xóa đơn); Sale không tự sửa hay hủy yêu cầu đang chờ duyệt (chỉ bổ sung gửi lại nếu bị Giám đốc từ chối). ' +
      'Sau khi Giám đốc duyệt, Kế toán mới thực hiện chi hoàn thực tế, tải chứng từ hoàn lên hệ thống và bấm xác nhận đã hoàn. Chỉ sau bước xác nhận của Kế toán mới ghi nhận đã hoàn tiền.',
    reference: 'Cac_luong_chinh.docx (mục 1.3, 3.9); src/api/index.js (refundService)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'accountant', 'manager']),
    relatedModules: Object.freeze(['refunds', 'order-deletions']),
    keywords: Object.freeze([
      'hoan tien', 'hoan coc', 'chung tu hoan', 'xac nhan hoan', 'duyet hoan', 'huy don',
    ]),
  }),
  Object.freeze({
    id: 'contract-4-templates',
    title: 'Bốn mẫu hợp đồng cố định và hợp đồng mềm',
    content:
      'Hệ thống tự chọn một trong bốn mẫu hợp đồng cố định dựa theo Loại khách hàng (Cá nhân / Doanh nghiệp) và Hình thức mua (Tiền mặt / Vay ngân hàng), ' +
      'tự động điền dữ liệu từ đơn hàng nháp khi Sale bấm tạo hợp đồng mềm. Sale không tự sửa nội dung điều khoản cố định trên hệ thống. ' +
      'Bản nháp hợp đồng không được coi là hợp đồng đã ký; khi thông tin đơn/khách thay đổi, bản ký cũ có thể hết hiệu lực (CONTRACT_OUTDATED) và cần tạo/ký lại.',
    reference: 'Cac_luong_chinh.docx (mục 3.6–3.7); src/api/policies.js (documents)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'accountant', 'admin', 'manager']),
    relatedModules: Object.freeze(['documents', 'contracts']),
    keywords: Object.freeze([
      'hop dong', 'mau hop dong', 'hop dong mem', 'ca nhan', 'doanh nghiep', 'ky hop dong', 'ban nhap',
    ]),
  }),
  Object.freeze({
    id: 'registration-process',
    title: 'Kiểm tra xe và quy trình đăng ký biển số',
    content:
      'Sau khi đủ điều kiện thanh toán và xuất hóa đơn, Sale chụp ảnh kiểm tra xe và xác nhận đạt trước khi chuyển sang bộ phận Đăng ký. ' +
      'Bộ phận Đăng ký xử lý hồ sơ và checklist giấy tờ; hoàn tất đăng ký phải có biển số và ảnh/file giấy hẹn hoặc kết quả đăng ký. ' +
      'Lưu ý phân quyền hiện hành: tài khoản có vai trò Admin không có quyền truy cập hàng chờ hồ sơ đăng ký (policies.registration chặn Admin kể cả khi kiêm nhiều vai trò).',
    reference: 'Cac_luong_chinh.docx (mục 3.4); src/api/policies.js (registration)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'registration', 'manager']),
    relatedModules: Object.freeze(['registration']),
    keywords: Object.freeze([
      'dang ky', 'bien so', 'giay hen', 'checklist dang ky', 'kiem tra xe', 'ho so dang ky',
    ]),
  }),
  Object.freeze({
    id: 'handover-conditions',
    title: 'Điều kiện bàn giao xe và khóa đơn hoàn tất',
    content:
      'Trước khi Sale bấm xác nhận đã bàn giao xe phải đáp ứng đầy đủ điều kiện: Kế toán đã xác nhận đủ tiền xe và các khoản phát sinh, ' +
      'xe đã kiểm tra đạt, hồ sơ đăng ký hoàn tất (có biển số và file giấy hẹn/kết quả), và biên bản bàn giao đã ký được tải lên hệ thống. ' +
      'Để tạo hồ sơ bàn giao, đơn hàng phải được duyệt đủ 3 bước. Khi xác nhận bàn giao thành công, hệ thống tự hoàn tất và khóa đơn; đơn đã khóa không mở lại để sửa.',
    reference: 'Cac_luong_chinh.docx (mục 3.5); src/api/policies.js (handovers)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'manager', 'admin']),
    relatedModules: Object.freeze(['handovers']),
    keywords: Object.freeze([
      'ban giao', 'bbbg', 'bien ban ban giao', 'khoa don', 'dieu kien giao xe', 'hoan tat don',
    ]),
  }),
  Object.freeze({
    id: 'reporting-personal-sales-metrics',
    title: 'Chỉ số thống kê cá nhân của Sale (Personal Sales Stats)',
    content:
      'Thống kê cá nhân Sale chỉ dành cho chính tài khoản đang đăng nhập có vai trò Sale (tài khoản kiêm Manager + Sale vẫn chỉ xem số liệu cá nhân của chính mình ở endpoint này). ' +
      'Bốn chỉ số hiện có: (1) ordersCreated: số đơn do Sale tạo trong kỳ theo created_at, không lọc trạng thái; ' +
      '(2) listedOrderAmount: tổng sale_price đơn tạo trong kỳ — không phải doanh thu, tiền thực thu hay hoa hồng; ' +
      '(3) netReceipts: tiền Kế toán đã xác nhận thu trong kỳ trừ tiền hoàn đã chi xác nhận trong kỳ (không tính khoản vay chưa giải ngân); ' +
      '(4) handoversDelivered: số bàn giao trạng thái delivered có handover_at trong kỳ. ' +
      'Các chỉ số hủy đơn, chuyển đơn/Sale và quy tắc hoa hồng hiện ở trạng thái chưa cấu hình (not_configured).',
    reference: 'src/modules/reporting/service.js (PERSONAL_SALES_METRIC_DEFINITIONS); src/api/policies.js (reporting.personalSalesStatsScope)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['sale']),
    relatedModules: Object.freeze(['reporting']),
    keywords: Object.freeze([
      'thong ke ca nhan', 'personal sales', 'netreceipts', 'thuc thu rong', 'kpi sale', 'hoa hong', 'orderscreated', 'listedorderamount',
    ]),
  }),
  Object.freeze({
    id: 'reporting-sales-report-scope',
    title: 'Báo cáo giá bán xe đã giao (Sales Report)',
    content:
      'Báo cáo giá bán xe đã giao tổng hợp các xe đã xác nhận bàn giao trong khoảng ngày theo múi giờ Việt Nam (Asia/Ho_Chi_Minh). ' +
      'Giá trị deliveredSalesAmount là tổng giá bán (sale_price) của các xe đã giao — không phải tiền thực thu, doanh thu kế toán hay hoa hồng. ' +
      'Manager và Admin xem được toàn đại lý; Sale chỉ xem số liệu của chính mình; Kế toán và Đăng ký không có quyền xem báo cáo này.',
    reference: 'src/modules/reporting/service.js (salesReport); src/api/policies.js (reporting.salesReportScope)',
    verifiedAt: '2026-12-07',
    status: 'verified',
    allowedRoles: Object.freeze(['manager', 'admin', 'sale']),
    relatedModules: Object.freeze(['reporting']),
    keywords: Object.freeze([
      'bao cao doanh so', 'bao cao gia ban', 'xe da giao', 'sales report', 'asia/ho_chi_minh', 'mui gio',
    ]),
  }),
  Object.freeze({
    id: 'vehicle-vin-and-source-rules',
    title: 'Quy tắc số khung (VIN) bất biến và trạng thái nguồn xe',
    content:
      'Mỗi xe đều có số khung (VIN) duy nhất và không được phép thu hồi hoặc thay đổi VIN sau khi ghi nhận (IMMUTABLE_VIN). ' +
      'Hệ thống chỉ nhận hai trạng thái nguồn hợp lệ là "Sẵn" (xe sẵn kho) và "OK2S" (xe đang về / sẵn sàng phía hãng); không sử dụng trạng thái "OK" hay "OK XE". ' +
      'Một VIN tại một thời điểm chỉ có một phân bổ hiệu lực.',
    reference: 'Nghiep_vu_bo_sung_tra_loi.docx (mục 1.1–1.3); src/modules/vehicles/service.js (IMMUTABLE_VIN, STOCK_SOURCE); AGENTS.md (mục 5)',
    verifiedAt: '2026-12-08',
    status: 'verified',
    allowedRoles: Object.freeze(['admin', 'manager', 'sale', 'accountant']),
    relatedModules: Object.freeze(['vehicles', 'allocations']),
    keywords: Object.freeze([
      'vin', 'so khung', 'thu hoi vin', 'thay vin', 'ok2s', 'san', 'trang thai nguon', 'immutable',
    ]),
  }),
  Object.freeze({
    id: 'deal-customer-duplicate-rules',
    title: 'Quy tắc kiểm tra trùng khách hàng và giao dịch (Deals)',
    content:
      'Hệ thống hỗ trợ kiểm tra trùng số điện thoại, CCCD hoặc mã số thuế ở mức cảnh báo để hạn chế trùng khách hàng khi lập deal hoặc đơn hàng. ' +
      'Sale chỉ được xem thông tin liên hệ chi tiết đối với khách hàng thuộc phạm vi của mình; nếu phát hiện trùng với khách thuộc Sale khác thì không được tự xem thông tin liên hệ chi tiết của Sale kia. ' +
      'CCCD và mã số thuế dùng để đối chiếu khi lập hồ sơ.',
    reference: 'Nghiep_vu_bo_sung_tra_loi.docx (mục 2.1); src/modules/customers/service.js (duplicate); src/modules/deals/service.js',
    verifiedAt: '2026-12-08',
    status: 'verified',
    allowedRoles: Object.freeze(['sale', 'manager', 'admin']),
    relatedModules: Object.freeze(['customers', 'deals']),
    keywords: Object.freeze([
      'trung khach', 'kiem tra trung', 'check deal', 'canh bao trung', 'so dien thoai', 'cccd', 'ma so thue',
    ]),
  }),

  // --- Items explicitly held back as needs_review (fail-closed, never sent to model) ---
  Object.freeze({
    id: 'commission-formula-unconfigured',
    title: 'Công thức tính hoa hồng và KPI hủy/chuyển đơn',
    content: 'Chưa có công thức hoa hồng hoặc quy tắc KPI hủy/chuyển đơn được phê duyệt trong hệ thống.',
    reference: 'src/modules/reporting/service.js (commissionAmount: null, PERSONAL_SALES_UNCONFIGURED_METRICS)',
    verifiedAt: '2026-12-07',
    status: 'needs_review',
    allowedRoles: Object.freeze(['sale', 'manager']),
    relatedModules: Object.freeze(['reporting']),
    keywords: Object.freeze(['hoa hong', 'commission', 'huy don kpi', 'chuyen sale']),
  }),
  Object.freeze({
    id: 'stock-source-codes-unconfigured',
    title: 'Quy tắc màu ô file Excel Stock ngoài web và đồng bộ Bravo',
    content: 'Quy ước màu ô Excel nội bộ (vàng, đỏ, xám) và quy trình đồng bộ hệ thống Bravo nằm ngoài phạm vi web demo hiện tại.',
    reference: 'Nghiep_vu_bo_sung_tra_loi.docx (mục 1.1); Phieu_xac_nhan_nghiep_vu_Phu_My_Ford.docx',
    verifiedAt: '2026-12-08',
    status: 'needs_review',
    allowedRoles: Object.freeze(['admin', 'manager']),
    relatedModules: Object.freeze(['vehicles']),
    keywords: Object.freeze(['mau o excel', 'bravo', 'stock ngoai']),
  }),
  Object.freeze({
    id: 'handover-checklist-unconfigured',
    title: 'Danh mục chi tiết checklist kiểm tra xe trước giao và mẫu điều khoản tùy chỉnh',
    content: 'Danh mục checklist bàn giao chi tiết và mẫu điều khoản tùy chỉnh hiện mặc định trả unconfigured nếu chưa override phê duyệt.',
    reference: 'src/api/policies.js (documents.assertDraftClauses, handovers.assertChecklistUpdate)',
    verifiedAt: '2026-12-07',
    status: 'needs_review',
    allowedRoles: Object.freeze(['sale', 'manager']),
    relatedModules: Object.freeze(['handovers', 'documents']),
    keywords: Object.freeze(['checklist ban giao', 'dieu khoan mau']),
  }),
]);

/**
 * Filter knowledge strictly by verified status + explicit non-empty allowedRoles intersecting actor roleSet,
 * then rank by normalized Vietnamese token overlap.
 */
function searchKnowledge(roleSet, query, { limit = 4 } = {}) {
  if (!(roleSet instanceof Set) || roleSet.size === 0) return [];
  const normalizedQuery = normalizeViText(query);
  if (!normalizedQuery) return [];
  const tokens = expandNormalizedTokens(normalizedQuery);
  if (tokens.length === 0) return [];

  const maxResults = Math.max(1, Math.min(Number(limit) || 4, 8));
  const scored = [];

  for (const item of KNOWLEDGE_ITEMS) {
    if (item.status !== 'verified') continue;
    if (!Array.isArray(item.allowedRoles) || item.allowedRoles.length === 0) continue;
    const hasRoleAccess = item.allowedRoles.some(r => roleSet.has(r));
    if (!hasRoleAccess) continue;

    const normTitle = normalizeViText(item.title);
    const normContent = normalizeViText(item.content);
    const normKeywords = item.keywords.map(k => normalizeViText(k));

    let score = 0;
    if (normTitle.includes(normalizedQuery)) score += 10;
    for (const kw of normKeywords) {
      if (normalizedQuery.includes(kw) || kw.includes(normalizedQuery)) {
        score += 6;
      }
    }
    for (const token of tokens) {
      if (normKeywords.some(kw => kw.includes(token))) score += 3;
      if (normTitle.includes(token)) score += 2;
      if (normContent.includes(token)) score += 1;
    }

    if (score > 0) {
      scored.push({ item, score });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, maxResults).map(({ item }) => ({
    id: item.id,
    title: item.title,
    content: item.content,
    reference: item.reference,
    verifiedAt: item.verifiedAt,
  }));
}

module.exports = {
  KNOWLEDGE_ITEMS,
  normalizeViText,
  searchKnowledge,
};
