const { ApiError } = require('../shared/errors');

// Use after authentication. Reload permissions to reflect changes immediately.
function requirePermissions(store, ...required) {
  if (!required.length || required.some(code => typeof code !== 'string' || !code)) throw new Error('Permission codes are required');
  return async (req, _res, next) => {
    try {
      if (!req.auth?.user) throw new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.');
      if (req.auth.user.must_change_password) throw new ApiError(403, 'FORBIDDEN', 'Can doi mat khau truoc khi tiep tuc.');
      const { permissions } = await store.getRolesAndPermissions(req.auth.user.id);
      if (!required.every(code => permissions.includes(code))) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
      next();
    } catch (error) { next(error); }
  };
}
module.exports = { requirePermissions };
