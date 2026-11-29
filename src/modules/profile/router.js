const express = require('express');
const { ApiError } = require('../../shared/errors');
const { parseMultipart } = require('../files/multipart');

/** Mount at /api/v1.  Every route is restricted to req.auth.user.id. */
function createProfileRouter({ service, authenticate, verifyCsrf, maxAvatarBytes }) {
  if (!service || ['get', 'update', 'uploadAvatar', 'avatar'].some(name => typeof service[name] !== 'function') || [authenticate, verifyCsrf].some(fn => typeof fn !== 'function')) {
    throw new TypeError('Profile router security dependencies are required');
  }
  const router = express.Router();
  const noStore = (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); };
  const validIfMatch = (req, _res, next) => {
    const value = req.get('If-Match');
    if (!value) return next(new ApiError(428, 'PRECONDITION_REQUIRED', 'Can gui If-Match.'));
    if (!/^"[1-9]\d*"$/.test(value)) return next(new ApiError(412, 'VERSION_CONFLICT', 'ETag khong hop le.'));
    return next();
  };

  router.use('/profile', noStore, authenticate);
  router.get('/profile', async (req, res) => {
    const profile = await service.get(req.auth.user);
    res.set('ETag', profile.etag).json({ data: profile.data });
  });
  router.patch('/profile', verifyCsrf, validIfMatch, async (req, res) => {
    const profile = await service.update(req.auth.user, req.body, req.get('If-Match'));
    res.set('ETag', profile.etag).json({ data: profile.data });
  });
  router.post('/profile/avatar', verifyCsrf, validIfMatch, parseMultipart({ maxBytes: maxAvatarBytes, fixedAccessScope: 'profile-avatar' }), async (req, res) => {
    const profile = await service.uploadAvatar(req.auth.user, req.get('If-Match'), req.upload);
    res.set('ETag', profile.etag).json({ data: profile.data });
  });
  router.get('/profile/avatar', async (req, res) => {
    const avatar = await service.avatar(req.auth.user);
    res.set('Content-Type', avatar.mimeType);
    res.set('Content-Disposition', 'inline; filename="avatar"');
    res.set('X-Content-Type-Options', 'nosniff');
    res.send(avatar.data);
  });
  router.delete('/profile/avatar', verifyCsrf, validIfMatch, async (req, res) => {
    const profile = await service.removeAvatar(req.auth.user, req.get('If-Match'));
    res.set('ETag', profile.etag).json({ data: profile.data });
  });
  return router;
}

module.exports = { createProfileRouter };
