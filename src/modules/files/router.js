const express = require('express');
const { parseMultipart } = require('./multipart');

/** Mount at /api/v1 after supplying mandatory security middleware and service. */
function createFileRouter({ service, authenticate, authorizeUpload, verifyCsrf, maxBytes }) {
  if (!service || ['upload','get','download'].some(name => typeof service[name] !== 'function') || [authenticate, authorizeUpload, verifyCsrf].some(x => typeof x !== 'function')) throw new TypeError('File router dependencies are required');
  const router = express.Router();
  router.use('/files', (_req, res, next) => { res.set('Cache-Control', 'no-store'); res.set('X-Content-Type-Options', 'nosniff'); next(); }, authenticate);
  router.post('/files', authorizeUpload, verifyCsrf, parseMultipart({ maxBytes }), async (req, res) => {
    const data = await service.upload(req.auth.user, req.upload);
    res.location(`/api/v1/files/${data.id}`).status(201).json({ data });
  });
  router.get('/files/:id', async (req, res) => res.json({ data: await service.get(req.auth.user, req.params.id) }));
  router.get('/files/:id/download', async (req, res) => {
    const { data, originalName } = await service.download(req.auth.user, req.params.id);
    const encoded = encodeURIComponent(originalName).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    res.set('Content-Type', 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="download"; filename*=UTF-8''${encoded}`);
    res.send(data);
  });
  return router;
}
module.exports = { createFileRouter };
