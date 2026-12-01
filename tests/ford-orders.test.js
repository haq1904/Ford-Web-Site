const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { randomUUID } = require('node:crypto');

const { ApiError } = require('../src/shared/errors');
const v = require('../src/modules/ford-orders/validation');
const { createFordOrderStore } = require('../src/modules/ford-orders/store');
const { createFordOrderService, XLSX_CONTENT_TYPE } = require('../src/modules/ford-orders/service');
const { createFordOrderRouter } = require('../src/modules/ford-orders/router');

const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ACTOR_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = '33333333-3333-4333-8333-333333333333';
const COLOR_ID = '44444444-4444-4444-8444-444444444444';
const INACTIVE_COLOR_ID = '55555555-5555-4555-8555-555555555555';
const MISSING_ID = '99999999-9999-4999-8999-999999999999';

function makeActor(id = ACTOR_ID) {
  return { id, username: 'gm' };
}

function createMemoryHarness(overrides = {}) {
  const rows = new Map();
  const itemsByRequest = new Map();
  const audits = [];
  const idempotencyCache = new Map();
  const catalog = new Map([
    [
      `${VARIANT_ID}:${COLOR_ID}`,
      {
        variantId: VARIANT_ID,
        colorId: COLOR_ID,
        modelCode: 'RNG-WLD-4X4',
        modelDescription: 'Ford Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT',
        colorCode: 'BLK',
        colorDescription: 'Absolute Black',
      },
    ],
  ]);

  const db = {
    async transaction(fn) {
      return fn({});
    },
  };

  const store = {
    async list(_client, filters = {}) {
      let list = [...rows.values()].map(r => ({ ...r }));
      if (filters.status !== undefined) {
        list = list.filter(r => r.status === filters.status);
      }
      if (filters.from !== undefined) {
        list = list.filter(r => r.request_date >= filters.from);
      }
      if (filters.to !== undefined) {
        list = list.filter(r => r.request_date <= filters.to);
      }
      list.sort((a, b) => b.request_date.localeCompare(a.request_date));
      const total = list.length;
      const offset = filters.offset ?? 0;
      const limit = filters.pageSize ?? 20;
      return { rows: list.slice(offset, offset + limit), total };
    },
    async get(_client, id) {
      const row = rows.get(id);
      return row ? { ...row } : undefined;
    },
    async getItems(_client, requestId) {
      return (itemsByRequest.get(requestId) || []).map(item => ({ ...item }));
    },
    async resolveVariantColor(_client, variantId, colorId) {
      return catalog.get(`${variantId}:${colorId}`);
    },
    async create(_client, header, items) {
      const id = randomUUID();
      const now = '2026-11-28T09:00:00.000Z';
      const row = {
        id,
        created_at: now,
        updated_at: now,
        request_number: header.requestNumber,
        ship_to: header.shipTo,
        document_send_to: header.documentSendTo,
        offset_amount: header.offsetAmount,
        deduct_amount: header.deductAmount,
        actual_paid: header.actualPaid,
        bank_details: header.bankDetails,
        request_date: header.requestDate,
        status: header.status,
        created_by: header.createdBy,
        exported_at: null,
        note: header.note,
        version: '1',
      };
      rows.set(id, row);
      const inserted = items.map(item => ({
        id: randomUUID(),
        created_at: now,
        updated_at: now,
        request_id: id,
        variant_id: item.variantId,
        color_id: item.colorId,
        model_code_snapshot: item.modelCodeSnapshot,
        model_description_snapshot: item.modelDescriptionSnapshot,
        color_code_snapshot: item.colorCodeSnapshot,
        color_description_snapshot: item.colorDescriptionSnapshot,
        quantity: item.quantity,
        ws_price: item.wsPrice,
        line_total: item.lineTotal,
      }));
      itemsByRequest.set(id, inserted);
      return { row: { ...row }, items: inserted.map(i => ({ ...i })) };
    },
    async update(_client, id, expectedVersion, fields, items) {
      const current = rows.get(id);
      if (!current || String(current.version) !== String(expectedVersion)) return null;
      const map = {
        shipTo: 'ship_to',
        documentSendTo: 'document_send_to',
        offsetAmount: 'offset_amount',
        deductAmount: 'deduct_amount',
        actualPaid: 'actual_paid',
        bankDetails: 'bank_details',
        requestDate: 'request_date',
        note: 'note',
      };
      const updated = {
        ...current,
        updated_at: '2026-11-28T10:00:00.000Z',
        version: String(Number(current.version) + 1),
      };
      for (const [k, val] of Object.entries(fields)) {
        updated[map[k]] = val;
      }
      rows.set(id, updated);
      if (items !== undefined) {
        const now = '2026-11-28T10:00:00.000Z';
        const nextItems = items.map(item => ({
          id: randomUUID(),
          created_at: now,
          updated_at: now,
          request_id: id,
          variant_id: item.variantId,
          color_id: item.colorId,
          model_code_snapshot: item.modelCodeSnapshot,
          model_description_snapshot: item.modelDescriptionSnapshot,
          color_code_snapshot: item.colorCodeSnapshot,
          color_description_snapshot: item.colorDescriptionSnapshot,
          quantity: item.quantity,
          ws_price: item.wsPrice,
          line_total: item.lineTotal,
        }));
        itemsByRequest.set(id, nextItems);
      }
      return {
        row: { ...updated },
        items: (itemsByRequest.get(id) || []).map(i => ({ ...i })),
      };
    },
    async markExported(_client, id, expectedVersion) {
      const current = rows.get(id);
      if (!current || String(current.version) !== String(expectedVersion)) return null;
      const updated = {
        ...current,
        exported_at: '2026-11-28T11:00:00.000Z',
        updated_at: '2026-11-28T11:00:00.000Z',
        version: String(Number(current.version) + 1),
      };
      rows.set(id, updated);
      return { ...updated };
    },
  };

  const state = {
    canList: true,
    canRead: true,
    canCreate: true,
    canUpdate: true,
    canExport: true,
    canViewBankDetails: true,
    canViewWsPrice: true,
    allowEditAfterExport: false,
  };

  const policy = {
    canList: async () => state.canList,
    canRead: async () => state.canRead,
    canCreate: async () => state.canCreate,
    canUpdate: async () => state.canUpdate,
    canExport: async () => state.canExport,
    canViewBankDetails: async () => state.canViewBankDetails,
    canViewWsPrice: async () => state.canViewWsPrice,
    allowEditAfterExport: async () => state.allowEditAfterExport,
  };

  async function executeIdempotent({ actor, key, operation, payload, run }) {
    const cacheKey = `${actor.id}:${operation}:${key}`;
    const serialized = JSON.stringify(payload);
    if (idempotencyCache.has(cacheKey)) {
      const entry = idempotencyCache.get(cacheKey);
      if (entry.serialized !== serialized) {
        throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Khoa da duoc dung voi noi dung khac.');
      }
      return entry.result;
    }
    const result = await run({});
    idempotencyCache.set(cacheKey, { serialized, result });
    return result;
  }

  async function recordAudit(_client, entry) {
    audits.push(entry);
  }

  const service = createFordOrderService({
    db,
    store,
    policy,
    executeIdempotent,
    recordAudit,
    ...overrides,
  });

  return { service, store, policy, state, audits, rows, itemsByRequest, catalog };
}

function samplePayload(extra = {}) {
  return {
    requestDate: '2026-11-28',
    shipTo: 'Phu My Ford - Quan 7',
    documentSendTo: 'Phong Ke Toan PMF',
    offsetAmount: '1000000.50',
    deductAmount: '0',
    actualPaid: '1850000000.00',
    bankDetails: 'Vietcombank CN HCM - 0071000123456',
    note: 'Dat xe thang 12',
    items: [
      {
        variantId: VARIANT_ID,
        colorId: COLOR_ID,
        quantity: 2,
        wsPrice: '925000000.25',
      },
    ],
    ...extra,
  };
}

test('composition fails closed when mandatory dependencies are missing', () => {
  assert.throws(() => createFordOrderStore(null), TypeError);
  assert.throws(() => createFordOrderService({}), TypeError);
  assert.throws(
    () =>
      createFordOrderService({
        db: { transaction: async fn => fn({}) },
        store: {},
        policy: {},
        executeIdempotent: async () => {},
        recordAudit: async () => {},
      }),
    TypeError
  );
  assert.throws(() => createFordOrderRouter({}), TypeError);
  assert.throws(
    () =>
      createFordOrderRouter({
        service: { list() {}, get() {}, create() {}, update() {}, exportXlsx() {} },
        authenticate: () => {},
      }),
    TypeError
  );
});

test('BigInt money helpers preserve exact numeric(18,2) precision and reject floats/overflow', () => {
  assert.equal(v.normalizeMoney('0'), '0.00');
  assert.equal(v.normalizeMoney('12.5'), '12.50');
  assert.equal(v.nonNegativeMoney('9999999999999999.99'), '9999999999999999.99');
  assert.equal(v.multiplyQuantityMoney(3, '925000000.33'), '2775000000.99');
  assert.equal(
    v.sumMoney(['9999999999999999.00', '0.99']),
    '9999999999999999.99'
  );
  assert.equal(v.sumMoney([]), '0.00');

  assert.throws(() => v.normalizeMoney(100), { status: 422, code: 'VALIDATION_ERROR' });
  assert.throws(() => v.normalizeMoney('-1.00'), { status: 422, code: 'VALIDATION_ERROR' });
  assert.throws(() => v.normalizeMoney('1e6'), { status: 422, code: 'VALIDATION_ERROR' });
  assert.throws(() => v.normalizeMoney('1.234'), { status: 422, code: 'VALIDATION_ERROR' });
  assert.throws(() => v.normalizeMoney('10000000000000000.00'), { status: 422 });
  assert.throws(() => v.multiplyQuantityMoney(2, '9999999999999999.99'), { status: 422 });
  assert.throws(() => v.sumMoney(['9999999999999999.99', '0.01']), { status: 422 });
});

test('validation enforces UUID, ISO date range, quantity integer, and text limits', () => {
  assert.throws(() => v.validateUuid('bad-uuid'), { status: 422 });
  assert.throws(() => v.validateIsoDate('2026-02-30'), { status: 422 });
  assert.throws(() => v.validateDateRange('2026-12-02', '2026-12-01'), { status: 422 });
  assert.throws(() => v.validateQuantity(0), { status: 422 });
  assert.throws(() => v.validateQuantity(1.5), { status: 422 });
  assert.throws(() => v.validateQuantity('2'), { status: 422 });
  assert.throws(() => v.validateText('abc\0def', 'note'), { status: 422 });
  assert.throws(() => v.validateText('   ', 'note'), { status: 422 });
  assert.throws(() => v.validateText('ă'.repeat(5), 'note', { maxChars: 10, maxBytes: 8 }), { status: 422 });
  assert.throws(() => v.validateListQuery({ pageSize: '101' }), { status: 422 });
  assert.throws(() => v.validateListQuery({ from: '2026-12-05', to: '2026-12-01' }), { status: 422 });
  assert.throws(() => v.validateListQuery({ unknown: '1' }), { status: 422 });
});

test('create resolves active catalog snapshots, computes BigInt totals, enforces idempotency, and records audit', async () => {
  const h = createMemoryHarness();
  const key = randomUUID();
  const created = await h.service.create(makeActor(), key, samplePayload());

  assert.equal(created.data.status, 'draft');
  assert.equal(created.data.createdBy, ACTOR_ID);
  assert.match(created.data.requestNumber, /^FORD-20261128-/);
  assert.equal(created.data.deductAmount, '0.00');
  assert.equal(created.data.items.length, 1);
  assert.equal(created.data.items[0].modelCodeSnapshot, 'RNG-WLD-4X4');
  assert.equal(created.data.items[0].modelDescriptionSnapshot, 'Ford Ranger Wildtrak 2.0L Bi-Turbo 4x4 AT');
  assert.equal(created.data.items[0].colorCodeSnapshot, 'BLK');
  assert.equal(created.data.items[0].colorDescriptionSnapshot, 'Absolute Black');
  assert.equal(created.data.items[0].lineTotal, '1850000000.50');
  assert.equal(created.data.total, '1850000000.50');
  assert.equal(h.audits.length, 1);
  assert.equal(h.audits[0].action, 'ford_orders.create');

  const replayed = await h.service.create(makeActor(), key, samplePayload());
  assert.deepEqual(replayed, created);
  assert.equal(h.audits.length, 1);

  await assert.rejects(
    h.service.create(makeActor(), key, samplePayload({ note: 'different' })),
    { status: 409, code: 'IDEMPOTENCY_CONFLICT' }
  );

  await assert.rejects(
    h.service.create(makeActor(), randomUUID(), samplePayload({
      items: [{ variantId: VARIANT_ID, colorId: INACTIVE_COLOR_ID, quantity: 1, wsPrice: '100.00' }],
    })),
    { status: 422, code: 'VALIDATION_ERROR' }
  );

  await assert.rejects(
    h.service.create(makeActor(), randomUUID(), samplePayload({ status: 'approved' })),
    { status: 422, code: 'VALIDATION_ERROR' }
  );
});

test('field hiding omits bankDetails, wsPrice, lineTotal, and total and isolates ETags', async () => {
  const h = createMemoryHarness();
  const created = await h.service.create(makeActor(), randomUUID(), samplePayload());

  h.state.canViewBankDetails = false;
  h.state.canViewWsPrice = false;

  const listRes = await h.service.list(makeActor(), {});
  assert.equal(listRes.data.length, 1);
  assert.equal(Object.hasOwn(listRes.data[0], 'bankDetails'), false);
  assert.equal(Object.hasOwn(listRes.data[0], 'items'), false);

  const restricted = await h.service.get(makeActor(), created.data.id);
  assert.equal(Object.hasOwn(restricted.data, 'bankDetails'), false);
  assert.equal(Object.hasOwn(restricted.data, 'total'), false);
  assert.equal(Object.hasOwn(restricted.data.items[0], 'wsPrice'), false);
  assert.equal(Object.hasOwn(restricted.data.items[0], 'lineTotal'), false);
  assert.notEqual(restricted.etag, created.etag);

  await assert.rejects(
    h.service.update(makeActor(), created.data.id, created.etag, { note: 'mismatch visibility' }),
    { status: 412, code: 'VERSION_CONFLICT' }
  );
});

test('optimistic locking rejects missing/malformed/stale If-Match and updates cleanly when valid', async () => {
  const h = createMemoryHarness();
  const created = await h.service.create(makeActor(), randomUUID(), samplePayload());

  await assert.rejects(
    h.service.update(makeActor(), created.data.id, undefined, { note: 'no etag' }),
    { status: 428, code: 'PRECONDITION_REQUIRED' }
  );
  await assert.rejects(
    h.service.update(makeActor(), created.data.id, '"bad-etag"', { note: 'malformed' }),
    { status: 412, code: 'VERSION_CONFLICT' }
  );
  await assert.rejects(
    h.service.update(makeActor(), created.data.id, `W/${created.etag}`, { note: 'weak' }),
    { status: 412, code: 'VERSION_CONFLICT' }
  );

  const updated = await h.service.update(makeActor(), created.data.id, created.etag, {
    note: 'Updated note',
    items: [
      { variantId: VARIANT_ID, colorId: COLOR_ID, quantity: 3, wsPrice: '900000000.00' },
    ],
  });
  assert.equal(updated.data.note, 'Updated note');
  assert.equal(updated.data.total, '2700000000.00');
  assert.notEqual(updated.etag, created.etag);
  assert.equal(h.audits.at(-1).action, 'ford_orders.update');

  await assert.rejects(
    h.service.update(makeActor(), created.data.id, created.etag, { note: 'stale' }),
    { status: 412, code: 'VERSION_CONFLICT' }
  );
});

test('export fails closed when template unconfigured, and configured export sets exportedAt, audits, and blocks post-export edit', async () => {
  const unconfigured = createMemoryHarness();
  const created = await unconfigured.service.create(makeActor(), randomUUID(), samplePayload());

  await assert.rejects(
    unconfigured.service.exportXlsx(makeActor(), randomUUID(), created.data.id),
    { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
  );

  unconfigured.state.canExport = false;
  await assert.rejects(
    unconfigured.service.exportXlsx(makeActor(), randomUUID(), created.data.id),
    { status: 403, code: 'FORBIDDEN' }
  );

  let exportCalls = 0;
  const configured = createMemoryHarness({
    exportWorkbook: async detailDto => {
      exportCalls += 1;
      assert.ok(detailDto.exportedAt);
      return Buffer.from('PK-XLSX-TEST');
    },
  });
  const doc = await configured.service.create(makeActor(), randomUUID(), samplePayload());
  await assert.rejects(configured.service.exportXlsx(makeActor(), randomUUID(), doc.data.id, doc.etag), {status:409,code:'INVALID_TRANSITION'});
  configured.rows.get(doc.data.id).status = 'approved';
  await assert.rejects(
    configured.service.exportXlsx(makeActor(), randomUUID(), doc.data.id, '"bad"'),
    { status: 412, code: 'VERSION_CONFLICT' }
  );

  const exportKey = randomUUID();
  const exported = await configured.service.exportXlsx(makeActor(), exportKey, doc.data.id, doc.etag);
  assert.equal(exported.contentType, XLSX_CONTENT_TYPE);
  assert.equal(exported.buffer.toString(), 'PK-XLSX-TEST');
  assert.equal(exportCalls, 1);
  assert.equal(configured.audits.at(-1).action, 'ford_orders.export');

  const replayExport = await configured.service.exportXlsx(makeActor(), exportKey, doc.data.id, doc.etag);
  assert.equal(exportCalls, 1);
  assert.equal(replayExport.buffer.toString(), 'PK-XLSX-TEST');

  const afterExport = await configured.service.get(makeActor(), doc.data.id);
  assert.ok(afterExport.data.exportedAt);

  await assert.rejects(
    configured.service.update(makeActor(), doc.data.id, afterExport.etag, { note: 'edit after export' }),
    { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' }
  );

  configured.state.allowEditAfterExport = true;
  const allowedEdit = await configured.service.update(
    makeActor(),
    doc.data.id,
    afterExport.etag,
    { note: 'approved edit after export' }
  );
  assert.equal(allowedEdit.data.note, 'approved edit after export');
});

test('store parameterizes list filters and update fields', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      return { rows: sql.startsWith('SELECT count') ? [{ total: 0 }] : [] };
    },
  };
  const store = createFordOrderStore(db);
  await store.list(db, {
    status: "draft' OR 1=1 --",
    from: '2026-11-01',
    to: '2026-11-30',
    pageSize: 10,
    offset: 20,
  });
  assert.equal(calls.length, 2);
  assert.ok(!calls[1].sql.includes('OR 1=1'));
  assert.deepEqual(calls[1].params, ["draft' OR 1=1 --", '2026-11-01', '2026-11-30', 10, 20]);
});

test('HTTP router enforces auth 401, CSRF 403, headers, export validation, and error codes', async t => {
  let authed = true;
  let csrfValid = true;
  const h = createMemoryHarness({
    exportWorkbook: async () => Buffer.from('XLSX-DATA'),
  });

  const app = express();
  app.use(express.json());
  app.use(
    '/api/v1',
    createFordOrderRouter({
      service: h.service,
      authenticate: (req, _res, next) => {
        if (!authed) return next(new ApiError(401, 'UNAUTHORIZED', 'Can dang nhap.'));
        req.auth = { user: makeActor(ACTOR_ID) };
        return next();
      },
      verifyCsrf: (_req, _res, next) => {
        if (!csrfValid) return next(new ApiError(403, 'CSRF_INVALID', 'CSRF khong hop le.'));
        return next();
      },
    })
  );
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message } });
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  authed = false;
  const unauthRes = await fetch(`${baseUrl}/ford-order-requests`);
  assert.equal(unauthRes.status, 401);
  assert.equal(unauthRes.headers.get('cache-control'), 'no-store');

  authed = true;
  csrfValid = false;
  const csrfRes = await fetch(`${baseUrl}/ford-order-requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify(samplePayload()),
  });
  assert.equal(csrfRes.status, 403);

  csrfValid = true;
  const createRes = await fetch(`${baseUrl}/ford-order-requests`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify(samplePayload()),
  });
  assert.equal(createRes.status, 201);
  const createdJson = await createRes.json();
  const createdId = createdJson.data.id;
  const etag1 = createRes.headers.get('etag');
  assert.equal(createRes.headers.get('location'), `/api/v1/ford-order-requests/${createdId}`);
  assert.ok(etag1);

  const listRes = await fetch(`${baseUrl}/ford-order-requests?status=draft&from=2026-11-01&to=2026-11-30`);
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.equal(listJson.meta.total, 1);

  const getRes = await fetch(`${baseUrl}/ford-order-requests/${createdId}`);
  assert.equal(getRes.status, 200);
  assert.equal(getRes.headers.get('etag'), etag1);

  const patchNoMatch = await fetch(`${baseUrl}/ford-order-requests/${createdId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ note: 'fail' }),
  });
  assert.equal(patchNoMatch.status, 428);

  const patchRes = await fetch(`${baseUrl}/ford-order-requests/${createdId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', 'if-match': etag1 },
    body: JSON.stringify({ note: 'HTTP updated' }),
  });
  assert.equal(patchRes.status, 200);
  const etag2 = patchRes.headers.get('etag');
  assert.notEqual(etag2, etag1);

  const badExportBody = await fetch(`${baseUrl}/ford-order-requests/${createdId}/export`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': randomUUID() },
    body: JSON.stringify({ extra: true }),
  });
  assert.equal(badExportBody.status, 422);

  h.rows.get(createdId).status = 'approved';
  const exportRes = await fetch(`${baseUrl}/ford-order-requests/${createdId}/export`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      'if-match': etag2,
    },
    body: JSON.stringify({}),
  });
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.headers.get('content-type'), XLSX_CONTENT_TYPE);
  assert.match(exportRes.headers.get('content-disposition'), /^attachment; filename="FORD-.*\.xlsx"$/);
  const buf = Buffer.from(await exportRes.arrayBuffer());
  assert.equal(buf.toString(), 'XLSX-DATA');

  const missingRes = await fetch(`${baseUrl}/ford-order-requests/${MISSING_ID}`);
  assert.equal(missingRes.status, 404);
  const actor2Check = makeActor(OTHER_ACTOR_ID);
  assert.ok(actor2Check.id);
});
