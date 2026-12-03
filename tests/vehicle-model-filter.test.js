const test = require('node:test');
const assert = require('node:assert/strict');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');

const modelId = '6fc0fbdd-f57e-43ad-b3e5-d4249022030f';
const userId = '8fc0fbdd-f57e-43ad-b3e5-d4249022030f';
const policy = Object.fromEntries(['canRead','canListAll','canCreate','canUpdate','allowTransition','allowBatchQuantity','canReadHistory','canViewStock'].map(key => [key, async () => true]));

test('vehicle model filter is validated and applies to both count and paginated rows with registration scope', async () => {
  const seen = [];
  const db = {
    async query(sql, params) {
      seen.push({ sql, params });
      return sql.includes('count(*)') ? { rows: [{ total: 21 }] } : { rows: [] };
    },
    async transaction() { throw new Error('unexpected transaction'); },
  };
  const store = createVehicleStore(db, async () => {});
  const service = createVehicleService({ store, policy: { ...policy, listScope: async () => ({ kind: 'assignedRegistration', userId }) } });
  const result = await service.list({ id: userId }, 'vehicles', { modelId, page: '2', pageSize: '20' });
  assert.deepEqual(result.meta, { page: 2, pageSize: 20, total: 21, totalPages: 2 });
  assert.equal(seen.length, 2);
  for (const query of seen) {
    assert.match(query.sql, /model_variant\.id = v\.variant_id AND model_variant\.model_id = \$1/);
    assert.match(query.sql, /JOIN public\.registration_cases rc ON rc\.order_id = va\.order_id WHERE va\.vehicle_id = v\.id AND va\.released_at IS NULL\)/);
    assert.equal(query.params[0], modelId);
  }
  assert.deepEqual(seen[1].params.slice(1), [20, 20]);
  await assert.rejects(service.list({ id: userId }, 'vehicles', { modelId: 'invalid' }), e => e.status === 422);
  await assert.rejects(service.list({ id: userId }, 'batches', { modelId }), e => e.status === 422);
});
