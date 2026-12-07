/**
 * API Client cho Phú Mỹ Ford (v1 Contract)
 * Xử lý: JSON camelCase, Cookie HttpOnly, CSRF Token, ETag/If-Match, Idempotency-Key và mã lỗi chuẩn hóa.
 */

(function (global) {
  'use strict';

  function generateUuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      global.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }

  function buildQuery(params) {
    if (!params || typeof params !== 'object') return '';
    const sp = new URLSearchParams();
    for (const [key, val] of Object.entries(params)) {
      if (val === undefined || val === null || val === '') continue;
      sp.set(key, String(val));
    }
    const str = sp.toString();
    return str ? `?${str}` : '';
  }

  function formatMoney(value) {
    if (value === null || value === undefined || value === '') return '0 ₫';
    const raw = String(value).trim();
    const neg = raw.startsWith('-');
    const unsigned = neg ? raw.slice(1) : raw;
    const match = /^(\d+)(?:\.(\d+))?$/.exec(unsigned);
    if (!match) return raw;
    const whole = match[1].replace(/^0+(?=\d)/, '');
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const frac = match[2] && !/^0+$/.test(match[2]) ? `,${match[2].replace(/0+$/, '')}` : '';
    return `${neg ? '-' : ''}${grouped}${frac} ₫`;
  }

  const STATUS_MAP = {
    new: 'Mới tạo',
    pending_deposit: 'Chờ đặt cọc',
    deposited: 'Đã đặt cọc',
    allocated: 'Đã khóa xe',
    ready_for_handover: 'Sẵn sàng giao xe',
    ready_delivery: 'Sẵn sàng giao xe',
    delivered: 'Đã bàn giao',
    cancelled: 'Đã hủy',
    canceled: 'Đã hủy',
    pending_approval: 'Chờ duyệt',
    draft: 'Bản nháp',
    pending: 'Chờ duyệt',
    submitted: 'Đã gửi',
    confirmed: 'Đã xác nhận',
    approved: 'Đã duyệt',
    rejected: 'Từ chối',
    completed: 'Hoàn tất',
    closed: 'Đã đóng',
    active: 'Đang hoạt động',
    inactive: 'Ngưng hoạt động',
    locked: 'Đã khóa',
    accepted: 'Đã tiếp nhận',
    in_progress: 'Đang xử lý',
    request_more: 'Cần bổ sung',
    more_info_required: 'Cần bổ sung',
    issued: 'Đã phát hành',
    pending_appraisal: 'Đang thẩm định',
    tbct_issued: 'Đã có thông báo cho vay',
    disbursed: 'Đã giải ngân',
    available: 'Sẵn sàng bán',
    held: 'Đang giữ cọc',
    incoming: 'Đang về kho',
    in_stock: 'Tại kho',
    in_transit: 'Đang vận chuyển',
    sold: 'Đã bán',
    pass: 'Đạt',
    passed: 'Đạt',
    ok: 'Đạt',
    fail: 'Không đạt',
    failed: 'Không đạt',
    verified: 'Đã xác minh',
    overdue: 'Quá hạn',
    open: 'Đang mở',
    won: 'Thành công',
    lost: 'Đã hủy',
    exception_pending: 'Chờ duyệt ngoại lệ',
    reviewing: 'Đang thẩm định',
    needs_information: 'Cần bổ sung',
    waiting_vehicle: 'Chờ phân bổ xe',
    deleted: 'Đã xóa mềm',
    expired: 'Hết hạn giữ xe',
    refunded: 'Đã hoàn tiền',
    not_prepared: 'Chưa chuẩn bị bàn giao',
    missing: 'Chưa nộp',
    following: 'Đang theo dõi',
    quoting: 'Đang báo giá',
    interested: 'Có nhu cầu',
    insufficient_finance: 'Chưa đủ tài chính',
    other: 'Khác',
    procurement_only: 'Chờ nhập (đặt nhà máy)',
    discontinued: 'Ngừng nhập mới',
    existing_active: 'Cấu hình sẵn có',
    procurement_config: 'Khớp cấu hình đặt nhà máy',
    new_config: 'Cấu hình mới',
    ambiguous_match: 'Cần đối chiếu mã gần giống',
    discontinued_blocked: 'Đã ngừng kinh doanh',
    step1_approval_required: 'Chưa duyệt Bước 1 (Kế toán)',
  };

  function escapeHtml(value) {
    if (value === null || value === undefined) return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function moneyToCents(value) {
    if (value === null || value === undefined || value === '') return 0n;
    const raw = String(value).trim();
    const neg = raw.startsWith('-');
    const unsigned = neg ? raw.slice(1) : raw;
    const match = /^(\d+)(?:\.(\d+))?$/.exec(unsigned);
    if (!match) return 0n;
    const whole = BigInt(match[1]);
    const frac = BigInt((match[2] || '').padEnd(2, '0').slice(0, 2));
    const cents = whole * 100n + frac;
    return neg ? -cents : cents;
  }

  function centsToMoney(cents) {
    const val = typeof cents === 'bigint' ? cents : BigInt(cents || 0);
    const neg = val < 0n;
    const abs = neg ? -val : val;
    const whole = abs / 100n;
    const frac = String(abs % 100n).padStart(2, '0');
    return `${neg ? '-' : ''}${whole}.${frac}`;
  }

  function addMoney(a, b) {
    return centsToMoney(moneyToCents(a) + moneyToCents(b));
  }

  function subMoney(a, b) {
    return centsToMoney(moneyToCents(a) - moneyToCents(b));
  }

  function mulMoneyQty(unitPrice, qty) {
    const unitCents = moneyToCents(unitPrice);
    const q = BigInt(Math.max(0, Math.floor(Number(qty || 0))));
    return centsToMoney(unitCents * q);
  }

  function compareMoney(a, b) {
    const ca = moneyToCents(a);
    const cb = moneyToCents(b);
    return ca < cb ? -1 : ca > cb ? 1 : 0;
  }

  const ROLE_ALIAS_MAP = {
    accountant: 'ketoan',
    ketoan: 'ketoan',
    manager: 'quanly',
    quanly: 'quanly',
    registration: 'dangky',
    dangky: 'dangky',
    admin: 'admin',
    sale: 'sale',
  };

  function normalizeRole(role) {
    const key = String(role || '').trim().toLowerCase();
    return ROLE_ALIAS_MAP[key] || '';
  }

  function normalizeRoles(roles) {
    if (!Array.isArray(roles)) return [];
    const seen = [];
    for (let i = 0; i < roles.length; i++) {
      const norm = normalizeRole(roles[i]);
      if (norm && seen.indexOf(norm) === -1) seen.push(norm);
    }
    return seen;
  }

  function computeCapabilities(roles, permissions, opts) {
    const mustChangePassword = Boolean(opts && opts.mustChangePassword);
    const normalized = mustChangePassword ? [] : normalizeRoles(roles || []);
    const permList = mustChangePassword || !Array.isArray(permissions) ? [] : permissions;
    const hasRoleIn = function (code) { return normalized.indexOf(code) !== -1; };
    const hasPerm = function (code) { return permList.indexOf(code) !== -1; };

    const isSale = hasRoleIn('sale');
    const isAccountant = hasRoleIn('ketoan');
    const isAdmin = hasRoleIn('admin');
    const isManager = hasRoleIn('quanly');
    const isRegistration = hasRoleIn('dangky');
    const hasAnyRole = normalized.length > 0;

    return {
      isSale,
      isAccountant,
      isAdmin,
      isManager,
      isRegistration,
      hasAnyRole,
      canManageUsers: hasPerm('user.manage'),
      canViewSensitiveCustomer: hasPerm('customers.view_sensitive'),
      canCreateOrder: isSale,
      canHoldVehicle: isSale,
      canManageVehicles: isAdmin,
      canViewInternalInventory: isAdmin || isManager,
      canExportStock: isAdmin || isSale || isManager,
      canViewFordOrders: isAdmin || isManager || isAccountant,
      canManageFordOrders: isAdmin,
      canDecideFordOrders: isManager,
      canReadCustomers: hasAnyRole,
      canWriteCustomers: isAdmin || isSale,
      canCheckDeal: isAdmin || isSale || isManager,
      canReadOrders: hasAnyRole,
      canReadPayments: isAccountant || isManager || isSale,
      canConfirmPayments: isAccountant,
      canReadLoans: isAccountant || isManager || isSale,
      canWriteAnyLoan: isAccountant,
      canReadInvoices: isAccountant || isManager || isSale,
      canRequestInvoices: isAccountant || isSale,
      canDecideInvoices: isAccountant,
      canReadOrderStep1: isAccountant || isManager,
      canDecideOrderStep1: isAccountant,
      canReadOrderStep2: isAdmin || isManager,
      canDecideOrderStep2: isAdmin,
      canReadOrderStep3: isManager,
      canDecideOrderStep3: isManager,
      canReadApprovalsOrders: isAccountant || isAdmin || isManager,
      canReadProposals: isAdmin || isManager,
      canDecideProposals: isAdmin,
      canDecideProposalExceptions: isManager,
      canReadDeletions: isManager || isSale,
      canDecideDeletions: isManager,
      canReadRefunds: isManager || isAccountant || isSale,
      canDecideRefunds: isManager,
      canCompleteRefunds: isAccountant,
      canReadApprovalsOther: hasAnyRole,
      canReadRegistration: isAdmin || isManager || isRegistration || isSale,
      canCreateRegistration: isAdmin || isSale,
      canAssignRegistration: isAdmin || isManager,
      canReadHandover: isSale || isAdmin || isManager,
      canWriteHandover: isSale,
      canViewSalesReport: isManager || isAdmin || isSale,
      canViewAllSalesReport: isManager || isAdmin,
      canViewPersonalSales: isSale,
      canViewDashboardStock: isManager || isAdmin || isSale,
      canViewDashboardPendingPayments: isManager || isAccountant || isSale,
      canPrintContract: isSale || isAccountant || isAdmin || isManager,
      canPrintReceipt: isSale || isAccountant || isManager,
      canPrintHandover: isSale || isAdmin || isManager,
    };
  }

  const intentKeyStore = new Map();

  function createIntentKey(scopeKey, payload) {
    const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload || {});
    const fullKey = `${String(scopeKey || 'default')}::${serialized}`;
    if (!intentKeyStore.has(fullKey)) {
      intentKeyStore.set(fullKey, generateUuid());
    }
    return intentKeyStore.get(fullKey);
  }

  function clearIntentKey(scopeKey) {
    const prefix = `${String(scopeKey || 'default')}::`;
    for (const k of intentKeyStore.keys()) {
      if (k.startsWith(prefix)) intentKeyStore.delete(k);
    }
  }

  const activeActionLocks = new Set();
  const uploadIntentCache = new Map();

  function fileFingerprint(file, accessScope, targetRef) {
    if (!file) return `${String(accessScope || '')}:${String(targetRef || '')}:none`;
    return `${String(file.name || 'file')}:${String(file.size || 0)}:${String(file.lastModified || 0)}:${String(accessScope || '')}:${String(targetRef || '')}`;
  }

  function clearUploadIntent(scopeKey) {
    const key = String(scopeKey || 'default');
    uploadIntentCache.delete(key);
    clearIntentKey(`upload:${key}`);
  }

  async function runActionLocked(lockKey, btnOrEls, fn) {
    const key = String(lockKey || 'action');
    if (activeActionLocks.has(key)) return undefined;
    activeActionLocks.add(key);
    const els = Array.isArray(btnOrEls) ? btnOrEls : (btnOrEls ? [btnOrEls] : []);
    const prevDisabled = els.map(el => Boolean(el && el.disabled));
    els.forEach(el => { if (el) el.disabled = true; });
    try {
      return await fn();
    } finally {
      activeActionLocks.delete(key);
      els.forEach((el, idx) => {
        if (el) el.disabled = prevDisabled[idx];
      });
    }
  }

  const PAYMENT_TYPE_MAP = {
    deposit: 'Đặt cọc',
    counterpart: 'Đối ứng',
    customer_equity: 'Tiền đối ứng',
    installment: 'Thanh toán đợt',
    remaining: 'Thanh toán còn lại',
    final: 'Thanh toán còn lại',
    full: 'Thanh toán 100%',
    bank_disbursement: 'Giải ngân ngân hàng',
    registration_fee: 'Phí đăng ký',
  };

  const PAYMENT_METHOD_MAP = {
    bank_transfer: 'Chuyển khoản',
    transfer: 'Chuyển khoản',
    cash: 'Tiền mặt',
    card: 'Thẻ ngân hàng',
    pos: 'Thẻ ngân hàng',
    bank_loan: 'Giải ngân ngân hàng',
  };

  const MATCH_TYPE_MAP = {
    phone: 'Số điện thoại',
    email: 'Email',
    identity_number: 'CCCD',
    tax_code: 'Mã số thuế',
  };

  const ENTITY_TYPE_MAP = {
    order: 'Đơn hàng',
    customer: 'Khách hàng',
    vehicle: 'Xe kho',
    model: 'Dòng xe',
    payment: 'Phiếu thu',
    invoice: 'Hóa đơn',
    registration: 'Đăng ký',
    handover: 'Bàn giao',
    approval: 'Duyệt ngoại lệ',
    ford_order: 'Đặt xe nhà máy',
  };

  const TASK_TITLE_REPLACEMENTS = [
    [/\(deposit\)/gi, '(Đặt cọc)'],
    [/\(remaining\)/gi, '(Thanh toán còn lại)'],
    [/\(final\)/gi, '(Thanh toán còn lại)'],
    [/\(counterpart\)/gi, '(Đối ứng)'],
    [/\(full\)/gi, '(Thanh toán 100%)'],
    [/\(bank_disbursement\)/gi, '(Giải ngân ngân hàng)'],
    [/\bdiscount_exception\b/gi, 'Hỗ trợ giảm giá'],
    [/\bdeposit_extension\b/gi, 'Gia hạn tiền cọc'],
    [/\bprice_override\b/gi, 'Điều chỉnh giá bán'],
    [/\btransfer_customer\b/gi, 'Chuyển nhượng khách hàng'],
    [/\bvin_hold_extension\b/gi, 'Gia hạn giữ xe'],
  ];

  function translateFromMap(map, val) {
    const raw = String(val || '').trim();
    if (!raw) return 'Chưa rõ';
    return map[raw.toLowerCase()] || raw;
  }

  function translateStatus(status) {
    return translateFromMap(STATUS_MAP, status);
  }

  function translatePaymentType(type) {
    return translateFromMap(PAYMENT_TYPE_MAP, type);
  }

  function translatePaymentMethod(method) {
    return translateFromMap(PAYMENT_METHOD_MAP, method);
  }

  function translateMatchType(type) {
    return translateFromMap(MATCH_TYPE_MAP, type);
  }

  function translateEntityType(type) {
    return translateFromMap(ENTITY_TYPE_MAP, type);
  }

  function translateTaskTitle(title) {
    if (title === null || title === undefined) return '';
    let result = String(title);
    for (const [pattern, replacement] of TASK_TITLE_REPLACEMENTS) {
      result = result.replace(pattern, replacement);
    }
    return result;
  }

  function formatDateParts(dateObj, includeTime) {
    const pad = n => String(n).padStart(2, '0');
    const dd = pad(dateObj.getDate());
    const mm = pad(dateObj.getMonth() + 1);
    const yyyy = dateObj.getFullYear();
    if (!includeTime) return `${dd}/${mm}/${yyyy}`;
    return `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())} ${dd}/${mm}/${yyyy}`;
  }

  function formatDateVi(val, includeTime = false) {
    if (val === null || val === undefined) return '—';
    if (val instanceof Date) {
      return Number.isNaN(val.getTime()) ? '—' : formatDateParts(val, includeTime);
    }
    const raw = String(val).trim();
    if (!raw) return '—';

    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (dateOnlyMatch) {
      const yyyy = dateOnlyMatch[1];
      const mm = dateOnlyMatch[2];
      const dd = dateOnlyMatch[3];
      const yNum = Number(yyyy);
      const mNum = Number(mm);
      const dNum = Number(dd);
      const check = new Date(Date.UTC(yNum, mNum - 1, dNum));
      if (
        check.getUTCFullYear() !== yNum ||
        check.getUTCMonth() + 1 !== mNum ||
        check.getUTCDate() !== dNum
      ) {
        return raw;
      }
      return includeTime ? `00:00 ${dd}/${mm}/${yyyy}` : `${dd}/${mm}/${yyyy}`;
    }

    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) {
      return raw;
    }
    return formatDateParts(parsed, includeTime);
  }

  function normalizeUnaccentedServerMessage(text) {
    if (!text) return '';
    const raw = String(text).trim();
    const exactMap = {
      'Can dang nhap.': 'Cần đăng nhập.',
      'Khong du quyen.': 'Bạn không có quyền thực hiện thao tác này.',
      'Khong tim thay.': 'Không tìm thấy bản ghi.',
      'Du lieu JSON khong hop le.': 'Dữ liệu JSON không hợp lệ.',
      'Du lieu gui len qua lon.': 'Dữ liệu gửi lên quá lớn.',
      'Da xay ra loi may chu.': 'Đã xảy ra lỗi máy chủ.',
      'Co so du lieu tam thoi qua tai, vui long thu lai.': 'Cơ sở dữ liệu tạm thời quá tải, vui lòng thử lại.',
      'VIN da ton tai.': 'Số VIN đã tồn tại trong hệ thống.',
      'Ma noi bo da ton tai.': 'Mã nội bộ đã tồn tại trong hệ thống.',
      'So khung (VIN) bat buoc.': 'Số khung (VIN) là bắt buộc.',
      'Trang thai nguon bat buoc.': 'Trạng thái nguồn là bắt buộc.',
      'Trang thai nguon phai la San hoac OK2S.': 'Trạng thái nguồn phải là Sẵn hoặc OK2S.',
      'Cau hinh xe va mau khong con hoat dong.': 'Cấu hình xe và màu sắc hiện không còn hoạt động.',
      'Don chua co su kien can hoan tien.': 'Đơn hàng chưa có sự kiện cần hoàn tiền.',
      'Dieu kien ban giao chua duoc cau hinh.': 'Chưa có thông tin điều kiện bàn giao.',
      'Dieu kien ban giao chua dat.': 'Điều kiện bàn giao chưa đạt.',
      'Chuoi khong hop le.': 'Giá trị văn bản không hợp lệ.',
      'UUID khong hop le.': 'Mã định danh (UUID) không hợp lệ.',
      'Truong bat buoc.': 'Trường dữ liệu bắt buộc.',
      'Truong khong duoc ho tro.': 'Trường dữ liệu không được hỗ trợ.',
    };
    return exactMap[raw] || raw;
  }

  function formatApiError(err) {
    if (!err) return 'Đã xảy ra lỗi không xác định.';
    const codeMap = {
      UNAUTHENTICATED: 'Phiên đăng nhập đã hết hạn hoặc chưa đăng nhập. Vui lòng đăng nhập lại.',
      FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
      NOT_FOUND: 'Không tìm thấy dữ liệu được yêu cầu.',
      INTERNAL_ERROR: 'Đã xảy ra lỗi máy chủ. Vui lòng thử lại.',
      INVALID_JSON: 'Dữ liệu JSON gửi lên không hợp lệ.',
      BODY_TOO_LARGE: 'Dữ liệu hoặc tệp tải lên vượt quá dung lượng cho phép.',
      BUSINESS_RULE_UNCONFIGURED: 'Chưa có thông tin quy tắc nghiệp vụ cho thao tác này.',
      BUSINESS_RULE_UNMET: 'Chưa đủ điều kiện nghiệp vụ để thực hiện thao tác.',
      VERSION_CONFLICT: 'Dữ liệu đã được cập nhật bởi người khác. Vui lòng tải lại trước khi lưu.',
      PRECONDITION_REQUIRED: 'Thiếu phiên bản dữ liệu. Vui lòng tải lại bản ghi.',
      VIN_ALREADY_ALLOCATED: 'Số VIN này đã được phân bổ cho đơn hàng khác.',
      DUPLICATE_VIN: 'Số VIN đã tồn tại trong hệ thống.',
      DUPLICATE_INTERNAL_CODE: 'Mã nội bộ xe đã tồn tại trong hệ thống.',
      IMMUTABLE_VIN: 'Không được phép thu hồi hoặc thay đổi số VIN.',
      PRICE_SUGGESTION_REQUIRED: 'Cần nhập giá sỉ trước khi duyệt giá bán.',
      IMPORT_CHANGED: 'Dữ liệu hoặc giá trong bảng xem trước đã thay đổi. Vui lòng kiểm tra lại.',
      IMPORT_CONFLICT: 'Danh mục hoặc số VIN vừa thay đổi. Vui lòng kiểm tra lại bảng xem trước.',
      VEHICLE_CLAIMED: 'Xe đang được giữ tạm, đề xuất hoặc phân bổ cho đơn khác.',
      VEHICLE_NOT_AVAILABLE: 'Xe chưa sẵn sàng để giữ tạm.',
      HOLD_EXPIRED: 'Thời gian giữ xe 30 phút đã hết hạn.',
      HOLD_ENDED: 'Lượt giữ xe đã kết thúc.',
      HOLD_ALREADY_ATTACHED: 'Lượt giữ xe đã gắn với đơn hàng khác.',
      DEPOSIT_ALREADY_CONFIRMED: 'Đơn hàng đã có khoản cọc được xác nhận. Mỗi khách chỉ cọc một lần.',
      PAYMENT_EXCEEDS_BALANCE: 'Số tiền vượt quá công nợ còn lại có thể thu/yêu cầu của đơn hàng.',
      CONTRACT_OUTDATED: 'Đơn hàng hoặc thông tin khách đã thay đổi; cần tạo/ký lại bản hợp đồng mới.',
      ORDER_LOCKED: 'Đơn hàng đã được duyệt, hoàn tất hoặc bị khóa, không thể chỉnh sửa.',
      DELETION_REQUEST_OPEN: 'Đơn hàng đang có yêu cầu xóa chờ Giám đốc duyệt.',
      REFUND_ALREADY_OPEN: 'Đơn hàng đang có yêu cầu hoàn tiền đang xử lý.',
      REFUND_RECONCILIATION_REQUIRED: 'Cần đối soát các khoản tiền trước khi hoàn.',
      PAYMENT_RECONCILIATION_REQUIRED: 'Cần Kế toán xác minh khoản tiền chờ trước khi hoàn.',
      NO_ELIGIBLE_ORDER: 'Không có đơn chờ phù hợp với xe này.',
      ORDER_NO_LONGER_ELIGIBLE: 'Đơn hàng không còn hợp lệ để phân bổ; xe vẫn đang được khóa.',
      STEP1_APPROVAL_REQUIRED: 'Đơn hàng chưa được Kế toán duyệt Bước 1; xe vẫn được giữ khóa theo thứ tự FIFO.',
      FIFO_ORDER_CHANGED: 'Thứ tự FIFO đã thay đổi; cần tải lại hàng chờ trước khi phân bổ.',
      CATALOG_DISCONTINUED: 'Cấu hình hoặc dòng xe đã ngừng kinh doanh.',
      INCOMING_SLOTS_EXHAUSTED: 'Mẫu xe này hiện không còn xe sẵn và không còn suất xe đang về trên đơn đặt của Admin.',
      AMBIGUOUS_MATCH: 'Phát hiện mã xe hoặc màu gần giống sẵn có; vui lòng đối chiếu.',
      DISCONTINUED_BLOCKED: 'Không thể nhập xe thuộc cấu hình đã ngừng kinh doanh.',
      QUEUE_CHANGED: 'Hàng chờ hoặc cấu hình đơn vừa thay đổi, vui lòng tải lại.',
      IDEMPOTENCY_CONFLICT: 'Yêu cầu bị trùng khóa giao dịch với nội dung khác.',
      IDEMPOTENCY_IN_PROGRESS: 'Yêu cầu đang được xử lý, vui lòng chờ giây lát.',
      CONFLICT: 'Dữ liệu bị trùng hoặc xung đột trạng thái.',
      INVALID_TRANSITION: 'Trạng thái hiện tại không cho phép chuyển đổi này.',
      VALIDATION_ERROR: 'Dữ liệu đầu vào không hợp lệ.',
      TOO_MANY_REQUESTS: 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.',
      CHAT_UNAVAILABLE: 'Trợ lý AI hiện chưa sẵn sàng hoặc chưa được kích hoạt.',
      CHAT_QUOTA_EXCEEDED: 'Bạn hoặc hệ thống đã hết hạn mức hỏi trợ lý AI.',
      PROVIDER_RATE_LIMITED: 'Dịch vụ AI đang quá tải giới hạn gọi. Vui lòng thử lại sau ít phút.',
      PROVIDER_TIMEOUT: 'Trợ lý AI phản hồi quá thời gian cho phép. Vui lòng thử lại.',
      CHAT_PROVIDER_ERROR: 'Không thể kết nối hoặc xử lý phản hồi từ dịch vụ AI.',
      SERVICE_UNAVAILABLE: 'Dịch vụ tạm thời không khả dụng. Vui lòng thử lại.',
      NETWORK_ERROR: 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng.',
    };
    const prefix = codeMap[err.code];
    if (err.details && err.details.length > 0) {
      const detailText = err.details
        .map(d => normalizeUnaccentedServerMessage(d.message) || d.field || '')
        .filter(Boolean)
        .join('; ');
      const head = prefix || normalizeUnaccentedServerMessage(err.message);
      return detailText ? `${head} (${detailText})` : head;
    }
    if (err.code === 'BUSINESS_RULE_UNMET' && err.message && err.message !== 'raw') {
      return normalizeUnaccentedServerMessage(err.message);
    }
    if (err.message && err.code && codeMap[err.code]) {
      return prefix;
    }
    return normalizeUnaccentedServerMessage(err.message) || prefix || 'Yêu cầu không thành công.';
  }

  class AuthClient {
    constructor() {
      this.csrfToken = null;
      this.currentUser = null;
      this.roles = [];
      this.permissions = [];
      this.capabilities = null;
      this.expiresAt = null;
      this.mustChangePassword = false;
      this._mePromise = null;
    }

    async requestRaw(endpoint, options = {}) {
      const url = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
      const headers = {
        Accept: options.responseType === 'blob' ? '*/*' : 'application/json',
        ...(options.headers || {}),
      };

      const fetchOptions = {
        ...options,
        method: (options.method || 'GET').toUpperCase(),
        headers,
        credentials: 'include',
      };

      delete fetchOptions.ifMatch;
      delete fetchOptions.idempotent;
      delete fetchOptions.idempotencyKey;
      delete fetchOptions.responseType;

      if (
        options.body !== undefined &&
        options.body !== null &&
        typeof options.body === 'object' &&
        !(typeof FormData !== 'undefined' && options.body instanceof FormData)
      ) {
        headers['Content-Type'] = 'application/json';
        fetchOptions.body = JSON.stringify(options.body);
      }

      const isMutating = ['POST', 'PATCH', 'PUT', 'DELETE'].includes(fetchOptions.method);
      if (isMutating && !this.csrfToken && this._mePromise && url !== '/api/v1/auth/login') {
        await this._mePromise.catch(() => null);
      }

      if (isMutating && this.csrfToken) {
        headers['X-CSRF-Token'] = this.csrfToken;
      }
      if (options.ifMatch) {
        headers['If-Match'] = options.ifMatch;
      }
      if (options.idempotencyKey) {
        headers['Idempotency-Key'] = options.idempotencyKey;
      } else if (options.idempotent === true && !headers['Idempotency-Key']) {
        headers['Idempotency-Key'] = generateUuid();
      }

      try {
        const response = await fetch(url, fetchOptions);
        if (response.status === 204) {
          return { status: 204, data: null, meta: null, etag: response.headers.get('ETag') };
        }

        const retryAfter = response.headers.get('Retry-After');
        const etag = response.headers.get('ETag');
        const contentType = response.headers.get('Content-Type') || '';

        if (options.responseType === 'blob' && response.ok && !contentType.includes('application/json')) {
          const blob = await response.blob();
          return {
            status: response.status,
            data: blob,
            meta: null,
            etag,
            contentDisposition: response.headers.get('Content-Disposition'),
          };
        }

        let payload = null;
        const text = await response.text();
        if (text) {
          try {
            payload = JSON.parse(text);
          } catch {
            payload = { error: { code: 'INVALID_RESPONSE', message: text } };
          }
        }

        if (!response.ok) {
          if (response.status === 401) {
            this.clearLocalState();
            if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
              global.dispatchEvent(new global.CustomEvent('pmf:session-expired'));
            }
          }
          const error = new Error(payload?.error?.message || 'Yêu cầu không thành công.');
          error.status = response.status;
          error.code = payload?.error?.code || 'UNKNOWN_ERROR';
          error.details = payload?.error?.details || [];
          error.requestId = payload?.error?.requestId;
          error.retryAfter = retryAfter ? parseInt(retryAfter, 10) : null;
          throw error;
        }

        if (payload?.data?.csrfToken) {
          this.csrfToken = payload.data.csrfToken;
        }

        return {
          status: response.status,
          data: payload && Object.prototype.hasOwnProperty.call(payload, 'data') ? payload.data : payload,
          meta: payload?.meta || null,
          etag,
          raw: payload,
        };
      } catch (err) {
        if (err.name === 'TypeError' && String(err.message).toLowerCase().includes('fetch')) {
          const netErr = new Error('Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng.');
          netErr.code = 'NETWORK_ERROR';
          netErr.status = 0;
          throw netErr;
        }
        throw err;
      }
    }

    async request(endpoint, options = {}) {
      const res = await this.requestRaw(endpoint, options);
      return res.data;
    }

    async login(username, password) {
      const data = await this.request('/api/v1/auth/login', {
        method: 'POST',
        body: { username, password },
      });

      this.currentUser = data.user;
      this.roles = data.roles || [];
      this.permissions = data.permissions || [];
      this.capabilities = data.capabilities || null;
      this.csrfToken = data.csrfToken;
      this.expiresAt = data.expiresAt;
      this.mustChangePassword = !!data.mustChangePassword;
      this._mePromise = Promise.resolve(data);

      return data;
    }

    async getMe(force = false) {
      if (!force && this.currentUser && this.csrfToken) {
        return {
          user: this.currentUser,
          roles: this.roles,
          permissions: this.permissions,
          capabilities: this.capabilities,
          csrfToken: this.csrfToken,
          expiresAt: this.expiresAt,
          mustChangePassword: this.mustChangePassword,
        };
      }
      if (!force && this._mePromise) return this._mePromise;

      this._mePromise = (async () => {
        try {
          const data = await this.request('/api/v1/auth/me', { method: 'GET' });
          this.currentUser = data.user;
          this.roles = data.roles || [];
          this.permissions = data.permissions || [];
          this.capabilities = data.capabilities || null;
          this.csrfToken = data.csrfToken;
          this.expiresAt = data.expiresAt;
          this.mustChangePassword = !!data.mustChangePassword;
          return data;
        } catch (err) {
          this._mePromise = null;
          if (err.status === 401) {
            this.clearLocalState();
          }
          throw err;
        }
      })();
      return this._mePromise;
    }

    async changePassword(currentPassword, newPassword) {
      const data = await this.request('/api/v1/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      this.clearLocalState();
      return data;
    }

    async logout() {
      try {
        await this.request('/api/v1/auth/logout', {
          method: 'POST',
          body: {},
        });
      } finally {
        this.clearLocalState();
        try {
          if (global.localStorage && typeof global.localStorage.setItem === 'function') {
            global.localStorage.setItem('pmf_session_sync', String(Date.now()));
          }
        } catch (_err) {
          // ignore storage errors
        }
        if (typeof global.dispatchEvent === 'function' && typeof global.CustomEvent === 'function') {
          global.dispatchEvent(new global.CustomEvent('pmf:session-cleared'));
        }
      }
    }

    clearLocalState() {
      this.currentUser = null;
      this.roles = [];
      this.permissions = [];
      this.capabilities = null;
      this.csrfToken = null;
      this.expiresAt = null;
      this.mustChangePassword = false;
      this._mePromise = null;
    }

    hasRole(roleCode) {
      if (this.mustChangePassword) return false;
      if (Array.isArray(roleCode)) {
        return roleCode.some(r => this.hasRole(r));
      }
      const target = normalizeRole(roleCode);
      if (!target) return false;
      return this.roles.some(r => normalizeRole(r) === target);
    }

    hasPermission(permCode) {
      if (this.mustChangePassword) return false;
      return this.permissions.includes(permCode);
    }
  }

  const authClient = new AuthClient();

  const pmfApi = {
    generateUuid,
    buildQuery,
    formatMoney,
    moneyToCents,
    centsToMoney,
    addMoney,
    subMoney,
    mulMoneyQty,
    compareMoney,
    escapeHtml,
    normalizeRole,
    normalizeRoles,
    computeCapabilities,
    getCapabilities(session) {
      const s = session || (authClient.currentUser ? {
        user: authClient.currentUser,
        roles: authClient.roles,
        permissions: authClient.permissions,
        capabilities: authClient.capabilities,
        mustChangePassword: authClient.mustChangePassword,
      } : null);
      if (!s || !s.user) return computeCapabilities([], []);
      if (s.mustChangePassword) return computeCapabilities([], []);
      if (s.capabilities && typeof s.capabilities === 'object') return s.capabilities;
      return computeCapabilities(s.roles || [], s.permissions || [], {
        mustChangePassword: Boolean(s.mustChangePassword),
      });
    },
    getSessionUserId(session) {
      return (session && session.user && session.user.id) || (authClient.currentUser && authClient.currentUser.id) || null;
    },
    isOwner(ownerId, session) {
      const uid = pmfApi.getSessionUserId(session);
      return Boolean(ownerId && uid && String(ownerId).toLowerCase() === String(uid).toLowerCase());
    },
    async refreshSession() {
      try {
        return await authClient.getMe(true);
      } catch (err) {
        if (err && err.status === 401) return null;
        throw err;
      }
    },
    createIntentKey,
    clearIntentKey,
    runActionLocked,
    clearUploadIntent,
    hasRole: roleCode => authClient.hasRole(roleCode),
    hasPermission: permCode => authClient.hasPermission(permCode),
    formatApiError,
    translateStatus,
    translatePaymentType,
    translatePaymentMethod,
    translateMatchType,
    translateEntityType,
    translateTaskTitle,
    formatDateVi,

    async ensureSession() {
      try {
        return await authClient.getMe();
      } catch (err) {
        if (err && err.status === 401) return null;
        throw err;
      }
    },

    requestRaw: (endpoint, options) => authClient.requestRaw(endpoint, options),

    // Dashboard, Search & Reports
    getDashboard: q => authClient.requestRaw(`/api/v1/dashboard${buildQuery(q)}`),
    search: q => authClient.requestRaw(`/api/v1/search${buildQuery(q)}`),
    getSalesReport: q => authClient.requestRaw(`/api/v1/reports/sales${buildQuery(q)}`),
    getOperationsReport: q => authClient.requestRaw(`/api/v1/reports/operations${buildQuery(q)}`),
    exportReport: (type, q) =>
      authClient.requestRaw(`/api/v1/reports/${encodeURIComponent(type)}/export${buildQuery(q)}`, { responseType: 'blob' }),

    // Notifications & Audit
    getNotifications: q => authClient.requestRaw(`/api/v1/notifications${buildQuery(q)}`),
    getUnreadNotificationCount: () => authClient.requestRaw('/api/v1/notifications/unread-count'),
    markNotificationRead: id => authClient.requestRaw(`/api/v1/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} }),
    markAllNotificationsRead: () => authClient.requestRaw('/api/v1/notifications/read-all', { method: 'POST', body: {} }),
    getAuditLogs: q => authClient.requestRaw(`/api/v1/audit-logs${buildQuery(q)}`),

    // Catalog & Vehicles & Stock
    getVehicleModels: q => authClient.requestRaw(`/api/v1/vehicle-models${buildQuery(q)}`),
    getVehicleModel: id => authClient.requestRaw(`/api/v1/vehicle-models/${encodeURIComponent(id)}`),
    updateVehicleModel: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/vehicle-models/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    getVehicleVariants: q => authClient.requestRaw(`/api/v1/vehicle-variants${buildQuery(q)}`),
    getVehicleVariant: id => authClient.requestRaw(`/api/v1/vehicle-variants/${encodeURIComponent(id)}`),
    updateVehicleVariant: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/vehicle-variants/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    approveVehicleRetailPrice: (id, approvedPrice, ifMatch) =>
      authClient.requestRaw(`/api/v1/variant-colors/${encodeURIComponent(id)}/retail-price/approve`, { method: 'POST', body: { approvedPrice }, ifMatch }),
    updateVehicleWholesalePrice: (id, wsPrice, ifMatch) =>
      authClient.requestRaw(`/api/v1/variant-colors/${encodeURIComponent(id)}/wholesale-price`, { method: 'PUT', body: { wsPrice }, ifMatch }),
    getColors: q => authClient.requestRaw(`/api/v1/colors${buildQuery(q)}`),
    getVariantColors: q => authClient.requestRaw(`/api/v1/variant-colors${buildQuery(q)}`),
    getVariantColor: id => authClient.requestRaw(`/api/v1/variant-colors/${encodeURIComponent(id)}`),
    updateVariantColor: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/variant-colors/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    createProcurementConfig: body =>
      authClient.requestRaw('/api/v1/vehicle-catalog/procurement-configs', { method: 'POST', body }),
    createCatalogConfig: body =>
      authClient.requestRaw('/api/v1/vehicle-catalog/configs', { method: 'POST', body }),
    previewDealerVehicleImport: body => authClient.requestRaw('/api/v1/dealer-vehicle-imports/preview',{method:'POST',body}),
    getDealerVehicleImport: id => authClient.requestRaw(`/api/v1/dealer-vehicle-imports/${encodeURIComponent(id)}`),
    updateDealerVehicleImport: (id,rows,ifMatch) => authClient.requestRaw(`/api/v1/dealer-vehicle-imports/${encodeURIComponent(id)}/rows`,{method:'PUT',body:{rows},ifMatch}),
    commitDealerVehicleImport: (id,ifMatch,idempotencyKey) => authClient.requestRaw(`/api/v1/dealer-vehicle-imports/${encodeURIComponent(id)}/commit`,{method:'POST',body:{},ifMatch,idempotent:true,idempotencyKey}),
    getVehicles: q => authClient.requestRaw(`/api/v1/vehicles${buildQuery(q)}`),
    getSalesStockVehicles: q => authClient.requestRaw(`/api/v1/sales-stock/vehicles${buildQuery(q)}`),
    getVehicle: id => authClient.requestRaw(`/api/v1/vehicles/${encodeURIComponent(id)}`),
    createVehicle: (body, idempotencyKey) => authClient.requestRaw('/api/v1/vehicles', {
      method: 'POST',
      body,
      idempotent: Boolean(idempotencyKey),
      idempotencyKey,
    }),
    updateVehicle: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/vehicles/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    getStock: q => authClient.requestRaw(`/api/v1/stock${buildQuery(q)}`),
    getSalesIncoming: q => authClient.requestRaw(`/api/v1/sales-stock/incoming${buildQuery(q)}`),
    getAdminIncomingOrders: q => authClient.requestRaw(`/api/v1/ford-order-requests/incoming-summary${buildQuery(q)}`),
    closeIncomingOrderItem: (itemId, reason) =>
      authClient.requestRaw(`/api/v1/ford-order-requests/items/${encodeURIComponent(itemId)}/close`, {
        method: 'POST',
        body: reason ? { reason } : {},
      }),
    getVehicleBatches: q => authClient.requestRaw(`/api/v1/vehicle-batches${buildQuery(q)}`),

    // Vehicle Holds (30-min) & Excel Imports
    startVehicleHold: (vehicleId, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicles/${encodeURIComponent(vehicleId)}/holds`, {
        method: 'POST',
        body: {},
        idempotent: true,
        idempotencyKey,
      }),
    getVehicleHold: holdId => authClient.requestRaw(`/api/v1/vehicle-holds/${encodeURIComponent(holdId)}`),
    getActiveVehicleHolds: () => authClient.requestRaw('/api/v1/vehicle-holds/active'),
    cancelVehicleHold: (holdId, idempotencyKey) => authClient.requestRaw(`/api/v1/vehicle-holds/${encodeURIComponent(holdId)}/cancel`, { method: 'POST', body: {}, idempotent: true, idempotencyKey }),
    downloadVehicleImportTemplate: () =>
      authClient.requestRaw('/api/v1/vehicles/import-template', { responseType: 'blob' }),
    previewVehicleImport: payload =>
      authClient.requestRaw('/api/v1/vehicle-imports/preview', { method: 'POST', body: payload }),
    previewVehicleImportFile: file => {
      const fd = new FormData();
      fd.append('file', file);
      return authClient.requestRaw('/api/v1/vehicle-imports/preview', { method: 'POST', body: fd });
    },
    getVehicleImport: importId => authClient.requestRaw(`/api/v1/vehicle-imports/${encodeURIComponent(importId)}`),
    commitVehicleImport: (importId, body = {}, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicle-imports/${encodeURIComponent(importId)}/commit`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),

    // Ford Order Requests & Procurement Approval
    getFordOrderRequests: q => authClient.requestRaw(`/api/v1/ford-order-requests${buildQuery(q)}`),
    getFordOrderRequest: id => authClient.requestRaw(`/api/v1/ford-order-requests/${encodeURIComponent(id)}`),
    createFordOrderRequest: (body, idempotencyKey) =>
      authClient.requestRaw('/api/v1/ford-order-requests', { method: 'POST', body, idempotent: true, idempotencyKey }),
    updateFordOrderRequest: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/ford-order-requests/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    exportFordOrderRequest: (id, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/ford-order-requests/${encodeURIComponent(id)}/export`, {
        method: 'POST',
        body: {},
        ifMatch,
        idempotent: true,
        idempotencyKey,
        responseType: 'blob',
      }),
    submitFordOrderRequest: (id, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/ford-order-requests/${encodeURIComponent(id)}/submit`, {
        method: 'POST',
        body: {},
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    decideFordOrderRequest: (id, action, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/ford-order-requests/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),

    // Customers & Deals
    getCustomers: q => authClient.requestRaw(`/api/v1/customers${buildQuery(q)}`),
    getCustomer: id => authClient.requestRaw(`/api/v1/customers/${encodeURIComponent(id)}`),
    createCustomer: (body, idempotencyKey) =>
      authClient.requestRaw('/api/v1/customers', { method: 'POST', body, idempotent: true, idempotencyKey }),
    updateCustomer: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/customers/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    checkCustomerDuplicate: q => authClient.requestRaw(`/api/v1/customers/duplicate-check${buildQuery(q)}`),
    getDeals: q => authClient.requestRaw(`/api/v1/deals${buildQuery(q)}`),
    createDeal: (body, idempotencyKey) =>
      authClient.requestRaw('/api/v1/deals', { method: 'POST', body, idempotent: true, idempotencyKey }),
    checkDealDuplicate: contactPhone =>
      authClient.requestRaw(`/api/v1/deals/duplicate-check${buildQuery({ contactPhone })}`),

    // Orders & Allocations
    getOrders: q => authClient.requestRaw(`/api/v1/orders${buildQuery(q)}`),
    getOrder: id => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(id)}`),
    getOrderSummary: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/summary`),
    getOrderPaymentSummary: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/payment-summary`),
    createOrder: (body, idempotencyKey) =>
      authClient.requestRaw('/api/v1/orders', { method: 'POST', body, idempotent: true, idempotencyKey }),
    updateOrder: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    getOrderItems: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/items`),
    getOrderItem: itemId => authClient.requestRaw(`/api/v1/order-items/${encodeURIComponent(itemId)}`),
    addOrderItem: (orderId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/items`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    updateOrderItem: (itemId, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/order-items/${encodeURIComponent(itemId)}`, {
        method: 'PATCH',
        body,
        ifMatch,
      }),
    getAllocationRequests: q => authClient.requestRaw(`/api/v1/allocation-requests${buildQuery(q)}`),
    getOrderAllocations: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/allocations`),
    createAllocationRequest: (orderId, body = {}, ifMatch) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/allocation-requests`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
      }),
    approveAllocationRequest: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/allocation-requests/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
      }),
    rejectAllocationRequest: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/allocation-requests/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
      }),

    // Order 3-Step Approvals, Soft Deletions & Vehicle Proposals
    submitOrderForApproval: (orderId, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/submit`, {
        method: 'POST',
        body: {},
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getOrderApprovalSteps: orderId =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/approval-steps`),
    decideOrderApprovalStep: (orderId, stepNo, decision, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(
        `/api/v1/orders/${encodeURIComponent(orderId)}/approval-steps/${encodeURIComponent(stepNo)}/${encodeURIComponent(decision)}`,
        { method: 'POST', body, ifMatch, idempotent: true, idempotencyKey }
      ),
    getOrderApprovalQueue: q => authClient.requestRaw(`/api/v1/order-approval-queue${buildQuery(q)}`),
    listOrderDeletionRequests: orderId =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/deletion-requests`),
    getOrderDeletionQueue: q => authClient.requestRaw(`/api/v1/order-deletion-requests${buildQuery(q)}`),
    createOrderDeletionRequest: (orderId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/deletion-requests`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getOrderDeletionRequest: id =>
      authClient.requestRaw(`/api/v1/order-deletion-requests/${encodeURIComponent(id)}`),
    decideOrderDeletionRequest: (id, decision, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/order-deletion-requests/${encodeURIComponent(id)}/${encodeURIComponent(decision)}`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getVehicleProposals: q => authClient.requestRaw(`/api/v1/vehicle-proposals${buildQuery(q)}`),
    getVehicleProposalQueue: q => authClient.requestRaw(`/api/v1/vehicle-proposal-queue${buildQuery(q)}`),
    getVehicleProposal: id => authClient.requestRaw(`/api/v1/vehicle-proposals/${encodeURIComponent(id)}`),
    createVehicleProposal: (vehicleId, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicles/${encodeURIComponent(vehicleId)}/proposals`, {
        method: 'POST',
        body: {},
        idempotent: true,
        idempotencyKey,
      }),
    approveVehicleProposal: (id, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicle-proposals/${encodeURIComponent(id)}/approve`, {
        method: 'POST',
        body: {},
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    rejectVehicleProposal: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicle-proposals/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    requestProposalException: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/vehicle-proposals/${encodeURIComponent(id)}/exceptions`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    decideProposalException: (id, exceptionId, decision, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(
        `/api/v1/vehicle-proposals/${encodeURIComponent(id)}/exceptions/${encodeURIComponent(exceptionId)}/${encodeURIComponent(decision)}`,
        { method: 'POST', body, ifMatch, idempotent: true, idempotencyKey }
      ),

    // Payments & Finance
    getPaymentRequests: q => authClient.requestRaw(`/api/v1/payment-requests${buildQuery(q)}`),
    getPaymentRequest: id => authClient.requestRaw(`/api/v1/payment-requests/${encodeURIComponent(id)}`),
    getPaymentAdjustments: (params = {}) => authClient.requestRaw(`/api/v1/payment-adjustments${buildQuery(params)}`),
    createPaymentRequest: (orderId, body, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/payment-requests`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),
    confirmPaymentRequest: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/payment-requests/${encodeURIComponent(id)}/confirm`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    rejectPaymentRequest: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/payment-requests/${encodeURIComponent(id)}/reject`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getBankLoan: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/bank-loan`),
    putBankLoan: (orderId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/bank-loan`, {
        method: 'PUT',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getInvoiceRequests: q => authClient.requestRaw(`/api/v1/invoice-requests${buildQuery(q)}`),
    getInvoiceRequest: id => authClient.requestRaw(`/api/v1/invoice-requests/${encodeURIComponent(id)}`),
    getOrderInvoices: (orderId, q) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/invoices${buildQuery(q)}`),
    createInvoiceRequest: (orderId, body, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/invoice-requests`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),
    decideInvoiceRequest: (id, action, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/invoice-requests/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),

    // Refunds
    listOrderRefunds: (orderId, q) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/refunds${buildQuery(q)}`),
    getRefundQueue: q => authClient.requestRaw(`/api/v1/refunds${buildQuery(q)}`),
    createOrderRefund: (orderId, body, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/refunds`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),
    getRefund: id => authClient.requestRaw(`/api/v1/refunds/${encodeURIComponent(id)}`),
    decideRefund: (id, decision, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/refunds/${encodeURIComponent(id)}/${encodeURIComponent(decision)}`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    completeRefund: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/refunds/${encodeURIComponent(id)}/complete`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),

    // Documents, Registration & Handovers
    getOrderDocuments: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/documents`),
    createOrderDocument: (orderId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/documents`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getDocument: id => authClient.requestRaw(`/api/v1/documents/${encodeURIComponent(id)}`),
    listDocumentVersions: docId => authClient.requestRaw(`/api/v1/documents/${encodeURIComponent(docId)}/versions`),
    createDocumentVersion: (docId, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/documents/${encodeURIComponent(docId)}/versions`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    previewDocumentVersion: versionId =>
      authClient.requestRaw(`/api/v1/document-versions/${encodeURIComponent(versionId)}/preview`),
    attachSignedDocumentVersion: (docId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/documents/${encodeURIComponent(docId)}/signed-versions`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getRegistrationCases: q => authClient.requestRaw(`/api/v1/registration-cases${buildQuery(q)}`),
    getRegistrationAssignees: () => authClient.requestRaw('/api/v1/registration-cases/assignees'),
    getRegistrationCase: id => authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(id)}`),
    createRegistrationCase: (orderId, body = {}, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/registration-case`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),
    assignRegistrationCase: (id, assignedTo, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(id)}/assign`, {
        method: 'POST',
        body: { assignedTo },
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    acceptRegistrationCase: (id, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(id)}/accept`, {
        method: 'POST',
        body: {},
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    updateRegistrationCase: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body,
        ifMatch,
        idempotent: Boolean(idempotencyKey),
        idempotencyKey,
      }),
    getRegistrationChecklist: caseId => authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(caseId)}/checklist`),
    createRegistrationChecklistItem: (caseId, body, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-cases/${encodeURIComponent(caseId)}/checklist`, {
        method: 'POST',
        body,
        idempotent: true,
        idempotencyKey,
      }),
    getRegistrationChecklistItem: id =>
      authClient.requestRaw(`/api/v1/registration-checklist-items/${encodeURIComponent(id)}`),
    updateRegistrationChecklistItem: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-checklist-items/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body,
        ifMatch,
        idempotent: Boolean(idempotencyKey),
        idempotencyKey,
      }),
    submitRegistrationChecklistDocument: (itemId, fileId, note, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/registration-checklist-items/${encodeURIComponent(itemId)}/submit-document`, {
        method: 'POST',
        body: note ? { fileId, note } : { fileId },
        ifMatch,
        idempotent: Boolean(idempotencyKey),
        idempotencyKey,
      }),
    getOrderHandover: orderId => authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/handover`),
    getHandover: id => authClient.requestRaw(`/api/v1/handovers/${encodeURIComponent(id)}`),
    createHandover: (orderId, body = {}, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/orders/${encodeURIComponent(orderId)}/handover`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    getHandoverChecklist: id => authClient.requestRaw(`/api/v1/handovers/${encodeURIComponent(id)}/checklist`),
    getHandoverReadiness: id => authClient.requestRaw(`/api/v1/handovers/${encodeURIComponent(id)}/readiness`),
    confirmHandoverInspection: (handoverId, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/handovers/${encodeURIComponent(handoverId)}/inspection`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),
    completeHandover: (id, body, ifMatch, idempotencyKey) =>
      authClient.requestRaw(`/api/v1/handovers/${encodeURIComponent(id)}/complete`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
        idempotencyKey,
      }),

    // Approvals, Accounts & Files
    getApprovalRequests: q => authClient.requestRaw(`/api/v1/approval-requests${buildQuery(q)}`),
    createApprovalRequest: body =>
      authClient.requestRaw('/api/v1/approval-requests', { method: 'POST', body, idempotent: true }),
    decideApprovalRequest: (id, action, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/approval-requests/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
        method: 'POST',
        body,
        ifMatch,
        idempotent: true,
      }),
    getUsers: q => authClient.requestRaw(`/api/v1/users${buildQuery(q)}`),
    getUser: id => authClient.requestRaw(`/api/v1/users/${encodeURIComponent(id)}`),
    createUser: body => authClient.requestRaw('/api/v1/users', { method: 'POST', body }),
    updateUser: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/users/${encodeURIComponent(id)}`, { method: 'PATCH', body, ifMatch }),
    resetUserPassword: (id, body, ifMatch) =>
      authClient.requestRaw(`/api/v1/users/${encodeURIComponent(id)}/reset-password`, { method: 'POST', body, ifMatch }),
    getRoles: () => authClient.requestRaw('/api/v1/roles'),
    getPermissions: () => authClient.requestRaw('/api/v1/permissions'),
    uploadFile: (formDataOrFile, accessScope, options = {}) => {
      const idempotencyKey = options && typeof options === 'object' ? options.idempotencyKey : undefined;
      const targetRef = options && typeof options === 'object' ? options.targetRef : undefined;
      if (typeof FormData !== 'undefined' && formDataOrFile instanceof FormData) {
        if (targetRef && !formDataOrFile.has('targetRef')) {
          formDataOrFile.append('targetRef', String(targetRef));
        }
        return authClient.requestRaw('/api/v1/files', { method: 'POST', body: formDataOrFile, idempotencyKey });
      }
      const fd = new FormData();
      if (accessScope) fd.append('accessScope', String(accessScope));
      if (targetRef) fd.append('targetRef', String(targetRef));
      fd.append('file', formDataOrFile);
      return authClient.requestRaw('/api/v1/files', { method: 'POST', body: fd, idempotencyKey });
    },
    uploadFileWithIntent: async (scopeKey, file, accessScope, targetRef) => {
      const key = String(scopeKey || 'default');
      const fp = fileFingerprint(file, accessScope, targetRef);
      const cached = uploadIntentCache.get(key);
      if (cached && cached.fingerprint === fp && cached.fileId) {
        return { status: 201, cached: true, data: { id: cached.fileId } };
      }
      const idempotencyKey = createIntentKey(`upload:${key}`, fp);
      const res = await pmfApi.uploadFile(file, accessScope, { idempotencyKey, targetRef });
      const fileId = res?.data?.id || null;
      if (fileId) {
        uploadIntentCache.set(key, { fingerprint: fp, idempotencyKey, fileId });
      }
      return res;
    },
    getFile: id => authClient.requestRaw(`/api/v1/files/${encodeURIComponent(id)}`),
    getFileDownloadUrl: id => `/api/v1/files/${encodeURIComponent(id)}/download`,
    getFilePreviewUrl: id => `/api/v1/files/${encodeURIComponent(id)}/preview`,
    connectNotificationStream: ({ onNotification, onSync, onResync, onOpen, onError } = {}) => {
      if (typeof global.EventSource !== 'function') return null;
      const es = new global.EventSource('/api/v1/notifications/events', { withCredentials: true });
      if (typeof onOpen === 'function') es.addEventListener('open', onOpen);
      if (typeof onError === 'function') es.addEventListener('error', onError);
      if (typeof onNotification === 'function') {
        es.addEventListener('notification', evt => {
          try {
            const payload = evt && evt.data ? JSON.parse(evt.data) : null;
            if (payload) onNotification(payload);
          } catch (_err) {
            // ignore malformed event payload
          }
        });
      }
      if (typeof onSync === 'function') {
        es.addEventListener('sync', evt => {
          try {
            const payload = evt && evt.data ? JSON.parse(evt.data) : null;
            if (payload) onSync(payload);
          } catch (_err) {
            // ignore malformed sync payload
          }
        });
      }
      if (typeof onResync === 'function') {
        es.addEventListener('resync', evt => {
          try {
            const payload = evt && evt.data ? JSON.parse(evt.data) : {};
            onResync(payload);
          } catch (_err) {
            onResync({});
          }
        });
      }
      return es;
    },
  };

  global.AuthClient = AuthClient;
  global.authClient = authClient;
  global.pmfApi = pmfApi;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AuthClient, authClient, pmfApi };
  }
})(typeof window !== 'undefined' ? window : globalThis);
