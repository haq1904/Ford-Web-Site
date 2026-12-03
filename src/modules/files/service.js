const { randomUUID, createHash } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const signatures = {
  'application/pdf': b => b.subarray(0, 5).equals(Buffer.from('%PDF-')),
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
  'image/jpeg': b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};
function hashUploadRequest(actorId, input, targetRef) {
  const fileDigest = createHash('sha256').update(input.buffer).digest('hex');
  return createHash('sha256')
    .update(`${actorId}\0${input.accessScope}\0${targetRef || ''}\0${input.originalName}\0${input.mimeType}\0${input.buffer.length}\0${fileDigest}`)
    .digest('hex');
}
function toUploadResult(row) {
  const dto = publicFile(row);
  return { id: dto.id, originalName: dto.originalName, mimeType: dto.mimeType, sizeBytes: dto.sizeBytes, createdAt: dto.createdAt };
}
function publicFile(row) {
  return { id: row.id, originalName: row.original_name, mimeType: row.mime_type, sizeBytes: String(row.size_bytes), uploadedBy: row.uploaded_by, createdAt: row.created_at, updatedAt: row.updated_at };
}
function createFileService({ store, storage, policy, bucket, maxBytes, allowedTypes, onCleanupFailure = () => {} }) {
  if (!store || typeof store.create !== 'function' || typeof store.get !== 'function' || !storage || ['upload', 'download', 'remove'].some(x => typeof storage[x] !== 'function')) throw new TypeError('File store and storage are required');
  if (!policy || typeof policy.canUpload !== 'function' || typeof policy.canRead !== 'function') throw new TypeError('File policy is required');
  if (typeof bucket !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,99}$/.test(bucket)) throw new TypeError('Invalid private bucket');
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 20 * 1024 * 1024 || !Array.isArray(allowedTypes) || !allowedTypes.length || allowedTypes.some(x => !Object.hasOwn(signatures,x))) throw new TypeError('Invalid file restrictions');
  function validateId(id) { if (typeof id !== 'string' || !uuid.test(id)) throw invalid('id', 'UUID khong hop le.'); }
  async function authorizeRead(actor, id) {
    validateId(id);
    const row = await store.get(id);
    if (!row || await policy.canRead(actor, row) !== true) throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay tep.');
    return row;
  }
  return {
    async upload(actor, input) {
      validateId(actor?.id);
      if (!input || !Buffer.isBuffer(input.buffer) || input.buffer.length === 0 || input.buffer.length > maxBytes) throw invalid('file', 'Kich thuoc tep khong hop le.');
      if (typeof input.originalName !== 'string' || !input.originalName.trim() || Buffer.byteLength(input.originalName) > 255 || /[\x00-\x1f\x7f/\\]/.test(input.originalName)) throw invalid('file', 'Ten tep khong hop le.');
      if (typeof input.accessScope !== 'string' || !/^[a-zA-Z0-9._-]{1,50}$/.test(input.accessScope)) throw invalid('accessScope', 'Pham vi khong hop le.');
      let targetRef = null;
      if (input.targetRef !== undefined && input.targetRef !== null && input.targetRef !== '') {
        if (typeof input.targetRef !== 'string' || input.targetRef.length > 100 || /[\x00-\x1f\x7f]/.test(input.targetRef)) {
          throw invalid('targetRef', 'Ma tham chieu khong hop le.');
        }
        targetRef = input.targetRef;
      }
      let idempotencyKey = null;
      if (input.idempotencyKey !== undefined && input.idempotencyKey !== null && input.idempotencyKey !== '') {
        if (typeof input.idempotencyKey !== 'string' || !uuid.test(input.idempotencyKey)) {
          throw invalid('Idempotency-Key', 'Can UUID hop le.');
        }
        idempotencyKey = input.idempotencyKey;
      }
      if (!allowedTypes.includes(input.mimeType) || !signatures[input.mimeType]?.(input.buffer)) throw invalid('file', 'Loai tep khong hop le.');
      if (await policy.canUpload(actor, input.accessScope) !== true) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen tai tep.');

      const removeOrphanObject = async keyToRemove => {
        try { await storage.remove(bucket, keyToRemove); } catch { try { onCleanupFailure(); } catch { /* Preserve the original error. */ } }
      };

      const useIdempotency = Boolean(idempotencyKey && typeof store.reserveUploadIntent === 'function' && typeof store.completeUploadIntent === 'function');
      if (useIdempotency) {
        const requestHash = hashUploadRequest(actor.id, input, targetRef);
        const reservation = await store.reserveUploadIntent({
          actorId: actor.id,
          idempotencyKey,
          requestHash,
          accessScope: input.accessScope,
          targetRef,
        });
        if (reservation.kind === 'conflict') {
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Khoa Idempotency-Key da duoc dung cho tep khac.');
        }
        if (reservation.kind === 'in_progress') {
          throw new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Tep dang duoc tai len, vui long cho.');
        }
        if (reservation.kind === 'completed' && reservation.fileRow) {
          return toUploadResult(reservation.fileRow);
        }

        const objectKey = randomUUID();
        try {
          await storage.upload(bucket, objectKey, input.buffer, input.mimeType);
        } catch (uploadError) {
          if (typeof store.releasePendingUploadIntent === 'function') {
            try { await store.releasePendingUploadIntent({ actorId: actor.id, idempotencyKey }); } catch { /* Best-effort release */ }
          }
          throw uploadError;
        }

        let completion;
        try {
          completion = await store.completeUploadIntent({
            actorId: actor.id,
            idempotencyKey,
            requestHash,
            file: { bucket, objectKey, originalName: input.originalName, mimeType: input.mimeType, sizeBytes: String(input.buffer.length), uploadedBy: actor.id, accessScope: input.accessScope },
          });
        } catch (dbError) {
          await removeOrphanObject(objectKey);
          if (typeof store.releasePendingUploadIntent === 'function') {
            try { await store.releasePendingUploadIntent({ actorId: actor.id, idempotencyKey }); } catch { /* Best-effort release */ }
          }
          throw dbError;
        }

        if (completion.kind === 'already_completed' && completion.fileRow) {
          await removeOrphanObject(objectKey);
          return toUploadResult(completion.fileRow);
        }
        if (completion.kind !== 'created' || !completion.fileRow) {
          await removeOrphanObject(objectKey);
          throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Trang thai khoa Idempotency-Key da thay doi.');
        }
        return toUploadResult(completion.fileRow);
      }

      const objectKey = randomUUID();
      await storage.upload(bucket, objectKey, input.buffer, input.mimeType);
      let row;
      try { row = await store.create({ bucket, objectKey, originalName: input.originalName, mimeType: input.mimeType, sizeBytes: String(input.buffer.length), uploadedBy: actor.id, accessScope: input.accessScope }); }
      catch (error) {
        await removeOrphanObject(objectKey);
        throw error;
      }
      return toUploadResult(row);
    },
    async get(actor, id) { return publicFile(await authorizeRead(actor, id)); },
    async download(actor, id) {
      const row = await authorizeRead(actor, id);
      if (row.bucket !== bucket || !Number.isSafeInteger(Number(row.size_bytes)) || Number(row.size_bytes) > maxBytes) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Tep khong kha dung.');
      const data = await storage.download(row.bucket, row.object_key, maxBytes);
      if (!Buffer.isBuffer(data) || data.length !== Number(row.size_bytes)) throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Tep khong kha dung.');
      return { data, originalName: row.original_name, mimeType: row.mime_type };
    },
  };
}
module.exports = { createFileService };
