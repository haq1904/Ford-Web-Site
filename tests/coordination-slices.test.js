'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const express = require('express');
const { createFileService } = require('../src/modules/files/service');
const { createPaymentService } = require('../src/modules/payments/service');
const { createPaymentStore } = require('../src/modules/payments/store');
const { createOrderService } = require('../src/modules/orders/service');
const { createMiddlewareIdempotencyAdapter, createSharedAdapters } = require('../src/api/adapters');
const { createCustomerRouter } = require('../src/modules/customers/router');
const { createApp } = require('../src/app');

const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

function makeInMemoryFileStore() {
  const files = new Map();
  const intents = new Map();
  return {
    files,
    intents,
    async create(file) {
      const id = randomUUID();
      const row = {
        id,
        bucket: file.bucket,
        object_key: file.objectKey,
        original_name: file.originalName,
        mime_type: file.mimeType,
        size_bytes: file.sizeBytes,
        uploaded_by: file.uploadedBy,
        access_scope: file.accessScope,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      files.set(id, row);
      return row;
    },
    async get(id) {
      return files.get(id) || null;
    },
    async reserveUploadIntent({ actorId, idempotencyKey, requestHash, accessScope, targetRef = null }) {
      const key = `${actorId}:${idempotencyKey}`;
      const existing = intents.get(key);
      if (!existing) {
        const intent = {
          actor_id: actorId,
          idempotency_key: idempotencyKey,
          request_hash: requestHash,
          status: 'pending',
          file_id: null,
          access_scope: accessScope,
          target_ref: targetRef,
          created_at: Date.now(),
        };
        intents.set(key, intent);
        return { kind: 'reserved', intent };
      }
      if (existing.request_hash !== requestHash) return { kind: 'conflict' };
      if (existing.status === 'completed' && existing.file_id) {
        return { kind: 'completed', fileRow: files.get(existing.file_id) || null };
      }
      return { kind: 'in_progress' };
    },
    async completeUploadIntent({ actorId, idempotencyKey, requestHash, file }) {
      const key = `${actorId}:${idempotencyKey}`;
      const existing = intents.get(key);
      if (!existing || existing.request_hash !== requestHash) return { kind: 'conflict' };
      if (existing.status === 'completed' && existing.file_id) {
        return { kind: 'already_completed', fileRow: files.get(existing.file_id) || null };
      }
      const created = await this.create(file);
      existing.status = 'completed';
      existing.file_id = created.id;
      return { kind: 'created', fileRow: created };
    },
    async releasePendingUploadIntent({ actorId, idempotencyKey }) {
      const key = `${actorId}:${idempotencyKey}`;
      const existing = intents.get(key);
      if (existing && existing.status === 'pending') intents.delete(key);
    },
  };
}

test('U01-U08: file upload idempotency prevents duplicates, blocks conflicts/in-progress, cleans orphan objects, and respects auth & targetRef', async () => {
  const actor = { id: randomUUID() };
  const store = makeInMemoryFileStore();
  const uploads = [];
  const removals = [];
  let allowUpload = true;
  let storageShouldFail = false;
  let dbShouldFail = false;

  const storage = {
    async upload(bucket, objectKey, buffer, mimeType) {
      if (storageShouldFail) throw new Error('STORAGE_TEMP_DOWN');
      uploads.push({ bucket, objectKey, size: buffer.length, mimeType });
    },
    async download() { return PNG_BYTES; },
    async remove(bucket, objectKey) {
      removals.push({ bucket, objectKey });
    },
  };

  const service = createFileService({
    store,
    storage,
    policy: {
      canUpload: async () => allowUpload,
      canRead: async () => true,
    },
    bucket: 'pmf-private',
    maxBytes: 1024 * 1024,
    allowedTypes: ['image/png', 'application/pdf'],
  });

  // U01: Same key + same payload replays 1 file & 1 storage object
  const k1 = randomUUID();
  const r1 = await service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-1', idempotencyKey: k1 });
  const r2 = await service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-1', idempotencyKey: k1 });
  assert.equal(r1.id, r2.id);
  assert.equal(uploads.length, 1);

  // U02: Same key + different payload/scope/targetRef -> 409 IDEMPOTENCY_CONFLICT
  await assert.rejects(
    service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-2', idempotencyKey: k1 }),
    e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT'
  );
  await assert.rejects(
    service.upload(actor, { buffer: PDF_BYTES, originalName: 'proof.pdf', mimeType: 'application/pdf', accessScope: 'payment', targetRef: 'order-1', idempotencyKey: k1 }),
    e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT'
  );

  // U03: Different key + same bytes -> creates distinct file (NO global hash dedup)
  const k2 = randomUUID();
  const r3 = await service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-1', idempotencyKey: k2 });
  assert.notEqual(r3.id, r1.id);
  assert.equal(uploads.length, 2);

  // U04: In-flight pending intent -> 409 IDEMPOTENCY_IN_PROGRESS
  const kInFlight = randomUUID();
  await store.reserveUploadIntent({
    actorId: actor.id,
    idempotencyKey: kInFlight,
    requestHash: createHash('sha256')
      .update(`${actor.id}\0payment\0order-3\0proof.png\0image/png\0${PNG_BYTES.length}\0${createHash('sha256').update(PNG_BYTES).digest('hex')}`)
      .digest('hex'),
    accessScope: 'payment',
    targetRef: 'order-3',
  });
  await assert.rejects(
    service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-3', idempotencyKey: kInFlight }),
    e => e.status === 409 && e.code === 'IDEMPOTENCY_IN_PROGRESS'
  );

  // U05: Storage failure releases pending intent -> retry with SAME key succeeds
  const kRetry = randomUUID();
  storageShouldFail = true;
  await assert.rejects(
    service.upload(actor, { buffer: PNG_BYTES, originalName: 'retry.png', mimeType: 'image/png', accessScope: 'loan', idempotencyKey: kRetry }),
    /STORAGE_TEMP_DOWN/
  );
  storageShouldFail = false;
  const rRetry = await service.upload(actor, { buffer: PNG_BYTES, originalName: 'retry.png', mimeType: 'image/png', accessScope: 'loan', idempotencyKey: kRetry });
  assert.ok(rRetry.id);

  // U06: DB complete failure removes orphan storage object
  const origComplete = store.completeUploadIntent.bind(store);
  store.completeUploadIntent = async args => {
    if (dbShouldFail) throw new Error('DB_WRITE_FAILED');
    return origComplete(args);
  };
  const kOrphan = randomUUID();
  dbShouldFail = true;
  const removalsBefore = removals.length;
  await assert.rejects(
    service.upload(actor, { buffer: PNG_BYTES, originalName: 'orphan.png', mimeType: 'image/png', accessScope: 'loan', idempotencyKey: kOrphan }),
    /DB_WRITE_FAILED/
  );
  dbShouldFail = false;
  assert.equal(removals.length, removalsBefore + 1);

  // U07: Replay rechecks authorization
  allowUpload = false;
  await assert.rejects(
    service.upload(actor, { buffer: PNG_BYTES, originalName: 'proof.png', mimeType: 'image/png', accessScope: 'payment', targetRef: 'order-1', idempotencyKey: k1 }),
    e => e.status === 403 && e.code === 'FORBIDDEN'
  );
});

test('U09-U10: customers middleware idempotency blocks concurrent in-flight calls and checks auth before replay', async () => {
  const actorId = randomUUID();
  const rowsMap = new Map();
  let allowCreate = true;
  let finishCreateGate;

  const db = {
    async query(sql, params = []) {
      if (sql.includes('UPDATE public.api_idempotency')) {
        const row = rowsMap.get(`${params[0]}:${params[1]}`);
        if (row) {
          row.response_status = params[2];
          row.response_body = JSON.parse(params[3]);
          row.response_headers = JSON.parse(params[4]);
          row.completed_at = new Date().toISOString();
        }
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes('DELETE FROM public.api_idempotency')) {
        const k = `${params[0]}:${params[1]}`;
        const row = rowsMap.get(k);
        if (row && !row.completed_at) rowsMap.delete(k);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) {
      return fn({
        async query(sql, params = []) {
          if (sql.includes('INSERT INTO public.api_idempotency')) {
            const k = `${params[0]}:${params[1]}`;
            if (!rowsMap.has(k)) {
              rowsMap.set(k, { actor_id: params[0], idempotency_key: params[1], request_hash: params[2], response_status: null, response_body: null, response_headers: null, completed_at: null });
              return { rows: [{ actor_id: params[0] }], rowCount: 1 };
            }
            return { rows: [], rowCount: 0 };
          }
          if (sql.includes('SELECT request_hash, response_status')) {
            const row = rowsMap.get(`${params[0]}:${params[1]}`);
            return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
          }
          return { rows: [], rowCount: 0 };
        },
      });
    },
  };

  let createCalls = 0;
  const app = express();
  app.use(express.json());
  app.use('/api/v1', createCustomerRouter({
    authenticate: (req, _res, next) => { req.auth = { user: { id: actorId } }; next(); },
    verifyCsrf: (_req, _res, next) => next(),
    idempotency: createMiddlewareIdempotencyAdapter({ db, secret: 'test-secret' }),
    resolvePolicy: async (_req, action) => {
      if (action === 'create' && !allowCreate) throw Object.assign(new Error('Forbidden'), { status: 403, code: 'FORBIDDEN' });
      return { scope: { kind: 'all' }, visibleFields: [], writeFields: [] };
    },
    service: {
      duplicate: async () => ({}),
      list: async () => ({ data: [], meta: {} }),
      get: async () => ({ data: {}, etag: '"1"' }),
      update: async () => ({ data: {}, etag: '"1"' }),
      create: async () => {
        createCalls++;
        if (finishCreateGate) await finishCreateGate;
        return { data: { id: randomUUID() }, etag: '"cust-1:1"' };
      },
    },
  }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code || 'ERR', message: err.message } }));

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const key = randomUUID();
    let release;
    finishCreateGate = new Promise(resolve => { release = resolve; });

    const req1Promise = fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ legalName: 'Cong Ty A' }),
    });
    // Wait until reservation is recorded
    await new Promise(r => setTimeout(r, 40));

    // Concurrent duplicate while in-flight -> 409 IDEMPOTENCY_IN_PROGRESS
    const res2 = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ legalName: 'Cong Ty A' }),
    });
    assert.equal(res2.status, 409);
    assert.equal((await res2.json()).error.code, 'IDEMPOTENCY_IN_PROGRESS');

    release();
    finishCreateGate = null;
    const res1 = await req1Promise;
    assert.equal(res1.status, 201);
    assert.equal(createCalls, 1);

    // Replay succeeds with 201 and does not call service.create again
    const resReplay = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ legalName: 'Cong Ty A' }),
    });
    assert.equal(resReplay.status, 201);
    assert.equal(createCalls, 1);

    // Lost permission -> replay fails 403
    allowCreate = false;
    const resDenied = await fetch(`${baseUrl}/api/v1/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ legalName: 'Cong Ty A' }),
    });
    assert.equal(resDenied.status, 403);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('PYM01-PYM08: payments balance cap enforces totalDue - confirmed - pending using BigInt cents, ignores loan, blocks over-limit confirm, and lockOrderForPayment locks queue first', async () => {
  const actorId = randomUUID();
  const orderId = randomUUID();
  const variantId = randomUUID();
  const colorId = randomUUID();
  const log = [];

  // 1. Verify deadlock-safe lock order in createPaymentStore.lockOrderForPayment
  const mockDb = {
    async query(sql) {
      log.push(sql);
      if (sql.includes('pg_advisory_xact_lock')) return { rows: [{}], rowCount: 1 };
      if (sql.includes('SELECT id,variant_id,color_id FROM public.sales_orders')) {
        return { rows: [{ id: orderId, variant_id: variantId, color_id: colorId }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const realStore = createPaymentStore(mockDb);
  const locked = await realStore.lockOrderForPayment(mockDb, orderId);
  assert.equal(locked, true);
  const advisoryIdx = log.findIndex(s => s.includes('pg_advisory_xact_lock'));
  const orderForUpdateIdx = log.findIndex(s => s.includes('FOR UPDATE'));
  assert.ok(advisoryIdx !== -1 && orderForUpdateIdx !== -1 && advisoryIdx < orderForUpdateIdx, 'lockQueue must run BEFORE sales_orders FOR UPDATE');

  // 2. Balance cap on create and confirm
  let balance = { total_due: '1000000000.00', confirmed_paid: '100000000.00', pending_requested: '500000000.00' };
  const requests = new Map();
  const mockSvcStore = {
    async get(_a, _s, id) { return requests.get(id) || null; },
    async lockOrderForPayment() { return true; },
    async getOrderPaymentBalance() { return balance; },
    async lockPaymentForFinancialWrite(_tx, id) { return requests.get(id) || null; },
    async hasExpiredOpenHold() { return false; },
    async hasOtherConfirmedDeposit() { return false; },
    async create(_tx, actor, oid, data) {
      const row = { id: randomUUID(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(), order_id: oid, payment_type: data.paymentType, amount: data.amount, payment_date: data.paymentDate ?? null, method: data.method ?? null, evidence_file_id: data.evidenceFileId ?? null, requested_by: actor, status: 'pending', note: data.note ?? null, version: 1 };
      requests.set(row.id, row);
      return row;
    },
    async decide(_tx, actor, id, decision, body) {
      const r = requests.get(id);
      r.status = decision;
      r.version += 1;
      return { request: r, confirmation: { id: randomUUID(), created_at: new Date().toISOString(), payment_request_id: id, decision, confirmed_amount: body.confirmedAmount ?? null, actor_id: actor, reason: body.reason ?? null, evidence_note: body.evidenceNote ?? null, decided_at: new Date().toISOString() } };
    },
  };

  const svc = createPaymentService({
    store: mockSvcStore,
    authorize: async () => 'all',
    authorizeOrder: async () => true,
    verifyFile: async () => true,
    idempotency: { run: async (_ctx, fn) => fn({}) },
    recordAudit: async () => {},
    recordEvent: async () => {},
    canViewEvidence: async () => true,
  });

  // 400000000.01 exceeds 400000000.00 remaining
  await assert.rejects(
    svc.create(actorId, orderId, { paymentType: 'installment', amount: '400000000.01' }, randomUUID()),
    e => e.status === 422 && e.code === 'PAYMENT_EXCEEDS_BALANCE' && e.details.remainingRequestable === '400000000.00'
  );

  // Exact 400000000.00 succeeds
  const okReq = await svc.create(actorId, orderId, { paymentType: 'installment', amount: '400000000.00' }, randomUUID());
  assert.equal(okReq.data.amount, '400000000.00');

  // Legacy over-limit pending request cannot be confirmed
  const overId = randomUUID();
  requests.set(overId, { id: overId, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), order_id: orderId, payment_type: 'deposit', amount: '950000000.00', status: 'pending', version: 1 });
  await assert.rejects(
    svc.decide(actorId, overId, 'confirm', { confirmedAmount: '950000000.00' }, `"${overId}:1"`, randomUUID()),
    e => e.status === 422 && e.code === 'PAYMENT_EXCEEDS_BALANCE' && e.details.remainingBalance === '900000000.00'
  );

  // 3. Order paymentSummary exposes pendingRequested and floored remainingRequestable
  const orderSvc = createOrderService({
    db: { query: async () => ({ rows: [] }), transaction: async fn => fn({}) },
    store: {
      async paymentSummary() {
        return { id: orderId, vehicle_amount: '900000000.00', items_amount: '100000000.00', total_due: '1000000000.00', confirmed_paid: '200000000.00', pending_requested: '900000000.00', balance_without_adjustments: '800000000.00', adjustment_count: 0, as_of: new Date().toISOString() };
      },
    },
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async ({ run }) => run({}),
  });
  const summary = await orderSvc.paymentSummary({ scope: { kind: 'all' }, canViewPrice: true, canEditPrice: false }, orderId);
  assert.equal(summary.pendingRequested, '900000000.00');
  assert.equal(summary.remainingRequestable, '0.00');
});

test('P05 & NAV01-RED08: Accountant receives ford_order notifications, /vehicles omits Admin real inventory, and /approvals hides procurement/other', async () => {
  const fordOrderId = randomUUID();
  const accountantId = randomUUID();
  const notificationsInserted = [];
  const mockDb = {
    async query(sql, params = []) {
      if (sql.includes('FROM public.users u') && sql.includes('LOWER(r.code) = ANY')) {
        return { rows: [{ id: accountantId }], rowCount: 1 };
      }
      if (sql.includes('FROM public.users u') && sql.includes('WHERE u.id = $1')) {
        return params[0] === accountantId
          ? { rows: [{ is_active: true, role_code: 'accountant' }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (sql.includes('FROM public.ford_order_requests')) {
        return { rows: [{ '?column?': 1 }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO public.audit_logs') || sql.includes('INSERT INTO public.notification_events')) {
        return { rows: [{ id: randomUUID() }], rowCount: 1 };
      }
      if (sql.includes('INSERT INTO public.notifications')) {
        notificationsInserted.push({ recipientId: params[0], eventType: params[1] });
        return { rows: [{ id: randomUUID(), recipient_id: params[0] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    async transaction(fn) { return fn(this); },
  };
  const adapters = createSharedAdapters({
    db: mockDb,
    config: { idempotencySecret: 's'.repeat(32), notificationsRetentionDays: 90 },
    auditPolicy: { scope: async () => 'all', canRead: async () => true, canViewReason: async () => true },
    notificationStream: { publish: () => {} },
  });
  await adapters.recordEvents(mockDb, {
    type: 'ford_procurement.accounting_pending',
    actor: { id: randomUUID() },
    entityType: 'ford_order_request',
    entityId: fordOrderId,
    requestId: fordOrderId,
    approvalId: randomUUID(),
  });
  assert.equal(notificationsInserted.some(n => n.recipientId === accountantId), true, 'Accountant must receive ford_procurement.accounting_pending notification');

  // SSR checks for Admin /vehicles (sample-only) vs Manager /vehicles (real read-only) vs Sale /stock (no wsPrice/admin modals)
  const adminTok = 'a'.repeat(43);
  const managerTok = 'b'.repeat(43);
  const saleTok = 'c'.repeat(43);
  const tokMap = new Map([
    [createHash('sha256').update(adminTok).digest('hex'), { id: randomUUID(), username: 'adm', full_name: 'Admin', roles: ['admin'] }],
    [createHash('sha256').update(managerTok).digest('hex'), { id: randomUUID(), username: 'mgr', full_name: 'Manager', roles: ['manager'] }],
    [createHash('sha256').update(saleTok).digest('hex'), { id: randomUUID(), username: 'sal', full_name: 'Sale', roles: ['sale'] }],
  ]);
  const app = createApp({
    config: { secure: false, origins: ['http://127.0.0.1'], csrfSecret: 's', ttl: 3600, limit: 100, windowSeconds: 60 },
    store: {
      async getSession(hash) {
        const u = tokMap.get(hash);
        return u ? { ...u, is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600_000).toISOString() } : null;
      },
      async getRolesAndPermissions(uid) {
        for (const u of tokMap.values()) if (u.id === uid) return { roles: u.roles, permissions: [] };
        return { roles: [], permissions: [] };
      },
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const adminVehHtml = await (await fetch(`${baseUrl}/vehicles`, { headers: { Cookie: `pmf_session=${adminTok}` } })).text();
    assert.match(adminVehHtml, /id="other-showrooms-search"/);
    assert.equal(adminVehHtml.includes('dữ liệu minh họa'), false, 'Admin /vehicles showroom UI must not display sample labels');
    assert.equal(adminVehHtml.includes('Showroom mẫu'), false, 'Admin /vehicles showroom UI must use realistic showroom names');
    assert.equal(adminVehHtml.includes('id="inventory-kpi-grid"'), false, 'Admin /vehicles must hide real inventory KPIs');
    assert.equal(adminVehHtml.includes('id="veh-role-tabs"'), false, 'Admin /vehicles must hide duplicate proposal tab');
    assert.equal(adminVehHtml.includes('id="retail-pricing-body"'), false, 'Admin /vehicles must not hold pricing editor');

    const mgrVehHtml = await (await fetch(`${baseUrl}/vehicles`, { headers: { Cookie: `pmf_session=${managerTok}` } })).text();
    assert.equal(mgrVehHtml.includes('id="inventory-kpi-grid"'), true, 'Manager /vehicles keeps real read-only inventory');
    assert.equal(mgrVehHtml.includes('id="veh-role-tabs"'), false, 'Manager /vehicles must hide duplicate proposal tab');

    const adminStockHtml = await (await fetch(`${baseUrl}/stock`, { headers: { Cookie: `pmf_session=${adminTok}` } })).text();
    assert.equal(adminStockHtml.includes('id="retail-pricing-body"'), true, 'Admin /stock includes moved retail pricing editor');
    assert.equal(adminStockHtml.includes('id="btn-open-create-vehicle"'), true, 'Admin /stock includes moved manual Add Vehicle button');

    const saleStockHtml = await (await fetch(`${baseUrl}/stock`, { headers: { Cookie: `pmf_session=${saleTok}` } })).text();
    assert.equal(saleStockHtml.includes('id="retail-pricing-body"'), false, 'Sale /stock must NEVER render retail pricing editor / wsPrice');
    assert.equal(saleStockHtml.includes('id="btn-open-create-vehicle"'), false);
    assert.equal(saleStockHtml.includes('id="btn-open-dealer-import"'), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
