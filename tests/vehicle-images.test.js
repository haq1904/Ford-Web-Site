const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { Duplex } = require('node:stream');
const express = require('express');

const { createCatalogService } = require('../src/modules/vehicle-catalog/service');
const { createFileService } = require('../src/modules/files/service');
const { createFileRouter } = require('../src/modules/files/router');

const id = '11111111-1111-4111-8111-111111111111';
const id2 = '22222222-2222-4222-8222-222222222222';
const actor = { id: 'ad30b39b-a703-4857-a6e0-b722a0424700' };

function fakeCatalogStore() {
  const data = new Map();
  return {
    async list(def) {
      const rows = [...data.values()].filter(x => x.table === def.table);
      return { rows, total: rows.length };
    },
    async get(def, key) {
      const row = data.get(key);
      return row?.table === def.table ? row : undefined;
    },
    async create(def, body) {
      const row = {
        id,
        table: def.table,
        created_at: new Date(),
        updated_at: new Date(),
        version: '1',
        description: null,
        ws_price: null,
        image_url: null,
        image_file_id: null,
      };
      for (const [k, v] of Object.entries(body)) row[def.fields[k][0]] = v;
      data.set(id, row);
      return row;
    },
    async update(def, key, version, body) {
      const row = await this.get(def, key);
      if (!row || row.version !== version) return;
      for (const [k, v] of Object.entries(body)) row[def.fields[k][0]] = v;
      row.version = String(Number(row.version) + 1);
      return row;
    },
  };
}

function request(app, method, url, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({ read() {}, write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = headers;
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks);
      socket.destroy();
      resolve({
        status: res.statusCode,
        headers: res.getHeaders(),
        text: raw.toString(),
      });
    });
    app(req, res);
    req.complete = true;
    req.push(null);
  });
}

test('vehicle-models and vehicle-variants accept safe imageUrl / nullable imageFileId and reject unsafe URLs', async () => {
  const service = createCatalogService({ store: fakeCatalogStore() });
  const created = await service.create('vehicle-variants', {
    modelId: id2,
    modelCode: 'RANGER-WT-4X4',
    name: 'Ranger Wildtrak',
    isActive: true,
    wsPrice: '925000000.00',
  }, true);

  const updatedStatic = await service.update('vehicle-variants', id, {
    imageUrl: '/images/vehicles/ranger.jpg',
    imageFileId: null,
  }, created.etag, true);
  assert.equal(updatedStatic.data.imageUrl, '/images/vehicles/ranger.jpg');
  assert.equal(updatedStatic.data.imageFileId, null);

  const updatedFile = await service.update('vehicle-variants', id, {
    imageUrl: `/api/v1/files/${id2}/preview`,
    imageFileId: id2,
  }, updatedStatic.etag, true);
  assert.equal(updatedFile.data.imageUrl, `/api/v1/files/${id2}/preview`);
  assert.equal(updatedFile.data.imageFileId, id2);

  await assert.rejects(
    service.update('vehicle-variants', id, { imageUrl: 'javascript:alert(1)' }, updatedFile.etag, true),
    { status: 422 }
  );
  await assert.rejects(
    service.update('vehicle-variants', id, { imageUrl: 'http://insecure.example.com/a.jpg' }, updatedFile.etag, true),
    { status: 422 }
  );
});

test('files router serves /files/:id/preview inline for images and rejects non-images with 415', async () => {
  const files = new Map();
  let nextId = 'ad30b39b-a703-4857-a6e0-b722a0424701';
  const storage = {
    blobs: new Map(),
    async upload(_bucket, key, data) { this.blobs.set(key, data); },
    async remove(_bucket, key) { this.blobs.delete(key); },
    async download(_bucket, key) { return this.blobs.get(key); },
  };
  const store = {
    async create(f) {
      const row = {
        id: nextId,
        bucket: f.bucket,
        object_key: f.objectKey,
        original_name: f.originalName,
        mime_type: f.mimeType,
        size_bytes: f.sizeBytes,
        uploaded_by: f.uploadedBy,
        access_scope: f.accessScope,
        created_at: 'now',
        updated_at: 'now',
      };
      files.set(row.id, row);
      return row;
    },
    async get(fid) { return files.get(fid) || null; },
  };
  const policy = { canUpload: async () => true, canRead: async () => true };
  const service = createFileService({
    store,
    storage,
    policy,
    bucket: 'private',
    maxBytes: 1024,
    allowedTypes: ['application/pdf', 'image/png', 'image/jpeg'],
  });

  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
  await service.upload(actor, { originalName: 'ranger.png', mimeType: 'image/png', buffer: pngBytes, accessScope: 'vehicle-image' });
  const pngId = nextId;

  nextId = 'ad30b39b-a703-4857-a6e0-b722a0424702';
  await service.upload(actor, { originalName: 'doc.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4'), accessScope: 'customer' });
  const pdfId = nextId;

  const app = express();
  const auth = (req, _res, next) => { req.auth = { user: actor }; next(); };
  app.use(createFileRouter({ service, authenticate: auth, authorizeUpload: (_r, _s, next) => next(), verifyCsrf: (_r, _s, next) => next(), maxBytes: 1024 }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code } }));

  const imgRes = await request(app, 'GET', `/files/${pngId}/preview`);
  assert.equal(imgRes.status, 200);
  assert.equal(imgRes.headers['content-type'], 'image/png');
  assert.match(imgRes.headers['content-disposition'], /^inline;/);
  assert.match(imgRes.headers['cache-control'], /private/);

  const pdfRes = await request(app, 'GET', `/files/${pdfId}/preview`);
  assert.equal(pdfRes.status, 415);
});

test('vehicle views wire vehicle image thumbnails and admin photo update modal', () => {
  const stockView = fs.readFileSync(path.join(__dirname, '..', 'views', 'vehicles', 'stock.ejs'), 'utf8');
  const invView = fs.readFileSync(path.join(__dirname, '..', 'views', 'vehicles', 'inventory.ejs'), 'utf8');
  assert.match(stockView, /pmf-vehicle-thumb/);
  assert.match(stockView, /btn-change-vehicle-image/);
  assert.match(stockView, /uploadFile/);
  assert.match(stockView, /updateVehicleVariant/);
  assert.match(invView, /pmf-vehicle-mini-thumb/);
  assert.match(invView, /pmf-vehicle-thumb/);
});
