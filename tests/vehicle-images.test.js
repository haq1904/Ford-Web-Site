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
  const modalPartial = fs.readFileSync(path.join(__dirname, '..', 'views', 'partials', 'catalog-config-modal.ejs'), 'utf8');
  const orderCreateView = fs.readFileSync(path.join(__dirname, '..', 'views', 'orders', 'create.ejs'), 'utf8');
  const orderDetailView = fs.readFileSync(path.join(__dirname, '..', 'views', 'orders', 'detail.ejs'), 'utf8');

  assert.match(stockView, /pmf-vehicle-thumb/);
  assert.match(stockView, /btn-change-vehicle-image/);
  assert.match(stockView, /btn-change-model-image/);
  assert.match(stockView, /admin-vehicle-images-card/);
  assert.match(stockView, /btn-clear-veh-img-modal/);
  assert.match(stockView, /uploadFile/);
  assert.match(stockView, /updateVehicleVariant/);
  assert.match(stockView, /updateVariantColor/);
  assert.match(stockView, /pmfVehicleImages/);

  assert.match(invView, /pmf-vehicle-mini-thumb/);
  assert.match(invView, /pmf-vehicle-thumb/);

  assert.match(modalPartial, /cat-cfg-image-level/);
  assert.match(modalPartial, /cat-cfg-img-file/);
  assert.match(modalPartial, /cat-cfg-img-url/);
  assert.match(modalPartial, /cat-cfg-img-clear/);
  assert.match(modalPartial, /Thử gắn lại ảnh/);

  assert.match(orderCreateView, /create-step2-vehicle-thumb/);
  assert.match(orderCreateView, /create-step4-vehicle-thumb/);
  assert.match(orderCreateView, /pmfVehicleImages/);

  assert.match(orderDetailView, /order-detail-vehicle-thumb/);
  assert.match(orderDetailView, /getVariantColors/);
  assert.match(orderDetailView, /getVehicleModel/);
  assert.match(orderDetailView, /pmfVehicleImages/);
});

test('public/js/vehicle-images.js enforces variantColor -> variant -> model -> null hierarchy without sibling bleed', () => {
  const helper = require('../public/js/vehicle-images');

  const model = { id: 'm1', imageUrl: '/images/vehicles/ranger-model.jpg' };
  const variant = { id: 'v1', imageUrl: '/images/vehicles/wildtrak.jpg' };
  const colorRed = { id: 'vc-red', imageUrl: '/images/vehicles/wildtrak-red.jpg' };
  const colorWhite = { id: 'vc-white', imageUrl: null, imageFileId: null };

  // 1. Color has own image -> picks color, fallbacks are variant -> model
  const resRed = helper.resolveVehicleImage({ variantColor: colorRed, variant, model });
  assert.equal(resRed.url, '/images/vehicles/wildtrak-red.jpg');
  assert.equal(resRed.sourceLevel, 'variant_color');
  assert.deepEqual(resRed.fallbackUrls, ['/images/vehicles/wildtrak.jpg', '/images/vehicles/ranger-model.jpg']);

  // 2. Sibling color has no image -> falls back to variant, NEVER sibling colorRed
  const resWhite = helper.resolveVehicleImage({ variantColor: colorWhite, variant, model });
  assert.equal(resWhite.url, '/images/vehicles/wildtrak.jpg');
  assert.equal(resWhite.sourceLevel, 'variant');
  assert.deepEqual(resWhite.fallbackUrls, ['/images/vehicles/ranger-model.jpg']);

  // 3. Variant also has no image -> falls back to model
  const resModelOnly = helper.resolveVehicleImage({ variantColor: colorWhite, variant: { id: 'v2' }, model });
  assert.equal(resModelOnly.url, '/images/vehicles/ranger-model.jpg');
  assert.equal(resModelOnly.sourceLevel, 'model');
  assert.deepEqual(resModelOnly.fallbackUrls, []);

  // 4. None has image -> null placeholder
  const resNone = helper.resolveVehicleImage({ variantColor: colorWhite, variant: { id: 'v2' }, model: { id: 'm2' } });
  assert.equal(resNone.url, null);
  assert.equal(resNone.sourceLevel, 'none');
  assert.deepEqual(resNone.fallbackUrls, []);

  // 5. inspectVehicleImageSource labels
  const inspColorInheritedVar = helper.inspectVehicleImageSource({ level: 'variant-color', variantColor: colorWhite, variant, model });
  assert.equal(inspColorInheritedVar.hasOwn, false);
  assert.equal(inspColorInheritedVar.isInherited, true);
  assert.equal(inspColorInheritedVar.inheritedFromLabel, 'Kế thừa từ phiên bản');

  const inspColorInheritedModel = helper.inspectVehicleImageSource({ level: 'variant-color', variantColor: colorWhite, variant: { id: 'v2' }, model });
  assert.equal(inspColorInheritedModel.inheritedFromLabel, 'Kế thừa từ dòng xe');

  const htmlNone = helper.renderVehicleImageHtml(resNone, 'Ranger');
  assert.match(htmlNone, /pmf-vehicle-placeholder/);
  assert.doesNotMatch(htmlNone, /<img /);

  const htmlRed = helper.renderVehicleImageHtml(resRed, 'Ranger "Red"');
  assert.match(htmlRed, /data-fallbacks=/);
  assert.match(htmlRed, /Ranger &quot;Red&quot;/);
});

test('variant-colors validates image consistency, stored_files scope/mime, and clean clearing', async () => {
  const fileIdValid = '33333333-3333-4333-8333-333333333333';
  const fileIdWrongScope = '44444444-4444-4444-8444-444444444444';
  const fileIdWrongMime = '55555555-5555-4555-8555-555555555555';
  const fileIdMissing = '66666666-6666-4666-8666-666666666666';

  const files = new Map([
    [fileIdValid, { id: fileIdValid, access_scope: 'vehicle-image', mime_type: 'image/jpeg', uploaded_by: actor.id }],
    [fileIdWrongScope, { id: fileIdWrongScope, access_scope: 'customer', mime_type: 'image/png', uploaded_by: actor.id }],
    [fileIdWrongMime, { id: fileIdWrongMime, access_scope: 'vehicle-image', mime_type: 'application/pdf', uploaded_by: actor.id }],
  ]);

  const baseStore = fakeCatalogStore();
  const store = {
    ...baseStore,
    async getStoredFile(fid) {
      return files.get(fid) || null;
    },
  };
  const service = createCatalogService({ store });
  const created = await service.create('variant-colors', {
    variantId: id2,
    colorId: '77777777-7777-4777-8777-777777777777',
    isActive: true,
  }, true);

  // Reject /download path or mismatched fileId
  await assert.rejects(
    service.update('variant-colors', id, { imageUrl: `/api/v1/files/${fileIdValid}/download` }, created.etag, true, actor),
    { status: 422 }
  );
  await assert.rejects(
    service.update('variant-colors', id, { imageUrl: `/api/v1/files/${fileIdValid}/preview`, imageFileId: id2 }, created.etag, true, actor),
    { status: 422 }
  );
  // Reject external URL + non-null imageFileId
  await assert.rejects(
    service.update('variant-colors', id, { imageUrl: 'https://cdn.example.com/car.jpg', imageFileId: fileIdValid }, created.etag, true, actor),
    { status: 422 }
  );
  // Reject missing / wrong-scope / wrong-mime stored_files
  await assert.rejects(
    service.update('variant-colors', id, { imageFileId: fileIdMissing }, created.etag, true, actor),
    { status: 422 }
  );
  await assert.rejects(
    service.update('variant-colors', id, { imageFileId: fileIdWrongScope }, created.etag, true, actor),
    { status: 422 }
  );
  await assert.rejects(
    service.update('variant-colors', id, { imageFileId: fileIdWrongMime }, created.etag, true, actor),
    { status: 422 }
  );

  // Valid internal preview URL (auto-fills imageFileId)
  const upFile = await service.update('variant-colors', id, { imageUrl: `/api/v1/files/${fileIdValid}/preview` }, created.etag, true, actor);
  assert.equal(upFile.data.imageUrl, `/api/v1/files/${fileIdValid}/preview`);
  assert.equal(upFile.data.imageFileId, fileIdValid);

  // External URL with omitted imageFileId clears stale imageFileId
  const upExt = await service.update('variant-colors', id, { imageUrl: 'https://cdn.example.com/ranger.png' }, upFile.etag, true, actor);
  assert.equal(upExt.data.imageUrl, 'https://cdn.example.com/ranger.png');
  assert.equal(upExt.data.imageFileId, null);

  // Explicit clear via null normalizes both to null
  const upCleared = await service.update('variant-colors', id, { imageUrl: null }, upExt.etag, true, actor);
  assert.equal(upCleared.data.imageUrl, null);
  assert.equal(upCleared.data.imageFileId, null);
});
