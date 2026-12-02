const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createVehicleStore } = require('../src/modules/vehicles/store');
const { createVehicleService } = require('../src/modules/vehicles/service');

const rootDir = path.resolve(__dirname, '..');
const vehicleId = '6fc0fbdd-f57e-43ad-b3e5-d4249022030f';
const actor = { id: '6fc0fbdd-f57e-43ad-b3e5-d4249022030e' };

const allowAllPolicy = {
  canRead: async () => true,
  canListAll: async () => true,
  canCreate: async () => true,
  canUpdate: async () => true,
  allowTransition: async () => true,
  allowBatchQuantity: async () => true,
  canReadHistory: async () => true,
  canViewStock: async () => true,
};

test('P1-04: login.ejs uses method="post" and attaches submit handler synchronously before getMe', () => {
  const html = fs.readFileSync(path.join(rootDir, 'views', 'login.ejs'), 'utf8');

  assert.match(html, /<form[^>]*\bid="login-form"[^>]*\bmethod="post"/i);
  assert.doesNotMatch(html, /document\.addEventListener\(\s*['"]DOMContentLoaded['"]\s*,\s*async\b/);

  const submitIndex = html.indexOf("form.addEventListener('submit'");
  const getMeAwaitIndex = html.indexOf('await window.authClient.getMe()');
  assert.ok(submitIndex !== -1, 'Expected form.addEventListener(\'submit\') in login.ejs');
  assert.ok(getMeAwaitIndex !== -1, 'Expected await window.authClient.getMe() in login.ejs');
  assert.ok(submitIndex < getMeAwaitIndex, 'Submit listener must be registered before awaiting getMe()');
});

test('P2-02: createVehicleStore.list computes has_active_claim only for vehicles and leaves get/batches unchanged', async () => {
  const queries = [];
  const db = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('count(*)::integer')) {
        return { rows: [{ total: 0 }] };
      }
      return { rows: [] };
    },
    async transaction(fn) {
      return fn(this);
    },
  };
  const store = createVehicleStore(db, async () => {});

  await store.list('vehicles', { sort: 'createdAt', pageSize: 20, offset: 0 });
  const vehicleDataSql = queries.find(q => q.sql.includes('FROM public.vehicles v') && !q.sql.includes('count(*)::integer'))?.sql;
  assert.ok(vehicleDataSql, 'Expected vehicles list query');
  assert.match(vehicleDataSql, /\bhas_active_claim\b/);
  assert.match(vehicleDataSql, /public\.vehicle_holds\s+h/);
  assert.match(vehicleDataSql, /h\.ended_at IS NULL AND h\.expires_at > now\(\)/);
  assert.match(vehicleDataSql, /public\.vehicle_proposals\s+p/);
  assert.match(vehicleDataSql, /p\.status IN \('pending',\s*'exception_pending'\)/);
  assert.match(vehicleDataSql, /public\.vehicle_allocations\s+a/);
  assert.match(vehicleDataSql, /a\.released_at IS NULL/);

  queries.length = 0;
  await store.list('batches', { sort: 'createdAt', pageSize: 20, offset: 0 });
  const batchDataSql = queries.find(q => q.sql.includes('FROM public.vehicle_batches v') && !q.sql.includes('count(*)::integer'))?.sql;
  assert.ok(batchDataSql, 'Expected batches list query');
  assert.doesNotMatch(batchDataSql, /\bhas_active_claim\b/);

  queries.length = 0;
  await store.get('vehicles', vehicleId);
  assert.equal(queries.length, 1);
  assert.match(queries[0].sql, /^SELECT \* FROM public\.vehicles WHERE id=\$1$/);
});

test('P2-02: createVehicleService dto maps hasActiveClaim only when has_active_claim is present on vehicle rows', async () => {
  const baseRow = {
    id: vehicleId,
    variant_id: vehicleId,
    color_id: vehicleId,
    internal_code: 'PMF-001',
    vin: 'VIN01',
    engine_number: null,
    model_year: 2026,
    source_status: 'Sẵn',
    availability_status: 'available',
    estimated_arrival_date: null,
    actual_arrival_date: null,
    location: null,
    note: null,
    version: '1',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };

  const store = {
    async get() {
      return baseRow;
    },
    async list(resource) {
      if (resource === 'batches') {
        return {
          rows: [{
            id: vehicleId,
            variant_id: vehicleId,
            color_id: vehicleId,
            quantity_remaining: 2,
            source_status: 'OK2S',
            estimated_arrival_date: null,
            note: null,
            has_active_claim: true,
            created_at: '2026-01-01T00:00:00Z',
            updated_at: '2026-01-01T00:00:00Z',
          }],
          total: 1,
        };
      }
      return {
        rows: [
          { ...baseRow, has_active_claim: true },
          { ...baseRow, id: '6fc0fbdd-f57e-43ad-b3e5-d42490220310', has_active_claim: false },
        ],
        total: 2,
      };
    },
  };

  const service = createVehicleService({ store, policy: allowAllPolicy });

  const listResult = await service.list(actor, 'vehicles', {});
  assert.equal(listResult.data[0].hasActiveClaim, true);
  assert.equal(listResult.data[1].hasActiveClaim, false);

  const getResult = await service.get(actor, 'vehicles', vehicleId);
  assert.equal(Object.hasOwn(getResult.data, 'hasActiveClaim'), false);

  const batchResult = await service.list(actor, 'batches', {});
  assert.equal(Object.hasOwn(batchResult.data[0], 'hasActiveClaim'), false);
});

test('P2-02: inventory.ejs hides hold action and shows claim badge when vehicle hasActiveClaim', () => {
  const ejs = fs.readFileSync(path.join(rootDir, 'views', 'vehicles', 'inventory.ejs'), 'utf8');

  const canStartMatch = ejs.match(/function canStartHoldOnVehicle\(v\)\s*\{[\s\S]*?\n\s*\}/);
  assert.ok(canStartMatch, 'Expected canStartHoldOnVehicle function');
  assert.match(canStartMatch[0], /!v\.hasActiveClaim/);

  assert.match(ejs, /hasActiveClaim:\s*Boolean\(v\.hasActiveClaim\)/);
  assert.match(ejs, /Đang giữ tạm \/ Đề xuất/);
  assert.match(ejs, /!['"]?held['"]?[\s\S]*?!v\.hasActiveClaim|!\['held',\s*'allocated',\s*'sold',\s*'delivered'\]\.includes\(v\.status\)\s*&&\s*!v\.hasActiveClaim/);
});
