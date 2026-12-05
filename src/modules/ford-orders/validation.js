const { ApiError, invalid } = require('../../shared/errors');
const { makeETag, assertIfMatch } = require('../../shared/etag');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_RE = /^\d{1,16}(?:\.\d{1,2})?$/;
const ETAG_RE = /^"[A-Za-z0-9_-]{43}"$/;
const MAX_CENTS = 999999999999999999n;
const MAX_PG_INT = 2147483647;

const HEADER_OPTIONAL_TEXT_FIELDS = ['shipTo', 'documentSendTo', 'bankDetails', 'note'];
const HEADER_MONEY_FIELDS = ['offsetAmount', 'deductAmount', 'actualPaid'];
const ALLOWED_BODY_FIELDS = ['requestDate', 'items', ...HEADER_OPTIONAL_TEXT_FIELDS, ...HEADER_MONEY_FIELDS];
const ALLOWED_LIST_FILTERS = ['page', 'pageSize', 'status', 'from', 'to', 'q'];

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function validateUuid(value, field = 'id') {
  if (!isUuid(value)) throw invalid(field, 'UUID khong hop le.');
  return value;
}

function validateActor(actor) {
  if (!actor || typeof actor !== 'object' || !isUuid(actor.id)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Can dang nhap.');
  }
  return actor;
}

function validateIsoDate(value, field = 'date') {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) {
    throw invalid(field, 'Ngay phai co dinh dang YYYY-MM-DD.');
  }
  const [year, month, day] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isFinite(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw invalid(field, 'Ngay khong hop le.');
  }
  return value;
}

function validateDateRange(from, to) {
  if (from !== undefined && to !== undefined && from > to) {
    throw invalid('from', 'Ngay bat dau khong duoc lon hon ngay ket thuc.');
  }
}

function formatDateValue(value) {
  if (value instanceof Date) {
    const year = value.getFullYear();
    const month = String(value.getMonth() + 1).padStart(2, '0');
    const day = String(value.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  return value;
}

function validateText(value, field, { maxChars = 10000, maxBytes = 32000, nullable = false } = {}) {
  if (nullable && value === null) return null;
  if (typeof value !== 'string') throw invalid(field, 'Can chuoi ky tu hop le.');
  if (value.includes('\0')) throw invalid(field, 'Chuoi chua ky tu khong hop le.');
  if (!value.trim()) throw invalid(field, 'Chuoi khong duoc de trong.');
  if ([...value].length > maxChars) throw invalid(field, `Toi da ${maxChars} ky tu.`);
  if (Buffer.byteLength(value, 'utf8') > maxBytes) throw invalid(field, `Toi da ${maxBytes} byte.`);
  return value;
}

function validateQuantity(value, field = 'quantity') {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0 || value > MAX_PG_INT) {
    throw invalid(field, 'So luong phai la so nguyen duong.');
  }
  return value;
}

function parseMoneyCents(value, field = 'amount') {
  if (typeof value !== 'string' || !DECIMAL_RE.test(value)) {
    throw invalid(field, 'Can chuoi thap phan khong am hop le (numeric(18,2)).');
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 0n || cents > MAX_CENTS) {
    throw invalid(field, 'Gia tri tien vuot gioi han numeric(18,2).');
  }
  return cents;
}

function formatCents(cents, field = 'amount') {
  if (typeof cents !== 'bigint' || cents < 0n || cents > MAX_CENTS) {
    throw invalid(field, 'Gia tri tien vuot gioi han numeric(18,2).');
  }
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function normalizeMoney(value, field = 'amount', { nullable = false } = {}) {
  if (nullable && value === null) return null;
  return formatCents(parseMoneyCents(value, field), field);
}

function nonNegativeMoney(value, field = 'amount', { nullable = false } = {}) {
  if (nullable && value === null) return null;
  const cents = parseMoneyCents(value, field);
  if (cents < 0n) throw invalid(field, 'Gia tri tien khong duoc am.');
  return formatCents(cents, field);
}

function multiplyQuantityMoney(quantity, wsPrice, field = 'wsPrice') {
  const qty = validateQuantity(quantity, 'quantity');
  const priceCents = parseMoneyCents(wsPrice, field);
  const totalCents = BigInt(qty) * priceCents;
  if (totalCents > MAX_CENTS) {
    throw invalid(field, 'Thanh tien vuot gioi han numeric(18,2).');
  }
  return formatCents(totalCents, field);
}

function sumMoney(values, field = 'total') {
  if (!Array.isArray(values)) throw invalid(field, 'Danh sach gia tri tien khong hop le.');
  let total = 0n;
  for (const value of values) {
    total += parseMoneyCents(value, field);
  }
  if (total > MAX_CENTS) {
    throw invalid(field, 'Tong tien vuot gioi han numeric(18,2).');
  }
  return formatCents(total, field);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateListQuery(query = {}) {
  if (!isPlainObject(query)) throw invalid(null, 'Tham so truy van khong hop le.');
  for (const [key, value] of Object.entries(query)) {
    if (!ALLOWED_LIST_FILTERS.includes(key)) throw invalid(key, 'Bo loc khong duoc ho tro.');
    if (typeof value !== 'string') throw invalid(key, 'Gia tri bo loc khong hop le.');
  }
  const parsePageInt = (key, fallback, max) => {
    const raw = query[key];
    if (raw === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(raw)) throw invalid(key, 'Gia tri phan trang khong hop le.');
    const num = Number(raw);
    if (!Number.isSafeInteger(num) || num > max) throw invalid(key, 'Gia tri phan trang vuot gioi han.');
    return num;
  };
  const page = parsePageInt('page', 1, 1000000);
  const pageSize = parsePageInt('pageSize', 20, 100);
  const status = query.status !== undefined
    ? validateText(query.status, 'status', { maxChars: 40, maxBytes: 160 })
    : undefined;
  const from = query.from !== undefined ? validateIsoDate(query.from, 'from') : undefined;
  const to = query.to !== undefined ? validateIsoDate(query.to, 'to') : undefined;
  validateDateRange(from, to);
  const q = query.q !== undefined ? validateText(query.q, 'q', { maxChars: 200, maxBytes: 800 }) : undefined;
  return { page, pageSize, offset: (page - 1) * pageSize, status, from, to, q };
}

function validateItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) {
    throw invalid('items', 'Can danh sach tu 1 den 200 dong xe.');
  }
  const normalized = items.map(entry => {
    if (!isPlainObject(entry)) throw invalid('items', 'Moi dong xe phai la doi tuong JSON.');
    const allowed = ['variantId', 'colorId', 'quantity', 'wsPrice'];
    for (const key of Object.keys(entry)) {
      if (!allowed.includes(key)) throw invalid(key, 'Truong dong xe khong duoc ho tro.');
    }
    for (const reqKey of allowed) {
      if (!Object.hasOwn(entry, reqKey)) throw invalid(reqKey, 'Truong bat buoc tren dong xe.');
    }
    const variantId = validateUuid(entry.variantId, 'variantId');
    const colorId = validateUuid(entry.colorId, 'colorId');
    const quantity = validateQuantity(entry.quantity, 'quantity');
    const wsPrice = nonNegativeMoney(entry.wsPrice, 'wsPrice');
    const lineTotal = multiplyQuantityMoney(quantity, wsPrice, 'wsPrice');
    return { variantId, colorId, quantity, wsPrice, lineTotal };
  });
  sumMoney(normalized.map(item => item.lineTotal), 'total');
  return normalized;
}

function validateBody(body, { isCreate }) {
  if (!isPlainObject(body)) throw invalid(null, 'Can doi tuong JSON.');
  const keys = Object.keys(body);
  if (!keys.length) throw invalid(null, 'Du lieu khong duoc rong.');
  for (const key of keys) {
    if (!ALLOWED_BODY_FIELDS.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.');
  }
  if (isCreate) {
    for (const reqKey of ['requestDate', 'items']) {
      if (!Object.hasOwn(body, reqKey)) throw invalid(reqKey, 'Truong bat buoc.');
    }
  }
  const result = {};
  if (Object.hasOwn(body, 'requestDate')) {
    result.requestDate = validateIsoDate(body.requestDate, 'requestDate');
  }
  if (Object.hasOwn(body, 'items')) {
    result.items = validateItems(body.items);
  }
  for (const field of HEADER_OPTIONAL_TEXT_FIELDS) {
    if (Object.hasOwn(body, field)) {
      result[field] = validateText(body[field], field, { maxChars: 10000, maxBytes: 32000, nullable: true });
    }
  }
  for (const field of HEADER_MONEY_FIELDS) {
    if (Object.hasOwn(body, field)) {
      result[field] = nonNegativeMoney(body[field], field, { nullable: true });
    }
  }
  return result;
}

function buildEtag(row, { canViewBankDetails = false, canViewWsPrice = false } = {}) {
  return makeETag({
    resource: 'ford_order_request',
    id: String(row.id),
    revision: String(row.version),
    representation: JSON.stringify({
      bank: canViewBankDetails === true,
      ws: canViewWsPrice === true,
    }),
  });
}

function assertPreconditionHeader(header, { required = true } = {}) {
  if (header === undefined || header === null) {
    if (required) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can gui If-Match.');
    return null;
  }
  if (typeof header !== 'string' || !ETAG_RE.test(header)) {
    throw new ApiError(412, 'VERSION_CONFLICT', 'If-Match khong hop le.');
  }
  return header;
}

function assertRowEtag(header, row, visibility) {
  const normalized = header === null ? undefined : header;
  assertIfMatch(normalized, buildEtag(row, visibility));
}

function validateEmptyObjectBody(body) {
  if (!isPlainObject(body) || Object.keys(body).length !== 0) {
    throw invalid(null, 'Can body rong {}.');
  }
}

module.exports = {
  isUuid,
  validateUuid,
  validateActor,
  validateIsoDate,
  validateDateRange,
  formatDateValue,
  validateText,
  validateQuantity,
  normalizeMoney,
  nonNegativeMoney,
  multiplyQuantityMoney,
  sumMoney,
  validateListQuery,
  validateItems,
  validateBody,
  validateEmptyObjectBody,
  buildEtag,
  assertPreconditionHeader,
  assertRowEtag,
};
