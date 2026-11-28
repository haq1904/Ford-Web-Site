const test = require('node:test');
const assert = require('node:assert/strict');
const { createFileService } = require('../src/modules/files/service');
const { createFileRouter } = require('../src/modules/files/router');
const { createSupabaseStorage } = require('../src/modules/files/storage');
const { Duplex } = require('node:stream');
const http = require('node:http');
const express = require('express');

const actor = { id: 'ad30b39b-a703-4857-a6e0-b722a0424700' };
const fileId = 'ad30b39b-a703-4857-a6e0-b722a0424701';
function fixture() {
  let row; let removed = false; let allowRead = true; let allowUpload = true; let failStore = false;
  const storage = { async upload(_bucket, _key, data) { this.data = data; }, async remove() { removed = true; }, async download() { return this.data; } };
  const store = {
    async create(f) { if (failStore) throw new Error('db'); row = { id: fileId, bucket: f.bucket, object_key: f.objectKey, original_name: f.originalName, mime_type: f.mimeType, size_bytes: f.sizeBytes, uploaded_by: f.uploadedBy, access_scope: f.accessScope, created_at: 'now', updated_at: 'now' }; return row; },
    async get(id) { return id === fileId ? row : null; },
  };
  const policy = { canUpload: async () => allowUpload, canRead: async () => allowRead };
  const service = createFileService({ store, storage, policy, bucket: 'private', maxBytes: 128, allowedTypes: ['application/pdf'] });
  return { service, storage, setRead: x => { allowRead = x; }, setUpload: x => { allowUpload = x; }, setFail: x => { failStore = x; }, wasRemoved: () => removed };
}
const pdf = { originalName: 'hồ-sơ.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-example'), accessScope: 'customer' };

test('private metadata hides storage location and rechecks read authorization', async () => {
  const f = fixture();
  const created = await f.service.upload(actor, pdf);
  assert.equal(created.sizeBytes, '12'); assert.equal(created.objectKey, undefined); assert.equal(created.bucket, undefined);
  const metadata = await f.service.get(actor, fileId);
  assert.equal(metadata.uploadedBy, actor.id); assert.equal(metadata.accessScope, undefined);
  const download = await f.service.download(actor, fileId); assert.deepEqual(download.data, pdf.buffer);
  f.setRead(false);
  await assert.rejects(f.service.get(actor, fileId), e => e.status === 404);
  await assert.rejects(f.service.download(actor, fileId), e => e.status === 404);
});

test('uploads fail closed for unauthorized scope, malformed type or failed metadata', async () => {
  const f = fixture(); f.setUpload(false);
  await assert.rejects(f.service.upload(actor, pdf), e => e.status === 403);
  f.setUpload(true);
  await assert.rejects(f.service.upload(actor, { ...pdf, buffer: Buffer.from('not a pdf') }), e => e.status === 422);
  await assert.rejects(f.service.upload(actor, { ...pdf, originalName: '../x.pdf' }), e => e.status === 422);
  f.setFail(true);
  await assert.rejects(f.service.upload(actor, pdf), /db/);
  assert.equal(f.wasRemoved(), true);
});

test('storage adapter uses private endpoints and bounds downloads', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => { calls.push({ url, method: options.method, body: options.method === 'DELETE' ? options.body : null }); return { ok: true, headers: new Headers(), body: new ReadableStream({ start(controller) { controller.enqueue(Buffer.from('abc')); controller.close(); } }) }; };
  const storage = createSupabaseStorage({ url: 'https://project.supabase.co', key: 'server-only', fetchImpl });
  await storage.remove('private', 'opaque');
  assert.deepEqual(JSON.parse(calls[0].body), { prefixes: ['opaque'] });
  assert.match(calls[0].url, /\/object\/private$/);
  await assert.rejects(storage.download('private', 'opaque', 2), e => e.status === 503);
});

function request(app, method, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = []; const socket = new Duplex({ read() {}, write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
    const req = new http.IncomingMessage(socket); req.method = method; req.url = path; req.headers = headers;
    const res = new http.ServerResponse(req); res.assignSocket(socket); res.on('error', reject);
    res.on('finish', () => { const text = Buffer.concat(chunks).toString(); socket.destroy(); resolve({ status: res.statusCode, text }); });
    app(req, res); if (body) req.push(body); req.complete = true; req.push(null);
  });
}

test('router requires injected security and processes one multipart file', async () => {
  assert.throws(() => createFileRouter({}), /dependencies/);
  const f = fixture(); const app = express(); let csrf = false;
  const auth = (req, _res, next) => { req.auth = { user: actor }; next(); };
  const check = (_req, _res, next) => { csrf = true; next(); };
  app.use(createFileRouter({ service: f.service, authenticate: auth, authorizeUpload: (_req,_res,next)=>next(), verifyCsrf: check, maxBytes: 128 }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ code: err.code }));
  const body = Buffer.from('--x\r\nContent-Disposition: form-data; name="accessScope"\r\n\r\ncustomer\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-example\r\n--x--\r\n');
  const result = await request(app, 'POST', '/files', body, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(body.length) });
  assert.equal(result.status, 201); assert.equal(csrf, true); assert.doesNotMatch(result.text, /object_key|bucket/);
  const duplicate = Buffer.from('--x\r\nContent-Disposition: form-data; name="accessScope"\r\n\r\ncustomer\r\n--x\r\nContent-Disposition: form-data; name="accessScope"\r\n\r\ncustomer\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-example\r\n--x--\r\n');
  const invalidResult = await request(app, 'POST', '/files', duplicate, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(duplicate.length) });
  assert.equal(invalidResult.status, 422);
  const oversized = Buffer.from('--x\r\nContent-Disposition: form-data; name="accessScope"\r\n\r\ncustomer\r\n--x\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\nContent-Type: application/pdf\r\n\r\n%PDF-'+ 'a'.repeat(130) + '\r\n--x--\r\n');
  const oversizedResult = await request(app, 'POST', '/files', oversized, { 'content-type': 'multipart/form-data; boundary=x', 'content-length': String(oversized.length) });
  assert.equal(oversizedResult.status, 413);
});

test('unauthorized upload rejects before multipart parser or storage', async () => {
  const f = fixture(); const app = express();
  app.use(createFileRouter({ service: f.service, authenticate: (req,_res,next) => { req.auth = { user: actor }; next(); }, authorizeUpload: (_req,res) => res.sendStatus(403), verifyCsrf: (_req,_res,next)=>next(), maxBytes: 128 }));
  const result = await request(app, 'POST', '/files', Buffer.from('not multipart'), { 'content-type':'text/plain', 'content-length':'13' });
  assert.equal(result.status, 403); assert.equal(f.storage.data, undefined);
});
