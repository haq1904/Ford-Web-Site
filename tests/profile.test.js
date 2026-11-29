const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { ApiError } = require('../src/shared/errors');
const { createPolicies } = require('../src/api/policies');
const { createProfileService } = require('../src/modules/profile/service');
const { createProfileRouter } = require('../src/modules/profile/router');

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
const jpeg = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);

function fixture() {
  const users = new Map([[USER_A, {
    id: USER_A,
    username: 'sale.a',
    fullName: 'Sale A',
    phone: null,
    email: null,
    roles: ['sale'],
    version: '1',
    avatar_file_id: null,
    avatar_mime_type: null,
    avatar_updated_at: null,
  }]]);
  const files = new Map();
  const cleanup = new Map();
  const blobs = new Map();
  let idCounter = 0;
  let failReplacement = false;
  let failRemove = false;
  let cleanupFailureCalls = 0;

  const profileRow = user => ({ ...user });
  const store = {
    async getProfile(userId) { return users.has(userId) ? profileRow(users.get(userId)) : null; },
    async updateContact(userId, data, expected) {
      const user = users.get(userId);
      if (!user) return null;
      if (user.version !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'stale');
      Object.assign(user, data, { version: String(Number(user.version) + 1) });
      return profileRow(user);
    },
    async replaceAvatar(userId, expected, file) {
      if (failReplacement) throw new Error('database write failed');
      const user = users.get(userId);
      if (!user) return null;
      if (user.version !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'stale');
      const oldAvatar = user.avatar_file_id ? files.get(user.avatar_file_id) : null;
      const id = `file-${++idCounter}`;
      const row = {
        id,
        bucket: file.bucket,
        object_key: file.objectKey,
        original_name: file.originalName,
        mime_type: file.mimeType,
        size_bytes: file.sizeBytes,
        uploaded_by: userId,
        access_scope: 'profile-avatar',
      };
      files.set(id, row);
      Object.assign(user, {
        avatar_file_id: id,
        avatar_mime_type: file.mimeType,
        avatar_updated_at: '2026-11-29T00:00:00Z',
        version: String(Number(user.version) + 1),
      });
      if (oldAvatar) cleanup.set(oldAvatar.id, oldAvatar);
      return { profile: profileRow(user), oldAvatar };
    },
    async removeAvatar(userId, expected) {
      const user = users.get(userId);
      if (!user) return null;
      if (user.version !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'stale');
      const oldAvatar = user.avatar_file_id ? files.get(user.avatar_file_id) : null;
      if (oldAvatar) {
        cleanup.set(oldAvatar.id, oldAvatar);
        Object.assign(user, { avatar_file_id: null, avatar_mime_type: null, version: String(Number(user.version) + 1) });
      }
      return { profile: profileRow(user), oldAvatar };
    },
    async getAvatar(userId) {
      const user = users.get(userId);
      const file = user?.avatar_file_id && files.get(user.avatar_file_id);
      return file && file.uploaded_by === userId && file.access_scope === 'profile-avatar' ? { ...file } : null;
    },
    async getCleanupCandidate(fileId) {
      const file = cleanup.get(fileId);
      const stillAttached = [...users.values()].some(user => user.avatar_file_id === fileId);
      return file && !stillAttached ? { id: file.id, bucket: file.bucket, object_key: file.object_key } : null;
    },
    async listCleanupCandidates(limit) { return (await Promise.all([...cleanup.keys()].slice(0, limit).map(id => this.getCleanupCandidate(id)))).filter(Boolean); },
    async finalizeAvatarCleanup(fileId) {
      const candidate = await this.getCleanupCandidate(fileId);
      if (!candidate) return false;
      files.delete(fileId);
      cleanup.delete(fileId);
      return true;
    },
    async markAvatarCleanupFailure(fileId) {
      const file = cleanup.get(fileId);
      if (file) file.attempts = (file.attempts || 0) + 1;
    },
  };
  const storage = {
    async upload(bucket, key, data) { blobs.set(`${bucket}/${key}`, Buffer.from(data)); },
    async download(bucket, key) { return blobs.get(`${bucket}/${key}`); },
    async remove(bucket, key) {
      if (failRemove) throw new Error('storage down');
      blobs.delete(`${bucket}/${key}`);
    },
  };
  const service = createProfileService({
    store,
    storage,
    bucket: 'profile-private',
    maxAvatarBytes: 128,
    onCleanupFailure: () => { cleanupFailureCalls += 1; },
  });
  return {
    service,
    storage,
    state: { users, files, cleanup, blobs },
    setFailReplacement: value => { failReplacement = value; },
    setFailRemove: value => { failRemove = value; },
    cleanupFailureCalls: () => cleanupFailureCalls,
  };
}

test('removing avatar enforces ownership and version and queues failed cleanup', async () => {
  const f = fixture();
  const uploaded = await f.service.uploadAvatar({ id: USER_A }, '"1"', { originalName: 'avatar.png', mimeType: 'image/png', buffer: png });
  await assert.rejects(f.service.removeAvatar({ id: USER_A }, '"1"'), err => err.status === 412);
  await assert.rejects(f.service.removeAvatar({ id: USER_B }, uploaded.etag), err => err.status === 401);
  f.setFailRemove(true);
  const removed = await f.service.removeAvatar({ id: USER_A }, uploaded.etag);
  assert.equal(removed.data.avatarUrl, null);
  assert.equal(f.state.cleanup.size, 1);
  f.setFailRemove(false);
  assert.equal(await f.service.cleanupPending(), 1);
  assert.equal(f.state.blobs.size, 0);
});

test('self-service profile only exposes own contact data and enforces ETags', async () => {
  const f = fixture();
  const original = await f.service.get({ id: USER_A });
  assert.equal(original.etag, '"1"');
  assert.deepEqual(original.data, {
    id: USER_A,
    username: 'sale.a',
    fullName: 'Sale A',
    phone: null,
    email: null,
    roles: ['sale'],
    avatarUrl: null,
    avatarMimeType: null,
    avatarUpdatedAt: null,
  });

  const updated = await f.service.update({ id: USER_A }, { phone: '+84 912 345 678', email: ' SALE@EXAMPLE.COM ' }, original.etag);
  assert.equal(updated.etag, '"2"');
  assert.equal(updated.data.phone, '+84 912 345 678');
  assert.equal(updated.data.email, 'sale@example.com');
  await assert.rejects(f.service.update({ id: USER_A }, { phone: '0901' }, updated.etag), err => err.status === 422);
  await assert.rejects(f.service.update({ id: USER_A }, { fullName: 'Forbidden' }, updated.etag), err => err.status === 422);
  await assert.rejects(f.service.update({ id: USER_A }, { phone: null }, original.etag), err => err.status === 412);
  await assert.rejects(f.service.get({ id: USER_B }), err => err.status === 401);
});

test('avatar is private to the current user, replaces atomically, and queues failed old-object cleanup', async () => {
  const f = fixture();
  const first = await f.service.uploadAvatar({ id: USER_A }, '"1"', { originalName: 'avatar.png', mimeType: 'image/png', buffer: png });
  assert.equal(first.etag, '"2"');
  assert.equal(first.data.avatarUrl, '/api/v1/profile/avatar');
  assert.equal(first.data.avatarMimeType, 'image/png');
  assert.equal(f.state.files.size, 1);
  const avatar = await f.service.avatar({ id: USER_A });
  assert.deepEqual(avatar.data, png);
  await assert.rejects(f.service.avatar({ id: USER_B }), err => err.status === 404);

  f.setFailRemove(true);
  const second = await f.service.uploadAvatar({ id: USER_A }, first.etag, { originalName: 'avatar.jpg', mimeType: 'image/jpeg', buffer: jpeg });
  assert.equal(second.etag, '"3"');
  assert.equal(f.state.cleanup.size, 1, 'old avatar remains queued when Storage is unavailable');
  assert.equal(f.cleanupFailureCalls(), 1);
  f.setFailRemove(false);
  assert.equal(await f.service.cleanupPending(), 1);
  assert.equal(f.state.cleanup.size, 0);
  assert.equal(f.state.files.size, 1);
  await assert.rejects(f.service.uploadAvatar({ id: USER_A }, '"2"', { originalName: 'ignored.png', mimeType: 'image/png', buffer: png }), err => err.status === 412);
  assert.equal(f.state.files.size, 1, 'a stale upload does not create another metadata row');
});

test('new avatar object is compensated if its metadata/pointer transaction fails', async () => {
  const f = fixture();
  f.setFailReplacement(true);
  await assert.rejects(f.service.uploadAvatar({ id: USER_A }, '"1"', { originalName: 'avatar.png', mimeType: 'image/png', buffer: png }), /database write failed/);
  assert.equal(f.state.blobs.size, 0);
  assert.equal(f.state.files.size, 0);
});

test('generic private-file policy never grants the profile-avatar scope', async () => {
  const policies = createPolicies({
    db: { async query() { return { rows: [], rowCount: 0 }; } },
    authStore: { async getRolesAndPermissions() { return { roles: ['admin'], permissions: [] }; } },
  });
  assert.equal(await policies.files.policy.canUpload({ id: USER_A }, 'profile-avatar'), false);
  assert.equal(await policies.files.policy.canRead({ id: USER_A }, { access_scope: 'profile-avatar', uploaded_by: USER_A }), false);
});

function request(app, method, url, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({ read() {}, write(chunk, _enc, callback) { chunks.push(Buffer.from(chunk)); callback(); } });
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { ...headers };
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks);
      const [head, ...parts] = raw.toString('binary').split('\r\n\r\n');
      const responseHeaders = {};
      for (const line of head.split('\r\n').slice(1)) {
        const index = line.indexOf(':');
        if (index > 0) responseHeaders[line.slice(0, index).toLowerCase()] = line.slice(index + 1).trim();
      }
      const content = Buffer.from(parts.join('\r\n\r\n'), 'binary');
      socket.destroy();
      let json = null;
      try { json = JSON.parse(content.toString()); } catch { /* binary response */ }
      resolve({ status: res.statusCode, headers: responseHeaders, body: content, json });
    });
    app(req, res);
    if (body) req.push(body);
    req.complete = true;
    req.push(null);
  });
}

test('HTTP profile router requires CSRF before multipart parsing and never accepts client-selected scope', async () => {
  const f = fixture();
  const app = express();
  app.use(express.json());
  app.use(createProfileRouter({
    service: f.service,
    authenticate: (req, _res, next) => { req.auth = { user: { id: req.headers.authorization === 'other' ? USER_B : USER_A } }; next(); },
    verifyCsrf: (req, _res, next) => req.headers['x-csrf-token'] === 'ok' ? next() : next(new ApiError(403, 'CSRF_INVALID', 'csrf')),
    maxAvatarBytes: 128,
  }));
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: { code: err.code } }));

  const got = await request(app, 'GET', '/profile');
  assert.equal(got.status, 200);
  assert.equal(got.headers.etag, '"1"');
  const noCsrf = await request(app, 'PATCH', '/profile', Buffer.from(JSON.stringify({ email: 'a@example.com' })), {
    'content-type': 'application/json', 'content-length': '25', 'if-match': '"1"',
  });
  assert.equal(noCsrf.status, 403);
  const noTag = await request(app, 'PATCH', '/profile', Buffer.from(JSON.stringify({ email: 'a@example.com' })), {
    'content-type': 'application/json', 'content-length': '25', 'x-csrf-token': 'ok',
  });
  assert.equal(noTag.status, 428);

  const deniedUpload = await request(app, 'POST', '/profile/avatar', Buffer.from('not multipart'), {
    'content-type': 'text/plain', 'x-csrf-token': 'bad', 'if-match': '"1"',
  });
  assert.equal(deniedUpload.status, 403);
  assert.equal(f.state.blobs.size, 0);

  const multipart = Buffer.concat([
    Buffer.from('--x\r\nContent-Disposition: form-data; name="file"; filename="avatar.png"\r\nContent-Type: image/png\r\n\r\n'),
    png,
    Buffer.from('\r\n--x--\r\n'),
  ]);
  const uploaded = await request(app, 'POST', '/profile/avatar', multipart, {
    'content-type': 'multipart/form-data; boundary=x',
    'content-length': String(multipart.length),
    'x-csrf-token': 'ok',
    'if-match': '"1"',
  });
  assert.equal(uploaded.status, 200);
  assert.equal(uploaded.json.data.avatarUrl, '/api/v1/profile/avatar');
  const image = await request(app, 'GET', '/profile/avatar');
  assert.equal(image.status, 200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.deepEqual(image.body, png);

  const withScope = Buffer.concat([
    Buffer.from('--y\r\nContent-Disposition: form-data; name="accessScope"\r\n\r\nprofile-avatar\r\n--y\r\nContent-Disposition: form-data; name="file"; filename="avatar.png"\r\nContent-Type: image/png\r\n\r\n'),
    png,
    Buffer.from('\r\n--y--\r\n'),
  ]);
  const extraScope = await request(app, 'POST', '/profile/avatar', withScope, {
    'content-type': 'multipart/form-data; boundary=y',
    'content-length': String(withScope.length),
    'x-csrf-token': 'ok',
    'if-match': uploaded.headers.etag,
  });
  assert.equal(extraScope.status, 422);
});
