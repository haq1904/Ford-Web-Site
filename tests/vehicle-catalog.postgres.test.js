// Opt in only with a dedicated test database already migrated through catalog migration.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const fs = require('node:fs');
const path = require('node:path');
const { createCatalogStore } = require('../src/modules/vehicle-catalog/store');
const { createCatalogService } = require('../src/modules/vehicle-catalog/service');

test('catalog PostgreSQL constraints, filtering and atomic revision', { skip: process.env.RUN_CATALOG_DB_TEST !== '1' }, async () => {
  assert.ok(process.env.CATALOG_TEST_DATABASE_URL, 'CATALOG_TEST_DATABASE_URL must point to a dedicated test database');
  const client = new Client({ connectionString: process.env.CATALOG_TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect(); await client.query('BEGIN');
  try {
    // Proposed migration is tested inside the same transaction as fixtures.
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='vehicle_models' AND column_name='version'")).rowCount) await client.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261128020000_vehicle_catalog.sql'), 'utf8'));
    const service = createCatalogService({ store: createCatalogStore(client) });
    const suffix = randomUUID();
    const model = await service.create('vehicle-models', {code:suffix, name:'Catalog % test', isActive:true});
    const variant = await service.create('vehicle-variants', {modelId:model.data.id, modelCode:suffix, name:'Variant', isActive:true, wsPrice:'1234567890123456.78'}, true);
    assert.equal(variant.data.wsPrice, '1234567890123456.78');
    const color = await service.create('colors', {code:suffix, name:'Color', isActive:true});
    await service.create('variant-colors', {variantId:variant.data.id, colorId:color.data.id, isActive:true});
    const list = await service.list('vehicle-models', {q:'Catalog % test'});
    assert.ok(list.data.some(row => row.id === model.data.id));
    const variantsByModel = await service.list('vehicle-variants', {q:'Catalog test', isActive:'true', pageSize:'30'}, false);
    assert.ok(variantsByModel.data.some(row => row.id === variant.data.id), 'search must find a variant by its parent model name');
    assert.equal(variantsByModel.data.find(row => row.id === variant.data.id).wsPrice, undefined);
    const noMatch = await service.list('vehicle-variants', {q:'nonexistent-vehicle-938645218', isActive:'true'}, false);
    assert.equal(noMatch.data.length, 0);
    const updated = await service.update('vehicle-models', model.data.id, {isActive:false}, model.etag);
    assert.notEqual(model.etag, updated.etag);
    await assert.rejects(service.update('vehicle-models', model.data.id, {isActive:true}, model.etag), { status:412 });
    await client.query('SAVEPOINT duplicate_pair');
    await assert.rejects(service.create('variant-colors', {variantId:variant.data.id, colorId:color.data.id, isActive:true}), {status:409});
    await client.query('ROLLBACK TO SAVEPOINT duplicate_pair');
    await client.query('SAVEPOINT missing_model');
    await assert.rejects(service.create('vehicle-variants', {modelId:randomUUID(), modelCode:randomUUID(), name:'Invalid', isActive:true}), {status:422});
    await client.query('ROLLBACK TO SAVEPOINT missing_model');
  } finally { await client.query('ROLLBACK'); await client.end(); }
});
