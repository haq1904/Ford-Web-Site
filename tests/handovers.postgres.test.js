// Run only with a dedicated database already migrated through initial entities; rolls back fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createHandoverStore } = require('../src/modules/handovers/store');

async function withSavepoint(client, name, fn) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    const result = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

test(
  'PostgreSQL handovers creation, unique order constraint, revision triggers, checklist, and FOR UPDATE locking',
  { skip: process.env.RUN_HANDOVERS_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.HANDOVERS_TEST_DATABASE_URL, 'HANDOVERS_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.HANDOVERS_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    await client.query('BEGIN');

    try {
      const hasVersion = await client.query(
        `SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name = 'handovers'
           AND column_name = 'version'`
      );
      if (hasVersion.rowCount === 0) {
        await client.query(
          fs.readFileSync(
            path.join(__dirname, '../supabase/migrations/20261128060000_handover_revision.sql'),
            'utf8'
          )
        );
      }

      const suffix = randomUUID().slice(0, 8);
      const userId = randomUUID();
      const otherUserId = randomUUID();
      const modelId = randomUUID();
      const variantId = randomUUID();
      const colorId = randomUUID();
      const customerId = randomUUID();
      const orderId = randomUUID();

      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true), ($5,$6,$7,$8,true)',
        [userId, `handover_sale_${suffix}`, 'hash', 'Sale Handover', otherUserId, `handover_other_${suffix}`, 'hash', 'Other Sale']
      );
      await client.query(
        'INSERT INTO public.vehicle_models (id, code, name, is_active) VALUES ($1,$2,$3,true)',
        [modelId, `MOD_${suffix}`, 'Everest']
      );
      await client.query(
        'INSERT INTO public.vehicle_variants (id, model_id, model_code, name, is_active) VALUES ($1,$2,$3,$4,true)',
        [variantId, modelId, `VAR_${suffix}`, 'Everest Titanium']
      );
      await client.query(
        'INSERT INTO public.colors (id, code, name, is_active) VALUES ($1,$2,$3,true)',
        [colorId, `WHT_${suffix}`, 'White']
      );
      await client.query(
        'INSERT INTO public.variant_colors (variant_id, color_id, is_active) VALUES ($1,$2,true)',
        [variantId, colorId]
      );
      await client.query(
        "INSERT INTO public.customers (id, customer_type, legal_name, created_by) VALUES ($1,'individual',$2,$3)",
        [customerId, `Customer ${suffix}`, userId]
      );
      await client.query(
        "INSERT INTO public.sales_orders (id, order_code, customer_id, sale_id, purchase_type, variant_id, color_id, sale_price, status) VALUES ($1,$2,$3,$4,'cash',$5,$6,1200000000.00,'allocated')",
        [orderId, `ORD_HND_${suffix}`, customerId, userId, variantId, colorId]
      );

      const db = {
        query: (...args) => client.query(...args),
        transaction: (fn) => withSavepoint(client, 'handover_tx', () => fn(client)),
      };
      const store = createHandoverStore(db);
      const saleScope = { kind: 'sale', userId };
      const otherScope = { kind: 'sale', userId: otherUserId };

      // FOR UPDATE locking on order & scope isolation
      const lockedOrder = await store.order(client, saleScope, orderId, true);
      assert.equal(lockedOrder.id, orderId);
      assert.equal(await store.order(client, otherScope, orderId, true), undefined);

      // Insert handover
      const created = await store.create(client, lockedOrder, userId, { note: 'Initial handover' });
      assert.equal(created.order_id, orderId);
      assert.equal(created.sale_id, userId);
      assert.equal(created.status, 'not_prepared');
      assert.equal(created.note, 'Initial handover');
      assert.equal(String(created.version), '1');

      // Unique handovers_order_id_key conflict on duplicate order handover
      await assert.rejects(
        withSavepoint(client, 'dup_handover', () =>
          store.create(client, lockedOrder, userId, { note: 'Duplicate' })
        ),
        (err) => err.code === '23505' && err.constraint === 'handovers_order_id_key'
      );

      // FOR UPDATE locking on handover
      const lockedHandover = await store.handover(client, saleScope, created.id, true);
      assert.equal(lockedHandover.id, created.id);
      assert.equal((await store.byOrder(client, saleScope, orderId)).id, created.id);
      assert.equal(await store.handover(client, otherScope, created.id, true), undefined);

      // updateNote increments version via handover_revision trigger; stale version returns undefined
      const updated = await store.updateNote(client, created.id, String(created.version), 'Updated note');
      assert.ok(updated);
      assert.equal(updated.note, 'Updated note');
      assert.equal(String(updated.version), '2');

      const staleHandover = await store.updateNote(client, created.id, String(created.version), 'Stale note');
      assert.equal(staleHandover, undefined);

      // Checklist & updateItem with handover_checklist_revision trigger and FOR UPDATE OF i locking
      const item1 = (
        await client.query(
          "INSERT INTO public.handover_checklist_items (handover_id, item_code, description, result, note) VALUES ($1,'KEY_2','Two smart keys',NULL,NULL) RETURNING *",
          [created.id]
        )
      ).rows[0];
      const item2 = (
        await client.query(
          "INSERT INTO public.handover_checklist_items (handover_id, item_code, description, result, note) VALUES ($1,'DOC_BOOK','Service booklet',NULL,NULL) RETURNING *",
          [created.id]
        )
      ).rows[0];

      const lockedChecklist = await store.checklist(client, saleScope, created.id, true);
      assert.equal(lockedChecklist.length, 2);
      assert.deepEqual(
        lockedChecklist.map((r) => r.id),
        [item1.id, item2.id].sort()
      );
      assert.deepEqual(await store.checklist(client, otherScope, created.id, true), []);

      const lockedItem = await store.item(client, saleScope, item1.id, true);
      assert.equal(lockedItem.id, item1.id);
      assert.equal(String(lockedItem.version), '1');

      const updatedItem = await store.updateItem(client, item1.id, String(lockedItem.version), userId, {
        result: 'passed',
        note: 'Verified 2 keys',
      });
      assert.ok(updatedItem);
      assert.equal(updatedItem.result, 'passed');
      assert.equal(updatedItem.confirmed_by, userId);
      assert.equal(updatedItem.note, 'Verified 2 keys');
      assert.equal(String(updatedItem.version), '2');

      const staleItem = await store.updateItem(client, item1.id, String(lockedItem.version), userId, {
        result: 'failed',
      });
      assert.equal(staleItem, undefined);
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
