const { randomUUID } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AVATAR_TYPES = new Set(['image/png', 'image/jpeg']);

function unauthenticated() {
  return new ApiError(401, 'UNAUTHENTICATED', 'Phien dang nhap khong hop le.');
}

function missingAvatar() {
  return new ApiError(404, 'NOT_FOUND', 'Chua co anh dai dien.');
}

function assertUserId(actor) {
  if (typeof actor?.id !== 'string' || !UUID.test(actor.id)) throw unauthenticated();
  return actor.id;
}

function requireVersion(tag) {
  if (!tag) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can gui If-Match.');
  const match = /^"([1-9]\d*)"$/.exec(tag);
  if (!match) throw new ApiError(412, 'VERSION_CONFLICT', 'ETag khong hop le.');
  return match[1];
}

function etag(version) {
  if (typeof version !== 'string' || !/^[1-9]\d*$/.test(version)) throw new TypeError('Invalid profile version');
  return `"${version}"`;
}

function validatePhone(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('phone', 'So dien thoai khong hop le.');
  const phone = value.trim();
  const digits = phone.replace(/\D/g, '');
  if (!phone || Buffer.byteLength(phone, 'utf8') > 30 || !/^\+?[0-9][0-9 .()-]*$/.test(phone) || digits.length < 8 || digits.length > 15) {
    throw invalid('phone', 'So dien thoai khong hop le.');
  }
  return phone;
}

function validateEmail(value) {
  if (value === null) return null;
  if (typeof value !== 'string') throw invalid('email', 'Email khong hop le.');
  const email = value.trim().toLowerCase();
  if (!email || Buffer.byteLength(email, 'utf8') > 255 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw invalid('email', 'Email khong hop le.');
  }
  return email;
}

function validateContactPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid(null, 'Can mot doi tuong JSON.');
  const allowed = new Set(['phone', 'email']);
  for (const key of Object.keys(body)) if (!allowed.has(key)) throw invalid(key, 'Truong khong duoc ho tro.');
  if (!Object.keys(body).length) throw invalid(null, 'Can it nhat mot truong.');
  const data = {};
  if (Object.hasOwn(body, 'phone')) data.phone = validatePhone(body.phone);
  if (Object.hasOwn(body, 'email')) data.email = validateEmail(body.email);
  return data;
}

function isPng(buffer) {
  return buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
}

function isJpeg(buffer) {
  return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
}

function validateAvatar(input, maxBytes) {
  if (!input || !Buffer.isBuffer(input.buffer) || input.buffer.length === 0 || input.buffer.length > maxBytes) {
    throw invalid('file', 'Kich thuoc anh khong hop le.');
  }
  if (typeof input.originalName !== 'string' || !input.originalName.trim() || Buffer.byteLength(input.originalName, 'utf8') > 255 || /[\x00-\x1f\x7f/\\]/.test(input.originalName)) {
    throw invalid('file', 'Ten tep khong hop le.');
  }
  if (!AVATAR_TYPES.has(input.mimeType) || (input.mimeType === 'image/png' && !isPng(input.buffer)) || (input.mimeType === 'image/jpeg' && !isJpeg(input.buffer))) {
    throw invalid('file', 'Chi chap nhan anh PNG hoac JPEG hop le.');
  }
  return {
    originalName: input.originalName.trim(),
    mimeType: input.mimeType,
    buffer: input.buffer,
  };
}

function toDto(row) {
  if (!row) throw unauthenticated();
  const hasAvatar = typeof row.avatar_file_id === 'string';
  return {
    id: row.id,
    username: row.username,
    fullName: row.fullName,
    phone: row.phone ?? null,
    email: row.email ?? null,
    roles: Array.isArray(row.roles) ? row.roles : [],
    avatarUrl: hasAvatar ? '/api/v1/profile/avatar' : null,
    avatarMimeType: hasAvatar ? row.avatar_mime_type : null,
    avatarUpdatedAt: hasAvatar ? row.avatar_updated_at : null,
  };
}

/**
 * Own-profile service.  It deliberately never accepts a target user id or a
 * file id from the browser; the authenticated identity is the complete scope.
 */
function createProfileService({ store, storage, bucket, maxAvatarBytes, onCleanupFailure = () => {} }) {
  const requiredStore = ['getProfile', 'updateContact', 'replaceAvatar', 'getAvatar', 'getCleanupCandidate', 'listCleanupCandidates', 'finalizeAvatarCleanup', 'markAvatarCleanupFailure'];
  if (!store || requiredStore.some(name => typeof store[name] !== 'function')) throw new TypeError('Profile store is required');
  if (!storage || ['upload', 'download', 'remove'].some(name => typeof storage[name] !== 'function')) throw new TypeError('Profile storage is required');
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(bucket)) throw new TypeError('Invalid private avatar bucket');
  if (!Number.isSafeInteger(maxAvatarBytes) || maxAvatarBytes < 1 || maxAvatarBytes > 5 * 1024 * 1024) throw new TypeError('Invalid avatar size limit');

  function result(row) {
    return { data: toDto(row), etag: etag(row.version) };
  }

  async function recordCleanupFailure(fileId) {
    try { await store.markAvatarCleanupFailure(fileId); } catch { /* The original successful profile write must stand. */ }
    try { onCleanupFailure(); } catch { /* Metrics hooks must not affect the request. */ }
  }

  async function cleanup(file) {
    if (!file?.id) return false;
    try {
      const candidate = await store.getCleanupCandidate(file.id);
      if (!candidate) return false;
      await storage.remove(candidate.bucket, candidate.object_key);
      await store.finalizeAvatarCleanup(candidate.id);
      return true;
    } catch {
      await recordCleanupFailure(file.id);
      return false;
    }
  }

  async function removeUncommitted(bucketName, objectKey) {
    try { await storage.remove(bucketName, objectKey); }
    catch {
      // No metadata may exist to queue here.  Do not leak a key through a response or log.
      try { onCleanupFailure(); } catch { /* no-op */ }
    }
  }

  return {
    async get(actor) {
      const userId = assertUserId(actor);
      return result(await store.getProfile(userId));
    },

    async update(actor, body, ifMatch) {
      const userId = assertUserId(actor);
      const data = validateContactPatch(body);
      const row = await store.updateContact(userId, data, requireVersion(ifMatch));
      return result(row);
    },

    async uploadAvatar(actor, ifMatch, input) {
      const userId = assertUserId(actor);
      const expectedVersion = requireVersion(ifMatch);
      const avatar = validateAvatar(input, maxAvatarBytes);
      // A cheap preflight avoids storing a blob for an obviously stale editor;
      // replaceAvatar repeats this comparison under a row lock for correctness.
      const current = await store.getProfile(userId);
      if (!current) throw unauthenticated();
      if (current.version !== expectedVersion) throw new ApiError(412, 'VERSION_CONFLICT', 'Ho so da thay doi, vui long tai lai.');

      const objectKey = `profile-avatars/${randomUUID()}`;
      await storage.upload(bucket, objectKey, avatar.buffer, avatar.mimeType);
      let replaced;
      try {
        replaced = await store.replaceAvatar(userId, expectedVersion, {
          bucket,
          objectKey,
          originalName: avatar.originalName,
          mimeType: avatar.mimeType,
          sizeBytes: String(avatar.buffer.length),
        });
      } catch (error) {
        await removeUncommitted(bucket, objectKey);
        throw error;
      }
      if (!replaced?.profile) {
        await removeUncommitted(bucket, objectKey);
        throw unauthenticated();
      }
      // The old avatar is queued in the same DB transaction as the pointer
      // swap. A failed deletion stays queued and is retried on later cleanup.
      await cleanup(replaced.oldAvatar);
      return result(replaced.profile);
    },

    async avatar(actor) {
      const userId = assertUserId(actor);
      const file = await store.getAvatar(userId);
      if (!file || file.bucket !== bucket || !AVATAR_TYPES.has(file.mime_type)) throw missingAvatar();
      const size = Number(file.size_bytes);
      if (!Number.isSafeInteger(size) || size < 1 || size > maxAvatarBytes) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Anh dai dien tam thoi khong kha dung.');
      const data = await storage.download(file.bucket, file.object_key, maxAvatarBytes);
      if (!Buffer.isBuffer(data) || data.length !== size) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Anh dai dien tam thoi khong kha dung.');
      if ((file.mime_type === 'image/png' && !isPng(data)) || (file.mime_type === 'image/jpeg' && !isJpeg(data))) {
        throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Anh dai dien tam thoi khong kha dung.');
      }
      return { data, mimeType: file.mime_type };
    },

    async removeAvatar(actor, ifMatch) {
      const removed = await store.removeAvatar(assertUserId(actor), requireVersion(ifMatch));
      if (!removed?.profile) throw unauthenticated();
      await cleanup(removed.oldAvatar);
      return result(removed.profile);
    },

    /** Retry a bounded number of detached-avatar cleanups (for a maintenance job). */
    async cleanupPending(limit = 20) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new TypeError('Invalid cleanup limit');
      const candidates = await store.listCleanupCandidates(limit);
      let removed = 0;
      for (const candidate of candidates) if (await cleanup(candidate)) removed += 1;
      return removed;
    },
  };
}

module.exports = { createProfileService, validateContactPatch, validateAvatar };
