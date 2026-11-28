const express = require('express');
/** Middleware authenticate populates req.auth.user.id; authorize enforces the account-admin capability;
 * verifyCsrf verifies origin and token. Each must fail closed. Mount under /api/v1. */
function createAccountRouter({ service, catalog, authenticate, authorize, verifyCsrf }) {
  if (!service || !catalog || [authenticate, authorize, verifyCsrf].some(fn => typeof fn !== 'function')) throw new Error('Account router requires service, catalog, authentication, authorization and CSRF middleware');
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, authenticate, authorize);
  router.get('/users', async (req, res) => res.json(await service.list(req.query)));
  router.post('/users', verifyCsrf, async (req, res) => { const result = await service.create(req.body, req.auth.user.id); res.set('ETag', result.etag).location(`/api/v1/users/${result.user.id}`).status(201).json({ data: result.user }); });
  router.get('/users/:id', async (req, res) => { const result = await service.get(req.params.id); res.set('ETag', result.etag).json({ data: result.user }); });
  router.patch('/users/:id', verifyCsrf, async (req, res) => { const result = await service.update(req.params.id, req.body, req.auth.user.id, req.get('If-Match')); res.set('ETag', result.etag).json({ data: result.user }); });
  router.post('/users/:id/reset-password', verifyCsrf, async (req, res) => res.json({ data: await service.reset(req.params.id, req.body, req.get('If-Match')) }));
  router.get('/roles', async (req, res) => res.json(await catalog.listRoles(req.query)));
  router.get('/permissions', async (req, res) => res.json(await catalog.listPermissions(req.query)));
  return router;
}
module.exports = { createAccountRouter };
