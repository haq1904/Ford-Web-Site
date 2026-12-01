const test = require('node:test');
const assert = require('node:assert/strict');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');

const id = '6fc0fbdd-f57e-43ad-b3e5-d4249022030f';
const actor = { id };
const policy = Object.fromEntries(['canRead','canListAll','canCreate','canUpdate','allowTransition','allowBatchQuantity','canReadHistory','canViewStock'].map(key => [key, async () => true]));

test('vehicle internal code is returned and exact-match filter is passed through', async () => {
  let filter;
  const store = { get: async () => ({ id, internal_code: ' Code-1 ', version: 1 }), list: async (_resource, params) => { filter = params; return { rows: [{ id, internal_code: ' Code-1 ' }], total: 1 }; } };
  const service = createVehicleService({ store, policy });
  assert.equal((await service.get(actor, 'vehicles', id)).data.internalCode, ' Code-1 ');
  assert.equal((await service.list(actor, 'vehicles', { internalCode: ' Code-1 ' })).data[0].internalCode, ' Code-1 ');
  assert.equal(filter.internalCode, ' Code-1 ');
  await assert.rejects(service.list(actor, 'vehicles', { internalCode: '  ' }), e => e.status === 422);
});

test('internal code filter is parameterized and duplicate index has a specific conflict', async () => {
  const seen = [];
  const db = { async query(sql, params) { seen.push({ sql, params }); return sql.includes('count(*)') ? { rows: [{ total: 0 }] } : { rows: [] }; }, async transaction() { throw Object.assign(new Error('duplicate'), { code: '23505', constraint: 'vehicles_internal_code_unique' }); } };
  const store = createVehicleStore(db, async () => {});
  await store.list('vehicles', { internalCode: "a' OR true--", sort: 'createdAt', pageSize: 20, offset: 0 });
  assert.match(seen[0].sql, /v\.internal_code=\$1/);
  assert.equal(seen[0].params[0], "a' OR true--");
  await assert.rejects(store.create('vehicles', { internalCode: 'duplicate' }, actor), e => e.status === 409 && e.code === 'DUPLICATE_INTERNAL_CODE');
});
