const { createHash, createHmac, randomBytes } = require('node:crypto');
const { ApiError } = require('../../shared/errors');
const { hashPassword, verifyPassword } = require('./password');
const { computeCapabilities } = require('../../shared/ui-capabilities');

const digest = value => createHash('sha256').update(value).digest('hex');
const unauthorized = () => new ApiError(401, 'UNAUTHENTICATED', 'Thong tin dang nhap hoac phien khong hop le.');
function createAuthService({ store, config }) {
  const csrf = token => createHmac('sha256', config.csrfSecret).update('csrf:').update(token).digest('base64url');
  const keyHash = k => createHmac('sha256', config.csrfSecret).update(k).digest('hex');
  async function sessionResponse(user, token) {
    const authz = await store.getRolesAndPermissions(user.id);
    return { user: { id: user.id, username: user.username, fullName: user.full_name, isActive: user.is_active,
      lastLoginAt: user.last_login_at, createdAt: user.created_at, updatedAt: user.updated_at },
      ...authz, capabilities: computeCapabilities(authz.roles, authz.permissions, { mustChangePassword: user.must_change_password }),
      expiresAt: user.expires_at, csrfToken: csrf(token), mustChangePassword: user.must_change_password };
  }
  function throwIfBlocked(results) {
    const blocked = results.find(x => !x.allowed);
    if (blocked) {
      const error = new ApiError(429, 'RATE_LIMITED', 'Thu lai sau.');
      error.retryAfter = blocked.retryAfter;
      throw error;
    }
  }
  async function checkLimits(entries) {
    if (typeof store.checkLimit !== 'function') return;
    const results = await Promise.all(entries.map(([key, max]) => store.checkLimit(keyHash(key), max, config.windowSeconds)));
    throwIfBlocked(results);
  }
  async function consumeLimits(entries) {
    const results = await Promise.all(entries.map(([key, max]) => store.consumeLimit(keyHash(key), max, config.windowSeconds)));
    throwIfBlocked(results);
  }
  return {
    csrf,
    sessionResponse,
    async authenticate(token) {
      if (!token) throw unauthorized();
      const user = await store.getSession(digest(token));
      if (!user) throw unauthorized();
      return { token, tokenHash: digest(token), user };
    },
    async login(username, password, ip) {
      const normalizedUser = username.toLowerCase();
      const ipFailLimit = config.ipFailLimit || Math.max(config.limit * 5, 50);
      const failBuckets = [
        [`user:${normalizedUser}`, config.limit],
        [`ip_user:${ip}:${normalizedUser}`, config.limit],
        [`ip_fail:${ip}`, ipFailLimit],
      ];
      await checkLimits(failBuckets);
      const user = await store.findUser(username);
      // A valid dummy hash ensures unknown usernames still do a derivation.
      const hash = user?.password_hash || 'scrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
      const valid = await verifyPassword(password, hash);
      if (!valid || !user?.is_active) {
        await consumeLimits(failBuckets);
        throw unauthorized();
      }
      const token = randomBytes(32).toString('base64url');
      if (!await store.createSession(user.id, hash, digest(token), config.ttl)) throw unauthorized();
      const session = await store.getSession(digest(token));
      if (!session) throw unauthorized();
      if (typeof store.clearLimit === 'function') {
        await store.clearLimit(keyHash(`ip_user:${ip}:${normalizedUser}`));
      }
      return { token, response: await sessionResponse(session, token) };
    },
    async logout(auth) { await store.revokeSession(auth.tokenHash); },
    async changePassword(auth, currentPassword, newPassword) {
      await consumeLimits([[`change:${auth.user.id}`, config.limit]]);
      const user = await store.findUser(auth.user.username);
      if (!user || !await verifyPassword(currentPassword, user.password_hash)) throw unauthorized();
      const newHash = await hashPassword(newPassword);
      if (!await store.changePassword(user.id, auth.tokenHash, user.password_hash, newHash)) throw unauthorized();
    },
  };
}
module.exports = { createAuthService };
