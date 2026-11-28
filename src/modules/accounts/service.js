const { ApiError, invalid } = require('../../shared/errors');
const { hashPassword } = require('../auth/password');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Khong tim thay tai khoan.');
function id(value, field = 'id') { if (typeof value !== 'string' || !uuid.test(value)) throw invalid(field, 'UUID khong hop le.'); return value; }
function object(value, allowed, required = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid(null, 'Can mot doi tuong JSON.');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.');
  for (const key of required) if (!Object.hasOwn(value, key)) throw invalid(key, 'Truong bat buoc.');
}
function str(v, field, max, nullable = false, min = 1) {
  if (nullable && v === null) return null;
  if (typeof v !== 'string' || v.length < min || v.length > max || (field.toLowerCase().includes('password') && Buffer.byteLength(v) > 1024) || (!nullable && !v.trim())) throw invalid(field, 'Chuoi khong hop le.');
  return v;
}
function fields(body, create) {
  const out = {};
  for (const key of ['fullName', 'phone', 'email']) if (Object.hasOwn(body, key)) out[key] = str(body[key], key, { fullName: 200, phone: 30, email: 255 }[key], key !== 'fullName');
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw invalid('email', 'Email khong hop le.');
  if (Object.hasOwn(body, 'isActive')) { if (typeof body.isActive !== 'boolean') throw invalid('isActive', 'Can gia tri boolean.'); out.isActive = body.isActive; }
  if (Object.hasOwn(body, 'roleIds')) {
    if (!Array.isArray(body.roleIds) || body.roleIds.length > 100) throw invalid('roleIds', 'Can danh sach UUID, toi da 100.');
    out.roleIds = body.roleIds.map(x => id(x, 'roleIds').toLowerCase());
    if (new Set(out.roleIds).size !== out.roleIds.length) throw invalid('roleIds', 'Vai tro bi trung.');
  }
  if (create) { out.username = str(body.username, 'username', 100); out.passwordHash = null; }
  return out;
}
function page(query) {
  object(query, ['q', 'isActive', 'role', 'page', 'pageSize', 'sort']);
  const parse = (v, fallback, max, field) => {
    if (v === undefined) return fallback;
    if (typeof v !== 'string' || !/^[1-9]\d*$/.test(v) || !Number.isSafeInteger(+v) || +v > max) throw invalid(field, 'Phan trang khong hop le.');
    return +v;
  };
  const page = parse(query.page, 1, 1000000, 'page'); const pageSize = parse(query.pageSize, 20, 100, 'pageSize');
  if (query.isActive !== undefined && !['true', 'false'].includes(query.isActive)) throw invalid('isActive', 'Can true hoac false.');
  if (query.q !== undefined) str(query.q, 'q', 100);
  if (query.role !== undefined) str(query.role, 'role', 50);
  if (query.sort !== undefined && !['createdAt', '-createdAt', 'username', '-username', 'fullName', '-fullName'].includes(query.sort)) throw invalid('sort', 'Sap xep khong duoc ho tro.');
  return { page, pageSize, offset: (page - 1) * pageSize, query: query.q, isActive: query.isActive === undefined ? undefined : query.isActive === 'true', role: query.role, sort: query.sort || '-createdAt' };
}
function version(tag) {
  if (!tag) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can If-Match.');
  if (typeof tag !== 'string' || !/^"[0-9]+"$/.test(tag)) throw invalid('If-Match', 'ETag khong hop le.');
  return tag.slice(1, -1);
}
function createAccountService({ store, passwordHasher = hashPassword }) {
  const checked = async promise => { const result = await promise; if (!result) throw notFound(); return result; };
  return {
    async list(query) { const p = page(query); const { rows, total } = await store.listUsers(p); return { data: rows, meta: { page: p.page, pageSize: p.pageSize, total, totalPages: Math.ceil(total / p.pageSize) } }; },
    async get(userId) { return checked(store.getUser(id(userId))); },
    async create(body, actor) {
      object(body, ['username', 'password', 'fullName', 'phone', 'email', 'roleIds'], ['username', 'password', 'fullName', 'roleIds']);
      const data = fields(body, true); str(body.password, 'password', 1024, false, 12); id(actor, 'actor');
      data.passwordHash = await passwordHasher(body.password); return store.createUser(data, actor);
    },
    async update(userId, body, actor, tag) {
      id(userId); id(actor, 'actor'); object(body, ['fullName', 'phone', 'email', 'isActive', 'roleIds']);
      if (!Object.keys(body).length) throw invalid(null, 'Can it nhat mot truong.');
      const data = fields(body, false); return checked(store.updateUser(userId, data, actor, version(tag)));
    },
    async reset(userId, body, tag) {
      id(userId); object(body, ['newPassword'], ['newPassword']); str(body.newPassword, 'newPassword', 1024, false, 12);
      const expected = version(tag); const hash = await passwordHasher(body.newPassword);
      await checked(store.resetPassword(userId, hash, expected)); return { reset: true };
    },
  };
}
module.exports = { createAccountService };


