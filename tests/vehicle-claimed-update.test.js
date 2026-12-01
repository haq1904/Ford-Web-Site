const test = require('node:test');
const assert = require('node:assert/strict');
const { createVehicleStore } = require('../src/modules/vehicles/store');

test('vehicle edits cannot change claim-sensitive fields while a hold or proposal is open', async () => {
  for (const field of ['internalCode', 'variantId', 'colorId', 'sourceStatus', 'availabilityStatus']) {
    const queries = [];
    const db = {
      async query(sql) {
        queries.push(sql);
        if (sql.includes('FOR UPDATE')) return { rows: [{ id: 'v', version: '1' }] };
        if (sql.includes('vehicle_allocations')) return { rowCount: 0 };
        if (sql.includes('vehicle_holds')) return { rowCount: 1 };
        throw new Error('Unexpected write');
      },
      async transaction(fn) { return fn(this); },
    };
    const store = createVehicleStore(db, async () => { throw new Error('Unexpected audit'); });
    await assert.rejects(store.update('vehicles', 'v', '1', { [field]: 'x' }, { id: 'a' }, async () => {}), error => error.code === 'VEHICLE_CLAIMED');
    assert.match(queries[0], /FOR UPDATE/);
    assert.match(queries[2], /vehicle_holds[\s\S]*vehicle_proposals/);
  }
});
