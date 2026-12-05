const { invalid, ApiError } = require('../../shared/errors');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const defs = {
  vehicles: { variantId: 'uuid', colorId: 'uuid', internalCode: 'text?', vin: 'str100?', engineNumber: 'str100?', modelYear: 'year?', sourceStatus: 'str50?', availabilityStatus: 'str50', estimatedArrivalDate: 'date?', actualArrivalDate: 'date?', location: 'text?', note: 'text?' },
  batches: { variantId: 'uuid', colorId: 'uuid', quantityRemaining: 'quantity', sourceStatus: 'str50?', estimatedArrivalDate: 'date?', note: 'text?' },
};

function id(value, field = 'id') {
  if (typeof value !== 'string' || !uuid.test(value)) throw invalid(field, 'Mã định danh (UUID) không hợp lệ.');
  return value;
}

function date(value, field) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid(field, 'Ngày không hợp lệ.');
  const d = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(d.valueOf()) || d.toISOString().slice(0, 10) !== value) throw invalid(field, 'Ngày không hợp lệ.');
  return value;
}

function payload(resource, input, patch = false) {
  const fields = defs[resource];
  if (!fields) throw new TypeError('Unknown resource');
  if (!input || typeof input !== 'object' || Array.isArray(input) || !Object.keys(input).length) throw invalid(null, 'Dữ liệu gửi lên không được để trống.');
  const allowed = patch && resource === 'batches' ? ['quantityRemaining', 'sourceStatus', 'estimatedArrivalDate', 'note'] : Object.keys(fields);
  for (const key of Object.keys(input)) if (!allowed.includes(key)) throw invalid(key, 'Trường dữ liệu không được hỗ trợ.');
  if (!patch) {
    for (const field of resource === 'vehicles' ? ['variantId', 'colorId', 'availabilityStatus'] : ['variantId', 'colorId', 'quantityRemaining']) {
      if (!Object.hasOwn(input, field)) throw invalid(field, 'Trường dữ liệu bắt buộc.');
    }
  }
  for (const [key, value] of Object.entries(input)) {
    const type = fields[key];
    if (value === null && type.endsWith('?')) continue;
    if (type.startsWith('uuid')) id(value, key);
    else if (type.startsWith('date')) date(value, key);
    else if (type.startsWith('quantity') && (!Number.isInteger(value) || value < 0 || value > 2147483647)) throw invalid(key, 'Số lượng không hợp lệ.');
    else if (type.startsWith('year') && (!Number.isInteger(value) || value < -2147483648 || value > 2147483647)) throw invalid(key, 'Đời xe (năm) không hợp lệ.');
    else if (type.startsWith('str') || type.startsWith('text')) {
      const max = type.startsWith('str50') ? 50 : type.startsWith('str100') ? 100 : 10000;
      if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > max) throw invalid(key, 'Giá trị văn bản không hợp lệ.');
    }
  }
  return input;
}

function vehicleCreatePayload(input) {
  payload('vehicles', input);
  if (!Object.hasOwn(input, 'vin') || input.vin === null) throw invalid('vin', 'Số khung (VIN) là bắt buộc.');
  if (!Object.hasOwn(input, 'sourceStatus') || input.sourceStatus === null) throw invalid('sourceStatus', 'Trạng thái nguồn là bắt buộc.');
  return input;
}

function list(query, allowed) {
  const keys = ['page', 'pageSize', 'sort', ...allowed];
  for (const k of Object.keys(query)) if (!keys.includes(k) || typeof query[k] !== 'string') throw invalid(k, 'Bộ lọc không hợp lệ.');
  const n = (k, fallback, max) => {
    const value = query[k];
    if (value === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(+value) || +value > max) throw invalid(k, 'Giá trị phân trang không hợp lệ.');
    return +value;
  };
  const page = n('page', 1, 2147483647);
  const pageSize = n('pageSize', 20, 100);
  const offset = (page - 1) * pageSize;
  if (offset > 2147483647) throw invalid('page', 'Số trang quá lớn.');
  const sort = query.sort || '-createdAt';
  if (!['createdAt', '-createdAt'].includes(sort)) throw invalid('sort', 'Kiểu sắp xếp không được hỗ trợ.');
  for (const key of ['variantId', 'colorId', 'modelId']) if (query[key] !== undefined) id(query[key], key);
  for (const key of ['from', 'to']) if (query[key] !== undefined) date(query[key], key);
  if (query.internalCode !== undefined && (!query.internalCode.trim() || query.internalCode.includes('\0') || query.internalCode.length > 10000)) throw invalid('internalCode', 'Mã nội bộ không hợp lệ.');
  let cleanQ = query.q;
  if (query.q !== undefined) {
    cleanQ = query.q.trim();
    if (!cleanQ || query.q.includes('\0') || [...cleanQ].length > 200) throw invalid('q', 'Từ khóa tìm kiếm không hợp lệ.');
  }
  return { ...query, ...(query.q !== undefined ? { q: cleanQ } : {}), page, pageSize, offset, sort };
}

function tag(row) { return `"${row.id}:${row.version}"`; }

function match(header, idValue) {
  if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Thiếu phiên bản dữ liệu (If-Match).');
  const m = /^"([0-9a-f-]{36}):([1-9]\d*)"$/i.exec(header);
  if (!m || m[1].toLowerCase() !== idValue.toLowerCase()) throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản dữ liệu không hợp lệ.');
  return m[2];
}

module.exports = { id, date, payload, vehicleCreatePayload, list, tag, match };
