const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { Duplex } = require('node:stream');
const http = require('node:http');

const { createHandoverService } = require('../src/modules/handovers/service');
const { createHandoverRouter } = require('../src/modules/handovers/router');

const actorId = '11111111-1111-4111-8111-111111111111';
const otherActorId = '22222222-2222-4222-8222-222222222222';
const orderId = '33333333-3333-4333-8333-333333333333';
const handoverId = '44444444-4444-4444-8444-444444444444';
const itemId = '55555555-5555-4555-8555-555555555555';
const signedDocId = '66666666-6666-4666-8666-666666666666';
const idempotencyKey = '77777777-7777-4777-8777-777777777777';

function setupFixture() {
  let orderRow = {
    id: orderId,
    sale_id: actorId,
    version: '1',
    status: 'contract_signed',
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z'
  };

  let handoverRow = {
    id: handoverId,
    order_id: orderId,
    sale_id: actorId,
    vehicle_id: null,
    status: 'not_prepared',
    handover_at: null,
    signed_document_id: null,
    note: 'Initial note',
    version: '1',
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z'
  };

  let itemRow = {
    id: itemId,
    handover_id: handoverId,
    item_code: 'EXTERIOR_CLEAN',
    description: 'Clean exterior',
    result: null,
    confirmed_by: null,
    note: null,
    version: '1',
    created_at: '2026-11-28T00:00:00Z',
    updated_at: '2026-11-28T00:00:00Z'
  };

  const events = [];

  const store = {
    async order(_client, _scope, id) {
      return id === orderId ? orderRow : null;
    },
    async byOrder(_client, _scope, oId) {
      return oId === orderId ? handoverRow : null;
    },
    async handover(_client, _scope, id) {
      return id === handoverId ? handoverRow : null;
    },
    async item(_client, _scope, id) {
      return id === itemId ? itemRow : null;
    },
    async checklist(_client, _scope, hId) {
      return hId === handoverId ? [itemRow] : [];
    },
    async create(_client, order, actor, input) {
      handoverRow = {
        id: handoverId,
        order_id: order.id,
        sale_id: actor,
        vehicle_id: null,
        status: 'not_prepared',
        handover_at: null,
        signed_document_id: null,
        note: input.note ?? null,
        version: '1',
        created_at: '2026-11-28T00:00:00Z',
        updated_at: '2026-11-28T00:00:00Z'
      };
      return handoverRow;
    },
    async updateNote(_client, id, version, note) {
      if (id !== handoverId || version !== handoverRow.version) return null;
      handoverRow = { ...handoverRow, note, version: String(Number(version) + 1) };
      return handoverRow;
    },
    async hasIssuedInvoice() { return true; },
    async hasActiveAllocation() { return true; },
    async ownsInspectionPhoto() { return true; },
    async confirmInspection(_client, id, version, actor, fileId) {
      if (id !== handoverId || version !== handoverRow.version) return null;
      handoverRow = { ...handoverRow, inspection_confirmed_by: actor, inspection_confirmed_at: '2026-11-28T00:00:00Z', inspection_photo_file_id: fileId, version: String(Number(version) + 1) };
      return handoverRow;
    },
    async updateItem(_client, id, version, actor, input) {
      if (id !== itemId || version !== itemRow.version) return null;
      itemRow = {
        ...itemRow,
        result: input.result !== undefined ? input.result : itemRow.result,
        confirmed_by: input.result !== undefined ? (input.result === null ? null : actor) : itemRow.confirmed_by,
        note: input.note !== undefined ? input.note : itemRow.note,
        version: String(Number(version) + 1)
      };
      return itemRow;
    },
    async completeOrder(_client, id) { if (id !== orderId) return null; orderRow = { ...orderRow, status: 'delivered', locked_at: '2026-11-28', completed_at: '2026-11-28' }; return orderRow; },
    async complete(_client, id, version, input) {
      if (id !== handoverId || version !== handoverRow.version) return null;
      handoverRow = {
        ...handoverRow,
        status: 'delivered',
        handover_at: input.handoverAt,
        signed_document_id: input.signedDocumentId,
        note: input.note ?? handoverRow.note,
        version: String(Number(version) + 1)
      };
      return handoverRow;
    }
  };

  const db = {
    query: async () => ({ rows: [] }),
    transaction: async (fn) => fn({})
  };

  const executeIdempotent = async ({ actor, key, run }) => {
    return run({});
  };

  const assertOrderVersion = async () => true;
  const assertHandoverEditable = async () => true;
  const assertChecklistUpdate = async () => true;

  let conditionConfig = {
    payment: { configured: true, passed: true },
    documents: { configured: true, passed: true },
    vehicle: { configured: true, passed: true },
    signedDocument: { configured: true, passed: true },
    checklist: { configured: true, passed: true }
  };

  const checkConditions = async () => ({
    approved: true,
    conditions: conditionConfig
  });

  const recordEvents = async (_client, event) => {
    events.push(event);
  };

  const service = createHandoverService({
    db,
    store,
    executeIdempotent,
    assertOrderVersion,
    assertHandoverEditable,
    assertChecklistUpdate,
    checkConditions,
    recordEvents
  });

  return {
    service,
    store,
    events,
    getHandover: () => handoverRow,
    getOrder: () => orderRow,
    getItem: () => itemRow,
    setConditionConfig: (cfg) => { conditionConfig = cfg; }
  };
}

test('Handover dependencies validation', () => {
  assert.throws(() => createHandoverService({}), /Handover dependencies required/);
  assert.throws(() => createHandoverRouter({}), /Handover security dependencies required/);
});

test('byOrder and get return DTO with ETag', async () => {
  const { service } = setupFixture();
  const policy = { scope: { kind: 'sale', userId: actorId } };

  const byOrd = await service.byOrder(policy, orderId);
  assert.equal(byOrd.data.id, handoverId);
  assert.equal(byOrd.etag, `"${handoverId}:1"`);

  const detail = await service.get(policy, handoverId);
  assert.equal(detail.data.id, handoverId);
  assert.equal(detail.etag, `"${handoverId}:1"`);

  // Invalid policy
  await assert.rejects(service.get({ scope: { kind: 'unknown' } }, handoverId), e => e.status === 403);
  // Not found
  await assert.rejects(service.get(policy, '00000000-0000-4000-8000-000000000000'), e => e.status === 404);
});

test('create handover requires sale scope, idempotency key and valid input', async () => {
  const { service, events } = setupFixture();
  const policy = { scope: { kind: 'sale', userId: actorId } };

  const res = await service.create(policy, actorId, idempotencyKey, orderId, '"33333333-3333-4333-8333-333333333333:1"', { note: 'Bàn giao xe Ranger' });
  assert.equal(res.data.id, handoverId);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'handover.created');

  // Forbidden if another sale tries to create
  await assert.rejects(
    service.create(policy, otherActorId, idempotencyKey, orderId, null, {}),
    e => e.status === 403
  );
});

test('update requires valid If-Match and updates note', async () => {
  const { service, events } = setupFixture();
  const policy = { scope: { kind: 'sale', userId: actorId } };

  // Missing If-Match
  await assert.rejects(
    service.update(policy, actorId, handoverId, null, { note: 'Updated note' }),
    e => e.status === 428
  );

  // Stale version
  await assert.rejects(
    service.update(policy, actorId, handoverId, `"${handoverId}:999"`, { note: 'Updated note' }),
    e => e.status === 412
  );

  // Success
  const res = await service.update(policy, actorId, handoverId, `"${handoverId}:1"`, { note: 'Updated note' });
  assert.equal(res.data.note, 'Updated note');
  assert.equal(res.etag, `"${handoverId}:2"`);
  assert.equal(events.some(e => e.type === 'handover.updated'), true);
});

test('checklist and item operations', async () => {
  const { service, events } = setupFixture();
  const policy = { scope: { kind: 'all' } };

  const list = await service.checklist(policy, handoverId);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, itemId);

  const itemRes = await service.getItem(policy, itemId);
  assert.equal(itemRes.data.id, itemId);
  assert.equal(itemRes.etag, `"${itemId}:1"`);

  await assert.rejects(
    service.updateItem(
      { scope: { kind: 'sale', userId: actorId } },
      actorId,
      itemId,
      `"${itemId}:1"`,
      { result: 'passed' }
    ),
    e => e.status === 422 && e.code === 'VALIDATION_ERROR'
  );

  // Update item
  const updated = await service.updateItem(
    { scope: { kind: 'sale', userId: actorId } },
    actorId,
    itemId,
    `"${itemId}:1"`,
    { result: 'pass', note: 'All clean' }
  );
  assert.equal(updated.data.result, 'pass');
  assert.equal(updated.data.confirmedBy, actorId);
  assert.equal(events.some(e => e.type === 'handover.checklist_updated'), true);
});

test('readiness check reports blockers or readiness', async () => {
  const { service, setConditionConfig } = setupFixture();
  const policy = { scope: { kind: 'all' } };

  // All pass
  const r1 = await service.readiness(policy, actorId, handoverId);
  assert.equal(r1.ready, true);
  assert.equal(r1.blockers.length, 0);

  // Unconfigured
  setConditionConfig({
    payment: { configured: false, passed: false },
    documents: { configured: true, passed: true },
    vehicle: { configured: true, passed: true },
    signedDocument: { configured: true, passed: true },
    checklist: { configured: true, passed: true }
  });
  const r2 = await service.readiness(policy, actorId, handoverId);
  assert.equal(r2.ready, false);
  assert.equal(r2.blockers[0].code, 'BUSINESS_RULE_UNCONFIGURED');

  // Condition unmet (e.g. payment not passed)
  setConditionConfig({
    payment: { configured: true, passed: false },
    documents: { configured: true, passed: true },
    vehicle: { configured: true, passed: true },
    signedDocument: { configured: true, passed: true },
    checklist: { configured: true, passed: true }
  });
  const r3 = await service.readiness(policy, actorId, handoverId);
  assert.equal(r3.ready, false);
  assert.equal(r3.blockers[0].code, 'HANDOVER_PAYMENT_UNMET');
});

test('complete requires valid date, document ID and met conditions', async () => {
  const { service, events, setConditionConfig, getOrder } = setupFixture();
  const policy = { scope: { kind: 'sale', userId: actorId } };

  // Invalid date
  await assert.rejects(
    service.complete(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, {
      handoverAt: 'invalid-date',
      signedDocumentId: signedDocId
    }),
    e => e.status === 422
  );

  // Blocked by condition
  setConditionConfig({
    payment: { configured: true, passed: false },
    documents: { configured: true, passed: true },
    vehicle: { configured: true, passed: true },
    signedDocument: { configured: true, passed: true },
    checklist: { configured: true, passed: true }
  });
  await assert.rejects(
    service.complete(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, {
      handoverAt: '2026-11-28T16:00:00Z',
      signedDocumentId: signedDocId
    }),
    e => e.status === 422 && e.code === 'BUSINESS_RULE_UNMET'
  );

  // Valid complete
  setConditionConfig({
    payment: { configured: true, passed: true },
    documents: { configured: true, passed: true },
    vehicle: { configured: true, passed: true },
    signedDocument: { configured: true, passed: true },
    checklist: { configured: true, passed: true }
  });

  const res = await service.complete(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, {
    handoverAt: '2026-11-28T16:00:00Z',
    signedDocumentId: signedDocId,
    note: 'Completed successfully'
  });

  assert.equal(res.data.status, 'delivered');
  assert.equal(getOrder().status, 'delivered');
  assert.ok(getOrder().locked_at);
  assert.ok(getOrder().completed_at);
  assert.equal(res.data.signedDocumentId, signedDocId);
  assert.equal(events.some(e => e.type === 'handover.delivered'), true);
});

test('inspection requires an issued invoice and a photo owned by the sale', async () => {
  const { service, store } = setupFixture();
  const policy = { scope: { kind: 'sale', userId: actorId } };
  store.hasIssuedInvoice = async () => false;
  await assert.rejects(service.confirmInspection(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, { fileId: signedDocId }), e => e.code === 'BUSINESS_RULE_UNMET');
  store.hasIssuedInvoice = async () => true;
  store.ownsInspectionPhoto = async () => false;
  await assert.rejects(service.confirmInspection(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, { fileId: signedDocId }), e => e.code === 'NOT_FOUND');
  store.ownsInspectionPhoto = async () => true;
  store.hasActiveAllocation = async () => false;
  await assert.rejects(service.confirmInspection(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, { fileId: signedDocId }), e => e.code === 'BUSINESS_RULE_UNMET');
  store.hasActiveAllocation = async () => true;
  const result = await service.confirmInspection(policy, actorId, idempotencyKey, handoverId, `"${handoverId}:1"`, { fileId: signedDocId });
  assert.equal(result.data.inspectionConfirmedBy, actorId);
  assert.equal(result.data.inspectionPhotoFileId, signedDocId);
});

function request(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(c, _e, cb) { chunks.push(Buffer.from(c)); cb(); }
    });
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = headers;
    if (body !== undefined) {
      const json = JSON.stringify(body);
      req.headers['content-type'] = 'application/json';
      req.headers['content-length'] = String(Buffer.byteLength(json));
    }
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString();
      socket.destroy();
      resolve({ status: res.statusCode, raw });
    });
    app(req, res);
    if (body) req.push(JSON.stringify(body));
    req.complete = true;
    req.push(null);
  });
}

test('router enforces authentication and CSRF', async () => {
  const { service } = setupFixture();
  const app = express();
  app.use(express.json());

  const authenticate = (req, res, next) => {
    if (!req.headers.authorization) return res.sendStatus(401);
    req.auth = { user: { id: actorId } };
    next();
  };
  const csrf = (req, res, next) => req.headers['x-csrf-token'] === 'ok' ? next() : res.sendStatus(403);
  const resolvePolicy = async (_req, _action) => ({ scope: { kind: 'sale', userId: actorId } });

  app.use(createHandoverRouter({
    service,
    authenticate,
    verifyCsrf: csrf,
    resolvePolicy
  }));

  // Unauthorized
  assert.equal((await request(app, 'GET', `/handovers/${handoverId}`)).status, 401);

  // Authenticated GET
  assert.equal((await request(app, 'GET', `/handovers/${handoverId}`, undefined, { authorization: 'token' })).status, 200);

  // Mutation without CSRF
  assert.equal((await request(app, 'PATCH', `/handovers/${handoverId}`, { note: 'test' }, { authorization: 'token' })).status, 403);

  // Mutation with CSRF
  assert.equal((await request(app, 'PATCH', `/handovers/${handoverId}`, { note: 'test' }, {
    authorization: 'token',
    'x-csrf-token': 'ok',
    'if-match': `"${handoverId}:1"`
  })).status, 200);
});
