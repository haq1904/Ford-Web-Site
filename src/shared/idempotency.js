const { createHmac } = require('node:crypto');
const { ApiError, invalid } = require('./errors');

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && Object.getPrototypeOf(value) === Object.prototype) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  throw new TypeError('Request body must contain JSON values only');
}

/**
 * Normalizes a response payload into pure JSON values so the first response and
 * PostgreSQL JSONB replays share identical types and ISO-8601 Date strings.
 */
function normalizeJsonResponse(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('Response body must contain JSON values only');
    return value;
  }
  if (value instanceof Date) {
    if (!Number.isFinite(value.getTime())) throw new TypeError('Response body must contain JSON values only');
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(item => (item === undefined ? null : normalizeJsonResponse(item)));
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new TypeError('Response body must contain JSON values only');
    }
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const prop = value[key];
      if (prop === undefined) continue;
      Object.defineProperty(out, key, {
        value: normalizeJsonResponse(prop),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return out;
  }
  throw new TypeError('Response body must contain JSON values only');
}

/**
 * operation(client) performs all business writes on this client and returns
 * {status, body, headers}; only Location and ETag headers are persisted.
 * Caller must recheck current authentication, authorization and CSRF before every call.
 * Use only for JSON responses without tokens, passwords or other sensitive response data.
 */
function createIdempotency({ db, secret }) {
  if (!db || typeof db.transaction !== 'function') throw new TypeError('A transaction-capable database is required');
  if (typeof secret !== 'string' || Buffer.byteLength(secret) < 32) throw new TypeError('Idempotency secret must be at least 32 bytes');
  return async function execute(request, operation) {
    const { actorId, key, method, path, body } = request;
    if (typeof actorId !== 'string' || !uuid.test(actorId)) throw new TypeError('Invalid actor');
    if (typeof key !== 'string' || !uuid.test(key)) throw invalid('Idempotency-Key', 'Can UUID hop le.');
    if (typeof method !== 'string' || !/^(POST|PUT|PATCH|DELETE)$/.test(method) || typeof path !== 'string' || !path.startsWith('/') || path.length > 2048) throw new TypeError('Invalid method or path');
    if (typeof operation !== 'function') throw new TypeError('Operation is required');
    const input = canonical({ method, path, body });
    const hash = createHmac('sha256', secret).update(input).digest('hex');
    return db.transaction(async client => {
      await client.query(`INSERT INTO public.api_idempotency (actor_id, idempotency_key, request_hash)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [actorId, key, hash]);
      const row = (await client.query(`SELECT request_hash, response_status, response_body, response_headers, completed_at
        FROM public.api_idempotency WHERE actor_id=$1 AND idempotency_key=$2 FOR UPDATE`, [actorId, key])).rows[0];
      if (row.request_hash !== hash) throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Khoa da duoc dung voi noi dung khac.');
      if (row.completed_at) return { status: row.response_status, body: row.response_body, headers: row.response_headers, replayed: true };
      const result = await operation(client);
      if (!result || !Number.isInteger(result.status) || result.status < 200 || result.status > 299 || !Object.hasOwn(result, 'body')) throw new TypeError('Invalid idempotent result');
      const normalizedBody = normalizeJsonResponse(result.body);
      const bodyJson = JSON.stringify(normalizedBody);
      const headers = {};
      for (const [name, value] of Object.entries(result.headers || {})) {
        const normalized = name.toLowerCase();
        if (!['etag', 'location'].includes(normalized) || typeof value !== 'string' || /[\r\n]/.test(value)) throw new TypeError('Unsupported response header');
        headers[normalized] = value;
      }
      await client.query(`UPDATE public.api_idempotency SET response_status=$3, response_body=$4::jsonb,
        response_headers=$5::jsonb, completed_at=now() WHERE actor_id=$1 AND idempotency_key=$2`, [actorId, key, result.status, bodyJson, JSON.stringify(headers)]);
      return { status: result.status, body: normalizedBody, headers, replayed: false };
    });
  };
}
module.exports = { createIdempotency };
