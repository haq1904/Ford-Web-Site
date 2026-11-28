function loadConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  const ttl = Number(env.SESSION_TTL_SECONDS || 28800);
  const limit = Number(env.LOGIN_LIMIT || 10);
  const windowSeconds = Number(env.LOGIN_WINDOW_SECONDS || 900);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid');
  for (const [name, value] of [['SESSION_TTL_SECONDS', ttl], ['LOGIN_LIMIT', limit], ['LOGIN_WINDOW_SECONDS', windowSeconds]]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!env.CSRF_SECRET || Buffer.byteLength(env.CSRF_SECRET, 'utf8') < 32) throw new Error('CSRF_SECRET must be at least 32 bytes');
  const origins = (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!origins.length || origins.some(origin => { try { return new URL(origin).origin !== origin; } catch { return true; } })) {
    throw new Error('ALLOWED_ORIGINS must contain exact origins');
  }
  const secure = env.COOKIE_SECURE !== 'false';
  if (!secure && env.NODE_ENV === 'production') throw new Error('Secure cookies are required in production');
  return { port, databaseUrl: env.DATABASE_URL, csrfSecret: env.CSRF_SECRET, origins, secure, ttl, limit, windowSeconds };
}
module.exports = { loadConfig };
