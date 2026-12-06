// Run only with a dedicated database already migrated through initial entities; rolls back fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createReportingStore } = require('../src/modules/reporting/store');

test(
  'PostgreSQL reporting queries, LIKE escaping, and salesReport EXISTS allocation aggregation',
  { skip: process.env.RUN_REPORTING_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.REPORTING_TEST_DATABASE_URL, 'REPORTING_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.REPORTING_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    await client.query('BEGIN');

    try {
      const store = createReportingStore(client);
      const baselineStock = await store.stockSummary(client);
      const baselineByStatus = await store.stockByStatus(client);
      const baselineMap = new Map(baselineByStatus.map((r) => [r.status, r.count]));

      const suffix = randomUUID().slice(0, 8);
      const saleUser1 = randomUUID();
      const saleUser2 = randomUUID();
      const reportSaleUser = randomUUID();
      const staffUser = randomUUID();
      const otherStaffUser = randomUUID();

      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true), ($5,$6,$7,$8,true), ($9,$10,$11,$12,true), ($13,$14,$15,$16,true), ($17,$18,$19,$20,true)',
        [
          saleUser1, `rep_s1_${suffix}`, 'hash', 'Sale 1',
          saleUser2, `rep_s2_${suffix}`, 'hash', 'Sale 2',
          reportSaleUser, `rep_sr_${suffix}`, 'hash', 'Report Sale',
          staffUser, `rep_st1_${suffix}`, 'hash', 'Staff 1',
          otherStaffUser, `rep_st2_${suffix}`, 'hash', 'Staff 2',
        ]
      );

      // Vehicle catalog & vehicles
      const modelId = randomUUID();
      const decoyModelId = randomUUID();
      const variantId = randomUUID();
      const colorId = randomUUID();

      await client.query(
        'INSERT INTO public.vehicle_models (id, code, name, is_active) VALUES ($1,$2,$3,true), ($4,$5,$6,true)',
        [
          modelId, `M_${suffix}`, `Ford ${suffix}_50%`,
          decoyModelId, `MD_${suffix}`, `Ford ${suffix}X5099`,
        ]
      );
      await client.query(
        'INSERT INTO public.vehicle_variants (id, model_id, model_code, name, is_active) VALUES ($1,$2,$3,$4,true)',
        [variantId, modelId, `VAR_${suffix}`, 'Territory Titanium']
      );
      await client.query(
        'INSERT INTO public.colors (id, code, name, is_active) VALUES ($1,$2,$3,true)',
        [colorId, `COL_${suffix}`, 'Red']
      );
      await client.query(
        'INSERT INTO public.variant_colors (variant_id, color_id, is_active) VALUES ($1,$2,true)',
        [variantId, colorId]
      );

      const deliveredVehicle1 = randomUUID();
      const deliveredVehicle2 = randomUUID();
      const inStockVehicle = randomUUID();
      const decoyVehicle = randomUUID();

      await client.query(
        `INSERT INTO public.vehicles (id, variant_id, color_id, vin, engine_number, availability_status)
         VALUES
           ($1,$2,$3,$4,$5,'delivered'),
           ($6,$2,$3,$7,$8,'delivered'),
           ($9,$2,$3,$10,$11,'in_stock'),
           ($12,$2,$3,$13,$14,'in_stock')`,
        [
          deliveredVehicle1, variantId, colorId, `VIN-${suffix}_50%`, `ENG1-${suffix}`,
          deliveredVehicle2, `VIN2-${suffix}`, `ENG2-${suffix}`,
          inStockVehicle, `VIN3-${suffix}`, `ENG3-${suffix}`,
          decoyVehicle, `VIN-${suffix}X5099`, `ENG4-${suffix}`,
        ]
      );

      // stockSummary & stockByStatus
      const afterStock = await store.stockSummary(client);
      assert.equal(afterStock.delivered, baselineStock.delivered);
      assert.ok(!Number.isNaN(Date.parse(afterStock.asOf)));

      const afterByStatus = await store.stockByStatus(client);
      const afterMap = new Map(afterByStatus.map((r) => [r.status, r.count]));
      assert.equal(afterMap.get('delivered'), (baselineMap.get('delivered') ?? 0) + 2);
      assert.equal(afterMap.get('in_stock'), (baselineMap.get('in_stock') ?? 0) + 2);

      // Customers & sales orders
      const cust1 = randomUUID();
      const cust2 = randomUUID();
      const decoyCust = randomUUID();
      await client.query(
        `INSERT INTO public.customers (id, customer_type, legal_name, created_by)
         VALUES ($1,'individual',$2,$3), ($4,'company',$5,$6), ($7,'individual',$8,$6)`,
        [
          cust1, `KH ${suffix}_50%`, saleUser1,
          cust2, `Cong ty ${suffix}`, saleUser2,
          decoyCust, `KH ${suffix}A50BC`,
        ]
      );

      const order1 = randomUUID();
      const order2 = randomUUID();
      const order3 = randomUUID();
      const reportOrder = randomUUID();
      const decoyOrder = randomUUID();

      await client.query(
        `INSERT INTO public.sales_orders (id, order_code, customer_id, sale_id, purchase_type, variant_id, color_id, sale_price, status)
         VALUES
           ($1,$2,$3,$4,'cash',$5,$6,750000000.00,'new'),
           ($7,$8,$3,$4,'cash',$5,$6,800000000.00,'allocated'),
           ($9,$10,$11,$12,'bank_loan',$5,$6,900000000.00,'new'),
           ($13,$14,$11,$15,'cash',$5,$6,850000000.00,'allocated'),
           ($16,$17,$18,$12,'cash',$5,$6,500000000.00,'new')`,
        [
          order1, `ORD-${suffix}_50%`, cust1, saleUser1, variantId, colorId,
          order2, `ORD2-${suffix}`,
          order3, `ORD3-${suffix}`, cust2, saleUser2,
          reportOrder, `ORDR-${suffix}`, reportSaleUser,
          decoyOrder, `ORD-${suffix}X5099`, decoyCust,
        ]
      );

      // ordersByStatus
      const sale1Statuses = await store.ordersByStatus(client, {
        scope: { kind: 'sale', userId: saleUser1 },
      });
      assert.deepEqual(sale1Statuses, [
        { status: 'allocated', count: 1 },
        { status: 'new', count: 1 },
      ]);

      // pendingPayments
      await client.query(
        `INSERT INTO public.payment_requests (order_id, payment_type, amount, requested_by, status)
         VALUES
           ($1,'deposit',15000000.50,$2,'pending'),
           ($1,'balance',20000000.00,$2,'confirmed'),
           ($3,'deposit',5000000.00,$4,'pending')`,
        [order1, saleUser1, order3, saleUser2]
      );
      const pendingSale1 = await store.pendingPayments(client, {
        scope: { kind: 'sale', userId: saleUser1 },
      });
      assert.deepEqual(pendingSale1, { count: 1, totalAmount: '15000000.50' });

      // overdueRegistrations
      const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
      const overdueCaseId = randomUUID();
      await client.query(
        `INSERT INTO public.registration_cases (id, order_id, assigned_to, status, estimated_completion_date)
         VALUES
           ($1,$2,$3,'in_progress',$4::date),
           ($5,$6,$3,'completed',$4::date),
           ($7,$8,$9,'in_progress',$10::date)`,
        [
          overdueCaseId, order1, staffUser, yesterday,
          randomUUID(), order3,
          randomUUID(), decoyOrder, otherStaffUser, tomorrow,
        ]
      );
      assert.deepEqual(
        await store.overdueRegistrations(client, { scope: { kind: 'sale', userId: saleUser1 } }),
        { count: 1 }
      );
      assert.deepEqual(
        await store.overdueRegistrations(client, { scope: { kind: 'assigned', userId: staffUser } }),
        { count: 1 }
      );

      // myTasks
      const allocReqId = randomUUID();
      const approvalReqId = randomUUID();
      const draftHandoverId = randomUUID();

      await client.query(
        `INSERT INTO public.allocation_requests (id, order_id, requested_by, status, requested_at)
         VALUES ($1,$2,$3,'pending',now())`,
        [allocReqId, order1, saleUser1]
      );
      await client.query(
        `INSERT INTO public.approval_requests (id, request_type, order_id, requested_by, status, reason)
         VALUES ($1,'discount',$2,$3,'pending','VIP')`,
        [approvalReqId, order1, saleUser1]
      );
      await client.query(
        `INSERT INTO public.handovers (id, order_id, sale_id, status)
         VALUES ($1,$2,$3,'draft')`,
        [draftHandoverId, order2, saleUser1]
      );

      const staffTasks = await store.myTasks(client, {
        actorId: staffUser,
        taskKinds: ['assigned_registrations'],
        limit: 20,
      });
      assert.ok(staffTasks.some((t) => t.type === 'assigned_registrations' && t.id === overdueCaseId));

      const saleTasks = await store.myTasks(client, {
        actorId: saleUser1,
        taskKinds: ['pending_allocations', 'pending_payments', 'pending_approvals', 'draft_handovers'],
        limit: 100,
      });
      assert.ok(saleTasks.some((t) => t.type === 'pending_allocations' && t.id === allocReqId));
      assert.ok(saleTasks.some((t) => t.type === 'pending_payments' && t.title.includes(`ORD-${suffix}_50%`)));
      assert.ok(saleTasks.some((t) => t.type === 'pending_approvals' && t.id === approvalReqId));
      assert.ok(saleTasks.some((t) => t.type === 'draft_handovers' && t.id === draftHandoverId));

      // search with % / _ LIKE escaping (must NOT match decoy X5099 / A50BC)
      const escapedSearch = await store.search(client, {
        q: `${suffix}_50%`,
        allowedTypes: ['order', 'customer', 'vehicle', 'model'],
        scopes: {
          order: { kind: 'all' },
          customer: { kind: 'all' },
          vehicle: { kind: 'all' },
          model: { kind: 'all' },
        },
        page: 1,
        pageSize: 20,
      });
      assert.equal(escapedSearch.total, 4);
      assert.deepEqual(
        escapedSearch.rows.map((r) => ({ type: r.type, id: r.id })),
        [
          { type: 'customer', id: cust1 },
          { type: 'model', id: modelId },
          { type: 'order', id: order1 },
          { type: 'vehicle', id: deliveredVehicle1 },
        ]
      );

      // search with sale/createdBy scope excludes other sale's records
      const scopedSearch = await store.search(client, {
        q: suffix,
        allowedTypes: ['order', 'customer'],
        scopes: {
          order: { kind: 'sale', userId: saleUser1 },
          customer: { kind: 'createdBy', userId: saleUser1 },
        },
        page: 1,
        pageSize: 20,
      });
      assert.ok(scopedSearch.rows.every((r) => [order1, order2, cust1].includes(r.id)));
      assert.equal(scopedSearch.total, 3);

      // Mark reportOrder + handover as delivered in Ho Chi Minh time window and verify non-multiplication
      await client.query(
        `UPDATE public.sales_orders
         SET status = 'delivered',
             completed_at = '2026-02-15T23:30:00+07:00',
             locked_at = now()
         WHERE id = $1`,
        [reportOrder]
      );
      await client.query(
        `INSERT INTO public.handovers (order_id, sale_id, vehicle_id, status, handover_at)
         VALUES ($1, $2, $3, 'delivered', '2026-02-15T23:30:00+07:00')`,
        [reportOrder, reportSaleUser, deliveredVehicle2]
      );
      assert.equal((await store.stockSummary(client)).delivered, baselineStock.delivered + 1);
      await client.query(
        `INSERT INTO public.vehicle_allocations (order_id, vehicle_id, status, allocated_by, allocated_at, released_at, release_reason)
         VALUES
           ($1,$2,'released',$3,now() - interval '3 days',now() - interval '2 days','Swapped 1'),
           ($1,$4,'released',$3,now() - interval '2 days',now() - interval '1 day','Swapped 2'),
           ($1,$5,'allocated',$3,now() - interval '1 hour',NULL,NULL)`,
        [reportOrder, inStockVehicle, reportSaleUser, deliveredVehicle1, deliveredVehicle2]
      );

      const reportRes = await store.salesReport(client, {
        scope: { kind: 'sale', userId: reportSaleUser },
        from: '2026-02-15',
        to: '2026-02-15',
      });
      assert.equal(reportRes.summary.deliveredVehicles, 1);
      assert.equal(reportRes.summary.deliveredSalesAmount, '850000000.00');
      assert.equal(reportRes.rows.length, 1);
      assert.equal(reportRes.rows[0].saleId, reportSaleUser);
      assert.equal(reportRes.rows[0].completedVehicles, 1);
      assert.equal(reportRes.rows[0].salesAmount, '850000000.00');
      assert.equal(reportRes.byModel.length, 1);
      assert.equal(reportRes.byModel[0].modelId, modelId);
      assert.equal(reportRes.byModel[0].deliveredCount, 1);
      assert.equal(reportRes.byVariant.length, 1);
      assert.equal(reportRes.byVariant[0].variantId, variantId);
      assert.equal(reportRes.byVariant[0].colorId, colorId);

      // Next day boundary (2026-02-16 ICT) must exclude 2026-02-15T23:30:00+07:00
      const feb16Res = await store.salesReport(client, {
        scope: { kind: 'sale', userId: reportSaleUser },
        from: '2026-02-16',
        to: '2026-02-16',
      });
      assert.equal(feb16Res.summary.deliveredVehicles, 0);
      assert.equal(feb16Res.summary.deliveredSalesAmount, '0.00');

      // Undelivered orders (order1 'new', order2 'allocated' with released allocation only) must NOT count
      await client.query(
        `INSERT INTO public.vehicle_allocations (order_id, vehicle_id, status, allocated_by, allocated_at, released_at, release_reason)
         VALUES ($1,$2,'released',$3,now() - interval '2 days',now() - interval '1 day','Released')`,
        [order1, deliveredVehicle1, saleUser1]
      );
      const sale1Report = await store.salesReport(client, {
        scope: { kind: 'all' },
        saleId: saleUser1,
      });
      assert.equal(sale1Report.summary.deliveredVehicles, 0);
      assert.equal(sale1Report.summary.deliveredSalesAmount, '0.00');
      assert.deepEqual(sale1Report.rows, []);

      // Personal receipts belong to the payment confirmation period, even when
      // the corresponding sales order was created in a different period.
      const confirmationRequest = (await client.query(
        `INSERT INTO public.payment_requests (order_id,payment_type,amount,requested_by,status)
         VALUES ($1,'deposit',50000000,$2,'confirmed') RETURNING id`,
        [reportOrder, reportSaleUser]
      )).rows[0].id;
      await client.query(
        `INSERT INTO public.payment_confirmations (payment_request_id,decision,confirmed_amount,actor_id,decided_at)
         VALUES ($1,'confirmed',50000000,$2,'2026-02-01T00:00:00+07:00')`,
        [confirmationRequest, staffUser]
      );
      const january = await store.personalSalesStats(client, { saleId: reportSaleUser, from: '2026-01-01', toExclusive: '2026-02-01' });
      const february = await store.personalSalesStats(client, { saleId: reportSaleUser, from: '2026-02-01', toExclusive: '2026-03-01' });
      const quarter = await store.personalSalesStats(client, { saleId: reportSaleUser, from: '2026-01-01', toExclusive: '2026-04-01' });
      assert.equal(january.confirmedReceipts, '0.00');
      assert.equal(february.confirmedReceipts, '50000000.00');
      assert.equal(quarter.netReceipts, '50000000.00');
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
