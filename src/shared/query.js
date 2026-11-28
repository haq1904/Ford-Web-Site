const { invalid } = require('./errors');

/** Parse list query fields. filters maps public names to SQL columns and is an explicit allowlist. */
function parseListQuery(query, { filters = {}, sorts = { createdAt: 'created_at' }, defaultSort = '-createdAt' } = {}) {
  const allowed = new Set(['page', 'pageSize', 'sort', ...Object.keys(filters)]);
  for (const key of Object.keys(query)) if (!allowed.has(key)) throw invalid(key, 'Bo loc khong duoc ho tro.');
  const integer = (name, fallback, max) => {
    const value = query[name];
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) throw invalid(name, 'Can so nguyen duong.');
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number > max) throw invalid(name, 'Gia tri vuot gioi han.');
    return number;
  };
  const page = integer('page', 1, Number.MAX_SAFE_INTEGER);
  const pageSize = integer('pageSize', 20, 100);
  const offset = (page - 1) * pageSize;
  if (!Number.isSafeInteger(offset) || offset > 2147483647) throw invalid('page', 'Trang vuot gioi han.');
  const sort = query.sort === undefined ? defaultSort : query.sort;
  if (typeof sort !== 'string') throw invalid('sort', 'Sap xep khong hop le.');
  const descending = sort.startsWith('-');
  const field = descending ? sort.slice(1) : sort;
  if (!Object.hasOwn(sorts, field)) throw invalid('sort', 'Sap xep khong duoc ho tro.');
  const selectedFilters = {};
  for (const key of Object.keys(filters)) {
    if (query[key] !== undefined) {
      if (typeof query[key] !== 'string') throw invalid(key, 'Gia tri loc khong hop le.');
      selectedFilters[key] = query[key];
    }
  }
  return { page, pageSize, offset, sortColumn: sorts[field], sortDirection: descending ? 'DESC' : 'ASC', filters: selectedFilters };
}

function pageMeta(page, pageSize, total) {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid total');
  return { page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}
module.exports = { parseListQuery, pageMeta };
