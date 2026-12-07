const { createHmac } = require('node:crypto');

function parsePositiveInt(raw, fallback, name) {
  const value = Number(raw === undefined || raw === '' ? fallback : raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

function loadConfig(env = process.env) {
  const port = Number(env.PORT || 3000);
  const ttl = Number(env.SESSION_TTL_SECONDS || 28800);
  const limit = Number(env.LOGIN_LIMIT || 10);
  const windowSeconds = Number(env.LOGIN_WINDOW_SECONDS || 900);
  const ipFailLimit = Number(env.LOGIN_IP_FAIL_LIMIT || Math.max(limit * 5, 50));
  const dbPoolMax = Number(env.DB_POOL_MAX || 10);
  const dbConnectionTimeoutMs = Number(env.DB_CONNECTION_TIMEOUT_MS || 10000);
  const dbStatementTimeoutMs = Number(env.DB_STATEMENT_TIMEOUT_MS || 15000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT is invalid');
  for (const [name, value] of [
    ['SESSION_TTL_SECONDS', ttl],
    ['LOGIN_LIMIT', limit],
    ['LOGIN_WINDOW_SECONDS', windowSeconds],
    ['LOGIN_IP_FAIL_LIMIT', ipFailLimit],
    ['DB_POOL_MAX', dbPoolMax],
    ['DB_CONNECTION_TIMEOUT_MS', dbConnectionTimeoutMs],
    ['DB_STATEMENT_TIMEOUT_MS', dbStatementTimeoutMs],
  ]) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  }
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  if (!env.CSRF_SECRET || Buffer.byteLength(env.CSRF_SECRET, 'utf8') < 32) throw new Error('CSRF_SECRET must be at least 32 bytes');
  if (env.IDEMPOTENCY_SECRET !== undefined && env.IDEMPOTENCY_SECRET !== '' && Buffer.byteLength(env.IDEMPOTENCY_SECRET, 'utf8') < 32) {
    throw new Error('IDEMPOTENCY_SECRET must be at least 32 bytes');
  }
  const idempotencySecret = env.IDEMPOTENCY_SECRET
    ? env.IDEMPOTENCY_SECRET
    : createHmac('sha256', env.CSRF_SECRET).update('pmf:idempotency:v1').digest('hex');

  const origins = (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!origins.length || origins.some(origin => { try { return new URL(origin).origin !== origin; } catch { return true; } })) {
    throw new Error('ALLOWED_ORIGINS must contain exact origins');
  }
  const secure = env.COOKIE_SECURE !== 'false';
  if (!secure && env.NODE_ENV === 'production') throw new Error('Secure cookies are required in production');

  const maxBytes = Number(env.FILE_MAX_BYTES || 10 * 1024 * 1024);
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 20 * 1024 * 1024) {
    throw new Error('FILE_MAX_BYTES must be between 1 and 20971520');
  }
  const bucket = env.SUPABASE_PRIVATE_BUCKET || 'private-files';
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(bucket)) {
    throw new Error('SUPABASE_PRIVATE_BUCKET is invalid');
  }
  const avatarMaxBytes = Number(env.PROFILE_AVATAR_MAX_BYTES || 2 * 1024 * 1024);
  if (!Number.isSafeInteger(avatarMaxBytes) || avatarMaxBytes < 1 || avatarMaxBytes > 5 * 1024 * 1024) {
    throw new Error('PROFILE_AVATAR_MAX_BYTES must be between 1 and 5242880');
  }
  const avatarBucket = env.SUPABASE_PROFILE_AVATAR_BUCKET || bucket;
  if (!/^[a-z0-9][a-z0-9._-]{0,99}$/.test(avatarBucket)) {
    throw new Error('SUPABASE_PROFILE_AVATAR_BUCKET is invalid');
  }

  const chatEnabled = env.CHAT_ENABLED === 'true';
  const chatApiKey = (env.GEMINI_API_KEY || '').trim();
  const chatModel = (env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim() || 'gemini-3.5-flash-lite';
  const chatApiMode = (env.GEMINI_API_MODE || 'auto').trim().toLowerCase();
  if (!['auto', 'vertex-express', 'aistudio'].includes(chatApiMode)) {
    throw new Error('GEMINI_API_MODE must be auto, vertex-express, or aistudio');
  }
  const chatTimeoutMs = parsePositiveInt(env.GEMINI_TIMEOUT_MS, 20000, 'GEMINI_TIMEOUT_MS');
  const chatMaxOutputTokens = parsePositiveInt(env.GEMINI_MAX_OUTPUT_TOKENS, 1024, 'GEMINI_MAX_OUTPUT_TOKENS');
  const chatQuotaStore = (env.CHAT_QUOTA_STORE || 'memory').trim().toLowerCase();
  if (!['memory', 'postgres'].includes(chatQuotaStore)) {
    throw new Error('CHAT_QUOTA_STORE must be memory or postgres');
  }
  const chatQuota = {
    perUserPerDay: parsePositiveInt(env.CHAT_QUOTA_USER_DAY, 20, 'CHAT_QUOTA_USER_DAY'),
    systemPerDay: parsePositiveInt(env.CHAT_QUOTA_SYSTEM_DAY, 200, 'CHAT_QUOTA_SYSTEM_DAY'),
    perUserPerMinute: parsePositiveInt(env.CHAT_QUOTA_USER_MINUTE, 10, 'CHAT_QUOTA_USER_MINUTE'),
    maxModelCallsPerTurn: parsePositiveInt(env.CHAT_MAX_MODEL_CALLS, 3, 'CHAT_MAX_MODEL_CALLS'),
    maxToolCallsPerTurn: parsePositiveInt(env.CHAT_MAX_TOOL_CALLS, 3, 'CHAT_MAX_TOOL_CALLS'),
  };

  return {
    port,
    databaseUrl: env.DATABASE_URL,
    csrfSecret: env.CSRF_SECRET,
    idempotencySecret,
    origins,
    secure,
    ttl,
    limit,
    windowSeconds,
    ipFailLimit,
    db: {
      max: dbPoolMax,
      connectionTimeoutMillis: dbConnectionTimeoutMs,
      statementTimeoutMs: dbStatementTimeoutMs,
    },
    storage: {
      url: env.SUPABASE_URL || '',
      key: env.SUPABASE_SERVICE_ROLE_KEY || '',
      bucket,
      maxBytes,
      allowedTypes: ['application/pdf', 'image/png', 'image/jpeg'],
    },
    profile: {
      avatarBucket,
      avatarMaxBytes,
    },
    chat: {
      enabled: chatEnabled,
      ready: Boolean(chatEnabled && chatApiKey && chatModel),
      apiKey: chatApiKey,
      model: chatModel,
      apiMode: chatApiMode,
      quotaStore: chatQuotaStore,
      timeoutMs: chatTimeoutMs,
      maxOutputTokens: chatMaxOutputTokens,
      quota: chatQuota,
    },
  };
}
module.exports = { loadConfig };
