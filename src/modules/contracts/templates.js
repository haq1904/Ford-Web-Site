const { createHash } = require('node:crypto');
const { ApiError } = require('../../shared/errors');

// Codes are internal identifiers, not a claim that any reference PDF has been approved.
const CODES = Object.freeze({
  individual: Object.freeze({ cash: 'individual_cash', bank_loan: 'individual_bank_loan' }),
  company: Object.freeze({ cash: 'company_cash', bank_loan: 'company_bank_loan' }),
});

const OFFICIAL_TEMPLATE_VERSION = 'pmf-2026.1';

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalize(value[key])]));
  }
  return value;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    value.forEach(deepFreeze);
  } else {
    Object.values(value).forEach(deepFreeze);
  }
  return Object.freeze(value);
}

function createOfficialTemplate({ code, templateId, title, customerType, purchaseType, clauses }) {
  const payload = {
    code,
    templateId,
    version: OFFICIAL_TEMPLATE_VERSION,
    title,
    customerType,
    purchaseType,
    clauses,
  };
  const sha256 = createHash('sha256')
    .update(JSON.stringify(canonicalize(payload)))
    .digest('hex');
  return {
    ...payload,
    approved: true,
    sha256,
  };
}

const DEFAULT_CONTRACT_TEMPLATE_REGISTRY = deepFreeze({
  individual_cash: createOfficialTemplate({
    code: 'individual_cash',
    templateId: 'pmf-hdmb-individual-cash-v1',
    title: 'Hợp đồng mua bán xe ô tô — Cá nhân - Trả thẳng (Không vay)',
    customerType: 'individual',
    purchaseType: 'cash',
    clauses: [
      { key: 'parties', title: 'Điều 1. Chủ thể hợp đồng', summary: 'Thông tin Bên Bán (Phú Mỹ Ford) và Bên Mua (Khách hàng cá nhân theo CCCD/CMND).' },
      { key: 'vehicle_price', title: 'Điều 2. Đối tượng xe và Giá bán', summary: 'Dòng xe, phiên bản, màu sắc, số khung/số máy (khi phân bổ), giá bán và phụ kiện/chi phí kèm theo.' },
      { key: 'payment_cash', title: 'Điều 3. Phương thức thanh toán trả thẳng', summary: 'Thanh toán tiền đặt cọc và phần còn lại bằng tiền mặt/chuyển khoản trước khi xuất hóa đơn và giao xe.' },
      { key: 'delivery_warranty', title: 'Điều 4. Giao nhận xe và Bảo hành', summary: 'Thời gian giao xe dự kiến, bàn giao hồ sơ xe và chính sách bảo hành chính hãng Ford Việt Nam.' },
      { key: 'termination_dispute', title: 'Điều 5. Hủy hợp đồng và Giải quyết tranh chấp', summary: 'Điều kiện hủy đơn, đối soát hoàn/phạt cọc và thẩm quyền giải quyết tranh chấp.' },
    ],
  }),
  individual_bank_loan: createOfficialTemplate({
    code: 'individual_bank_loan',
    templateId: 'pmf-hdmb-individual-bank-loan-v1',
    title: 'Hợp đồng mua bán xe ô tô — Cá nhân - Vay ngân hàng',
    customerType: 'individual',
    purchaseType: 'bank_loan',
    clauses: [
      { key: 'parties', title: 'Điều 1. Chủ thể hợp đồng', summary: 'Thông tin Bên Bán (Phú Mỹ Ford) và Bên Mua (Khách hàng cá nhân vay vốn ngân hàng).' },
      { key: 'vehicle_price', title: 'Điều 2. Đối tượng xe và Giá bán', summary: 'Dòng xe, phiên bản, màu sắc, số khung/số máy (khi phân bổ), giá bán và các hạng mục đơn hàng.' },
      { key: 'payment_loan', title: 'Điều 3. Thanh toán vốn tự có và Giải ngân ngân hàng', summary: 'Khách hàng nộp đặt cọc và vốn đối ứng; ngân hàng phát hành thông báo cho vay và giải ngân phần còn lại.' },
      { key: 'delivery_loan_condition', title: 'Điều 4. Điều kiện giao xe và Bảo hành', summary: 'Chỉ xuất hóa đơn và bàn giao xe sau khi hoàn tất giải ngân và đủ tổng giá trị thanh toán.' },
      { key: 'termination_dispute', title: 'Điều 5. Hủy hợp đồng và Rủi ro từ chối vay', summary: 'Xử lý hồ sơ khi ngân hàng từ chối cho vay, giải phóng xe giữ/phân bổ và đối soát tiền cọc.' },
    ],
  }),
  company_cash: createOfficialTemplate({
    code: 'company_cash',
    templateId: 'pmf-hdmb-company-cash-v1',
    title: 'Hợp đồng mua bán xe ô tô — Doanh nghiệp - Trả thẳng (Không vay)',
    customerType: 'company',
    purchaseType: 'cash',
    clauses: [
      { key: 'parties_corporate', title: 'Điều 1. Chủ thể hợp đồng pháp nhân', summary: 'Thông tin Bên Bán (Phú Mỹ Ford) và Bên Mua (Doanh nghiệp, Mã số thuế, Người đại diện hợp pháp).' },
      { key: 'vehicle_price', title: 'Điều 2. Đối tượng xe và Giá bán', summary: 'Dòng xe, phiên bản, màu sắc, số khung/số máy (khi phân bổ), giá bán và hóa đơn GTGT.' },
      { key: 'payment_corporate_cash', title: 'Điều 3. Thanh toán chuyển khoản trả thẳng', summary: 'Thanh toán tiền đặt cọc và đối ứng qua tài khoản ngân hàng doanh nghiệp theo quy định thuế.' },
      { key: 'delivery_warranty', title: 'Điều 4. Giao nhận xe và Hồ sơ pháp nhân', summary: 'Thời gian giao xe dự kiến, nghiệm thu bàn giao, hóa đơn GTGT và bảo hành chính hãng Ford.' },
      { key: 'termination_dispute', title: 'Điều 5. Hủy hợp đồng và Giải quyết tranh chấp', summary: 'Điều kiện thanh lý/hủy hợp đồng, đối soát công nợ và giải quyết tranh chấp.' },
    ],
  }),
  company_bank_loan: createOfficialTemplate({
    code: 'company_bank_loan',
    templateId: 'pmf-hdmb-company-bank-loan-v1',
    title: 'Hợp đồng mua bán xe ô tô — Doanh nghiệp - Vay ngân hàng',
    customerType: 'company',
    purchaseType: 'bank_loan',
    clauses: [
      { key: 'parties_corporate', title: 'Điều 1. Chủ thể hợp đồng pháp nhân', summary: 'Thông tin Bên Bán (Phú Mỹ Ford) và Bên Mua (Doanh nghiệp, Mã số thuế, Người đại diện theo pháp luật).' },
      { key: 'vehicle_price', title: 'Điều 2. Đối tượng xe và Giá bán', summary: 'Dòng xe, phiên bản, màu sắc, số khung/số máy (khi phân bổ), giá bán và chi tiết phụ kiện.' },
      { key: 'payment_corporate_loan', title: 'Điều 3. Vốn tự có và Bảo lãnh/Giải ngân ngân hàng', summary: 'Doanh nghiệp thanh toán tiền cọc và vốn tự có; ngân hàng tài trợ phần vốn vay theo thông báo tín dụng.' },
      { key: 'delivery_loan_condition', title: 'Điều 4. Hóa đơn GTGT, Giao xe và Bảo hành', summary: 'Xuất hóa đơn GTGT và giao xe khi nhận đủ giải ngân ngân hàng và vốn đối ứng.' },
      { key: 'termination_dispute', title: 'Điều 5. Hủy hợp đồng và Xử lý từ chối tín dụng', summary: 'Quy trình xử lý khi ngân hàng từ chối cấp tín dụng, thu hồi phân bổ xe và đối soát hoàn tiền.' },
    ],
  }),
});

function selectContractTemplate(customerType, purchaseType) {
  const code = Object.hasOwn(CODES,customerType) && Object.hasOwn(CODES[customerType],purchaseType)
    ? CODES[customerType][purchaseType] : null;
  if (!code) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Loai khach hoac hinh thuc mua chua duoc cau hinh.');
  return code;
}

/** Resolve only server-configured, explicitly approved and versioned templates. */
function resolveApprovedTemplate(customerType,purchaseType,registry) {
  const code=selectContractTemplate(customerType,purchaseType);
  const entry=registry && Object.hasOwn(registry,code) ? registry[code] : null;
  if (!entry || entry.approved !== true || typeof entry.version !== 'string' || !entry.version.trim() ||
      typeof entry.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(entry.sha256) ||
      typeof entry.templateId !== 'string' || !entry.templateId.trim()) {
    throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau hop dong chua duoc phe duyet.');
  }
  return {code,version:entry.version,sha256:entry.sha256.toLowerCase(),templateId:entry.templateId};
}
module.exports={selectContractTemplate,resolveApprovedTemplate,DEFAULT_CONTRACT_TEMPLATE_REGISTRY};
