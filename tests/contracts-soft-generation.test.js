const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const { Duplex } = require('node:stream');
const {
  resolveApprovedTemplate,
  DEFAULT_CONTRACT_TEMPLATE_REGISTRY,
} = require('../src/modules/contracts/templates');
const {
  createDocumentWorkflowHooks,
  assertCurrentSignedContract,
} = require('../src/modules/documents/workflow-hooks');
const { createDocumentService } = require('../src/modules/documents/service');
const { createDocumentRouter } = require('../src/modules/documents/router');
const { createPaymentService } = require('../src/modules/payments/service');

const saleId = '11111111-1111-4111-8111-111111111111';
const otherSaleId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const customerId = '44444444-4444-4444-8444-444444444444';
const docId = '55555555-5555-4555-8555-555555555555';
const fileId = '66666666-6666-4666-8666-666666666666';
const keyBase = '77777777-7777-4777-8777-77777777777';
const accountantId = '88888888-8888-4888-8888-888888888888';
const paymentId = '99999999-9999-4999-8999-999999999999';

function request(app, method, url, body) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const sock = new Duplex({ read() {}, write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); } });
    const req = new http.IncomingMessage(sock);
    req.method = method;
    req.url = url;
    req.headers = {};
    const payload = body === undefined ? null : JSON.stringify(body);
    if (payload) {
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(payload));
    }
    const res = new http.ServerResponse(req);
    res.assignSocket(sock);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString().split('\r\n\r\n').slice(1).join('\r\n\r\n');
      sock.destroy();
      resolve({ status: res.statusCode, headers: res.getHeaders(), body: raw ? JSON.parse(raw) : null });
    });
    app(req, res);
    if (payload) req.push(payload);
    req.complete = true;
    req.push(null);
  });
}

function buildMockHarness({ customerType = 'individual', purchaseType = 'cash', price = '950000000.00', items = [] } = {}) {
  const state = {
    customerType,
    purchaseType,
    price,
    items,
    approvedSteps: 0,
    doc: {
      id: docId,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      order_id: orderId,
      document_type: 'contract',
      document_number: 'HD-001',
      status: 'draft',
      created_by: saleId,
      version: '1',
    },
    versions: [],
    events: [],
    order: {
      id: orderId,
      order_code: 'PMF-2026-0001',
      customer_id: customerId,
      deal_id: null,
      sale_id: saleId,
      purchase_type: purchaseType,
      variant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      color_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      status: 'new',
    },
  };

  const tx = {
    async query(sql, values) {
      if (/FROM public\.order_approval_steps/.test(sql)) {
        return { rowCount: state.approvedSteps, rows: state.approvedSteps ? [{}] : [] };
      }
      if (/SELECT customer_type FROM public\.customers/.test(sql)) {
        return { rowCount: 1, rows: [{ customer_type: state.customerType }] };
      }
      if (/FROM public\.sales_orders o JOIN public\.customers c/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            id: orderId,
            order_code: state.order.order_code,
            customer_id: customerId,
            deal_id: null,
            sale_id: saleId,
            purchase_type: state.purchaseType,
            variant_id: state.order.variant_id,
            color_id: state.order.color_id,
            sale_price: state.price,
            estimated_delivery_date: '2026-12-20',
            note: null,
            customer_type: state.customerType,
            legal_name: state.customerType === 'company' ? 'Cong ty TNHH Phu My' : 'Nguyen Van A',
            phone: '0909123456',
            email: 'khach@example.com',
            address: 'TP.HCM',
            identity_number: state.customerType === 'individual' ? '079090000001' : null,
            tax_code: state.customerType === 'company' ? '0312345678' : null,
            representative_name: state.customerType === 'company' ? 'Tran Van B' : null,
            representative_title: state.customerType === 'company' ? 'Giam doc' : null,
          }],
        };
      }
      if (/FROM public\.order_items/.test(sql)) {
        return { rowCount: state.items.length, rows: state.items };
      }
      if (/FROM public\.vehicle_variants/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            id: state.order.variant_id,
            model_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            model_code: 'EV-WT-4X4',
            name: 'Everest Wildtrak 2.0L Bi-Turbo 4x4',
            description: 'SUV 7 cho',
            model_family_code: 'EVEREST',
            model_name: 'Ford Everest',
          }],
        };
      }
      if (/FROM public\.colors/.test(sql)) {
        return { rowCount: 1, rows: [{ id: state.order.color_id, code: 'BLACK', name: 'Den' }] };
      }
      if (/FROM public\.vehicles/.test(sql)) {
        return {
          rowCount: 1,
          rows: [{
            id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
            vin: 'RL0FXXMA2S1234567',
            engine_number: 'ENG123456',
            model_year: 2026,
            internal_code: 'PMF-V001',
            location: 'Kho Quan 7',
          }],
        };
      }
      if (/FROM public\.stored_files/.test(sql)) {
        return { rowCount: 1, rows: [{}] };
      }
      if (/SELECT v\.data_snapshot FROM public\.documents d/.test(sql)) {
        const signed = [...state.versions].reverse().find(v => v.is_signed);
        return { rowCount: signed ? 1 : 0, rows: signed ? [{ data_snapshot: signed.data_snapshot }] : [] };
      }
      throw new Error(`Unexpected query in test: ${sql} (${JSON.stringify(values)})`);
    },
  };

  const inScope = (scope) => scope.kind === 'all' || scope.userId === saleId;
  const store = {
    async order(_c, scope, id) {
      return inScope(scope) && id === orderId ? { ...state.order, purchase_type: state.purchaseType } : null;
    },
    async document(_c, scope, id) {
      return inScope(scope) && id === docId ? { ...state.doc } : null;
    },
    async documentVersion(_c, scope, id) {
      if (!inScope(scope)) return null;
      const found = state.versions.find(v => v.id === id);
      return found ? { ...found } : null;
    },
    async documentVersionForDocument(_c, documentId, id) {
      if (documentId !== docId) return null;
      const found = state.versions.find(v => v.id === id);
      return found ? { ...found } : null;
    },
    async listDocuments() { return [{ ...state.doc }]; },
    async listVersions() { return state.versions.map(v => ({ ...v })); },
    async nextVersion() { return state.versions.length + 1; },
    async insertVersion(_c, documentId, actor, input, snapshot, versionNumber) {
      const id = `00000000-0000-4000-8000-${String(versionNumber).padStart(12, '0')}`;
      const row = {
        id,
        created_at: '2026-12-01T01:00:00Z',
        updated_at: '2026-12-01T01:00:00Z',
        document_id: documentId,
        version_number: versionNumber,
        template_code: input.templateCode ?? null,
        data_snapshot: snapshot,
        file_id: input.fileId ?? null,
        is_signed: false,
        signed_at: null,
        created_by: actor,
        version: '1',
      };
      state.versions.push(row);
      return { ...row };
    },
    async insertSignedVersion(_c, documentId, actor, input, snapshot, versionNumber) {
      const id = `00000000-0000-4000-8000-${String(versionNumber).padStart(12, '0')}`;
      const row = {
        id,
        created_at: '2026-12-01T02:00:00Z',
        updated_at: '2026-12-01T02:00:00Z',
        document_id: documentId,
        version_number: versionNumber,
        template_code: input.templateCode ?? null,
        data_snapshot: snapshot,
        file_id: input.fileId,
        is_signed: true,
        signed_at: input.signedAt,
        created_by: actor,
        version: '1',
      };
      state.versions.push(row);
      return { ...row };
    },
  };

  const hooks = createDocumentWorkflowHooks({ templateRegistry: DEFAULT_CONTRACT_TEMPLATE_REGISTRY });
  const service = createDocumentService({
    db: { transaction: async fn => fn(tx), query: tx.query },
    store,
    executeIdempotent: async ({ run }) => run(tx),
    assertOrderVersion: async () => true,
    ...hooks,
    recordEvents: async (_c, event) => state.events.push(event),
  });

  return { state, tx, hooks, service };
}

test('DEFAULT_CONTRACT_TEMPLATE_REGISTRY is deeply frozen with all 4 approved official templates', () => {
  assert.equal(Object.isFrozen(DEFAULT_CONTRACT_TEMPLATE_REGISTRY), true);
  for (const [customerType, purchaseType, code] of [
    ['individual', 'cash', 'individual_cash'],
    ['individual', 'bank_loan', 'individual_bank_loan'],
    ['company', 'cash', 'company_cash'],
    ['company', 'bank_loan', 'company_bank_loan'],
  ]) {
    const entry = DEFAULT_CONTRACT_TEMPLATE_REGISTRY[code];
    assert.ok(entry);
    assert.equal(Object.isFrozen(entry), true);
    assert.equal(Object.isFrozen(entry.clauses), true);
    assert.equal(Object.isFrozen(entry.clauses[0]), true);
    assert.equal(entry.approved, true);
    assert.equal(entry.version, 'pmf-2026.1');
    assert.match(entry.sha256, /^[0-9a-f]{64}$/);
    const resolved = resolveApprovedTemplate(customerType, purchaseType, DEFAULT_CONTRACT_TEMPLATE_REGISTRY);
    assert.equal(resolved.code, code);
    assert.equal(resolved.version, 'pmf-2026.1');
    assert.equal(resolved.sha256, entry.sha256);
    assert.equal(resolved.templateId, entry.templateId);
  }
});

test('all 4 customerType x purchaseType combinations generate soft contracts with rich snapshot', async () => {
  const cases = [
    ['individual', 'cash', 'individual_cash'],
    ['individual', 'bank_loan', 'individual_bank_loan'],
    ['company', 'cash', 'company_cash'],
    ['company', 'bank_loan', 'company_bank_loan'],
  ];
  for (let i = 0; i < cases.length; i++) {
    const [customerType, purchaseType, expectedCode] = cases[i];
    const { state, service } = buildMockHarness({ customerType, purchaseType });
    const salePolicy = { scope: { kind: 'sale', userId: saleId } };
    const created = await service.createVersion(salePolicy, saleId, `${keyBase}${i + 1}`, docId, `"${docId}:1"`, {});
    assert.equal(created.data.templateCode, expectedCode);
    assert.equal(Object.hasOwn(created.data, 'dataSnapshot'), false);
    const saved = state.versions[0].data_snapshot;
    assert.equal(saved.documentType, 'contract');
    assert.equal(saved.order.customer_type, customerType);
    assert.equal(saved.order.purchase_type, purchaseType);
    assert.equal(saved.variant.model_code, 'EV-WT-4X4');
    assert.equal(saved.color.code, 'BLACK');
    assert.equal(saved.vehicle.vin, 'RL0FXXMA2S1234567');
    assert.equal(saved.templateMeta.code, expectedCode);
    assert.equal(saved.templateMeta.version, 'pmf-2026.1');
    assert.equal(saved.templateMeta.title, DEFAULT_CONTRACT_TEMPLATE_REGISTRY[expectedCode].title);
    assert.ok(Array.isArray(saved.templateMeta.clauses));
  }
});

test('mismatched templateCode is rejected and handover createVersion stays unconfigured', async () => {
  const { state, service } = buildMockHarness({ customerType: 'individual', purchaseType: 'cash' });
  const salePolicy = { scope: { kind: 'sale', userId: saleId } };
  await assert.rejects(
    service.createVersion(salePolicy, saleId, `${keyBase}1`, docId, `"${docId}:1"`, { templateCode: 'company_bank_loan' }),
    { status: 422, code: 'BUSINESS_RULE_UNMET' }
  );
  assert.equal(state.versions.length, 0);

  state.doc.document_type = 'handover';
  await assert.rejects(
    service.createVersion(salePolicy, saleId, `${keyBase}2`, docId, `"${docId}:1"`, {}),
    { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
  );
});

test('previewVersion and router preview return snapshot in scope and block unconfigured or missing snapshots', async () => {
  const { state, service } = buildMockHarness({ customerType: 'company', purchaseType: 'bank_loan' });
  const salePolicy = { scope: { kind: 'sale', userId: saleId } };
  const created = await service.createVersion(salePolicy, saleId, `${keyBase}1`, docId, `"${docId}:1"`, { templateCode: 'company_bank_loan' });

  const preview = await service.previewVersion(salePolicy, created.data.id);
  assert.equal(preview.data.templateCode, 'company_bank_loan');
  assert.equal(preview.data.snapshot.templateMeta.title, DEFAULT_CONTRACT_TEMPLATE_REGISTRY.company_bank_loan.title);
  assert.equal(preview.data.version.id, created.data.id);

  await assert.rejects(
    service.previewVersion({ scope: { kind: 'sale', userId: otherSaleId } }, created.data.id),
    { status: 404 }
  );

  // Legacy uploaded version with null template_code cannot be previewed as a soft contract
  state.versions.push({
    ...state.versions[0],
    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    template_code: null,
  });
  await assert.rejects(
    service.previewVersion(salePolicy, 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'),
    { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
  );

  const app = express();
  const allow = (_req, _res, next) => next();
  app.use(express.json());
  app.use(createDocumentRouter({ service, authenticate: allow, verifyCsrf: allow, resolvePolicy: async () => salePolicy }));
  app.use((e, _req, res, _next) => res.status(e.status || 500).json({ code: e.code }));
  const res = await request(app, 'GET', `/document-versions/${created.data.id}/preview`);
  assert.equal(res.status, 200);
  assert.equal(res.body.data.templateCode, 'company_bank_loan');
  assert.equal(res.body.data.snapshot.variant.model_name, 'Ford Everest');
  assert.equal(res.headers.etag, created.etag);
});

test('attachSignedVersion with sourceVersionId works for approved soft templates and assertCurrentSignedContract detects order edits', async () => {
  const { state, tx, service } = buildMockHarness({ customerType: 'individual', purchaseType: 'bank_loan' });
  const salePolicy = { scope: { kind: 'sale', userId: saleId } };
  const draft = await service.createVersion(salePolicy, saleId, `${keyBase}1`, docId, `"${docId}:1"`, {});

  const signed = await service.attachSignedVersion(salePolicy, saleId, `${keyBase}2`, docId, `"${docId}:1"`, {
    fileId,
    signedAt: '2026-12-01T08:00:00Z',
    sourceVersionId: draft.data.id,
  });
  assert.equal(signed.data.isSigned, true);
  assert.equal(signed.data.templateCode, 'individual_bank_loan');

  // Signed snapshot has soft metadata (variant, color, vehicle, templateMeta), yet assertCurrentSignedContract passes
  assert.equal(await assertCurrentSignedContract(tx, state.order), true);

  // Editing order price after signing triggers CONTRACT_OUTDATED
  state.price = '960000000.00';
  await assert.rejects(
    assertCurrentSignedContract(tx, state.order),
    { status: 409, code: 'CONTRACT_OUTDATED' }
  );

  // Unapproved sourceVersion template_code is rejected on attachSignedVersion
  const unapprovedSourceId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
  state.versions.push({
    ...state.versions[0],
    id: unapprovedSourceId,
    template_code: 'unapproved_custom_template',
    is_signed: false,
  });
  await assert.rejects(
    service.attachSignedVersion(salePolicy, saleId, `${keyBase}3`, docId, `"${docId}:1"`, {
      fileId,
      signedAt: '2026-12-01T09:00:00Z',
      sourceVersionId: unapprovedSourceId,
    }),
    { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
  );
});

test('payment service maps 23505 deposit unique index violation and allows reconciling pending payments on cancelled orders when holds are closed', async () => {
  function setupPayment({ expiredOpenHold = false, throwConstraint = false } = {}) {
    let row = {
      id: paymentId,
      created_at: '2026-12-01',
      updated_at: '2026-12-01',
      order_id: orderId,
      payment_type: 'deposit',
      amount: '50000000.00',
      payment_date: null,
      method: 'bank_transfer',
      evidence_file_id: null,
      requested_by: saleId,
      status: 'pending',
      note: null,
      version: '1',
    };
    const cache = new Map();
    const store = {
      async get() { return { ...row }; },
      async lockOrderForPayment() { return true; },
      async lockPaymentForFinancialWrite() { return { ...row }; },
      async hasExpiredOpenHold() { return expiredOpenHold; },
      async hasOtherConfirmedDeposit() { return false; },
      async decide(_tx, actor, _id, status, body) {
        if (throwConstraint) {
          throw Object.assign(new Error('duplicate key value violates unique constraint'), {
            code: '23505',
            constraint: 'payment_requests_one_confirmed_deposit_per_order',
          });
        }
        row = { ...row, status, version: '2' };
        return {
          request: { ...row },
          confirmation: {
            id: paymentId,
            created_at: '2026-12-01',
            payment_request_id: paymentId,
            decision: status,
            confirmed_amount: body.confirmedAmount ?? null,
            actor_id: actor,
            reason: body.reason ?? null,
            evidence_note: null,
            decided_at: '2026-12-01',
          },
        };
      },
    };
    const service = createPaymentService({
      store,
      authorize: async (actor) => (actor === accountantId ? 'all' : null),
      authorizeOrder: async () => true,
      verifyFile: async () => true,
      canViewEvidence: async () => true,
      recordAudit: async () => {},
      recordEvent: async () => {},
      idempotency: {
        async run(ctx, fn) {
          const k = `${ctx.actorId}:${ctx.key}`;
          if (!cache.has(k)) cache.set(k, await fn({}));
          return cache.get(k);
        },
      },
    });
    return service;
  }

  // Unique constraint 23505 maps to 409 DEPOSIT_ALREADY_CONFIRMED
  const conflictService = setupPayment({ throwConstraint: true });
  await assert.rejects(
    conflictService.decide(accountantId, paymentId, 'confirm', { confirmedAmount: '50000000.00' }, `"${paymentId}:1"`, `${keyBase}1`),
    { status: 409, code: 'DEPOSIT_ALREADY_CONFIRMED' }
  );

  // Expired open hold still blocks confirm
  const holdBlockedService = setupPayment({ expiredOpenHold: true });
  await assert.rejects(
    holdBlockedService.decide(accountantId, paymentId, 'confirm', { confirmedAmount: '50000000.00' }, `"${paymentId}:1"`, `${keyBase}2`),
    { status: 409, code: 'HOLD_EXPIRED' }
  );

  // Cancelled order with closed hold (hasExpiredOpenHold=false) allows confirm and reject for reconciliation
  const confirmOk = setupPayment({ expiredOpenHold: false });
  const confirmed = await confirmOk.decide(accountantId, paymentId, 'confirm', { confirmedAmount: '50000000.00' }, `"${paymentId}:1"`, `${keyBase}3`);
  assert.equal(confirmed.data.request.status, 'confirmed');

  const rejectOk = setupPayment({ expiredOpenHold: true });
  const rejected = await rejectOk.decide(accountantId, paymentId, 'reject', { reason: 'Don da huy, khong nhan coc' }, `"${paymentId}:1"`, `${keyBase}4`);
  assert.equal(rejected.data.request.status, 'rejected');
});
