const { ApiError, invalid } = require('../../shared/errors');

const definitions = {
  'vehicle-models': { table: 'vehicle_models', fields: { code: ['code', 'string', 50], name: ['name', 'string', 150], imageUrl: ['image_url', 'text'], imageFileId: ['image_file_id', 'uuid'], isActive: ['is_active', 'boolean'] }, create: ['code', 'name', 'isActive'], patch: ['name', 'imageUrl', 'imageFileId', 'isActive'], search: ['code', 'name'] },
  'vehicle-variants': { table: 'vehicle_variants', fields: { modelId: ['model_id', 'uuid'], modelCode: ['model_code', 'string', 80], name: ['name', 'string', 200], description: ['description', 'text'], wsPrice: ['ws_price', 'decimal'], imageUrl: ['image_url', 'text'], imageFileId: ['image_file_id', 'uuid'], isActive: ['is_active', 'boolean'] }, create: ['modelId', 'modelCode', 'name', 'isActive'], patch: ['name', 'description', 'wsPrice', 'imageUrl', 'imageFileId', 'isActive'], search: ['model_code', 'name'], filter: ['modelId'] },
  colors: { table: 'colors', fields: { code: ['code', 'string', 50], name: ['name', 'string', 100], isActive: ['is_active', 'boolean'] }, create: ['code', 'name', 'isActive'], patch: ['name', 'isActive'], search: ['code', 'name'] },
  'variant-colors': { table: 'variant_colors', fields: { variantId: ['variant_id', 'uuid'], colorId: ['color_id', 'uuid'], isActive: ['is_active', 'boolean'] }, create: ['variantId', 'colorId', 'isActive'], patch: ['isActive'], filter: ['variantId'] },
};
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function checkUuid(value, field = 'id') { if (!uuid(value)) throw invalid(field, 'UUID khong hop le.'); return value; }
function checkBody(def, body, patch) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid(null, 'Can mot doi tuong JSON.');
  const allowed = patch ? def.patch : Object.keys(def.fields);
  const keys = Object.keys(body);
  if (!keys.length) throw invalid(null, 'Du lieu khong duoc rong.');
  for (const key of keys) {
    if (!allowed.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.');
    const [, type, max] = def.fields[key], v = body[key];
    if (v === null && (type === 'text' || type === 'decimal' || key === 'imageFileId')) continue;
    if (key === 'imageUrl') {
      if (typeof v !== 'string' || !v.trim() || v.length > 2048 || /[\s\0]/.test(v) || !/^(https:\/\/|\/images\/|\/api\/v1\/files\/)/i.test(v)) {
        throw invalid(key, 'Duong dan anh khong hop le (chi chap nhan https://, /images/ hoac /api/v1/files/).');
      }
      continue;
    }
    if (type === 'uuid') checkUuid(v, key);
    else if (type === 'boolean' && typeof v !== 'boolean') throw invalid(key, 'Can gia tri boolean.');
    else if (type === 'string' && (typeof v !== 'string' || !v.trim() || [...v].length > max || v.includes('\0'))) throw invalid(key, `Can chuoi khong rong, toi da ${max} ky tu.`);
    else if (type === 'text' && (typeof v !== 'string' || v.includes('\0') || Buffer.byteLength(v) > 32000)) throw invalid(key, 'Mo ta khong hop le.');
    else if (type === 'decimal' && (typeof v !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(v))) throw invalid(key, 'Can chuoi decimal khong am, toi da 16 chu so nguyen va 2 chu so thap phan.');
  }
  if (!patch) for (const key of def.create) if (!Object.hasOwn(body, key)) throw invalid(key, 'Truong bat buoc.');
  return body;
}
function listOptions(def, query) {
  const allowed = ['page', 'pageSize', 'sort', 'isActive', ...(def.search ? ['q'] : []), ...(def.filter || [])];
  for (const key of Object.keys(query)) if (!allowed.includes(key) || typeof query[key] !== 'string') throw invalid(key, 'Bo loc khong hop le.');
  const number = (key, fallback, max) => { const value = query[key]; if (value === undefined) return fallback; if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw invalid(key, 'Gia tri phan trang khong hop le.'); return Number(value); };
  const page = number('page', 1, 1000000), pageSize = number('pageSize', 20, 100);
  const sort = query.sort ?? '-createdAt'; const desc = sort.startsWith('-'); const field = desc ? sort.slice(1) : sort;
  const sorts = { createdAt: 'created_at', updatedAt: 'updated_at', ...(def.fields.name ? { name: 'name' } : {}), ...(def.fields.code ? { code: 'code' } : {}), ...(def.fields.modelCode ? { modelCode: 'model_code' } : {}) };
  if (!Object.hasOwn(sorts, field)) throw invalid('sort', 'Sap xep khong ho tro.');
  if (query.isActive !== undefined && !['true', 'false'].includes(query.isActive)) throw invalid('isActive', 'Can true hoac false.');
  if (query.q !== undefined && (!query.q.trim() || [...query.q].length > 200 || query.q.includes('\0'))) throw invalid('q', 'Tu khoa khong hop le.');
  for (const key of def.filter || []) if (query[key] !== undefined) checkUuid(query[key], key);
  return { page, pageSize, sortColumn: sorts[field], direction: desc ? 'DESC' : 'ASC', query };
}
const visibilityTag = (def, showPrice) => ['vehicle_variants','variant_colors'].includes(def.table) && showPrice ? 'wholesale' : 'standard';
const tag = (def, id, version, showPrice) => `"${id}:${version}:${visibilityTag(def, showPrice)}"`;
function parseTag(def, id, header, showPrice) {
  if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can If-Match.');
  const match = /^"([0-9a-f-]{36}):([1-9]\d*):(standard|wholesale)"$/i.exec(header);
  if (!match || match[1].toLowerCase() !== id.toLowerCase() || match[3] !== visibilityTag(def, showPrice)) throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong khop.');
  return match[2];
}
function dto(def, row, showPrice) {
  const result = { id: row.id, createdAt: row.created_at, updatedAt: row.updated_at };
  for (const [key, [column]] of Object.entries(def.fields)) if (key !== 'wsPrice' || showPrice) result[key] = row[column];
  if (def.table === 'vehicle_variants') {
    if (Object.hasOwn(row, 'model_name')) result.modelName = row.model_name ?? null;
    if (Object.hasOwn(row, 'model_family_code')) result.modelFamilyCode = row.model_family_code ?? null;
  }
  if (def.table === 'variant_colors') {
    result.approvedRetailPrice = row.approved_retail_price ?? null;
    if (showPrice) {
      result.wsPrice = row.ws_price ?? null;
      result.suggestedRetailPrice = row.suggested_retail_price ?? null;
      result.retailMarkupPercent = row.retail_markup_percent ?? null;
      result.marketReferencePrice = row.market_reference_price ?? null;
      result.marketReferenceSource = row.market_reference_source ?? null;
      result.marketReferenceObservedOn = row.market_reference_observed_on ?? null;
      result.retailPriceApprovedAt = row.retail_price_approved_at ?? null;
    }
  }
  return result;
}
function createCatalogService({ store }) {
  function defOf(resource) { const def = definitions[resource]; if (!def) throw new Error('Unknown catalog resource'); return def; }
  function translate(error) {
    if (error.code === '23505') throw new ApiError(409, 'CONFLICT', 'Du lieu da ton tai.');
    if (error.code === '23503') throw invalid(null, 'Ban ghi tham chieu khong ton tai.');
    if (error.code === '23514' || error.code === '22003') throw invalid(null, 'Du lieu khong hop le.');
    throw error;
  }
  return {
    async list(resource, query, showPrice = false) { const d = defOf(resource), options = listOptions(d, query); const { rows, total } = await store.list(d, options); return { data: rows.map(r => dto(d, r, showPrice)), meta: { page: options.page, pageSize: options.pageSize, total, totalPages: Math.ceil(total / options.pageSize) } }; },
    async get(resource, id, showPrice = false) { const d = defOf(resource); checkUuid(id); const row = await store.get(d, id); if (!row) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay danh muc.'); return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) }; },
    async create(resource, body, showPrice = false) { const d = defOf(resource); checkBody(d, body, false); try { const row = await store.create(d, body); return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) }; } catch (e) { translate(e); } },
    async update(resource, id, body, header, showPrice = false) { const d = defOf(resource); checkUuid(id); checkBody(d, body, true); const version = parseTag(d, id, header, showPrice); try { const row = await store.update(d, id, version, body); if (!row) { if (!await store.get(d, id)) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay danh muc.'); throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong khop.'); } return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) }; } catch (e) { translate(e); } },
  };
}
module.exports = { createCatalogService, definitions };
