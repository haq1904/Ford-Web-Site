'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPolicies } = require('../src/api/policies');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');

const actor = { id: '11111111-1111-4111-8111-111111111111' };
const vehicleId = '22222222-2222-4222-8222-222222222222';
const roles = (...roleNames) => ({ getRolesAndPermissions: async () => ({ roles: roleNames, permissions: [] }) });

test('sale stock scope is restricted while elevated and combined roles retain their scopes', async () => {
  const make = (...r) => createPolicies({ db: {}, authStore: roles(...r) }).vehicles;
  assert.deepEqual(await make('sale').listScope(actor, 'vehicles'), { kind: 'saleAvailable' });
  assert.deepEqual(await make('sale', 'admin').listScope(actor, 'vehicles'), { kind: 'all' });
  assert.deepEqual(await make('sale', 'manager').listScope(actor, 'vehicles'), { kind: 'all' });
  assert.deepEqual(await make('sale', 'registration').listScope(actor, 'vehicles'), { kind: 'saleAvailableOrAssignedRegistration', userId: actor.id });
  await assert.rejects(make('sale').listScope(actor, 'batches'), { status: 403 });
  assert.equal(await make('sale').canViewStock(actor, {}), true);
});

test('sale availability filters count and rows before pagination, and honors the requested model', async () => {
  const queries = [];
  const db = {
    async query(sql, params) { queries.push({ sql, params }); return sql.includes('count(*)') ? { rows: [{ total: 0 }] } : { rows: [] }; },
    async transaction() { throw Error('unexpected transaction'); },
  };
  const policy = createPolicies({ db, authStore: roles('sale') }).vehicles;
  const service = createVehicleService({ store: createVehicleStore(db, async () => {}), policy });
  const modelId = '33333333-3333-4333-8333-333333333333';
  await service.list(actor, 'vehicles', { modelId, page: '1', pageSize: '20' });
  assert.equal(queries.length, 2);
  for (const { sql, params } of queries) {
    assert.match(sql, /model_variant\.model_id = \$1/);
    assert.match(sql, /v\.source_status = \$2/);
    assert.match(sql, /v\.availability_status = 'available'/);
    assert.match(sql, /vc\.catalog_status IN \('active', 'discontinued'\)/);
    assert.match(sql, /c\.is_active/);
    assert.match(sql, /NOT EXISTS \(SELECT 1 FROM public\.vehicle_holds/);
    assert.match(sql, /NOT EXISTS \(SELECT 1 FROM public\.vehicle_allocations/);
    assert.match(sql, /NOT EXISTS \(SELECT 1 FROM public\.vehicle_proposals/);
    assert.deepEqual(params.slice(0, 2), [modelId, 'Sẵn']);
  }
});

test('sale detail access checks availability, own active holds and historical allocated orders', async () => {
  const calls = [];
  let allowed = false;
  const db = { async query(sql, params) { calls.push({ sql, params }); return { rowCount: allowed ? 1 : 0, rows: [] }; } };
  const policy = createPolicies({ db, authStore: roles('sale') }).vehicles;
  assert.equal(await policy.canRead(actor, 'vehicles', { id: vehicleId }), false);
  allowed = true;
  assert.equal(await policy.canRead(actor, 'vehicles', { id: vehicleId }), true);
  const { sql, params } = calls[0];
  assert.deepEqual(params, [vehicleId, actor.id, 'Sẵn']);
  assert.match(sql, /h\.sale_id = \$2/);
  assert.match(sql, /h\.expires_at > clock_timestamp\(\)/);
  assert.match(sql, /o\.sale_id = \$2/);
  assert.match(sql, /a\.vehicle_id = v\.id AND o\.sale_id = \$2/);
  assert.doesNotMatch(sql, /a\.released_at IS NULL AND o\.sale_id/);
  assert.match(sql, /v\.source_status = \$3/);
});
