const { randomUUID } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const signatures = {
  'application/pdf': b => b.subarray(0, 5).equals(Buffer.from('%PDF-')),
  'image/png': b => b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])),
  'image/jpeg': b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
};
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
      if (!allowedTypes.includes(input.mimeType) || !signatures[input.mimeType]?.(input.buffer)) throw invalid('file', 'Loai tep khong hop le.');
      if (await policy.canUpload(actor, input.accessScope) !== true) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen tai tep.');
      const objectKey = randomUUID();
      await storage.upload(bucket, objectKey, input.buffer, input.mimeType);
      let row;
      try { row = await store.create({ bucket, objectKey, originalName: input.originalName, mimeType: input.mimeType, sizeBytes: String(input.buffer.length), uploadedBy: actor.id, accessScope: input.accessScope }); }
      catch (error) {
        try { await storage.remove(bucket, objectKey); } catch { try { onCleanupFailure(); } catch { /* Preserve the original error. */ } }
        throw error;
      }
      const dto = publicFile(row);
      return { id: dto.id, originalName: dto.originalName, mimeType: dto.mimeType, sizeBytes: dto.sizeBytes, createdAt: dto.createdAt };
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
