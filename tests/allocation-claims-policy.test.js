const test = require('node:test');
const assert = require('node:assert/strict');
const { createPolicies } = require('../src/api/policies');

test('legacy allocation checks open holds and proposals after allocations', async () => {
  const policy = createPolicies({ db: {}, authStore: {} }).allocations;
  const queries = [];
  const client = { query: async (sql, args) => {
    queries.push({ sql, args });
    return { rowCount: queries.length === 2 ? 1 : 0 };
  } };
  await assert.rejects(policy.assertVehicleAvailable(client, { vehicle: { id: 'vehicle', availability_status: 'available' } }),
    error => error.status === 409 && error.code === 'VEHICLE_CLAIMED');
  assert.match(queries[1].sql, /vehicle_holds[\s\S]*ended_at IS NULL[\s\S]*vehicle_proposals[\s\S]*exception_pending/);
  assert.deepEqual(queries[1].args, ['vehicle']);
});

test('legacy allocation permits a vehicle only when both checks are clear', async () => {
  const policy = createPolicies({ db: {}, authStore: {} }).allocations;
  const client = { query: async () => ({ rowCount: 0 }) };
  assert.equal(await policy.assertVehicleAvailable(client, { vehicle: { id: 'vehicle', availability_status: 'available' } }), true);
});
