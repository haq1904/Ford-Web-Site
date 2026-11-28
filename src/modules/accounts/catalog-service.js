const { invalid } = require('../../shared/errors');
function pagination(query) {
  const keys = Object.keys(query);
  if (keys.some(k => !['page', 'pageSize'].includes(k))) throw invalid(null, 'Tham so khong duoc ho tro.');
  function number(value, fallback, max, field) {
    if (value === undefined) return fallback;
    if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) throw invalid(field, 'Gia tri phan trang khong hop le.');
    return Number(value);
  }
  const page = number(query.page, 1, 1000000, 'page');
  const pageSize = number(query.pageSize, 20, 100, 'pageSize');
  return { page, pageSize, offset: (page - 1) * pageSize };
}
function createAccountCatalogService(store) {
  async function list(method, query) {
    const { page, pageSize, offset } = pagination(query);
    const { rows, total } = await store[method](pageSize, offset);
    return { data: rows, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } };
  }
  return { listRoles: query => list('listRoles', query), listPermissions: query => list('listPermissions', query) };
}
module.exports = { createAccountCatalogService };
