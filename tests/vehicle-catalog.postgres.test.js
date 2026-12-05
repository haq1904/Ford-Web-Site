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
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='variant_colors' AND column_name='image_url'")).rowCount) await client.query(fs.readFileSync(path.join(__dirname, '../supabase/migrations/20261205120000_variant_color_images.sql'), 'utf8'));
    const service = createCatalogService({ store: createCatalogStore(client) });
    const suffix = randomUUID();
    const model = await service.create('vehicle-models', {code:suffix, name:'Catalog % test', isActive:true});
    const variant = await service.create('vehicle-variants', {modelId:model.data.id, modelCode:suffix, name:'Variant', isActive:true, wsPrice:'1234567890123456.78'}, true);
    assert.equal(variant.data.wsPrice, '1234567890123456.78');
    const color = await service.create('colors', {code:suffix, name:'Color', isActive:true});
    const vc = await service.create('variant-colors', {variantId:variant.data.id, colorId:color.data.id, isActive:true});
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

    // Test variant-colors image persistence, joined DTO preservation, ETag conflict, and stored_files validation
    const vcExt = await service.update('variant-colors', vc.data.id, { imageUrl: '/images/vehicles/color-test.jpg' }, vc.etag, false);
    assert.equal(vcExt.data.imageUrl, '/images/vehicles/color-test.jpg');
    assert.equal(vcExt.data.imageFileId, null);
    assert.equal(vcExt.data.colorName, 'Color');
    assert.equal(vcExt.data.variantName, 'Variant');
    await assert.rejects(service.update('variant-colors', vc.data.id, { imageUrl: null }, vc.etag, false), { status: 412 });
    const vcCleared = await service.update('variant-colors', vc.data.id, { imageUrl: null, imageFileId: null }, vcExt.etag, false);
    assert.equal(vcCleared.data.imageUrl, null);
    assert.equal(vcCleared.data.imageFileId, null);
    await assert.rejects(service.update('variant-colors', vc.data.id, { imageFileId: randomUUID() }, vcCleared.etag, false), { status: 422 });
    await client.query('SAVEPOINT duplicate_pair');
    await assert.rejects(service.create('variant-colors', {variantId:variant.data.id, colorId:color.data.id, isActive:true}), {status:409});
    await client.query('ROLLBACK TO SAVEPOINT duplicate_pair');
    await client.query('SAVEPOINT missing_model');
    await assert.rejects(service.create('vehicle-variants', {modelId:randomUUID(), modelCode:randomUUID(), name:'Invalid', isActive:true}), {status:422});
    await client.query('ROLLBACK TO SAVEPOINT missing_model');
  } finally { await client.query('ROLLBACK'); await client.end(); }
});

test('createCatalogConfig persists active config, retail approval, second color, and promotes procurement_only', { skip: process.env.RUN_CATALOG_DB_TEST !== '1' }, async () => {
  assert.ok(process.env.CATALOG_TEST_DATABASE_URL, 'CATALOG_TEST_DATABASE_URL must point to a dedicated test database');
  const client = new Client({ connectionString: process.env.CATALOG_TEST_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  await client.query('BEGIN');
  try {
    const dbTxAdapter = {
      query: (sql, params) => client.query(sql, params),
      async transaction(fn) {
        const sp = `sp_${Math.random().toString(36).slice(2, 10)}`;
        await client.query(`SAVEPOINT ${sp}`);
        try {
          const out = await fn(client);
          await client.query(`RELEASE SAVEPOINT ${sp}`);
          return out;
        } catch (err) {
          await client.query(`ROLLBACK TO SAVEPOINT ${sp}`);
          throw err;
        }
      },
    };
    const adminRow = (await client.query("SELECT id FROM public.users WHERE username = 'admin' LIMIT 1")).rows[0]
      || (await client.query("SELECT id FROM public.users LIMIT 1")).rows[0];
    assert.ok(adminRow?.id, 'Expected at least one user in database');

    const service = createCatalogService({ store: createCatalogStore(dbTxAdapter) });
    const tag = randomUUID().slice(0, 8).toUpperCase();

    // 1. Direct active creation with wholesale + approved retail price
    const activeRes = await service.createCatalogConfig(adminRow.id, {
      modelCode: `T26M-${tag}`,
      modelName: `Ford Test ${tag}`,
      variantCode: `T26V-${tag}`,
      variantName: `Variant ${tag}`,
      colorCode: `T26C-${tag}A`,
      colorName: `Color ${tag} A`,
      catalogStatus: 'active',
      wsPrice: '1000000000.00',
      approvedRetailPrice: '1100000000.00',
    }, true);
    assert.equal(activeRes.model.catalogStatus, 'active');
    assert.equal(activeRes.variant.catalogStatus, 'active');
    assert.equal(activeRes.variantColor.catalogStatus, 'active');
    assert.equal(activeRes.variantColor.approvedRetailPrice, '1100000000.00');

    const approvalRows = await client.query(
      'SELECT approved_price, wholesale_price FROM public.vehicle_retail_price_approvals WHERE variant_color_id = $1',
      [activeRes.variantColor.id]
    );
    assert.equal(approvalRows.rowCount, 1);
    assert.equal(approvalRows.rows[0].approved_price, '1100000000.00');

    // 2. Duplicate active pair fails with 409 CONFLICT
    await assert.rejects(
      service.createCatalogConfig(adminRow.id, {
        modelCode: `T26M-${tag}`,
        modelName: `Ford Test ${tag}`,
        variantCode: `T26V-${tag}`,
        variantName: `Variant ${tag}`,
        colorCode: `T26C-${tag}A`,
        colorName: `Color ${tag} A`,
        catalogStatus: 'active',
      }, true),
      { status: 409, code: 'CONFLICT' }
    );

    // 3. Adding a second color to the same model/variant works cleanly
    const secondColor = await service.createCatalogConfig(adminRow.id, {
      modelCode: `T26M-${tag}`,
      modelName: `Ford Test ${tag}`,
      variantCode: `T26V-${tag}`,
      variantName: `Variant ${tag}`,
      colorCode: `T26C-${tag}B`,
      colorName: `Color ${tag} B`,
      catalogStatus: 'active',
    }, true);
    assert.equal(secondColor.variant.id, activeRes.variant.id);
    assert.notEqual(secondColor.color.id, activeRes.color.id);

    // 4. Promoting procurement_only -> active via createCatalogConfig
    const procRes = await service.createProcurementConfig(adminRow.id, {
      modelCode: `T26PM-${tag}`,
      modelName: `Proc Test ${tag}`,
      variantCode: `T26PV-${tag}`,
      variantName: `Proc Variant ${tag}`,
      colorCode: `T26PC-${tag}`,
      colorName: `Proc Color ${tag}`,
      wsPrice: '900000000.00',
    }, true);
    assert.equal(procRes.variantColor.catalogStatus, 'procurement_only');

    const promoted = await service.createCatalogConfig(adminRow.id, {
      modelCode: `T26PM-${tag}`,
      modelName: `Proc Test ${tag}`,
      variantCode: `T26PV-${tag}`,
      variantName: `Proc Variant ${tag}`,
      colorCode: `T26PC-${tag}`,
      colorName: `Proc Color ${tag}`,
      catalogStatus: 'active',
    }, true);
    assert.equal(promoted.model.catalogStatus, 'active');
    assert.equal(promoted.variant.catalogStatus, 'active');
    assert.equal(promoted.variantColor.catalogStatus, 'active');
  } finally {
    await client.query('ROLLBACK');
    await client.end();
  }
});
