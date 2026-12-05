const { ApiError, invalid } = require('../../shared/errors');

const CATALOG_STATUSES = Object.freeze(['active', 'procurement_only', 'discontinued']);

const definitions = {
  'vehicle-models': {
    table: 'vehicle_models',
    fields: {
      code: ['code', 'string', 50],
      name: ['name', 'string', 150],
      imageUrl: ['image_url', 'text'],
      imageFileId: ['image_file_id', 'uuid'],
      isActive: ['is_active', 'boolean'],
      catalogStatus: ['catalog_status', 'catalogStatus'],
    },
    create: ['code', 'name', 'isActive'],
    patch: ['name', 'imageUrl', 'imageFileId', 'isActive', 'catalogStatus'],
    search: ['code', 'name'],
    hasCatalogStatus: true,
  },
  'vehicle-variants': {
    table: 'vehicle_variants',
    fields: {
      modelId: ['model_id', 'uuid'],
      modelCode: ['model_code', 'string', 80],
      name: ['name', 'string', 200],
      description: ['description', 'text'],
      wsPrice: ['ws_price', 'decimal'],
      imageUrl: ['image_url', 'text'],
      imageFileId: ['image_file_id', 'uuid'],
      isActive: ['is_active', 'boolean'],
      catalogStatus: ['catalog_status', 'catalogStatus'],
    },
    create: ['modelId', 'modelCode', 'name', 'isActive'],
    patch: ['name', 'description', 'wsPrice', 'imageUrl', 'imageFileId', 'isActive', 'catalogStatus'],
    search: ['model_code', 'name'],
    filter: ['modelId'],
    hasCatalogStatus: true,
  },
  colors: {
    table: 'colors',
    fields: {
      code: ['code', 'string', 50],
      name: ['name', 'string', 100],
      isActive: ['is_active', 'boolean'],
    },
    create: ['code', 'name', 'isActive'],
    patch: ['name', 'isActive'],
    search: ['code', 'name'],
  },
  'variant-colors': {
    table: 'variant_colors',
    fields: {
      variantId: ['variant_id', 'uuid'],
      colorId: ['color_id', 'uuid'],
      isActive: ['is_active', 'boolean'],
      catalogStatus: ['catalog_status', 'catalogStatus'],
    },
    create: ['variantId', 'colorId', 'isActive'],
    patch: ['isActive', 'catalogStatus'],
    filter: ['variantId'],
    hasCatalogStatus: true,
  },
};

const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
function checkUuid(value, field = 'id') {
  if (!uuid(value)) throw invalid(field, 'UUID khong hop le.');
  return value;
}

function checkBody(def, body, patch) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid(null, 'Can mot doi tuong JSON.');
  const allowed = patch ? def.patch : Object.keys(def.fields);
  const keys = Object.keys(body);
  if (!keys.length) throw invalid(null, 'Du lieu khong duoc rong.');
  const normalized = {};
  for (const key of keys) {
    if (!allowed.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.');
    const [, type, max] = def.fields[key];
    const v = body[key];
    if (v === null && (type === 'text' || type === 'decimal' || key === 'imageFileId')) {
      normalized[key] = null;
      continue;
    }
    if (key === 'imageUrl') {
      if (typeof v !== 'string' || !v.trim() || v.length > 2048 || /[\s\0]/.test(v) || !/^(https:\/\/|\/images\/|\/api\/v1\/files\/)/i.test(v)) {
        throw invalid(key, 'Duong dan anh khong hop le (chi chap nhan https://, /images/ hoac /api/v1/files/).');
      }
      normalized[key] = v;
      continue;
    }
    if (type === 'uuid') checkUuid(v, key);
    else if (type === 'boolean' && typeof v !== 'boolean') throw invalid(key, 'Can gia tri boolean.');
    else if (type === 'catalogStatus' && (typeof v !== 'string' || !CATALOG_STATUSES.includes(v))) {
      throw invalid(key, 'Trang thai danh muc chi chap nhan active, procurement_only hoac discontinued.');
    } else if (type === 'string' && (typeof v !== 'string' || !v.trim() || [...v].length > max || v.includes('\0'))) {
      throw invalid(key, `Can chuoi khong rong, toi da ${max} ky tu.`);
    } else if (type === 'text' && (typeof v !== 'string' || v.includes('\0') || Buffer.byteLength(v) > 32000)) {
      throw invalid(key, 'Mo ta khong hop le.');
    } else if (type === 'decimal' && (typeof v !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(v))) {
      throw invalid(key, 'Can chuoi decimal khong am, toi da 16 chu so nguyen va 2 chu so thap phan.');
    }
    normalized[key] = v;
  }

  if (!patch) {
    for (const key of def.create) {
      if (key === 'isActive' && def.hasCatalogStatus && Object.hasOwn(normalized, 'catalogStatus') && !Object.hasOwn(normalized, 'isActive')) {
        normalized.isActive = normalized.catalogStatus === 'active';
      }
      if (!Object.hasOwn(normalized, key)) throw invalid(key, 'Truong bat buoc.');
    }
  }

  if (def.hasCatalogStatus) {
    if (Object.hasOwn(normalized, 'catalogStatus')) {
      normalized.isActive = normalized.catalogStatus === 'active';
    } else if (Object.hasOwn(normalized, 'isActive')) {
      normalized.catalogStatus = normalized.isActive ? 'active' : 'discontinued';
    }
  }
  return normalized;
}

function checkProcurementConfigBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid(null, 'Cần đối tượng JSON.');
  const allowed = ['modelCode', 'modelName', 'variantCode', 'variantName', 'colorCode', 'colorName', 'wsPrice'];
  for (const k of Object.keys(body)) {
    if (!allowed.includes(k)) throw invalid(k, 'Trường không được hỗ trợ.');
  }
  const reqStr = (k, max) => {
    const val = body[k];
    if (typeof val !== 'string' || !val.trim() || val.includes('\0') || [...val.trim()].length > max) {
      throw invalid(k, `Trường bắt buộc, không rỗng và tối đa ${max} ký tự.`);
    }
    return val.trim();
  };
  const out = {
    modelCode: reqStr('modelCode', 50),
    modelName: reqStr('modelName', 150),
    variantCode: reqStr('variantCode', 80),
    variantName: reqStr('variantName', 200),
    colorCode: reqStr('colorCode', 50),
    colorName: reqStr('colorName', 100),
  };
  if (Object.hasOwn(body, 'wsPrice') && body.wsPrice !== null && body.wsPrice !== '') {
    if (typeof body.wsPrice !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(body.wsPrice.trim())) {
      throw invalid('wsPrice', 'Giá sỉ phải là chuỗi decimal không âm.');
    }
    out.wsPrice = body.wsPrice.trim();
  }
  return out;
}

function listOptions(def, query) {
  const allowed = [
    'page',
    'pageSize',
    'sort',
    'isActive',
    ...(def.hasCatalogStatus ? ['catalogStatus'] : []),
    ...(def.search ? ['q'] : []),
    ...(def.filter || []),
  ];
  for (const key of Object.keys(query)) if (!allowed.includes(key) || typeof query[key] !== 'string') throw invalid(key, 'Bo loc khong hop le.');
  const number = (key, fallback, max) => {
    const value = query[key];
    if (value === undefined) return fallback;
    if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw invalid(key, 'Gia tri phan trang khong hop le.');
    return Number(value);
  };
  const page = number('page', 1, 1000000);
  const pageSize = number('pageSize', 20, 100);
  const sort = query.sort ?? '-createdAt';
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  const sorts = {
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    ...(def.fields.name ? { name: 'name' } : {}),
    ...(def.fields.code ? { code: 'code' } : {}),
    ...(def.fields.modelCode ? { modelCode: 'model_code' } : {}),
  };
  if (!Object.hasOwn(sorts, field)) throw invalid('sort', 'Sap xep khong ho tro.');
  if (query.isActive !== undefined && !['true', 'false'].includes(query.isActive)) throw invalid('isActive', 'Can true hoac false.');
  if (query.catalogStatus !== undefined && !CATALOG_STATUSES.includes(query.catalogStatus)) {
    throw invalid('catalogStatus', 'Bo loc catalogStatus khong hop le.');
  }
  if (query.q !== undefined && (!query.q.trim() || [...query.q].length > 200 || query.q.includes('\0'))) throw invalid('q', 'Tu khoa khong hop le.');
  for (const key of def.filter || []) if (query[key] !== undefined) checkUuid(query[key], key);
  return { page, pageSize, sortColumn: sorts[field], direction: desc ? 'DESC' : 'ASC', query };
}

const visibilityTag = (def, showPrice) => ['vehicle_variants', 'variant_colors'].includes(def.table) && showPrice ? 'wholesale' : 'standard';
const tag = (def, id, version, showPrice) => `"${id}:${version}:${visibilityTag(def, showPrice)}"`;

function parseTag(def, id, header, showPrice) {
  if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can If-Match.');
  const match = /^"([0-9a-f-]{36}):([1-9]\d*):(standard|wholesale)"$/i.exec(header);
  if (!match || match[1].toLowerCase() !== id.toLowerCase() || match[3] !== visibilityTag(def, showPrice)) {
    throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong khop.');
  }
  return match[2];
}

function dto(def, row, showPrice) {
  const result = { id: row.id, createdAt: row.created_at, updatedAt: row.updated_at };
  for (const [key, [column]] of Object.entries(def.fields)) {
    if (key === 'wsPrice' && !showPrice) continue;
    if (key === 'catalogStatus') {
      result.catalogStatus = row.catalog_status ?? (row.is_active === false ? 'discontinued' : 'active');
      continue;
    }
    result[key] = row[column];
  }
  if (def.table === 'vehicle_variants') {
    if (Object.hasOwn(row, 'model_name')) result.modelName = row.model_name ?? null;
    if (Object.hasOwn(row, 'model_family_code')) result.modelFamilyCode = row.model_family_code ?? null;
    if (Object.hasOwn(row, 'model_catalog_status')) result.modelCatalogStatus = row.model_catalog_status ?? null;
  }
  if (def.table === 'variant_colors') {
    result.approvedRetailPrice = row.approved_retail_price ?? null;
    if (Object.hasOwn(row, 'model_id')) result.modelId = row.model_id ?? null;
    if (Object.hasOwn(row, 'model_name')) result.modelName = row.model_name ?? null;
    if (Object.hasOwn(row, 'model_family_code')) result.modelFamilyCode = row.model_family_code ?? null;
    if (Object.hasOwn(row, 'model_catalog_status')) result.modelCatalogStatus = row.model_catalog_status ?? null;
    if (Object.hasOwn(row, 'variant_code')) result.variantCode = row.variant_code ?? null;
    if (Object.hasOwn(row, 'variant_name')) result.variantName = row.variant_name ?? null;
    if (Object.hasOwn(row, 'variant_catalog_status')) result.variantCatalogStatus = row.variant_catalog_status ?? null;
    if (Object.hasOwn(row, 'color_code')) result.colorCode = row.color_code ?? null;
    if (Object.hasOwn(row, 'color_name')) result.colorName = row.color_name ?? null;
    if (Object.hasOwn(row, 'color_is_active')) result.colorIsActive = row.color_is_active ?? null;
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
  function defOf(resource) {
    const def = definitions[resource];
    if (!def) throw new Error('Unknown catalog resource');
    return def;
  }
  function translate(error) {
    if (error.code === '23505') throw new ApiError(409, 'CONFLICT', 'Du lieu da ton tai.');
    if (error.code === '23503') throw invalid(null, 'Ban ghi tham chieu khong ton tai.');
    if (error.code === '23514' || error.code === '22003') throw invalid(null, 'Du lieu khong hop le.');
    throw error;
  }
  return {
    async list(resource, query, showPrice = false, { excludeProcurementOnly = false } = {}) {
      const d = defOf(resource);
      const options = listOptions(d, query);
      if (excludeProcurementOnly) options.excludeProcurementOnly = true;
      const { rows, total } = await store.list(d, options);
      return {
        data: rows.map(r => dto(d, r, showPrice)),
        meta: { page: options.page, pageSize: options.pageSize, total, totalPages: Math.ceil(total / options.pageSize) },
      };
    },
    async get(resource, id, showPrice = false, { excludeProcurementOnly = false } = {}) {
      const d = defOf(resource);
      checkUuid(id);
      const row = await store.get(d, id);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay danh muc.');
      if (excludeProcurementOnly && (row.catalog_status === 'procurement_only' || row.model_catalog_status === 'procurement_only' || row.variant_catalog_status === 'procurement_only')) {
        throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay danh muc.');
      }
      return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) };
    },
    async create(resource, body, showPrice = false) {
      const d = defOf(resource);
      const clean = checkBody(d, body, false);
      try {
        const row = await store.create(d, clean);
        return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) };
      } catch (e) {
        translate(e);
      }
    },
    async update(resource, id, body, header, showPrice = false) {
      const d = defOf(resource);
      checkUuid(id);
      const clean = checkBody(d, body, true);
      const version = parseTag(d, id, header, showPrice);
      try {
        const row = await store.update(d, id, version, clean);
        if (!row) {
          if (!await store.get(d, id)) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay danh muc.');
          throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong khop.');
        }
        return { data: dto(d, row, showPrice), etag: tag(d, row.id, row.version, showPrice) };
      } catch (e) {
        translate(e);
      }
    },
    async createProcurementConfig(actor, body, showPrice = true) {
      if (!store || typeof store.createProcurementConfig !== 'function') {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chức năng tạo cấu hình đặt xe chưa sẵn sàng.');
      }
      const clean = checkProcurementConfigBody(body);
      try {
        const created = await store.createProcurementConfig(actor?.id ?? actor, clean);
        return {
          model: dto(definitions['vehicle-models'], created.model, showPrice),
          variant: dto(definitions['vehicle-variants'], created.variant, showPrice),
          color: dto(definitions.colors, created.color, showPrice),
          variantColor: dto(definitions['variant-colors'], created.variantColor, showPrice),
        };
      } catch (e) {
        if (e instanceof ApiError) throw e;
        translate(e);
      }
    },
  };
}

module.exports = { createCatalogService, definitions, CATALOG_STATUSES };
