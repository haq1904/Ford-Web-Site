const express = require('express');
const { ApiError } = require('../../shared/errors');
const { parseMultipart } = require('./multipart');
const PREVIEWABLE_IMAGE_TYPES = new Set(['image/png', 'image/jpeg']);

/** Mount at /api/v1 after supplying mandatory security middleware and service. */
function createFileRouter({ service, authenticate, authorizeUpload, verifyCsrf, maxBytes }) {
  if (!service || ['upload','get','download'].some(name => typeof service[name] !== 'function') || [authenticate, authorizeUpload, verifyCsrf].some(x => typeof x !== 'function')) throw new TypeError('File router dependencies are required');
  const router = express.Router();
  const safeNameHeader = (disposition, name) => {
    const encoded = encodeURIComponent(name).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    return `${disposition}; filename="file"; filename*=UTF-8''${encoded}`;
  };
  router.use('/files', (_req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff'); next(); }, authenticate);
  router.post('/files', authorizeUpload, verifyCsrf, parseMultipart({ maxBytes }), async (req, res) => {
    const idempotencyKey = req.get('Idempotency-Key');
    const data = await service.upload(req.auth.user, {
      ...req.upload,
      ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
    });
    res.location(`/api/v1/files/${data.id}`).status(201).json({ data });
  });
  router.get('/files/:id', async (req, res) => res.json({ data: await service.get(req.auth.user, req.params.id) }));
  router.get('/files/:id/preview', async (req, res) => {
    const { data, originalName, mimeType } = await service.download(req.auth.user, req.params.id);
    if (!PREVIEWABLE_IMAGE_TYPES.has(mimeType)) {
      throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Chi ho tro xem truoc hinh anh PNG/JPEG.');
    }
    res.set('Content-Type', mimeType);
    res.set('Content-Disposition', safeNameHeader('inline', originalName));
    res.set('Cache-Control', 'private, max-age=300');
    res.send(data);
  });
  router.get('/files/:id/download', async (req, res) => {
    const { data, originalName } = await service.download(req.auth.user, req.params.id);
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', safeNameHeader('attachment', originalName));
    res.send(data);
  });
  return router;
}
module.exports = { createFileRouter };
