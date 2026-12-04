const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const { Duplex } = require('node:stream');
function request(app, method, url, body) {
  return new Promise((resolve, reject) => {
    const chunks = []; const socket = new Duplex({ read() {}, write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
    const req = new http.IncomingMessage(socket); req.method = method; req.url = url; req.headers = {};
    const payload = body === undefined ? null : JSON.stringify(body);
    if (payload) { req.headers['content-type'] = 'application/json'; req.headers['content-length'] = String(Buffer.byteLength(payload)); }
    const res = new http.ServerResponse(req); res.assignSocket(socket); res.on('error', reject);
    res.on('finish', () => { const raw = Buffer.concat(chunks).toString().split('\r\n\r\n').slice(1).join('\r\n\r\n'); socket.destroy(); resolve({ status: res.statusCode, body: raw ? JSON.parse(raw) : null }); });
    app(req, res); if (payload) req.push(payload); req.complete = true; req.push(null);
  });
}
const { createCatalogService, definitions } = require('../src/modules/vehicle-catalog/service');
const { createCatalogRouter } = require('../src/modules/vehicle-catalog/router');
const { createCatalogStore } = require('../src/modules/vehicle-catalog/store');
const id = '11111111-1111-4111-8111-111111111111';
const id2 = '22222222-2222-4222-8222-222222222222';
function fakeStore() {
  const data = new Map();
  return {
    async list(def) { return { rows: [...data.values()].filter(x => x.table === def.table), total: [...data.values()].filter(x => x.table === def.table).length }; },
    async get(def, key) { const row = data.get(key); return row?.table === def.table ? row : undefined; },
    async create(def, body) { const row = { id, table: def.table, created_at: new Date(), updated_at: new Date(), version: '1', description: null, ws_price: null }; for (const [k,v] of Object.entries(body)) row[def.fields[k][0]] = v; data.set(id, row); return row; },
    async update(def, key, version, body) { const row = await this.get(def,key); if (!row || row.version !== version) return; for (const [k,v] of Object.entries(body)) row[def.fields[k][0]] = v; row.version = String(Number(row.version)+1); return row; },
  };
}
const variant = { modelId: id2, modelCode: 'R', name: 'Ranger', isActive: true, wsPrice: '9999999999999999.99' };
test('service validates input, preserves decimal strings and hides price by default', async () => {
  const service = createCatalogService({ store: fakeStore() });
  const created = await service.create('vehicle-variants', variant, true);
  assert.equal(created.data.wsPrice, '9999999999999999.99');
  assert.equal((await service.get('vehicle-variants', id)).data.wsPrice, undefined);
  assert.equal((await service.list('vehicle-variants', {})).data[0].wsPrice, undefined);
  await assert.rejects(service.create('vehicle-variants', { ...variant, wsPrice: 10 }), { status: 422 });
  await assert.rejects(service.create('vehicle-variants', { ...variant, wsPrice: '10000000000000000.00' }), { status: 422 });
  await assert.rejects(service.update('vehicle-variants', id, { modelId: id2 }, created.etag), { status: 422 });
  await assert.rejects(service.list('colors', { pageSize: '101' }), { status: 422 });
  await assert.rejects(service.list('colors', { sort: 'wsPrice' }), { status: 422 });
  await assert.rejects(service.list('colors', { sort: '' }), { status: 422 });
  await assert.rejects(service.list('colors', { q: ['x', 'y'] }), { status: 422 });
});
test('updates require matching revision and reject stale writes', async () => {
  const service = createCatalogService({ store: fakeStore() });
  const created = await service.create('vehicle-models', { code: 'R', name: 'Ranger', isActive: true });
  await assert.rejects(service.update('vehicle-models', id, { name: 'New' }), { status: 428 });
  const updated = await service.update('vehicle-models', id, { name: 'New' }, created.etag);
  assert.notEqual(updated.etag, created.etag);
  await assert.rejects(service.update('vehicle-models', id, { isActive: false }, created.etag), { status: 412 });
  await assert.rejects(service.update('vehicle-models', id2, { isActive: false }, `"${id2}:1:standard"`), { status: 404 });
});
test('strong ETag differs for wholesale and restricted representations', async () => {
  const service = createCatalogService({ store: fakeStore() });
  const full = await service.create('vehicle-variants', variant, true);
  const restricted = await service.get('vehicle-variants', id, false);
  assert.notEqual(full.etag, restricted.etag);
  await assert.rejects(service.update('vehicle-variants', id, {name:'New'}, full.etag, false), {status:412, code:'VERSION_CONFLICT'});
  const updated = await service.update('vehicle-variants', id, {name:'New'}, restricted.etag, false);
  assert.equal(updated.data.name, 'New');
});
test('router enforces injected security, CSRF, and explicit wholesale policy', async t => {
  const app = express(); app.use(express.json());
  const allow = (_req, _res, next) => next();
  const deny = (_req, _res, next) => next(Object.assign(new Error(), {status:403,code:'FORBIDDEN'}));
  const service = createCatalogService({ store: fakeStore() });
  assert.throws(() => createCatalogRouter({ service }), /security/);
  app.use('/api/v1', createCatalogRouter({ service, authenticate: allow, authorizeRead: allow, authorizeWrite: allow, verifyCsrf: deny }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({error: {code:err.code}}));
  const response = await request(app, 'POST', '/api/v1/vehicle-variants', variant);
  assert.equal(response.status,403);
  assert.equal((await request(app, 'GET', '/api/v1/vehicle-variants')).status,200);
});
test('unconfigured wholesale update fails closed even for an authorized writer', async t => {
  const app = express(); app.use(express.json()); const allow = (_req, _res, next) => next();
  app.use(createCatalogRouter({ service: createCatalogService({store: fakeStore()}), authenticate:allow, authorizeRead:allow, authorizeWrite:allow, verifyCsrf:allow }));
  app.use((err,_req,res,_next) => res.status(err.status || 500).json({error:{code:err.code}}));
  const response = await request(app, 'POST', '/vehicle-variants', variant);
  assert.equal(response.status,422); assert.equal(response.body.error.code,'BUSINESS_RULE_UNCONFIGURED');
});
test('store parameterizes search and pagination', async () => {
  const calls = []; const db = { async query(sql, params) { calls.push({sql,params}); return {rows: sql.startsWith('SELECT count') ? [{total:0}] : []}; } };
  await createCatalogStore(db).list(definitions.colors, { query:{q:"x%_\\' OR true"}, sortColumn:'created_at', direction:'DESC', page:1, pageSize:20 });
  assert.equal(calls.length,2); assert.ok(!calls[1].sql.includes('OR true')); assert.equal(calls[1].params[1],20); assert.equal(calls[1].params[2],0);
});
test('vehicle-variants search queries parent vehicle_models, supports accent folding, and filters inactive models', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT count')) return { rows: [{ total: 1 }] };
      return {
        rows: [{
          id,
          created_at: new Date(),
          updated_at: new Date(),
          version: '1',
          model_id: id2,
          model_code: 'RNG-WT',
          name: 'Wildtrak 2.0L Bi-Turbo',
          description: null,
          ws_price: '900000000.00',
          is_active: true,
          model_name: 'Ford Ranger',
          model_family_code: 'RANGER',
        }],
      };
    },
  };
  const service = createCatalogService({ store: createCatalogStore(db) });
  const res = await service.list('vehicle-variants', { isActive: 'true', q: 'Bản Đặc Biệt', pageSize: '30' }, false);
  assert.equal(calls.length, 2);
  const countIndexes = [...calls[0].sql.matchAll(/\$(\d+)/g)].map(match => Number(match[1]));
  assert.deepEqual([...new Set(countIndexes)].sort((a,b) => a-b), calls[0].params.map((_,i) => i+1), 'COUNT must bind only parameters it actually uses');
  assert.equal(calls[1].params.length, calls[0].params.length + 5, 'ranking and pagination parameters belong to the data query');
  assert.match(calls[1].sql, /LEFT JOIN public\.vehicle_models vm ON vm\.id = t\.model_id/);
  assert.match(calls[1].sql, /vm\.is_active = true/);
  assert.match(calls[1].sql, /translate\(lower/);
  assert.equal(calls[1].params.includes('%ban dac biet%'), true);
  assert.equal(res.data[0].modelName, 'Ford Ranger');
  assert.equal(res.data[0].modelFamilyCode, 'RANGER');
  assert.equal(res.data[0].wsPrice, undefined, 'Public catalog search must never leak wsPrice');
});
test('vehicle-variants search expands shorthand abbreviations and uses bounded typo fallback when strict SQL returns 0', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT count')) return { rows: [{ total: 0 }] };
      return {
        rows: [
          {
            id,
            created_at: new Date(),
            updated_at: new Date(),
            version: '1',
            model_id: id2,
            model_code: 'RNG-WT',
            name: 'Wildtrak 2.0L Bi-Turbo 4x4',
            description: null,
            ws_price: '900000000.00',
            is_active: true,
            model_name: 'Ford Ranger',
            model_family_code: 'RANGER',
          },
          {
            id: id2,
            created_at: new Date(),
            updated_at: new Date(),
            version: '1',
            model_id: id2,
            model_code: 'EV-PLAT',
            name: 'Platinum 2.0L Bi-Turbo 4x4',
            description: null,
            ws_price: '1200000000.00',
            is_active: true,
            model_name: 'Ford Everest',
            model_family_code: 'EVEREST',
          },
        ],
      };
    },
  };
  const service = createCatalogService({ store: createCatalogStore(db) });
  const wtRes = await service.list('vehicle-variants', { isActive: 'true', q: 'wt', pageSize: '30' }, false);
  assert.ok(calls[0].params.includes('%wildtrak%'), 'wt abbreviation must expand to %wildtrak% in SQL params');
  assert.equal(wtRes.data.length, 1);
  assert.equal(wtRes.data[0].modelCode, 'RNG-WT');

  const fuzzyRes = await service.list('vehicle-variants', { isActive: 'true', q: 'evrest', pageSize: '30' }, false);
  assert.equal(fuzzyRes.data.length, 1);
  assert.equal(fuzzyRes.data[0].modelName, 'Ford Everest');
  assert.equal(fuzzyRes.data[0].wsPrice, undefined);
});
test('wholesale visibility and write checks are independently evaluated on each request', async () => {
  const app = express(); app.use(express.json()); const allow = (_req, _res, next) => next();
  let view = false, write = false;
  app.use(createCatalogRouter({service:createCatalogService({store:fakeStore()}), authenticate:allow, authorizeRead:allow, authorizeWrite:allow, verifyCsrf:allow, canViewWholesale:async () => view, authorizeWholesaleWrite:async () => write}));
  app.use((err,_req,res,_next) => res.status(err.status || 500).json({error:{code:err.code}}));
  assert.equal((await request(app,'POST','/vehicle-variants',variant)).status,403);
  write = true;
  let response = await request(app,'POST','/vehicle-variants',variant);
  assert.equal(response.status,201); assert.equal(Object.hasOwn(response.body.data,'wsPrice'),false);
  view = true;
  response = await request(app,'GET',`/vehicle-variants/${id}`);
  assert.equal(response.body.data.wsPrice,variant.wsPrice);
  view = false;
  response = await request(app,'GET',`/vehicle-variants/${id}`);
  assert.equal(Object.hasOwn(response.body.data,'wsPrice'),false);
});
