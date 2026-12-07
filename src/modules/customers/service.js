const { createHash } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');

const CARE_STATUS_VALUES = Object.freeze([
  'following',
  'quoting',
  'interested',
  'insufficient_finance',
  'other',
]);

const fields = {
  customerType: ['customer_type', 20],
  legalName: ['legal_name', 255],
  phone: ['phone', 30],
  email: ['email', 255],
  address: ['address', null],
  identityNumber: ['identity_number', 50],
  taxCode: ['tax_code', 50],
  representativeName: ['representative_name', 200],
  representativeTitle: ['representative_title', 150],
  careStatus: ['care_status', 32],
  careStatusNote: ['care_status_note', 300],
};

const restricted = [
  'phone',
  'email',
  'address',
  'identityNumber',
  'taxCode',
  'representativeName',
  'representativeTitle',
];

const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function requireId(value, field = 'id') {
  if (!uuid(value)) throw invalid(field, 'UUID không hợp lệ.');
}

function checkPolicy(policy) {
  if (
    !policy ||
    !['all', 'createdBy', 'assignedRegistration'].includes(policy.scope?.kind) ||
    (['createdBy', 'assignedRegistration'].includes(policy.scope.kind) && !uuid(policy.scope.userId)) ||
    !Array.isArray(policy.visibleFields) ||
    !Array.isArray(policy.writeFields)
  ) {
    throw new ApiError(403, 'FORBIDDEN', 'Chính sách quyền không hợp lệ.');
  }
  if (policy.visibleFields.some(x => !restricted.includes(x)) || policy.writeFields.some(x => !Object.hasOwn(fields, x))) {
    throw new Error('Invalid customer policy field');
  }
  return policy;
}

function bodyOf(body, required) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) {
    throw invalid(null, 'Cần đối tượng JSON không rỗng.');
  }
  const normalized = {};
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(fields, key)) throw invalid(key, 'Trường không được hỗ trợ.');
    if (value === null && !['customerType', 'legalName'].includes(key)) {
      normalized[key] = null;
      continue;
    }
    if (
      typeof value !== 'string' ||
      !value.trim() ||
      value.includes('\0') ||
      (fields[key][1] && [...value.trim()].length > fields[key][1]) ||
      Buffer.byteLength(value) > 32000
    ) {
      throw invalid(key, 'Giá trị không hợp lệ.');
    }
    const clean = key === 'careStatusNote' || key === 'careStatus' ? value.trim() : value;
    if (key === 'customerType' && !['individual', 'company'].includes(clean)) {
      throw invalid(key, 'Loại khách hàng không hợp lệ.');
    }
    if (key === 'careStatus' && !CARE_STATUS_VALUES.includes(clean)) {
      throw invalid(key, 'Trạng thái chăm sóc khách hàng không hợp lệ.');
    }
    normalized[key] = clean;
  }
  for (const key of required) {
    if (!Object.hasOwn(normalized, key)) throw invalid(key, 'Trường bắt buộc.');
  }

  if (Object.hasOwn(normalized, 'careStatus')) {
    if (normalized.careStatus === 'other') {
      if (typeof normalized.careStatusNote !== 'string' || !normalized.careStatusNote.trim()) {
        throw invalid('careStatusNote', 'Vui lòng nhập nội dung trạng thái chăm sóc khác.');
      }
      normalized.careStatusNote = normalized.careStatusNote.trim();
    } else {
      normalized.careStatusNote = null;
    }
  } else if (Object.hasOwn(normalized, 'careStatusNote')) {
    throw invalid('careStatusNote', 'Chỉ được nhập mô tả khi chọn trạng thái chăm sóc Khác.');
  }

  return normalized;
}

function representation(policy) {
  return createHash('sha256').update([...new Set(policy.visibleFields)].sort().join(',')).digest('hex').slice(0, 16);
}
function tag(row, policy) {
  return `"${row.id}:${row.version}:${representation(policy)}"`;
}
function parseTag(id, value, policy) {
  if (!value) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Cần gửi If-Match.');
  const match = /^"([0-9a-f-]{36}):([1-9]\d*):([0-9a-f]{16})"$/i.exec(value);
  if (!match || match[1].toLowerCase() !== id.toLowerCase() || match[3] !== representation(policy)) {
    throw new ApiError(412, 'VERSION_CONFLICT', 'Phiên bản không khớp.');
  }
  return match[2];
}

function dto(row, policy) {
  const result = {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    customerType: row.customer_type,
    legalName: row.legal_name,
    createdBy: row.created_by,
    careStatus: row.care_status ?? null,
    careStatusNote: row.care_status_note ?? null,
  };
  for (const key of restricted) {
    if (policy.visibleFields.includes(key)) result[key] = row[fields[key][0]];
  }
  return result;
}

function assertWritableFields(policy, bodyKeys) {
  for (const key of bodyKeys) {
    if (!policy.writeFields.includes(key)) {
      throw new ApiError(403, 'FORBIDDEN', 'Không đủ quyền sửa trường.');
    }
  }
  const touchesCare = bodyKeys.some(k => k === 'careStatus' || k === 'careStatusNote');
  if (touchesCare && policy.canWriteCareStatus === false) {
    throw new ApiError(403, 'FORBIDDEN', 'Chỉ nhân viên kinh doanh phụ trách mới được cập nhật trạng thái chăm sóc.');
  }
  return touchesCare;
}

function createCustomerService({ store }) {
  return {
    async list(policy, query) {
      checkPolicy(policy);
      const keys = ['page', 'pageSize', 'sort', 'q', 'customerType', 'careStatus'];
      for (const [key, value] of Object.entries(query)) {
        if (!keys.includes(key) || typeof value !== 'string') throw invalid(key, 'Bộ lọc không hợp lệ.');
      }
      const num = (key, defaultValue, max) => {
        const v = query[key];
        if (v === undefined) return defaultValue;
        if (!/^[1-9]\d*$/.test(v) || Number(v) > max) throw invalid(key, 'Giá trị không hợp lệ.');
        return Number(v);
      };
      const page = num('page', 1, 1000000);
      const pageSize = num('pageSize', 20, 100);
      const sort = query.sort ?? '-createdAt';
      const desc = sort.startsWith('-');
      const key = desc ? sort.slice(1) : sort;
      if (!['createdAt', 'legalName', 'customerType'].includes(key)) throw invalid('sort', 'Sắp xếp không hỗ trợ.');
      let trimmedQ;
      if (query.q !== undefined) {
        trimmedQ = query.q.trim();
        if (!trimmedQ || [...trimmedQ].length > 200 || query.q.includes('\0')) {
          throw invalid('q', 'Từ khóa không hợp lệ.');
        }
      }
      if (query.customerType !== undefined && !['individual', 'company'].includes(query.customerType)) {
        throw invalid('customerType', 'Loại khách hàng không hợp lệ.');
      }
      if (query.careStatus !== undefined && ![...CARE_STATUS_VALUES, 'unset'].includes(query.careStatus)) {
        throw invalid('careStatus', 'Bộ lọc trạng thái chăm sóc không hợp lệ.');
      }
      const { rows, total, summary } = await store.list(policy.scope, {
        page,
        pageSize,
        sort: key,
        desc,
        q: trimmedQ,
        customerType: query.customerType,
        careStatus: query.careStatus,
        visibleFields: policy.visibleFields,
      });
      return {
        data: rows.map(row => dto(row, policy)),
        meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) },
        ...(summary ? { summary } : {}),
      };
    },
    async get(policy, id) {
      checkPolicy(policy);
      requireId(id);
      const row = await store.get(policy.scope, id);
      if (!row) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy khách hàng.');
      return { data: dto(row, policy), etag: tag(row, policy) };
    },
    async create(policy, actor, body) {
      checkPolicy(policy);
      requireId(actor, 'actor');
      if (policy.scope.kind === 'createdBy' && policy.scope.userId.toLowerCase() !== actor.toLowerCase()) {
        throw new ApiError(403, 'FORBIDDEN', 'Phạm vi không hợp lệ.');
      }
      const normalized = bodyOf(body, ['customerType', 'legalName']);
      assertWritableFields(policy, Object.keys(normalized));
      const row = await store.create(actor, normalized);
      return { data: dto(row, policy), etag: tag(row, policy) };
    },
    async update(policy, id, body, header) {
      checkPolicy(policy);
      requireId(id);
      const normalized = bodyOf(body, []);
      const touchesCare = assertWritableFields(policy, Object.keys(normalized));
      if (touchesCare && policy.careStatusOwnerId) {
        const existing = await store.get(policy.scope, id);
        if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy khách hàng.');
        if (String(existing.created_by).toLowerCase() !== String(policy.careStatusOwnerId).toLowerCase()) {
          throw new ApiError(403, 'FORBIDDEN', 'Chỉ nhân viên kinh doanh phụ trách khách hàng này mới được sửa trạng thái chăm sóc.');
        }
      }
      const version = parseTag(id, header, policy);
      const row = await store.update(policy.scope, id, version, normalized);
      if (!row) {
        if (!await store.get(policy.scope, id)) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy khách hàng.');
        throw new ApiError(412, 'VERSION_CONFLICT', 'Dữ liệu đã thay đổi.');
      }
      return { data: dto(row, policy), etag: tag(row, policy) };
    },
    async duplicate(policy, query) {
      checkPolicy(policy);
      const allowed = ['phone', 'identityNumber', 'taxCode'];
      for (const key of Object.keys(query)) if (!allowed.includes(key)) throw invalid(key, 'Trường không được hỗ trợ.');
      if (!Object.keys(query).length) throw invalid(null, 'Cần ít nhất một tiêu chí.');
      bodyOf(query, []);
      const row = await store.duplicates(policy.scope, query);
      const matchTypes = allowed.filter(key => row[key] === true);
      return {
        hasPossibleDuplicate: matchTypes.length > 0,
        matchTypes,
        canOpenCustomer: Boolean(row.visible_id),
        ...(row.visible_id ? { customerId: row.visible_id } : {}),
      };
    },
  };
}

module.exports = { createCustomerService, CARE_STATUS_VALUES };
