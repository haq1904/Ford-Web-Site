'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createVehicleStore } = require('../src/modules/vehicles/store');
const { saleAvailableSql } = require('../src/modules/vehicles/stock-rules');
const { createCustomerStore } = require('../src/modules/customers/store');
const { createCustomerService } = require('../src/modules/customers/service');
const { createCatalogStore } = require('../src/modules/vehicle-catalog/store');
const { createCatalogService } = require('../src/modules/vehicle-catalog/service');
const { createRetailPricingService } = require('../src/modules/vehicle-catalog/retail-pricing');
const { createFordOrderStore } = require('../src/modules/ford-orders/store');
const { createFordOrderService } = require('../src/modules/ford-orders/service');
const { createDealerOrderStore } = require('../src/modules/vehicles/dealer-order-store');
const { createDealerOrderService } = require('../src/modules/vehicles/dealer-order-service');
const { createOrderStore } = require('../src/modules/orders/store');
const { createOrderService } = require('../src/modules/orders/service');
const { createProposalStore } = require('../src/modules/vehicle-proposals/store');
const { createProposalService } = require('../src/modules/vehicle-proposals/service');
const { buildXlsxFromRows, TEMPLATE_HEADERS } = require('../src/modules/vehicles/import-xlsx');

test(
  'PostgreSQL rollback verification for Workstreams A, B, C, D',
  { skip: process.env.RUN_WORKSTREAMS_PG_TEST !== '1' },
  async () => {
    assert.ok(process.env.DATABASE_URL, 'DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: 8000,
    });
    const suffix = randomUUID().slice(0, 8);
    const saleUserId = randomUUID();
    const adminUserId = randomUUID();
    const colorId = randomUUID();

    await client.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true), ($5,$6,$3,$7,true)',
        [saleUserId, `pg_sale_${suffix}`, 'unused-hash', 'PG Sale', adminUserId, `pg_admin_${suffix}`, 'PG Admin']
      );
      await client.query(
        'INSERT INTO public.colors (id, code, name, is_active) VALUES ($1,$2,$3,true)',
        [colorId, `PGC_${suffix}`, `PG White ${suffix}`]
      );

      const db = {
        query: (...args) => client.query(...args),
        transaction: async fn => fn(client),
      };
      const audit = async () => {};
      const executeIdempotent = async ({ run }) => run(client);

      const vehicleStore = createVehicleStore(db, audit);
      const customerStore = createCustomerStore(db);
      const customerService = createCustomerService({ store: customerStore });
      const catalogStore = createCatalogStore(db, audit);
      const catalogService = createCatalogService({ store: catalogStore });
      const retailPricing = createRetailPricingService({ db, recordAudit: audit });

      const fordOrderService = createFordOrderService({
        db,
        store: createFordOrderStore(db),
        policy: {
          canList: async () => true,
          canRead: async () => true,
          canCreate: async () => true,
          canUpdate: async () => true,
          canExport: async () => true,
          canViewBankDetails: async () => true,
          canViewWsPrice: async () => true,
          allowEditAfterExport: async () => false,
        },
        executeIdempotent,
        recordAudit: audit,
        exportWorkbook: async () => Buffer.from('PG'),
      });

      const proposalService = createProposalService({
        db,
        store: createProposalStore(db),
        authorize: async () => true,
        executeIdempotent,
        recordEvents: async () => {},
      });

      const dealerOrderService = createDealerOrderService({
        db,
        store: createDealerOrderStore(db),
        executeIdempotent,
        recordAudit: audit,
        onVehicleCreated: async () => {},
        onInventoryChanged: async () => {},
      });

      const orderStore = createOrderStore(db);
      const orderService = createOrderService({
        store: orderStore,
        db,
        assertDependencies: async (tx, opts) => {
          const allowed = opts.allowDiscontinued ? "('active', 'discontinued')" : "('active')";
          const vc = await tx.query(
            `SELECT 1 FROM public.variant_colors vc
             JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
             JOIN public.vehicle_models vm ON vm.id = vv.model_id
             JOIN public.colors c ON c.id = vc.color_id
             WHERE vc.variant_id = $1 AND vc.color_id = $2
               AND vc.is_active = true AND vv.is_active = true AND vm.is_active = true AND c.is_active = true
               AND vv.catalog_status IN ${allowed}
               AND vm.catalog_status IN ${allowed}
             LIMIT 1`,
            [opts.variantId, opts.colorId]
          );
          if (!vc.rowCount) {
            const err = new Error('Catalog config blocked');
            err.status = 409;
            err.code = 'CATALOG_DISCONTINUED';
            throw err;
          }
        },
        assertOrderChange: async () => {},
        executeIdempotent,
        calculateAdjustments: async () => ({}),
        attachHold: async () => {},
        recordAudit: audit,
      });

      // Workstream C: procurement_only creation + Ford order allowed + retail-pricing blocked + dealer import auto-promotion
      const procCreated = await catalogService.createProcurementConfig(
        { id: adminUserId },
        {
          modelCode: `M-PG-${suffix}`,
          modelName: `PG Model ${suffix}`,
          variantCode: `V-PG-${suffix}`,
          variantName: `PG Variant ${suffix}`,
          colorCode: `PGC_${suffix}`,
          colorName: `PG White ${suffix}`,
          wsPrice: '810000000.00',
        }
      );
      assert.equal(procCreated.variant.catalogStatus, 'procurement_only');
      assert.equal(procCreated.model.catalogStatus, 'procurement_only');

      const variantId = procCreated.variant.id;
      const modelId = procCreated.model.id;
      const variantColorId = procCreated.variantColor.id;
      const vcProcRow = (await client.query('SELECT version FROM public.variant_colors WHERE id = $1', [variantColorId])).rows[0];

      // Retail price approval blocked on procurement_only
      await assert.rejects(
        retailPricing.approve(
          { id: adminUserId },
          variantColorId,
          { approvedPrice: '890000000.00' },
          `"${variantColorId}:${vcProcRow.version}:wholesale"`
        ),
        e => e.status === 409 && e.code === 'PRICE_SUGGESTION_REQUIRED'
      );

      // Sale catalog listing excludes procurement_only
      const saleCatalog = await catalogService.list(
        'vehicle-variants',
        { page: '1', pageSize: '50', q: `V-PG-${suffix}` },
        false,
        { excludeProcurementOnly: true }
      );
      assert.equal(saleCatalog.data.length, 0);

      // Ford order creation accepts procurement_only
      const fordReq = await fordOrderService.create({ id: adminUserId }, randomUUID(), {
        requestDate: '2026-12-04',
        shipTo: 'Phu My Ford',
        items: [{ variantId, colorId, quantity: 1, wsPrice: '810000000.00' }],
      });
      assert.equal(fordReq.data.items[0].variantId, variantId);

      // Waiting order blocked while procurement_only
      const customerPolicy = {
        scope: { kind: 'createdBy', userId: saleUserId },
        visibleFields: ['phone'],
        writeFields: ['customerType', 'legalName', 'phone', 'careStatus', 'careStatusNote'],
        careStatusOwnerId: saleUserId,
      };
      const custCreated = await customerService.create(customerPolicy, saleUserId, {
        customerType: 'individual',
        legalName: `PG Khach ${suffix}`,
        phone: '0909888777',
      });
      const customerId = custCreated.data.id;
      const orderPolicy = {
        scope: { kind: 'all' },
        canEditPrice: true,
        canViewPrice: true,
        canViewWsPrice: false,
        canViewInternalCosts: false,
        canViewWorkflow: true,
      };
      await assert.rejects(
        orderService.create(orderPolicy, saleUserId, randomUUID(), {
          customerId,
          purchaseType: 'cash',
          variantId,
          colorId,
          salePrice: '890000000.00',
        }),
        e => e.status === 409
      );

      // Dealer XLSX import promotes procurement_only -> active
      const vinImported = `RL0PG${suffix.toUpperCase()}0001`.replace(/[^A-HJ-NPR-Z0-9]/g, 'X').slice(0, 17).padEnd(17, '0');
      const dealerHeaders = ['Model code', 'Description', 'Số VIN', 'Color code', 'Color Description', 'Quantity', 'WS price'];
      const importBuf = buildXlsxFromRows([
        dealerHeaders,
        [`V-PG-${suffix}`, `PG Variant ${suffix}`, vinImported, `PGC_${suffix}`, `PG White ${suffix}`, '1', '810000000.00'],
      ]);
      const prev = await dealerOrderService.preview({ id: adminUserId }, { buffer: importBuf, originalName: 'pg-promote.xlsx' });
      assert.equal(prev.canCommit, true);
      assert.equal(prev.rows[0].parsedData.matchStatus, 'procurement_config');

      const commit = await dealerOrderService.commit({ id: adminUserId }, prev.importId, randomUUID(), `"${prev.importId}:${prev.revision}"`);
      assert.equal(commit.createdCount, 1);

      const statusAfterImport = await client.query(
        'SELECT vv.catalog_status AS v_status, vm.catalog_status AS m_status FROM public.vehicle_variants vv JOIN public.vehicle_models vm ON vm.id = vv.model_id WHERE vv.id = $1',
        [variantId]
      );
      assert.equal(statusAfterImport.rows[0].v_status, 'active');
      assert.equal(statusAfterImport.rows[0].m_status, 'active');

      // Workstream A: manual vehicle create without internalCode auto-generates PMF-<20HEX> & appears in Sale stock query
      const createdVeh = await vehicleStore.create(
        'vehicles',
        {
          variantId,
          colorId,
          vin: `RL0MN${suffix.toUpperCase()}0002`.replace(/[^A-HJ-NPR-Z0-9]/g, 'Y').slice(0, 17).padEnd(17, '1'),
          engineNumber: `ENGM${suffix}`,
          sourceStatus: 'Sẵn',
          availabilityStatus: 'available',
        },
        { id: adminUserId }
      );
      assert.match(createdVeh.internal_code, /^PMF-[0-9A-F]{20}$/);

      const saleStockCheck = await client.query(
        `SELECT v.id FROM public.vehicles v
         WHERE v.id = $1 AND ${saleAvailableSql('v', '$2')}`,
        [createdVeh.id, 'Sẵn']
      );
      assert.equal(saleStockCheck.rowCount, 1);

      // Workstream B: Customer care_status + note constraints + filter in PostgreSQL
      const cUpdated = await customerService.update(
        customerPolicy,
        customerId,
        { careStatus: 'other', careStatusNote: '   Cho khach duyet gia   ' },
        custCreated.etag
      );
      assert.equal(cUpdated.data.careStatus, 'other');
      assert.equal(cUpdated.data.careStatusNote, 'Cho khach duyet gia');

      const cFiltered = await customerService.list(
        customerPolicy,
        { page: '1', pageSize: '20', careStatus: 'other' }
      );
      assert.ok(cFiltered.data.some(c => c.id === customerId));

      const cSwitched = await customerService.update(
        customerPolicy,
        customerId,
        { careStatus: 'quoting', careStatusNote: 'Must clear' },
        cUpdated.etag
      );
      assert.equal(cSwitched.data.careStatus, 'quoting');
      assert.equal(cSwitched.data.careStatusNote, null);

      // Workstream D: Approve retail price -> create waiting order -> confirm deposit BEFORE Step 1
      const vcActiveRow = (await client.query('SELECT version, suggested_retail_price, approved_retail_price FROM public.variant_colors WHERE id = $1', [variantColorId])).rows[0];
      assert.ok(vcActiveRow.suggested_retail_price);
      await retailPricing.approve(
        { id: adminUserId },
        variantColorId,
        { approvedPrice: '890000000.00' },
        `"${variantColorId}:${vcActiveRow.version}:wholesale"`
      );

      const waitingOrder = await orderService.create(orderPolicy, saleUserId, randomUUID(), {
        customerId,
        purchaseType: 'cash',
        variantId,
        colorId,
        salePrice: '890000000.00',
      });
      const orderId = waitingOrder.data.id;

      // Mark vehicles of this config incoming first so order confirms deposit without vehicle, then test candidateSql before Step 1
      await client.query("UPDATE public.vehicles SET availability_status = 'incoming', source_status = 'OK2S' WHERE variant_id = $1 AND color_id = $2", [variantId, colorId]);

      const depReq = (
        await client.query(
          "INSERT INTO public.payment_requests (order_id, payment_type, amount, requested_by, status) VALUES ($1, 'deposit', '50000000.00', $2, 'confirmed') RETURNING id",
          [orderId, saleUserId]
        )
      ).rows[0];
      await client.query(
        "INSERT INTO public.payment_confirmations (payment_request_id, decision, confirmed_amount, actor_id, decided_at) VALUES ($1, 'confirmed', '50000000.00', $2, clock_timestamp())",
        [depReq.id, adminUserId]
      );

      // candidateSql MUST include this order BEFORE Step 1 submission/approval!
      const queue = await proposalService.queue(adminUserId, variantId, colorId);
      assert.equal(queue.length, 1);
      assert.equal(queue[0].id, orderId);
      assert.equal(queue[0].step1_status, 'not_submitted');
      assert.equal(queue[0].ready_for_allocation, false);

      // Now vehicle becomes Sẵn + available -> reconcileForConfig creates proposal locking VIN to orderId
      await client.query("UPDATE public.vehicles SET source_status = 'Sẵn', availability_status = 'available' WHERE id = $1", [createdVeh.id]);
      const reconciled = await proposalService.reconcileForConfig(client, { variantId, colorId });
      assert.equal(reconciled.length, 1);
      const propCreated = reconciled[0];
      assert.equal(propCreated.order_id, orderId);

      // orders.summary exposes waitingQueue + activeProposal cleanly (without wsPrice)
      const summaryBeforeStep1 = await orderService.summary(orderPolicy, orderId);
      assert.equal(summaryBeforeStep1.waitingQueue.inQueue, true);
      assert.equal(summaryBeforeStep1.waitingQueue.hasConfirmedDeposit, true);
      assert.equal(summaryBeforeStep1.waitingQueue.position, 1);
      assert.equal(summaryBeforeStep1.activeProposal.id, propCreated.id);
      assert.equal(summaryBeforeStep1.activeProposal.step1Status, 'not_submitted');
      assert.equal('wsPrice' in summaryBeforeStep1.order, false);

      // Admin approve MUST fail closed with 422 STEP1_APPROVAL_REQUIRED while VIN remains pending/locked
      const propFresh = (await client.query('SELECT * FROM public.vehicle_proposals WHERE id = $1', [propCreated.id])).rows[0];
      const propEtag = `"${propFresh.id}:${new Date(propFresh.updated_at).toISOString()}"`;
      const listedProps = await proposalService.list(adminUserId, { status: 'pending' });
      const propItem = listedProps.data.find(p => p.id === propCreated.id);
      assert.ok(propItem);
      assert.equal(propItem.blockerCode, 'STEP1_APPROVAL_REQUIRED');

      await assert.rejects(
        proposalService.approve(adminUserId, randomUUID(), propCreated.id, propEtag),
        e => e.status === 422 && e.code === 'STEP1_APPROVAL_REQUIRED'
      );

      // Submit order + Step 1 approve -> Admin approve succeeds
      await client.query("UPDATE public.sales_orders SET submitted_at = clock_timestamp() WHERE id = $1", [orderId]);
      await client.query(
        "INSERT INTO public.order_approval_steps (order_id, step_no, status, decided_by, decided_at) VALUES ($1, 1, 'approved', $2, clock_timestamp()), ($1, 2, 'pending', NULL, NULL), ($1, 3, 'pending', NULL, NULL)",
        [orderId, adminUserId]
      );
      const allocated = await proposalService.approve(adminUserId, randomUUID(), propCreated.id, propEtag);
      assert.equal(allocated.data.allocation.order_id, orderId);
      assert.equal(allocated.data.allocation.vehicle_id, createdVeh.id);

      // Workstream C discontinued check: toggle variant discontinued -> Ford order / waiting order blocked, existing stock query still shows 1 unit if available
      const varAfterPromote = await catalogService.get('vehicle-variants', variantId, true);
      await catalogService.update('vehicle-variants', variantId, { catalogStatus: 'discontinued' }, varAfterPromote.etag, true);
      await assert.rejects(
        fordOrderService.create({ id: adminUserId }, randomUUID(), {
          requestDate: '2026-12-04',
          items: [{ variantId, colorId, quantity: 1, wsPrice: '810000000.00' }],
        }),
        e => e.status === 422
      );
    } finally {
      await client.query('ROLLBACK').catch(() => {});
      const remaining = await client.query('SELECT count(*)::int AS n FROM public.users WHERE id IN ($1, $2)', [saleUserId, adminUserId]);
      await client.end();
      assert.equal(remaining.rows[0].n, 0, 'PG rollback test must leave zero fixture rows');
    }
  }
);
