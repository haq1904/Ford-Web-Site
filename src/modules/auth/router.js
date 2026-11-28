const express = require('express');
const { timingSafeEqual } = require('node:crypto');
const { ApiError, invalid, validateObject } = require('../../shared/errors');
const { createAuthService } = require('./service');

function createAuthMiddleware({ service, config }) {
  const cookieName = config.secure ? '__Host-pmf_session' : 'pmf_session';
  const cookieOptions = { httpOnly: true, secure: config.secure, sameSite: 'lax', path: '/' };
  function verifyOrigin(req) {
    if (!config.origins.includes(req.get('origin'))) throw new ApiError(403, 'FORBIDDEN', 'Origin khong duoc cho phep.');
  }
  function readToken(req) {
    const parts = (req.headers.cookie || '').split(';').map(x => x.trim()).filter(x => x.startsWith(`${cookieName}=`));
    if (parts.length !== 1) return null;
    const value = parts[0].slice(cookieName.length + 1);
    return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
  }
  async function authenticate(req, _res, next) {
    try {
      req.auth = await service.authenticate(readToken(req));
      next();
    } catch (error) { next(error); }
  }
  function verifyCsrf(req, _res, next) {
    try {
      verifyOrigin(req);
      const supplied = Buffer.from(req.get('x-csrf-token') || '');
      const expected = Buffer.from(service.csrf(req.auth.token));
      if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) throw new ApiError(403, 'CSRF_INVALID', 'CSRF token khong hop le.');
      next();
    } catch (error) { next(error); }
  }
  return { cookieName, cookieOptions, readToken, verifyOrigin, authenticate, verifyCsrf };
}
function createAuthRouter({ store, config }) {
  const router = express.Router();
  const service = createAuthService({ store, config });
  const { cookieName, cookieOptions, verifyOrigin, authenticate, verifyCsrf } = createAuthMiddleware({ service, config });
  router.post('/login', async (req, res) => {
    verifyOrigin(req);
    validateObject(req.body, ['username', 'password']);
    if (req.body.username.length > 100) throw invalid('username', 'Ten dang nhap toi da 100 ky tu.');
    const { token, response } = await service.login(req.body.username, req.body.password, req.ip);
    res.cookie(cookieName, token, { ...cookieOptions, maxAge: config.ttl * 1000 });
    res.json({ data: response });
  });
  router.get('/me', authenticate, async (req, res) => res.json({ data: await service.sessionResponse(req.auth.user, req.auth.token) }));
  router.post('/logout', authenticate, verifyCsrf, async (req, res) => {
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length !== 0) throw invalid(null, 'Can body rong {}.');
    await service.logout(req.auth);
    res.clearCookie(cookieName, cookieOptions).status(204).end();
  });
  router.post('/change-password', authenticate, verifyCsrf, async (req, res) => {
    validateObject(req.body, ['currentPassword', 'newPassword']);
    if (req.body.newPassword.length < 12) throw invalid('newPassword', 'Mat khau moi can it nhat 12 ky tu.');
    await service.changePassword(req.auth, req.body.currentPassword, req.body.newPassword);
    res.clearCookie(cookieName, cookieOptions).json({ data: { changed: true } });
  });
  return router;
}
module.exports = { createAuthRouter, createAuthMiddleware };
