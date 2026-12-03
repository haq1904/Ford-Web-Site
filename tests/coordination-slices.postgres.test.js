'use strict';

require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createDatabase } = require('../src/db');
const { createFileStore } = require('../src/modules/files/store');
const { createFileService } = require('../src/modules/files/service');
const { createPaymentStore } = require('../src/modules/payments/store');
const { createPaymentService } = require('../src/modules/payments/service');
const { createOrderStore } = require('../src/modules/orders/store');
const { createOrderService } = require('../src/modules/orders/service');
const { createSharedAdapters } = require('../src/api/adapters');

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const PNG_BYTES_ALT = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 83]);

test('PG integration & concurrency: file upload idempotency and payment balance cap', { skip: process.env.RUN_COORDINATION_DB_TEST !== '1' || !process.env.DATABASE_URL }, async () => {
  const db = createDatabase(process.env.DATABASE_URL, { max: 4 });
  const tag = randomUUID().slice(0, 8);
  const actorId = randomUUID();
  const customerId = randomUUID();
  const modelId = randomUUID();
  const variantId = randomUUID();
  const colorId = randomUUID();
  let orderId = null;

  try {
    await db.query(
      `INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1, $2, 'hash', 'PG Test User', true)`,
      [actorId, `pg_coord_${tag}`]
    );
    await db.query(
      `INSERT INTO public.customers (id, customer_type, legal_name, created_by) VALUES ($1, 'individual', 'PG Test Customer', $2)`,
      [customerId, actorId]
    );
    await db.query(
      `INSERT INTO public.vehicle_models (id, code, name, is_active) VALUES ($1, $2, $3, true)`,
      [modelId, `MOD_${tag}`, `Model ${tag}`]
    );
    await db.query(
      `INSERT INTO public.vehicle_variants (id, model_id, model_code, name, is_active) VALUES ($1, $2, $3, $4, true)`,
      [variantId, modelId, `VAR_${tag}`, `Variant ${tag}`]
    );
    await db.query(
      `INSERT INTO public.colors (id, code, name, is_active) VALUES ($1, $2, $3, true)`,
      [colorId, `COL_${tag}`, `Color ${tag}`]
    );
    await db.query(
      `INSERT INTO public.variant_colors (variant_id, color_id, ws_price, approved_retail_price, retail_price_approved_by, retail_price_approved_at, is_active) VALUES ($1, $2, '900000000.00', '1000000000.00', $3, now(), true)`,
      [variantId, colorId, actorId]
    );

    const adapters = createSharedAdapters({
      db,
      config: { idempotencySecret: 'pg-test-secret-at-least-32-bytes-long', notificationsRetentionDays: 90 },
      auditPolicy: { scope: async () => 'all', canRead: async () => true, canViewReason: async () => true },
      notificationStream: { publish: () => {} },
    });

    // 1. Concurrent File Upload Idempotency against real PG (deterministic overlap)
    let storageUploadCount = 0;
    let markUploadStarted;
    const uploadStarted = new Promise(r => { markUploadStarted = r; });
    let releaseUpload;
    const uploadGate = new Promise(r => { releaseUpload = r; });
    const storage = {
      async upload() {
        storageUploadCount += 1;
        if (storageUploadCount === 1) {
          markUploadStarted();
          await uploadGate;
        }
      },
      async download() { return PNG_BYTES; },
      async remove() {},
    };
    const fileSvc = createFileService({
      store: createFileStore(db),
      storage,
      policy: { canUpload: async () => true, canRead: async () => true },
      bucket: 'pmf-private',
      maxBytes: 1024 * 1024,
      allowedTypes: ['image/png'],
    });

    const uploadKey = randomUUID();
    const upAPromise = fileSvc.upload({ id: actorId }, { buffer: PNG_BYTES, originalName: `pg_${tag}.png`, mimeType: 'image/png', accessScope: 'payment', targetRef: customerId, idempotencyKey: uploadKey });
    await uploadStarted;
    await assert.rejects(
      fileSvc.upload({ id: actorId }, { buffer: PNG_BYTES, originalName: `pg_${tag}.png`, mimeType: 'image/png', accessScope: 'payment', targetRef: customerId, idempotencyKey: uploadKey }),
      e => e.status === 409 && e.code === 'IDEMPOTENCY_IN_PROGRESS'
    );
    releaseUpload();
    const upA = await upAPromise;
    assert.ok(upA.id);
    assert.equal(storageUploadCount, 1);

    // Sequential retry returns same file id
    const upReplay = await fileSvc.upload({ id: actorId }, { buffer: PNG_BYTES, originalName: `pg_${tag}.png`, mimeType: 'image/png', accessScope: 'payment', targetRef: customerId, idempotencyKey: uploadKey });
    assert.equal(upReplay.id, upA.id);
    assert.equal(storageUploadCount, 1);

    // Conflict with alt bytes
    await assert.rejects(
      fileSvc.upload({ id: actorId }, { buffer: PNG_BYTES_ALT, originalName: `pg_${tag}.png`, mimeType: 'image/png', accessScope: 'payment', targetRef: customerId, idempotencyKey: uploadKey }),
      e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT'
    );

    const fileRows = await db.query('SELECT id FROM public.stored_files WHERE uploaded_by = $1', [actorId]);
    assert.equal(fileRows.rowCount, 1);

    // 2. Concurrent Payment Balance Cap against real PG
    const orderSvc = createOrderService({
      db,
      store: createOrderStore(db),
      assertDependencies: async () => {},
      assertOrderChange: async () => {},
      executeIdempotent: adapters.executeIdempotent,
      recordAudit: adapters.recordAudit,
      createInitialLoan: async (tx, { order, actor, data }) => {
        await tx.query(
          `INSERT INTO public.bank_loans (order_id, bank_name, expected_financed_amount, status) VALUES ($1, $2, $3, 'reviewing')`,
          [order.id, data.bankName || 'TestBank', data.expectedFinancedAmount || null]
        );
      },
    });

    const createdOrder = await orderSvc.create(
      { scope: { kind: 'sale', userId: actorId }, canViewPrice: true, canEditPrice: true },
      actorId,
      randomUUID(),
      {
        customerId,
        purchaseType: 'bank_loan',
        variantId,
        colorId,
        salePrice: '1000000000.00',
        initialLoan: { bankName: 'Vietcombank', expectedFinancedAmount: '700000000.00' },
      }
    );
    orderId = createdOrder.data.id;

    const paymentSvc = createPaymentService({
      store: createPaymentStore(db),
      authorize: async () => 'all',
      authorizeOrder: async () => true,
      verifyFile: async () => true,
      idempotency: adapters.idempotencyRunner,
      recordAudit: adapters.recordAudit,
      recordEvent: async () => {},
      canViewEvidence: async () => true,
    });

    const [payA, payB] = await Promise.allSettled([
      paymentSvc.create(actorId, orderId, { paymentType: 'installment', amount: '600000000.00', paymentDate: '2026-12-03', method: 'bank_transfer' }, randomUUID()),
      paymentSvc.create(actorId, orderId, { paymentType: 'installment', amount: '600000000.00', paymentDate: '2026-12-03', method: 'bank_transfer' }, randomUUID()),
    ]);
    const okPays = [payA, payB].filter(x => x.status === 'fulfilled');
    const rejPays = [payA, payB].filter(x => x.status === 'rejected');
    assert.equal(okPays.length, 1, 'Exactly one concurrent 600M payment request on 1B order must succeed');
    assert.equal(rejPays.length, 1);
    assert.equal(rejPays[0].reason?.status, 422);
    assert.equal(rejPays[0].reason?.code, 'PAYMENT_EXCEEDS_BALANCE');

    // Remaining requestable is 400M regardless of 700M expected_financed_amount
    const summary1 = await orderSvc.paymentSummary({ scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false }, orderId);
    assert.equal(summary1.pendingRequested, '600000000.00');
    assert.equal(summary1.remainingRequestable, '400000000.00');

    const okRem = await paymentSvc.create(actorId, orderId, { paymentType: 'installment', amount: '400000000.00', paymentDate: '2026-12-03', method: 'bank_transfer' }, randomUUID());
    assert.equal(okRem.data.amount, '400000000.00');

    // Confirm first 600M request
    const confirmed = await paymentSvc.decide(actorId, okPays[0].value.data.id, 'confirm', { confirmedAmount: '600000000.00' }, okPays[0].value.etag, randomUUID());
    assert.equal(confirmed.data.request.status, 'confirmed');

    // Summary shows confirmedPaid 600M, pendingRequested 400M, remainingRequestable 0.00
    const summary2 = await orderSvc.paymentSummary({ scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false }, orderId);
    assert.equal(summary2.confirmedPaid, '600000000.00');
    assert.equal(summary2.pendingRequested, '400000000.00');
    assert.equal(summary2.remainingRequestable, '0.00');
  } finally {
    // Strictly delete ONLY our temporary test fixtures
    await db.query('DELETE FROM public.file_upload_intents WHERE actor_id = $1', [actorId]).catch(() => {});
    await db.query('DELETE FROM public.stored_files WHERE uploaded_by = $1', [actorId]).catch(() => {});
    if (orderId) {
      await db.query('DELETE FROM public.payment_confirmations WHERE payment_request_id IN (SELECT id FROM public.payment_requests WHERE order_id = $1)', [orderId]).catch(() => {});
      await db.query('DELETE FROM public.payment_requests WHERE order_id = $1', [orderId]).catch(() => {});
      await db.query('DELETE FROM public.bank_loans WHERE order_id = $1', [orderId]).catch(() => {});
      await db.query('DELETE FROM public.sales_orders WHERE id = $1', [orderId]).catch(() => {});
    }
    await db.query('DELETE FROM public.audit_logs WHERE actor_id = $1', [actorId]).catch(() => {});
    await db.query('DELETE FROM public.api_idempotency WHERE actor_id = $1', [actorId]).catch(() => {});
    await db.query('DELETE FROM public.variant_colors WHERE variant_id = $1 AND color_id = $2', [variantId, colorId]).catch(() => {});
    await db.query('DELETE FROM public.vehicle_variants WHERE id = $1', [variantId]).catch(() => {});
    await db.query('DELETE FROM public.vehicle_models WHERE id = $1', [modelId]).catch(() => {});
    await db.query('DELETE FROM public.colors WHERE id = $1', [colorId]).catch(() => {});
    await db.query('DELETE FROM public.customers WHERE id = $1', [customerId]).catch(() => {});
    await db.query('DELETE FROM public.users WHERE id = $1', [actorId]).catch(() => {});
    await db.close().catch(() => {});
  }
});
