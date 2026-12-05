// Run only with a dedicated database already migrated through initial entities; rolls back fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createFordOrderStore } = require('../src/modules/ford-orders/store');
const { createFordOrderService, XLSX_CONTENT_TYPE } = require('../src/modules/ford-orders/service');

test(
  'PostgreSQL ford-orders creation, snapshots, revision trigger, and export gate',
  { skip: process.env.RUN_FORD_ORDERS_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.FORD_ORDERS_TEST_DATABASE_URL, 'FORD_ORDERS_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.FORD_ORDERS_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    await client.query('BEGIN');

    try {
      const hasVersion = await client.query(
        "SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'ford_order_requests' AND column_name = 'version'"
      );
      if (!hasVersion.rowCount) {
        await client.query(
          fs.readFileSync(
            path.join(__dirname, '../supabase/migrations/20261128061000_ford_orders_revision.sql'),
            'utf8'
          )
        );
      }

      const userId = randomUUID();
      const modelId = randomUUID();
      const variantId = randomUUID();
      const colorId = randomUUID();
      const inactiveColorId = randomUUID();
      const suffix = randomUUID().slice(0, 8);

      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true)',
        [userId, `ford_test_${suffix}`, 'hash', 'Ford Test User']
      );
      await client.query(
        'INSERT INTO public.vehicle_models (id, code, name, is_active) VALUES ($1,$2,$3,true)',
        [modelId, `MOD_${suffix}`, 'Ranger']
      );
      await client.query(
        'INSERT INTO public.vehicle_variants (id, model_id, model_code, name, description, ws_price, is_active) VALUES ($1,$2,$3,$4,$5,$6,true)',
        [variantId, modelId, `VAR_${suffix}`, 'Ranger Wildtrak', 'Wildtrak 4x4 AT', '900000000.00']
      );
      await client.query(
        'INSERT INTO public.colors (id, code, name, is_active) VALUES ($1,$2,$3,true), ($4,$5,$6,false)',
        [colorId, `BLK_${suffix}`, 'Black', inactiveColorId, `OLD_${suffix}`, 'Old Color']
      );
      await client.query(
        'INSERT INTO public.variant_colors (variant_id, color_id, is_active) VALUES ($1,$2,true), ($1,$3,true)',
        [variantId, colorId, inactiveColorId]
      );

      const db = {
        query: (...args) => client.query(...args),
        transaction: fn => fn(client),
      };
      const store = createFordOrderStore(db);
      const audits = [];
      const policy = {
        canList: async () => true,
        canRead: async () => true,
        canCreate: async () => true,
        canUpdate: async () => true,
        canExport: async () => true,
        canViewBankDetails: async () => true,
        canViewWsPrice: async () => true,
        allowEditAfterExport: async () => false,
      };
      const service = createFordOrderService({
        db,
        store,
        policy,
        executeIdempotent: async ({ run }) => run(client),
        recordAudit: async (_tx, entry) => audits.push(entry),
        exportWorkbook: async () => Buffer.from('PG-XLSX'),
      });

      const actor = { id: userId };
      await assert.rejects(
        service.create(actor, randomUUID(), {
          requestDate: '2026-11-28',
          items: [{ variantId, colorId: inactiveColorId, quantity: 1, wsPrice: '900000000.00' }],
        }),
        { status: 422, code: 'VALIDATION_ERROR' }
      );

      const created = await service.create(actor, randomUUID(), {
        requestDate: '2026-11-28',
        shipTo: 'Phu My Ford',
        bankDetails: 'VCB 001',
        items: [{ variantId, colorId, quantity: 2, wsPrice: '900000000.50' }],
      });
      assert.equal(created.data.status, 'draft');
      assert.equal(created.data.total, '1800000001.00');
      assert.equal(created.data.items[0].modelCodeSnapshot, `VAR_${suffix}`);
      assert.equal(created.data.items[0].modelDescriptionSnapshot, 'Wildtrak 4x4 AT');
      assert.equal(created.data.items[0].colorCodeSnapshot, `BLK_${suffix}`);

      const updated = await service.update(actor, created.data.id, created.etag, {
        note: 'Updated in PG',
      });
      assert.equal(updated.data.note, 'Updated in PG');
      assert.notEqual(updated.etag, created.etag);

      await assert.rejects(
        service.update(actor, created.data.id, created.etag, { note: 'Stale' }),
        { status: 412, code: 'VERSION_CONFLICT' }
      );

      await assert.rejects(
        service.exportXlsx(actor, randomUUID(), created.data.id, updated.etag),
        { status: 409, code: 'INVALID_TRANSITION' }
      );

      await client.query("UPDATE public.ford_order_requests SET status = 'approved' WHERE id = $1", [created.data.id]);
      const approved = await service.get(actor, created.data.id);
      const exported = await service.exportXlsx(actor, randomUUID(), created.data.id, approved.etag);
      assert.equal(exported.contentType, XLSX_CONTENT_TYPE);
      assert.equal(exported.buffer.toString(), 'PG-XLSX');
      assert.equal(audits.at(-1).action, 'ford_orders.export');

      const afterExport = await service.get(actor, created.data.id);
      assert.ok(afterExport.data.exportedAt);

      await assert.rejects(
        service.update(actor, created.data.id, afterExport.etag, { note: 'Blocked after export' }),
        { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
      );
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
