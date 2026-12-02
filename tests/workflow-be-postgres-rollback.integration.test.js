'use strict';
// Opt-in real PostgreSQL + mounted Express/createApiRouter integration test.
// Every fixture and API write runs inside one outer BEGIN ... ROLLBACK
// transaction (using SAVEPOINTs for db.transaction) so nothing persists.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createApp } = require('../src/app');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');
const { createAuthStore } = require('../src/modules/auth/store');
const { createPaymentStore } = require('../src/modules/payments/store');
const { createPaymentService } = require('../src/modules/payments/service');
const { createHoldStore } = require('../src/modules/order-workflow/hold-store');
const { createHoldService } = require('../src/modules/order-workflow/hold-service');
const { buildXlsxFromRows, TEMPLATE_HEADERS } = require('../src/modules/vehicles/import-xlsx');

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function createSavepointRollbackDb(client) {
  let spCounter = 0;
  let chain = Promise.resolve();
  let queryChain = Promise.resolve();
  let insideTx = false;
  const pendingQueries = new Set();

  function enqueue(fn) {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  }

  function serialQuery(...args) {
    const p = queryChain.then(() => client.query(...args), () => client.query(...args));
    queryChain = p.catch(() => {});
    return p;
  }

  function makeClientProxy() {
    const commitHooks = [];
    return {
      commitHooks,
      query: (...args) => serialQuery(...args),
      onCommit: fn => {
        if (typeof fn === 'function') commitHooks.push(fn);
      },
      transaction: async fn => runSavepoint(fn),
    };
  }

  async function runSavepoint(fn) {
    const sp = `sp_rb_${++spCounter}`;
    const proxy = makeClientProxy();
    await serialQuery(`SAVEPOINT ${sp}`);
    try {
      const result = await fn(proxy);
      await serialQuery(`RELEASE SAVEPOINT ${sp}`);
      for (const hook of proxy.commitHooks) {
        await hook();
      }
      return result;
    } catch (err) {
      await serialQuery(`ROLLBACK TO SAVEPOINT ${sp}`);
      await serialQuery(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
      throw err;
    }
  }

  return {
    query(...args) {
      if (insideTx) {
        return serialQuery(...args);
      }
      const p = enqueue(() => serialQuery(...args));
      pendingQueries.add(p);
      p.finally(() => pendingQueries.delete(p));
      return p;
    },
    transaction(fn) {
      if (insideTx) {
        return runSavepoint(fn);
      }
      return enqueue(async () => {
        insideTx = true;
        try {
          return await runSavepoint(fn);
        } finally {
          insideTx = false;
        }
      });
    },
    async flush() {
      while (pendingQueries.size > 0) {
        await Promise.allSettled([...pendingQueries]);
      }
      await chain;
    },
  };
}

function rawRequest(app, method, url, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
    });
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { ...headers };
    let bodyBuf = null;
    if (payload !== undefined) {
      if (Buffer.isBuffer(payload)) {
        bodyBuf = payload;
      } else {
        bodyBuf = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
        if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
      }
      req.headers['content-length'] = String(bodyBuf.length);
    }
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString();
      const [head, ...bodyParts] = raw.split('\r\n\r\n');
      const responseHeaders = {};
      for (const line of head.split('\r\n').slice(1)) {
        const idx = line.indexOf(':');
        if (idx !== -1) responseHeaders[line.slice(0, idx).toLowerCase()] = line.slice(idx + 1).trim();
      }
      const text = bodyParts.join('\r\n\r\n');
      socket.destroy();
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      resolve({ status: res.statusCode, headers: responseHeaders, body: parsed });
    });
    app(req, res);
    if (bodyBuf) req.push(bodyBuf);
    req.complete = true;
    req.push(null);
  });
}

function buildMultipartBody({ fields = {}, fileField = 'file', filename, mimeType, buffer }) {
  const boundary = `----PmfRbBoundary${randomUUID().replace(/-/g, '')}`;
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`));
  parts.push(buffer);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: Buffer.concat(parts),
  };
}

test('Real PostgreSQL rollback integration across all core workflows via createApiRouter', { skip: process.env.RUN_WORKFLOW_ROLLBACK_TEST !== '1' }, async () => {
  assert.ok(process.env.WORKFLOW_ROLLBACK_DATABASE_URL, 'WORKFLOW_ROLLBACK_DATABASE_URL must be set explicitly');
  const client = new Client({
    connectionString: process.env.WORKFLOW_ROLLBACK_DATABASE_URL,
    connectionTimeoutMillis: 8000,
  });

  const suffix = randomUUID().slice(0, 8);
  const ids = {
    sale: randomUUID(),
    sale2: randomUUID(),
    admin: randomUUID(),
    ketoan: randomUUID(),
    quanly: randomUUID(),
    dangky: randomUUID(),
    model: randomUUID(),
    variant: randomUUID(),
    color: randomUUID(),
    vehicle1: randomUUID(),
    vehicle2: randomUUID(),
    vehicle3: randomUUID(),
    directOrder: randomUUID(),
  };

  let db;
  let apiRouter;
  await client.connect();
  try {
    await client.query('BEGIN');

    // a) Verify live dangky role exists in public.roles
    const rolesRes = await client.query('SELECT id, code FROM public.roles');
    const roleByCode = new Map(rolesRes.rows.map(r => [r.code, r.id]));
    for (const code of ['admin', 'dangky', 'ketoan', 'quanly', 'sale']) {
      assert.ok(roleByCode.has(code), `Expected role ${code} in public.roles`);
    }

    const pwHash = await hashPassword('RollbackSecret123!');
    const testUsers = [
      [ids.sale, `rb_sale1_${suffix}`, 'Rollback Sale 1', 'sale'],
      [ids.sale2, `rb_sale2_${suffix}`, 'Rollback Sale 2', 'sale'],
      [ids.admin, `rb_admin_${suffix}`, 'Rollback Admin', 'admin'],
      [ids.ketoan, `rb_ketoan_${suffix}`, 'Rollback Ketoan', 'ketoan'],
      [ids.quanly, `rb_quanly_${suffix}`, 'Rollback Quanly', 'quanly'],
      [ids.dangky, `rb_dangky_${suffix}`, 'Rollback Dangky', 'dangky'],
    ];
    for (const [uid, username, fullName, roleCode] of testUsers) {
      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active, must_change_password) VALUES ($1, $2, $3, $4, true, false)',
        [uid, username, pwHash, fullName]
      );
      await client.query(
        'INSERT INTO public.user_roles (user_id, role_id, assigned_at) VALUES ($1, $2, now())',
        [uid, roleByCode.get(roleCode)]
      );
    }

    const modelCode = `RB-MOD-${suffix}`;
    const variantCode = `RB-VAR-${suffix}`;
    const colorCode = `RB-COL-${suffix}`;
    await client.query('INSERT INTO public.vehicle_models (id, code, name, is_active) VALUES ($1, $2, $3, true)', [ids.model, modelCode, `Rollback Model ${suffix}`]);
    await client.query('INSERT INTO public.vehicle_variants (id, model_id, model_code, name, ws_price, is_active) VALUES ($1, $2, $3, $4, 820000000.00, true)', [ids.variant, ids.model, variantCode, `Rollback Variant ${suffix}`]);
    await client.query('INSERT INTO public.colors (id, code, name, is_active) VALUES ($1, $2, $3, true)', [ids.color, colorCode, `Rollback Color ${suffix}`]);
    await client.query('INSERT INTO public.variant_colors (variant_id, color_id, is_active) VALUES ($1, $2, true)', [ids.variant, ids.color]);

    for (const [vid, tagName] of [[ids.vehicle1, '01'], [ids.vehicle2, '02'], [ids.vehicle3, '03']]) {
      await client.query(
        `INSERT INTO public.vehicles (id, variant_id, color_id, internal_code, vin, engine_number, model_year, source_status, availability_status, location)
         VALUES ($1, $2, $3, $4, $5, $6, 2026, 'Sẵn', 'available', 'Kho RB')`,
        [vid, ids.variant, ids.color, `RB-IC-${suffix}-${tagName}`, `RBVIN${suffix.toUpperCase()}${tagName}`, `RBENG${suffix}${tagName}`]
      );
    }

    db = createSavepointRollbackDb(client);
    const storageMem = new Map();
    const memoryStorage = {
      async upload(bucket, key, buf, mime) { storageMem.set(`${bucket}/${key}`, { buf: Buffer.from(buf), mime }); },
      async download(bucket, key) { return storageMem.get(`${bucket}/${key}`)?.buf || null; },
      async remove(bucket, key) { storageMem.delete(`${bucket}/${key}`); },
    };

    const config = loadConfig({
      DATABASE_URL: process.env.WORKFLOW_ROLLBACK_DATABASE_URL,
      CSRF_SECRET: 'r'.repeat(32),
      IDEMPOTENCY_SECRET: 'i'.repeat(32),
      ALLOWED_ORIGINS: 'http://localhost:3000',
      COOKIE_SECURE: 'false',
    });

    const authStore = createAuthStore(db);
    apiRouter = createApiRouter({
      db,
      authStore,
      config,
      overrides: { storage: memoryStorage, disableRealtime: true },
    });
    const app = createApp({ config, store: authStore, db, apiRouter });

    const sessions = {};
    async function login(label, username) {
      const res = await rawRequest(app, 'POST', '/api/v1/auth/login', { username, password: 'RollbackSecret123!' }, { origin: 'http://localhost:3000' });
      assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(res.body)}`);
      sessions[label] = {
        userId: res.body.data.user.id,
        cookie: res.headers['set-cookie'].split(';')[0],
        csrf: res.body.data.csrfToken,
      };
    }
    await login('sale', `rb_sale1_${suffix}`);
    await login('sale2', `rb_sale2_${suffix}`);
    await login('admin', `rb_admin_${suffix}`);
    await login('ketoan', `rb_ketoan_${suffix}`);
    await login('quanly', `rb_quanly_${suffix}`);
    await login('dangky', `rb_dangky_${suffix}`);

    async function call(role, method, url, body, { ifMatch, idem = true, headers = {} } = {}) {
      const sess = sessions[role];
      const h = {
        origin: 'http://localhost:3000',
        cookie: sess.cookie,
        ...headers,
      };
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        h['x-csrf-token'] = sess.csrf;
        if (idem && !h['idempotency-key']) h['idempotency-key'] = randomUUID();
      }
      if (ifMatch) h['if-match'] = ifMatch;
      const res = await rawRequest(app, method, url, body, h);
      await db.flush();
      return res;
    }

    async function uploadFile(role, accessScope, filename, mimeType, buffer) {
      const sess = sessions[role];
      const mp = buildMultipartBody({ fields: { accessScope }, filename, mimeType, buffer });
      const res = await rawRequest(app, 'POST', '/api/v1/files', mp.body, {
        origin: 'http://localhost:3000',
        cookie: sess.cookie,
        'x-csrf-token': sess.csrf,
        'content-type': mp.contentType,
      });
      await db.flush();
      assert.equal(res.status, 201, `File upload failed: ${JSON.stringify(res.body)}`);
      return res.body.data.id;
    }

    // b) DB-level payment_requests_one_confirmed_deposit_per_order -> 23505 & PaymentService -> 409 DEPOSIT_ALREADY_CONFIRMED
    const custDirect = randomUUID();
    await db.query("INSERT INTO public.customers (id, customer_type, legal_name, created_by) VALUES ($1, 'individual', 'DB Check Cust', $2)", [custDirect, ids.sale]);
    await db.query(
      "INSERT INTO public.sales_orders (id, order_code, customer_id, sale_id, purchase_type, variant_id, color_id, sale_price, status) VALUES ($1, $2, $3, $4, 'cash', $5, $6, '500000000.00', 'new')",
      [ids.directOrder, `SO-DBCHK-${suffix}`, custDirect, ids.sale, ids.variant, ids.color]
    );
    await db.query("INSERT INTO public.payment_requests (order_id, payment_type, amount, requested_by, status) VALUES ($1, 'deposit', 50000000.00, $2, 'confirmed')", [ids.directOrder, ids.sale]);
    await assert.rejects(
      db.transaction(tx => tx.query("INSERT INTO public.payment_requests (order_id, payment_type, amount, requested_by, status) VALUES ($1, 'deposit', 50000000.00, $2, 'confirmed')", [ids.directOrder, ids.sale])),
      err => err.code === '23505' && err.constraint === 'payment_requests_one_confirmed_deposit_per_order'
    );
    const secondDepPending = (await db.query("INSERT INTO public.payment_requests (order_id, payment_type, amount, requested_by, status) VALUES ($1, 'deposit', 50000000.00, $2, 'pending') RETURNING id, version", [ids.directOrder, ids.sale])).rows[0];
    const directPaymentService = createPaymentService({
      store: {
        ...createPaymentStore(db),
        hasOtherConfirmedDeposit: async () => false, // force hitting DB unique index 23505
      },
      authorize: async () => 'all',
      authorizeOrder: async () => true,
      verifyFile: async () => true,
      idempotency: { run: async (_ctx, fn) => db.transaction(fn) },
      recordAudit: async () => {},
      recordEvent: async () => {},
      canViewEvidence: async () => true,
      applyDisbursement: async () => true,
    });
    await assert.rejects(
      directPaymentService.decide(ids.ketoan, secondDepPending.id, 'confirm', { confirmedAmount: '50000000.00' }, `"${secondDepPending.id}:${secondDepPending.version}"`, randomUUID()),
      err => err.status === 409 && err.code === 'DEPOSIT_ALREADY_CONFIRMED'
    );

    // c) DB-level vehicle_holds_one_open_per_vehicle -> 23505 & HoldService -> 409 VEHICLE_CLAIMED
    await db.transaction(async tx => {
      await tx.query("INSERT INTO public.vehicle_holds (vehicle_id, sale_id, started_at, expires_at) VALUES ($1, $2, clock_timestamp(), clock_timestamp() + interval '30 minutes')", [ids.vehicle3, ids.sale]);
      await assert.rejects(
        tx.query("INSERT INTO public.vehicle_holds (vehicle_id, sale_id, started_at, expires_at) VALUES ($1, $2, clock_timestamp(), clock_timestamp() + interval '30 minutes')", [ids.vehicle3, ids.sale2]),
        err => err.code === '23505' && err.constraint === 'vehicle_holds_one_open_per_vehicle'
      );
      throw new Error('ROLLBACK_HOLD_TEST');
    }).catch(e => { if (e.message !== 'ROLLBACK_HOLD_TEST') throw e; });

    const rawHoldService = createHoldService({
      db,
      store: { ...createHoldStore(db), openForVehicle: async () => null, claims: async () => false },
      authorize: async () => true,
      executeIdempotent: async ({ run }) => db.transaction(run),
      recordEvent: async () => {},
    });
    const firstDirectHold = await rawHoldService.start(ids.sale, randomUUID(), ids.vehicle3);
    await assert.rejects(
      rawHoldService.start(ids.sale2, randomUUID(), ids.vehicle3),
      err => err.status === 409 && err.code === 'VEHICLE_CLAIMED'
    );
    await db.query("UPDATE public.vehicle_holds SET ended_at = clock_timestamp(), end_reason = 'test_cleanup' WHERE id = $1", [firstDirectHold.data.id]);

    // d1) Real HTTP Flow 1: Hold -> Order -> Soft contract (all 4 types preview) -> CONTRACT_OUTDATED -> Submit -> 3-step Approve -> Full Pay -> VAT -> Inspection -> Registration -> Signed Handover -> Complete & Lock
    const holdRes = await call('sale', 'POST', `/api/v1/vehicles/${ids.vehicle1}/holds`, {});
    assert.equal(holdRes.status, 201);
    const holdId = holdRes.body.data.id;
    const holdConflict = await call('sale2', 'POST', `/api/v1/vehicles/${ids.vehicle1}/holds`, {});
    assert.equal(holdConflict.status, 409);

    const custIndRes = await call('sale', 'POST', '/api/v1/customers', {
      customerType: 'individual',
      legalName: `Nguyen Van RB ${suffix}`,
      phone: '0909888001',
      identityNumber: '079099001122',
      address: 'Q7 HCMC',
    });
    assert.equal(custIndRes.status, 201);
    const custIndId = custIndRes.body.data.id;

    const custCompRes = await call('sale', 'POST', '/api/v1/customers', {
      customerType: 'company',
      legalName: `Cong Ty RB ${suffix}`,
      phone: '0909888002',
      taxCode: `031${suffix}`,
      representativeName: 'Tran Giam Doc',
      representativeTitle: 'Giam doc',
      address: 'Q1 HCMC',
    });
    assert.equal(custCompRes.status, 201);
    const custCompId = custCompRes.body.data.id;

    // Verify soft contract generation & preview for remaining 3 combinations (individual_bank_loan, company_cash, company_bank_loan)
    for (const [custId, pType, expectedTpl] of [
      [custIndId, 'bank_loan', 'individual_bank_loan'],
      [custCompId, 'cash', 'company_cash'],
      [custCompId, 'bank_loan', 'company_bank_loan'],
    ]) {
      const o = await call('sale', 'POST', '/api/v1/orders', {
        customerId: custId, purchaseType: pType, variantId: ids.variant, colorId: ids.color, salePrice: '850000000.00',
      });
      assert.equal(o.status, 201);
      const doc = await call('sale', 'POST', `/api/v1/orders/${o.body.data.id}/documents`, { documentType: 'contract' }, { ifMatch: o.headers.etag });
      assert.equal(doc.status, 201);
      const ver = await call('sale', 'POST', `/api/v1/documents/${doc.body.data.id}/versions`, {}, { ifMatch: doc.headers.etag });
      assert.equal(ver.status, 201);
      assert.equal(ver.body.data.templateCode, expectedTpl);
      const prev = await call('sale', 'GET', `/api/v1/document-versions/${ver.body.data.id}/preview`);
      assert.equal(prev.status, 200);
      assert.equal(prev.body.data.templateCode, expectedTpl);
      assert.ok(prev.body.data.snapshot.templateMeta.clauses.length > 0);
    }

    // Main Flow 1 Order with holdId + 1 order item
    const order1Res = await call('sale', 'POST', '/api/v1/orders', {
      customerId: custIndId,
      purchaseType: 'cash',
      variantId: ids.variant,
      colorId: ids.color,
      salePrice: '900000000.00',
      holdId,
      note: 'Flow 1 initial note',
      items: [{ itemType: 'accessory', description: 'Phim cach nhiet', quantity: '1', unitPrice: '10000000.00' }],
    });
    assert.equal(order1Res.status, 201);
    const order1Id = order1Res.body.data.id;
    let order1Etag = order1Res.headers.etag;

    const doc1Res = await call('sale', 'POST', `/api/v1/orders/${order1Id}/documents`, { documentType: 'contract' }, { ifMatch: order1Etag });
    assert.equal(doc1Res.status, 201);
    let doc1Etag = doc1Res.headers.etag;
    const ver1Res = await call('sale', 'POST', `/api/v1/documents/${doc1Res.body.data.id}/versions`, {}, { ifMatch: doc1Etag });
    assert.equal(ver1Res.status, 201);
    assert.equal(ver1Res.body.data.templateCode, 'individual_cash');
    const prev1 = await call('sale', 'GET', `/api/v1/document-versions/${ver1Res.body.data.id}/preview`);
    assert.equal(prev1.status, 200);
    assert.equal(prev1.body.data.snapshot.vehicle.id, ids.vehicle1);

    const signedContractPdf1 = await uploadFile('sale', 'contract', 'signed-contract-1.pdf', 'application/pdf', PDF_BYTES);
    const attach1 = await call('sale', 'POST', `/api/v1/documents/${doc1Res.body.data.id}/signed-versions`, {
      fileId: signedContractPdf1,
      sourceVersionId: ver1Res.body.data.id,
      signedAt: '2026-12-01T10:00:00.000Z',
    }, { ifMatch: doc1Etag });
    assert.equal(attach1.status, 201);

    // Edit order after signing -> CONTRACT_OUTDATED (409) on submit
    const editBeforeApprove = await call('sale', 'PATCH', `/api/v1/orders/${order1Id}`, { note: 'Edited after signing' }, { ifMatch: order1Etag });
    assert.equal(editBeforeApprove.status, 200);
    order1Etag = editBeforeApprove.headers.etag;

    const outdatedSubmit = await call('sale', 'POST', `/api/v1/orders/${order1Id}/submit`, {}, { ifMatch: order1Etag });
    assert.equal(outdatedSubmit.status, 409);
    assert.equal(outdatedSubmit.body.error.code, 'CONTRACT_OUTDATED');

    // Refresh contract version + re-sign after edit
    const doc1Refetch = await call('sale', 'GET', `/api/v1/documents/${doc1Res.body.data.id}`);
    doc1Etag = doc1Refetch.headers.etag;
    const ver1bRes = await call('sale', 'POST', `/api/v1/documents/${doc1Res.body.data.id}/versions`, {}, { ifMatch: doc1Etag });
    assert.equal(ver1bRes.status, 201);
    const signedContractPdf2 = await uploadFile('sale', 'contract', 'signed-contract-2.pdf', 'application/pdf', PDF_BYTES);
    const attach2 = await call('sale', 'POST', `/api/v1/documents/${doc1Res.body.data.id}/signed-versions`, {
      fileId: signedContractPdf2,
      sourceVersionId: ver1bRes.body.data.id,
      signedAt: '2026-12-01T10:05:00.000Z',
    }, { ifMatch: doc1Etag });
    assert.equal(attach2.status, 201);

    // Deposit + remaining full payment
    const dep1 = await call('sale', 'POST', `/api/v1/orders/${order1Id}/payment-requests`, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    assert.equal(dep1.status, 201);
    const dep1Confirm = await call('ketoan', 'POST', `/api/v1/payment-requests/${dep1.body.data.id}/confirm`, {
      confirmedAmount: '50000000.00',
    }, { ifMatch: dep1.headers.etag });
    assert.equal(dep1Confirm.status, 200);

    const submit1 = await call('sale', 'POST', `/api/v1/orders/${order1Id}/submit`, {}, { ifMatch: order1Etag });
    assert.equal(submit1.status, 200);
    order1Etag = submit1.headers.etag;

    const s1 = await call('ketoan', 'POST', `/api/v1/orders/${order1Id}/approval-steps/1/approve`, {}, { ifMatch: order1Etag });
    assert.equal(s1.status, 200);
    order1Etag = s1.headers.etag;

    // Edit blocked after step 1 approved
    const blockedEdit = await call('sale', 'PATCH', `/api/v1/orders/${order1Id}`, { note: 'Blocked edit' }, { ifMatch: order1Etag });
    assert.equal(blockedEdit.status, 409);

    const s2 = await call('admin', 'POST', `/api/v1/orders/${order1Id}/approval-steps/2/approve`, {}, { ifMatch: order1Etag });
    assert.equal(s2.status, 200);
    order1Etag = s2.headers.etag;

    const s3 = await call('quanly', 'POST', `/api/v1/orders/${order1Id}/approval-steps/3/approve`, {}, { ifMatch: order1Etag });
    assert.equal(s3.status, 200);
    order1Etag = s3.headers.etag;

    // Remaining payment = 900,000,000 + 10,000,000 - 50,000,000 = 860,000,000
    const rem1 = await call('sale', 'POST', `/api/v1/orders/${order1Id}/payment-requests`, {
      paymentType: 'installment', amount: '860000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    assert.equal(rem1.status, 201);
    const rem1Confirm = await call('ketoan', 'POST', `/api/v1/payment-requests/${rem1.body.data.id}/confirm`, {
      confirmedAmount: '860000000.00',
    }, { ifMatch: rem1.headers.etag });
    assert.equal(rem1Confirm.status, 200);

    // VAT invoice
    const invReq = await call('sale', 'POST', `/api/v1/orders/${order1Id}/invoice-requests`, { note: 'Xuat HD GTGT' });
    assert.equal(invReq.status, 201);
    const invComplete = await call('ketoan', 'POST', `/api/v1/invoice-requests/${invReq.body.data.id}/complete`, {
      invoiceNumber: `HD-RB-${suffix}`, issuedDate: '2026-12-01',
    }, { ifMatch: invReq.headers.etag });
    assert.equal(invComplete.status, 200);

    // Handover create + inspection photo & confirm
    const hoRes = await call('sale', 'POST', `/api/v1/orders/${order1Id}/handover`, { note: 'Ban giao xe' }, { ifMatch: order1Etag });
    assert.equal(hoRes.status, 201);
    let hoEtag = hoRes.headers.etag;
    const hoId = hoRes.body.data.id;

    const inspPhotoId = await uploadFile('sale', 'handover', 'inspection.png', 'image/png', PNG_BYTES);
    const inspConfirm = await call('sale', 'POST', `/api/v1/handovers/${hoId}/inspection`, { fileId: inspPhotoId }, { ifMatch: hoEtag });
    assert.equal(inspConfirm.status, 200);
    hoEtag = inspConfirm.headers.etag;

    // Registration (assign -> accept -> complete with plate & resultFileId by dangky user)
    const regCreate = await call('sale', 'POST', `/api/v1/orders/${order1Id}/registration-case`, { note: 'Dang ky bien so' });
    assert.equal(regCreate.status, 201);
    const regId = regCreate.body.data.id;
    let regEtag = regCreate.headers.etag;

    const regAssign = await call('admin', 'POST', `/api/v1/registration-cases/${regId}/assign`, { assignedTo: ids.dangky }, { ifMatch: regEtag });
    assert.equal(regAssign.status, 200);
    regEtag = regAssign.headers.etag;

    const regAccept = await call('dangky', 'POST', `/api/v1/registration-cases/${regId}/accept`, {}, { ifMatch: regEtag });
    assert.equal(regAccept.status, 200);
    regEtag = regAccept.headers.etag;

    const regResultFileId = await uploadFile('dangky', 'registration-result', 'bien-so.jpg', 'image/jpeg', JPG_BYTES);
    const regComplete = await call('dangky', 'PATCH', `/api/v1/registration-cases/${regId}`, {
      licensePlate: `51K-99${suffix.slice(0, 3).toUpperCase()}`,
      resultFileId: regResultFileId,
      status: 'completed',
    }, { ifMatch: regEtag });
    assert.equal(regComplete.status, 200);
    assert.equal(regComplete.body.data.status, 'completed');

    // Signed handover document + complete & lock order
    const hoDocOrder = await call('sale', 'GET', `/api/v1/orders/${order1Id}`);
    order1Etag = hoDocOrder.headers.etag;
    const hoDoc = await call('sale', 'POST', `/api/v1/orders/${order1Id}/documents`, { documentType: 'handover' }, { ifMatch: order1Etag });
    assert.equal(hoDoc.status, 201);

    const readyBeforeSigned = await call('sale', 'GET', `/api/v1/handovers/${hoId}/readiness`);
    assert.equal(readyBeforeSigned.status, 200);
    assert.equal(readyBeforeSigned.body.data.ready, false);
    assert.deepEqual(readyBeforeSigned.body.data.blockers.map(b => b.code), ['HANDOVER_SIGNED_DOCUMENT_UNMET']);

    const hoSignedFileId = await uploadFile('sale', 'handover', 'handover-signed.pdf', 'application/pdf', PDF_BYTES);
    const hoSigned = await call('sale', 'POST', `/api/v1/documents/${hoDoc.body.data.id}/signed-versions`, {
      fileId: hoSignedFileId, signedAt: '2026-12-01T11:00:00.000Z',
    }, { ifMatch: hoDoc.headers.etag });
    assert.equal(hoSigned.status, 201);

    const readyRes = await call('sale', 'GET', `/api/v1/handovers/${hoId}/readiness`);
    assert.equal(readyRes.status, 200);
    assert.equal(readyRes.body.data.ready, true);
    assert.deepEqual(readyRes.body.data.blockers, []);

    const hoComplete = await call('sale', 'POST', `/api/v1/handovers/${hoId}/complete`, {
      handoverAt: '2026-12-01T11:30:00.000Z',
      signedDocumentId: hoDoc.body.data.id,
    }, { ifMatch: hoEtag });
    assert.equal(hoComplete.status, 200);
    assert.equal(hoComplete.body.data.status, 'delivered');

    // Subsequent update blocked 409
    const afterLockOrder = await call('sale', 'GET', `/api/v1/orders/${order1Id}`);
    assert.equal(afterLockOrder.body.data.status, 'delivered');
    const lockedPatch = await call('sale', 'PATCH', `/api/v1/orders/${order1Id}`, { note: 'Should fail' }, { ifMatch: afterLockOrder.headers.etag });
    assert.equal(lockedPatch.status, 409);

    // d2) VehicleImportService preview (invalid 'OK' row blocked with 422, valid .xlsx commit -> auto-FIFO proposal!) + Exception proposal
    // Create 2 waiting orders (W1 earlier confirmed deposit, W2 later confirmed deposit)
    async function createApprovedWaitingOrder(label, depAmt = '50000000.00') {
      const o = await call('sale', 'POST', '/api/v1/orders', {
        customerId: custIndId, purchaseType: 'cash', variantId: ids.variant, colorId: ids.color, salePrice: '880000000.00', note: label,
      });
      assert.equal(o.status, 201);
      const oid = o.body.data.id;
      const d = await call('sale', 'POST', `/api/v1/orders/${oid}/documents`, { documentType: 'contract' }, { ifMatch: o.headers.etag });
      const v = await call('sale', 'POST', `/api/v1/documents/${d.body.data.id}/versions`, {}, { ifMatch: d.headers.etag });
      const f = await uploadFile('sale', 'contract', `${label}.pdf`, 'application/pdf', PDF_BYTES);
      await call('sale', 'POST', `/api/v1/documents/${d.body.data.id}/signed-versions`, { fileId: f, sourceVersionId: v.body.data.id, signedAt: '2026-12-01T09:00:00.000Z' }, { ifMatch: d.headers.etag });
      const p = await call('sale', 'POST', `/api/v1/orders/${oid}/payment-requests`, { paymentType: 'deposit', amount: depAmt, paymentDate: '2026-12-01', method: 'cash' });
      await call('ketoan', 'POST', `/api/v1/payment-requests/${p.body.data.id}/confirm`, { confirmedAmount: depAmt }, { ifMatch: p.headers.etag });
      const sub = await call('sale', 'POST', `/api/v1/orders/${oid}/submit`, {}, { ifMatch: o.headers.etag });
      assert.equal(sub.status, 200);
      const st1 = await call('ketoan', 'POST', `/api/v1/orders/${oid}/approval-steps/1/approve`, {}, { ifMatch: sub.headers.etag });
      assert.equal(st1.status, 200);
      return { id: oid, etag: st1.headers.etag };
    }
    const w1 = await createApprovedWaitingOrder('W1');
    const w2 = await createApprovedWaitingOrder('W2');

    // Invalid XLSX ('OK' sourceStatus) -> preview has errorRows=1, commit fails 422
    const badXlsx = buildXlsxFromRows([
      TEMPLATE_HEADERS,
      [`RB-BAD-${suffix}`, `RBBADVIN${suffix}`, `RBBADENG${suffix}`, variantCode, '', colorCode, '', 'OK', 2026, '2026-12-01', 'Kho Q7', 'Bad'],
    ]);
    const badMp = buildMultipartBody({ filename: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: badXlsx });
    const badPrev = await rawRequest(app, 'POST', '/api/v1/vehicle-imports/preview', badMp.body, {
      origin: 'http://localhost:3000',
      cookie: sessions.admin.cookie,
      'x-csrf-token': sessions.admin.csrf,
      'content-type': badMp.contentType,
    });
    await db.flush();
    assert.equal(badPrev.status, 200);
    assert.equal(badPrev.body.data.errorRows, 1);
    assert.equal(badPrev.body.data.canCommit, false);
    const badCommit = await call('admin', 'POST', `/api/v1/vehicle-imports/${badPrev.body.data.importId}/commit`, {});
    assert.equal(badCommit.status, 422);

    // Valid XLSX ('Sẵn') -> commit creates vehicle AND auto-creates FIFO proposal for W1!
    const goodXlsx = buildXlsxFromRows([
      TEMPLATE_HEADERS,
      [`RB-IMP-${suffix}`, `RBIMPVIN${suffix}`, `RBIMPENG${suffix}`, variantCode, '', colorCode, '', 'Sẵn', 2026, '2026-12-01', 'Kho Q7', 'Good'],
    ]);
    const goodMp = buildMultipartBody({ filename: 'good.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: goodXlsx });
    const goodPrev = await rawRequest(app, 'POST', '/api/v1/vehicle-imports/preview', goodMp.body, {
      origin: 'http://localhost:3000',
      cookie: sessions.admin.cookie,
      'x-csrf-token': sessions.admin.csrf,
      'content-type': goodMp.contentType,
    });
    await db.flush();
    assert.equal(goodPrev.status, 200);
    assert.equal(goodPrev.body.data.canCommit, true);
    const goodCommit = await call('admin', 'POST', `/api/v1/vehicle-imports/${goodPrev.body.data.importId}/commit`, {});
    assert.equal(goodCommit.status, 200);
    assert.equal(goodCommit.body.data.createdCount, 1);
    assert.equal(goodCommit.body.data.autoProposals.length, 1);
    const propId = goodCommit.body.data.autoProposals[0].data.id;
    let propEtag = goodCommit.body.data.autoProposals[0].etag;
    assert.equal(goodCommit.body.data.autoProposals[0].data.order_id, w1.id);

    // Exception proposal for W2 -> Manager approves -> Admin explicitly approves proposal -> W2 gets vehicle & Admin step 2
    const excReq = await call('admin', 'POST', `/api/v1/vehicle-proposals/${propId}/exceptions`, {
      targetOrderId: w2.id, reason: 'Uu tien khach VIP',
    }, { ifMatch: propEtag });
    assert.equal(excReq.status, 201);
    propEtag = excReq.headers.etag;
    const excId = excReq.body.data.exception.id;

    const excApprove = await call('quanly', 'POST', `/api/v1/vehicle-proposals/${propId}/exceptions/${excId}/approved`, { reason: 'Dong y ngoai le' }, { ifMatch: propEtag });
    assert.equal(excApprove.status, 200);
    propEtag = excApprove.headers.etag;
    // Vehicle is NOT allocated yet until Admin calls approve
    assert.equal((await db.query('SELECT count(*)::int AS n FROM public.vehicle_allocations WHERE order_id = $1', [w2.id])).rows[0].n, 0);

    const propApprove = await call('admin', 'POST', `/api/v1/vehicle-proposals/${propId}/approve`, {}, { ifMatch: propEtag });
    assert.equal(propApprove.status, 200);
    assert.equal(propApprove.body.data.allocation.order_id, w2.id);

    // d3) Bank loan step 3 block + loan approval + disbursement gate
    const holdLoan = await call('sale', 'POST', `/api/v1/vehicles/${ids.vehicle2}/holds`, {});
    assert.equal(holdLoan.status, 201);
    const loanOrd = await call('sale', 'POST', '/api/v1/orders', {
      customerId: custIndId, purchaseType: 'bank_loan', variantId: ids.variant, colorId: ids.color, salePrice: '800000000.00', holdId: holdLoan.body.data.id,
    });
    assert.equal(loanOrd.status, 201);
    const loanOrdId = loanOrd.body.data.id;
    const loanDoc = await call('sale', 'POST', `/api/v1/orders/${loanOrdId}/documents`, { documentType: 'contract' }, { ifMatch: loanOrd.headers.etag });
    const loanVer = await call('sale', 'POST', `/api/v1/documents/${loanDoc.body.data.id}/versions`, {}, { ifMatch: loanDoc.headers.etag });
    const loanFile = await uploadFile('sale', 'contract', 'loan-contract.pdf', 'application/pdf', PDF_BYTES);
    await call('sale', 'POST', `/api/v1/documents/${loanDoc.body.data.id}/signed-versions`, { fileId: loanFile, sourceVersionId: loanVer.body.data.id, signedAt: '2026-12-01T10:00:00.000Z' }, { ifMatch: loanDoc.headers.etag });
    const loanDep = await call('sale', 'POST', `/api/v1/orders/${loanOrdId}/payment-requests`, { paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer' });
    await call('ketoan', 'POST', `/api/v1/payment-requests/${loanDep.body.data.id}/confirm`, { confirmedAmount: '50000000.00' }, { ifMatch: loanDep.headers.etag });
    const loanSub = await call('sale', 'POST', `/api/v1/orders/${loanOrdId}/submit`, {}, { ifMatch: loanOrd.headers.etag });
    const loanS1 = await call('ketoan', 'POST', `/api/v1/orders/${loanOrdId}/approval-steps/1/approve`, {}, { ifMatch: loanSub.headers.etag });
    const loanS2 = await call('admin', 'POST', `/api/v1/orders/${loanOrdId}/approval-steps/2/approve`, {}, { ifMatch: loanS1.headers.etag });
    assert.equal(loanS2.status, 200);

    // Step 3 blocked 422 before loan dossier created
    const blockedStep3 = await call('quanly', 'POST', `/api/v1/orders/${loanOrdId}/approval-steps/3/approve`, {}, { ifMatch: loanS2.headers.etag });
    assert.equal(blockedStep3.status, 422);

    const loanGet0 = await call('sale', 'GET', `/api/v1/orders/${loanOrdId}/bank-loan`);
    const loanPut1 = await call('sale', 'PUT', `/api/v1/orders/${loanOrdId}/bank-loan`, { bankName: 'VPBank', status: 'reviewing' }, { ifMatch: loanGet0.headers.etag });
    assert.equal(loanPut1.status, 200);
    const loanS3 = await call('quanly', 'POST', `/api/v1/orders/${loanOrdId}/approval-steps/3/approve`, {}, { ifMatch: loanS2.headers.etag });
    assert.equal(loanS3.status, 200);

    // d4) Soft deletion + refund flow (on W2, which is step-2 approved with confirmed deposit 50M)
    const w2Fresh = await call('sale', 'GET', `/api/v1/orders/${w2.id}`);
    const delReq = await call('sale', 'POST', `/api/v1/orders/${w2.id}/deletion-requests`, { reason: 'Khach doi y' }, { ifMatch: w2Fresh.headers.etag });
    assert.equal(delReq.status, 201);
    const delApprove = await call('quanly', 'POST', `/api/v1/order-deletion-requests/${delReq.body.data.id}/approve`, {}, { ifMatch: delReq.headers.etag });
    assert.equal(delApprove.status, 200);

    const refCreate = await call('sale', 'POST', `/api/v1/orders/${w2.id}/refunds`, { reason: 'Hoan coc do xoa don' });
    assert.equal(refCreate.status, 201);
    const refApprove = await call('quanly', 'POST', `/api/v1/refunds/${refCreate.body.data.id}/approve`, {}, { ifMatch: refCreate.headers.etag });
    assert.equal(refApprove.status, 200);
    const refEvidence = await uploadFile('ketoan', 'refund', 'refund-proof.pdf', 'application/pdf', PDF_BYTES);
    const refComplete = await call('ketoan', 'POST', `/api/v1/refunds/${refCreate.body.data.id}/complete`, { evidenceFileId: refEvidence }, { ifMatch: refApprove.headers.etag });
    assert.equal(refComplete.status, 200);
    assert.equal(refComplete.body.data.status, 'completed');
  } finally {
    if (apiRouter) apiRouter.close();
    if (db) await db.flush().catch(() => {});
    await client.query('ROLLBACK').catch(() => {});
    const [uLeft, vLeft, oLeft, iLeft] = await Promise.all([
      client.query('SELECT count(*)::int AS c FROM public.users WHERE id = ANY($1::uuid[])', [[ids.sale, ids.sale2, ids.admin, ids.ketoan, ids.quanly, ids.dangky]]),
      client.query('SELECT count(*)::int AS c FROM public.vehicles WHERE id = ANY($1::uuid[]) OR vin LIKE $2', [[ids.vehicle1, ids.vehicle2, ids.vehicle3], `RB%${suffix.toUpperCase()}%`]),
      client.query('SELECT count(*)::int AS c FROM public.sales_orders WHERE sale_id = ANY($1::uuid[])', [[ids.sale, ids.sale2]]),
      client.query('SELECT count(*)::int AS c FROM public.vehicle_imports WHERE uploaded_by = $1', [ids.admin]),
    ]);
    await client.end();
    assert.equal(uLeft.rows[0].c, 0, 'users fixture leaked');
    assert.equal(vLeft.rows[0].c, 0, 'vehicles fixture leaked');
    assert.equal(oLeft.rows[0].c, 0, 'sales_orders fixture leaked');
    assert.equal(iLeft.rows[0].c, 0, 'vehicle_imports fixture leaked');
  }
});
