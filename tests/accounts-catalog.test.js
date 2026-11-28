const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccountCatalogService } = require('../src/modules/accounts/catalog-service');
test('catalog applies bounded pagination and exposes metadata', async () => {
  const service = createAccountCatalogService({ listRoles: async (limit, offset) => {
    assert.equal(limit, 10); assert.equal(offset, 20);
    return { rows: [{ id: '1', code: 'r', name: 'Role', description: null }], total: 21 };
  } });
  const result = await service.listRoles({ page: '3', pageSize: '10' });
  assert.deepEqual(result.meta, { page: 3, pageSize: 10, total: 21, totalPages: 3 });
});
test('catalog rejects malformed and oversized pagination', async () => {
  const service = createAccountCatalogService({});
  for (const query of [{ page: '0' }, { pageSize: '101' }, { page: ['1'] }, { sort: 'id' }])
    await assert.rejects(() => service.listPermissions(query), { status: 422 });
});
