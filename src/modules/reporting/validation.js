const { invalid, ApiError } = require('../../shared/errors');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const POSITIVE_INT_RE = /^[1-9]\d*$/;

const SEARCH_TYPES = ['order', 'customer', 'vehicle', 'model'];
const REPORT_TYPES = ['sales', 'operations'];
const MAX_SEARCH_QUERY_CHARS = 100;
const MAX_SEARCH_QUERY_BYTES = 512;
const MAX_PAGE = 10000;
const MAX_PAGE_SIZE = 100;
const PERSONAL_SALES_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const MIN_REPORT_YEAR = 2000;
const MAX_REPORT_YEAR = 2100;

function ensurePlainObject(value, field = null) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw invalid(field, 'Tham so truy van khong hop le.');
  }
  return value;
}

function rejectUnknownKeys(query, allowedKeys) {
  const obj = ensurePlainObject(query);
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.includes(key)) {
      throw invalid(key, 'Tham so khong duoc ho tro.');
    }
  }
  return obj;
}

function uuid(value, field = 'id') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw invalid(field, 'UUID khong hop le.');
  }
  return value;
}

function isoDate(value, field) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw invalid(field, 'Ngay khong hop le (YYYY-MM-DD).');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value) {
    throw invalid(field, 'Ngay khong ton tai.');
  }
  return value;
}

function dateRange(query) {
  const from = query.from !== undefined ? isoDate(query.from, 'from') : undefined;
  const to = query.to !== undefined ? isoDate(query.to, 'to') : undefined;
  if (from !== undefined && to !== undefined && from > to) {
    throw invalid('from', 'Ngay bat dau phai nho hon hoac bang ngay ket thuc.');
  }
  return { from, to };
}

function searchQuery(value, field = 'q') {
  if (typeof value !== 'string' || value.includes('\0')) {
    throw invalid(field, 'Tu khoa tim kiem khong hop le.');
  }
  if (Buffer.byteLength(value, 'utf8') > MAX_SEARCH_QUERY_BYTES) {
    throw invalid(field, 'Tu khoa tim kiem vuot qua gioi han byte cho phep.');
  }
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_SEARCH_QUERY_CHARS) {
    throw invalid(field, 'Tu khoa tim kiem phai tu 1 den 100 ky tu.');
  }
  return trimmed;
}

function searchTypes(value, field = 'types') {
  if (value === undefined) return [...SEARCH_TYPES];
  if (typeof value !== 'string' || value.includes('\0') || Buffer.byteLength(value, 'utf8') > 256) {
    throw invalid(field, 'Danh sach loai tim kiem khong hop le.');
  }
  const rawParts = value.split(',');
  const result = [];
  for (const part of rawParts) {
    const token = part.trim();
    if (!token || !SEARCH_TYPES.includes(token)) {
      throw invalid(field, 'Loai tim kiem khong duoc ho tro.');
    }
    if (!result.includes(token)) result.push(token);
  }
  if (!result.length) {
    throw invalid(field, 'Can it nhat mot loai tim kiem.');
  }
  return result;
}

function boundedInt(value, field, defaultValue, min, max) {
  if (value === undefined) return defaultValue;
  let num;
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw invalid(field, 'Gia tri phai la so nguyen.');
    num = value;
  } else if (typeof value === 'string') {
    if (!POSITIVE_INT_RE.test(value)) throw invalid(field, 'Gia tri phai la so nguyen duong.');
    num = Number(value);
    if (!Number.isSafeInteger(num)) throw invalid(field, 'Gia tri vuot gioi han.');
  } else {
    throw invalid(field, 'Gia tri khong hop le.');
  }
  if (num < min || num > max) {
    throw invalid(field, `Gia tri phai nam trong khoang ${min}..${max}.`);
  }
  return num;
}

function reportType(value, field = 'type') {
  if (typeof value !== 'string' || !REPORT_TYPES.includes(value)) {
    throw invalid(field, 'Loai bao cao khong hop le.');
  }
  return value;
}

function escapeLike(value) {
  if (typeof value !== 'string') {
    throw new TypeError('escapeLike expects a string');
  }
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function validateDashboardQuery(query) {
  const obj = rejectUnknownKeys(query, ['from', 'to']);
  return dateRange(obj);
}

function validateSearchParams(query) {
  const obj = rejectUnknownKeys(query, ['q', 'types', 'page', 'pageSize']);
  return {
    q: searchQuery(obj.q, 'q'),
    types: searchTypes(obj.types, 'types'),
    page: boundedInt(obj.page, 'page', 1, 1, MAX_PAGE),
    pageSize: boundedInt(obj.pageSize, 'pageSize', 20, 1, MAX_PAGE_SIZE),
  };
}

function validateSalesReportQuery(query) {
  const obj = rejectUnknownKeys(query, ['from', 'to', 'saleId']);
  const { from, to } = dateRange(obj);
  const saleId = obj.saleId !== undefined ? uuid(obj.saleId, 'saleId') : undefined;
  return { from, to, saleId };
}

function validateOperationsReportQuery(query) {
  const obj = rejectUnknownKeys(query, ['from', 'to']);
  return dateRange(obj);
}

function calendarInteger(value, field, min, max) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw invalid(field, 'Gia tri phai la so nguyen.');
  } else if (typeof value === 'string') {
    if (!POSITIVE_INT_RE.test(value)) throw invalid(field, 'Gia tri phai la so nguyen duong.');
  } else {
    throw invalid(field, 'Gia tri khong hop le.');
  }

  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < min || number > max) {
    throw invalid(field, `Gia tri phai nam trong khoang ${min}..${max}.`);
  }
  return number;
}

function localCalendarParts(now, timeZone = PERSONAL_SALES_TIME_ZONE) {
  if (!(now instanceof Date) || !Number.isFinite(now.valueOf())) {
    throw new TypeError('now must be a valid Date');
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const value = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day') };
}

function dateString(year, month, day) {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthBounds(year, month) {
  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  return {
    from: dateString(year, month, 1),
    toExclusive: dateString(nextYear, nextMonth, 1),
  };
}

function validatePersonalSalesStatsQuery(query, now = new Date()) {
  const obj = rejectUnknownKeys(query, ['period', 'year', 'month', 'quarter']);
  const current = localCalendarParts(now);
  const period = obj.period === undefined ? 'month' : obj.period;

  if (period !== 'month' && period !== 'quarter') {
    throw invalid('period', 'Ky bao cao chi ho tro month hoac quarter.');
  }

  if (period === 'month') {
    if (obj.quarter !== undefined) {
      throw invalid('quarter', 'Ky theo thang khong nhan quarter.');
    }
    const hasYear = obj.year !== undefined;
    const hasMonth = obj.month !== undefined;
    if (hasYear !== hasMonth) {
      throw invalid(hasYear ? 'month' : 'year', 'Ky theo thang can cung cap ca year va month.');
    }
    const year = hasYear
      ? calendarInteger(obj.year, 'year', MIN_REPORT_YEAR, MAX_REPORT_YEAR)
      : current.year;
    const month = hasMonth ? calendarInteger(obj.month, 'month', 1, 12) : current.month;
    const bounds = monthBounds(year, month);
    return {
      type: 'month',
      year,
      month,
      ...bounds,
      label: `Tháng ${month}/${year}`,
      timeZone: PERSONAL_SALES_TIME_ZONE,
    };
  }

  if (obj.month !== undefined) {
    throw invalid('month', 'Ky theo quy khong nhan month.');
  }
  const hasYear = obj.year !== undefined;
  const hasQuarter = obj.quarter !== undefined;
  if (hasYear !== hasQuarter) {
    throw invalid(hasYear ? 'quarter' : 'year', 'Ky theo quy can cung cap ca year va quarter.');
  }
  const year = hasYear
    ? calendarInteger(obj.year, 'year', MIN_REPORT_YEAR, MAX_REPORT_YEAR)
    : current.year;
  const quarter = hasQuarter ? calendarInteger(obj.quarter, 'quarter', 1, 4) : Math.ceil(current.month / 3);
  const firstMonth = (quarter - 1) * 3 + 1;
  const bounds = monthBounds(year, firstMonth);
  const end = quarter === 4 ? { toExclusive: dateString(year + 1, 1, 1) } : monthBounds(year, firstMonth + 2);

  return {
    type: 'quarter',
    year,
    quarter,
    from: bounds.from,
    toExclusive: end.toExclusive,
    label: `Quý ${quarter}/${year}`,
    timeZone: PERSONAL_SALES_TIME_ZONE,
  };
}

function requireExportReportType(type) {
  if (typeof type !== 'string' || !REPORT_TYPES.includes(type)) {
    throw new ApiError(404, 'NOT_FOUND', 'Loai bao cao khong ton tai.');
  }
  return type;
}

module.exports = {
  SEARCH_TYPES,
  REPORT_TYPES,
  uuid,
  isoDate,
  dateRange,
  searchQuery,
  searchTypes,
  boundedInt,
  reportType,
  escapeLike,
  validateDashboardQuery,
  validateSearchParams,
  validateSalesReportQuery,
  validateOperationsReportQuery,
  validatePersonalSalesStatsQuery,
  PERSONAL_SALES_TIME_ZONE,
  requireExportReportType,
};
