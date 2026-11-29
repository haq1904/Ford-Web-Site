const test = require('node:test');
const assert = require('node:assert/strict');
const { createIdempotency } = require('../src/shared/idempotency');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createDealService } = require('../src/modules/deals/service');
const { createFordOrderService } = require('../src/modules/ford-orders/service');

function memoryDb() {
  let records = new Map();
  let queue = Promise.resolve();
  return {
    transaction(fn) {
      const run = async () => {
        const draft = new Map([...records].map(([key, value]) => [key, { ...value }]));
        const client = {
          async query(sql, params) {
            const key = `${params[0]}:${params[1]}`;
            if (sql.includes('INSERT INTO')) {
              if (!draft.has(key)) draft.set(key, { request_hash: params[2], completed_at: null });
              return { rows: [] };
            }
            if (sql.includes('SELECT request_hash')) return { rows: [draft.get(key)] };
            if (sql.includes('UPDATE public.api_idempotency')) {
              Object.assign(draft.get(key), {
                response_status: params[2],
                response_body: JSON.parse(params[3]),
                response_headers: JSON.parse(params[4]),
                completed_at: 'now',
              });
              return { rows: [] };
            }
            throw new Error('Unexpected query');
          },
        };
        const result = await fn(client);
        records = draft;
        return result;
      };
      const result = queue.then(run);
      queue = result.catch(() => {});
      return result;
    },
  };
}

const baseReq = {
  actorId: '25f16916-fd73-4db5-b2d9-d12d400ed7e1',
  key: '25f16916-fd73-4db5-b2d9-d12d400ed7e2',
  method: 'POST',
  path: '/api/v1/orders',
  body: { customerId: '25f16916-fd73-4db5-b2d9-d12d400ed7e3', note: 'test' },
};

test('createIdempotency normalizes nested Date objects to ISO strings on first call and replay', async () => {
  const execute = createIdempotency({ db: memoryDb(), secret: 'x'.repeat(32) });
  const createdAt = new Date('2026-11-28T09:15:30.123Z');
  const updatedAt = new Date('2026-11-28T10:00:00.000Z');
  const nullProto = Object.create(null);
  nullProto.stampedAt = createdAt;
  nullProto.omitted = undefined;

  let runs = 0;
  const work = async () => {
    runs += 1;
    return {
      status: 201,
      headers: { Location: '/api/v1/orders/1' },
      body: {
        data: {
          id: '1',
          createdAt,
          updatedAt,
          ignored: undefined,
          items: [createdAt, undefined, nullProto],
        },
      },
    };
  };

  const first = await execute(baseReq, work);
  const replay = await execute(baseReq, work);

  assert.equal(runs, 1);
  assert.equal(first.replayed, false);
  assert.equal(replay.replayed, true);
  assert.deepEqual(first.body, {
    data: {
      createdAt: '2026-11-28T09:15:30.123Z',
      items: ['2026-11-28T09:15:30.123Z', null, { stampedAt: '2026-11-28T09:15:30.123Z' }],
      id: '1',
      updatedAt: '2026-11-28T10:00:00.000Z',
    },
  });
  assert.deepEqual(replay.body, first.body);
  assert.equal(typeof first.body.data.createdAt, 'string');
  assert.equal(Object.hasOwn(first.body.data, 'ignored'), false);

  await assert.rejects(
    execute({ ...baseReq, body: { ...baseReq.body, note: 'changed' } }, work),
    e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT'
  );
});

test('createIdempotency keeps strict request canonical validation and rejects non-JSON response values', async () => {
  const execute = createIdempotency({ db: memoryDb(), secret: 'x'.repeat(32) });

  await assert.rejects(
    execute({ ...baseReq, body: { when: new Date('2026-11-28T00:00:00Z') } }, async () => ({ status: 200, body: {} })),
    TypeError
  );
  await assert.rejects(
    execute({ ...baseReq, body: { buf: Buffer.from('abc') } }, async () => ({ status: 200, body: {} })),
    TypeError
  );

  class CustomThing {}
  for (const badBody of [
    undefined,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    10n,
    Buffer.from('bin'),
    new Date('invalid'),
    new CustomThing(),
    { fn: () => {} },
  ]) {
    await assert.rejects(
      execute(baseReq, async () => ({ status: 200, body: badBody })),
      TypeError
    );
  }
});

test('vehicles, deals, and ford-orders DTOs normalize pg Date timestamps to ISO while keeping date columns YYYY-MM-DD', async () => {
  const id = '6fc0fbdd-f57e-43ad-b3e5-d4249022030f';
  const actor = { id: '6fc0fbdd-f57e-43ad-b3e5-d4249022030e' };
  const ts = new Date('2026-11-28T08:09:10.000Z');
  const localMidnightDate = new Date(2026, 10, 28);

  const vehicleService = createVehicleService({
    store: {
      async get() {
        return {
          id,
          variant_id: id,
          color_id: id,
          vin: 'VIN01',
          engine_number: null,
          model_year: 2026,
          source_status: 'ordered',
          availability_status: 'free',
          estimated_arrival_date: new Date('2026-12-05T00:00:00.000Z'),
          actual_arrival_date: null,
          location: 'Kho Q7',
          note: null,
          version: '1',
          created_at: ts,
          updated_at: ts,
        };
      },
      async list() { return { rows: [], total: 0 }; },
      async create() { return {}; },
      async update() { return {}; },
      async history() { return { rows: [], total: 0 }; },
      async stock() { return []; },
    },
    policy: {
      canRead: async () => true,
      canListAll: async () => true,
      canCreate: async () => true,
      canUpdate: async () => true,
      allowTransition: async () => true,
      allowBatchQuantity: async () => true,
      canReadHistory: async () => true,
      canViewStock: async () => true,
    },
  });
  const vehicle = await vehicleService.get(actor, 'vehicles', id);
  assert.equal(vehicle.data.createdAt, '2026-11-28T08:09:10.000Z');
  assert.equal(vehicle.data.updatedAt, '2026-11-28T08:09:10.000Z');
  assert.equal(vehicle.data.estimatedArrivalDate, '2026-12-05');

  const dealService = createDealService({
    store: {
      async get() {
        return {
          id,
          created_at: ts,
          updated_at: ts,
          customer_id: null,
          contact_phone: '0901234567',
          assigned_sale_id: actor.id,
          status: 'new',
          interested_variant_id: null,
          closed_reason: null,
          created_by: actor.id,
          version: '1',
        };
      },
      async list() { return { rows: [], total: 0 }; },
      async duplicate() { return { count: 0, own: false }; },
      async create() { return {}; },
      async change() { return { kind: 'ok' }; },
      async history() { return { rows: [], total: 0 }; },
    },
    authorize: async () => 'own',
    verifyCustomer: async () => true,
  });
  const deal = await dealService.get(actor.id, id);
  assert.equal(deal.data.createdAt, '2026-11-28T08:09:10.000Z');
  assert.equal(deal.data.updatedAt, '2026-11-28T08:09:10.000Z');

  const fordOrderService = createFordOrderService({
    db: { transaction: async fn => fn({}) },
    store: {
      async list() { return { rows: [], total: 0 }; },
      async get() {
        return {
          id,
          created_at: ts,
          updated_at: ts,
          request_number: 'FORD-20261128-TEST',
          ship_to: null,
          document_send_to: null,
          offset_amount: null,
          deduct_amount: null,
          actual_paid: null,
          bank_details: null,
          request_date: localMidnightDate,
          status: 'draft',
          created_by: actor.id,
          exported_at: ts,
          note: null,
          version: '1',
        };
      },
      async getItems() {
        return [{
          id,
          created_at: ts,
          updated_at: ts,
          request_id: id,
          variant_id: id,
          color_id: id,
          model_code_snapshot: 'RNG',
          model_description_snapshot: 'Ranger',
          color_code_snapshot: 'BLK',
          color_description_snapshot: 'Black',
          quantity: 1,
          ws_price: '100.00',
          line_total: '100.00',
        }];
      },
      async resolveVariantColor() { return null; },
      async create() { return {}; },
      async update() { return {}; },
      async markExported() { return {}; },
    },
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
    executeIdempotent: async ({ run }) => run({}),
    recordAudit: async () => {},
  });
  const fordOrder = await fordOrderService.get(actor, id);
  assert.equal(fordOrder.data.createdAt, '2026-11-28T08:09:10.000Z');
  assert.equal(fordOrder.data.updatedAt, '2026-11-28T08:09:10.000Z');
  assert.equal(fordOrder.data.exportedAt, '2026-11-28T08:09:10.000Z');
  assert.equal(fordOrder.data.requestDate, '2026-11-28');
  assert.equal(fordOrder.data.items[0].createdAt, '2026-11-28T08:09:10.000Z');
  assert.equal(fordOrder.data.items[0].updatedAt, '2026-11-28T08:09:10.000Z');
});
