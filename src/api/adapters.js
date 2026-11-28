const { createHmac, randomUUID } = require('node:crypto');
const { ApiError, invalid } = require('../shared/errors');
const { createIdempotency } = require('../shared/idempotency');
const { createSupabaseStorage } = require('../modules/files/storage');
const { createNotificationStore } = require('../modules/notifications/store');
const { createNotificationService } = require('../modules/notifications/service');
const { createAuditStore } = require('../modules/notifications/audit-store');
const { createAuditService } = require('../modules/notifications/audit-service');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SENSITIVE_KEY_RE = /password|passwd|secret|token|authorization|cookie|credential|cccd|identity/i;

function sanitizeObject(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (depth > 8 || typeof value !== 'object') return null;
  if (Array.isArray(value)) return value.slice(0, 50).map(item => (item && typeof item === 'object' ? sanitizeObject(item, depth + 1) : item));
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (SENSITIVE_KEY_RE.test(k)) continue;
    if (v && typeof v === 'object') out[k] = sanitizeObject(v, depth + 1);
    else if (['string', 'number', 'boolean'].includes(typeof v) || v === null) out[k] = v;
  }
  return out;
}

function encodeIdempotentValue(value) {
  if (value && typeof value === 'object' && Buffer.isBuffer(value.buffer)) {
    return {
      __pmfBinary: true,
      bufferBase64: value.buffer.toString('base64'),
      filename: value.filename ?? null,
      contentType: value.contentType ?? null,
    };
  }
  return value;
}

function decodeIdempotentValue(value) {
  if (value && typeof value === 'object' && value.__pmfBinary === true && typeof value.bufferBase64 === 'string') {
    return {
      buffer: Buffer.from(value.bufferBase64, 'base64'),
      filename: value.filename,
      contentType: value.contentType,
    };
  }
  return value;
}

function canonicalJson(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
  }
  return 'null';
}

/**
 * Adapter for services expecting:
 * executeIdempotent({ actor, key, operation, payload, run })
 * (orders, allocations, documents, handovers, ford-orders).
 */
function createServiceIdempotencyAdapter(sharedIdempotency) {
  return async function executeIdempotent({ actor, key, operation, payload, run }) {
    const actorId = typeof actor === 'string' ? actor : actor?.id;
    const result = await sharedIdempotency(
      {
        actorId,
        key,
        method: 'POST',
        path: `/internal/${operation}`,
        body: payload ?? null,
      },
      async client => {
        const out = await run(client);
        const headers = {};
        if (typeof out?.etag === 'string') headers.etag = out.etag;
        return {
          status: 200,
          body: encodeIdempotentValue(out),
          headers,
        };
      }
    );
    return decodeIdempotentValue(result.body);
  };
}

/**
 * Adapter for services expecting:
 * idempotency.run({ actorId, key, operation, ... }, async tx => result)
 * (approvals, finance, payments).
 */
function createRunIdempotencyAdapter(sharedIdempotency) {
  return {
    async run(ctx, fn) {
      const { actorId, key, operation, ...rest } = ctx;
      const result = await sharedIdempotency(
        {
          actorId,
          key,
          method: 'POST',
          path: `/internal/${operation}`,
          body: rest,
        },
        async tx => ({
          status: 200,
          body: await fn(tx),
          headers: {},
        })
      );
      return result.body;
    },
  };
}

/**
 * Express middleware adapter for routers expecting:
 * router.post('/...', verifyCsrf, idempotency, handler)
 * (customers, deals).
 */
function createMiddlewareIdempotencyAdapter({ db, secret }) {
  return async function idempotencyMiddleware(req, res, next) {
    try {
      const actorId = req.auth?.user?.id;
      if (typeof actorId !== 'string' || !UUID_RE.test(actorId)) {
        return next(new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.'));
      }
      const key = req.get('Idempotency-Key');
      if (typeof key !== 'string' || !UUID_RE.test(key)) {
        return next(invalid('Idempotency-Key', 'Can UUID hop le.'));
      }

      const input = canonicalJson({ method: req.method, path: req.originalUrl || req.path, body: req.body ?? null });
      const hash = createHmac('sha256', secret).update(input).digest('hex');

      const state = await db.transaction(async client => {
        await client.query(
          `INSERT INTO public.api_idempotency (actor_id, idempotency_key, request_hash)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
          [actorId, key, hash]
        );
        const { rows } = await client.query(
          `SELECT request_hash, response_status, response_body, response_headers, completed_at
           FROM public.api_idempotency WHERE actor_id = $1 AND idempotency_key = $2 FOR UPDATE`,
          [actorId, key]
        );
        return rows[0] || null;
      });

      if (state) {
        if (state.request_hash !== hash) {
          return next(new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Khoa da duoc dung voi noi dung khac.'));
        }
        if (state.completed_at) {
          for (const [hName, hVal] of Object.entries(state.response_headers || {})) {
            res.set(hName, hVal);
          }
          return res.status(state.response_status).json(state.response_body);
        }
      }

      const originalJson = res.json.bind(res);
      res.json = payload => {
        const headers = {};
        for (const hName of ['etag', 'location']) {
          const val = res.getHeader(hName);
          if (typeof val === 'string') headers[hName] = val;
        }
        const statusCode = res.statusCode || 200;
        if (statusCode >= 200 && statusCode <= 299) {
          db.query(
            `UPDATE public.api_idempotency
             SET response_status = $3, response_body = $4::jsonb, response_headers = $5::jsonb, completed_at = now()
             WHERE actor_id = $1 AND idempotency_key = $2`,
            [actorId, key, statusCode, canonicalJson(payload), JSON.stringify(headers)]
          ).catch(() => {});
        }
        return originalJson(payload);
      };

      res.once('finish', () => {
        if (res.statusCode >= 400) {
          db.query(
            'DELETE FROM public.api_idempotency WHERE actor_id = $1 AND idempotency_key = $2 AND completed_at IS NULL',
            [actorId, key]
          ).catch(() => {});
        }
      });

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function createFailClosedStorage() {
  const unavailable = () => new ApiError(503, 'SERVICE_UNAVAILABLE', 'Chua cau hinh Supabase Storage.');
  return {
    async upload() { throw unavailable(); },
    async download() { throw unavailable(); },
    async remove() { throw unavailable(); },
  };
}

function createSharedAdapters({ db, config, auditPolicy, overrides = {} }) {
  const sharedIdempotency = createIdempotency({ db, secret: config.idempotencySecret });

  const notificationStore = createNotificationStore(db);
  const notificationService = createNotificationService({
    store: notificationStore,
    buildEvent: overrides.buildNotificationEvent || (async event => ({
      eventType: String(event?.eventType || 'system.event').slice(0, 100),
      eventKey: String(event?.eventKey || randomUUID()).slice(0, 150),
      recipients: Array.isArray(event?.recipients) ? event.recipients : [],
      title: String(event?.title || 'Thong bao he thong').slice(0, 255),
      body: event?.body ?? null,
      targetType: event?.targetType ?? null,
      targetId: event?.targetId ?? null,
    })),
    canReceive: overrides.canReceiveNotification || (async () => false),
  });

  const auditStore = createAuditStore(db);
  const auditService = createAuditService({
    store: auditStore,
    policy: auditPolicy,
    sanitizeAudit: async input => ({
      beforeData: sanitizeObject(input.beforeData),
      afterData: sanitizeObject(input.afterData),
      reason: input.reason ?? null,
    }),
  });

  const recordAudit = async (client, event) => {
    if (!client || typeof client.query !== 'function') return null;
    if (!event?.entityId || !UUID_RE.test(event.entityId)) return null;
    return auditService.record(client, {
      actorId: event.actorId ?? null,
      action: String(event.action || 'unknown').slice(0, 100),
      entityType: String(event.entityType || 'record').slice(0, 100),
      entityId: event.entityId,
      reason: event.reason ?? null,
      beforeData: event.beforeData ?? null,
      afterData: event.afterData ?? null,
    });
  };

  const recordEvents = async (client, event) => {
    if (!client || typeof client.query !== 'function') return;
    const entityId =
      event?.entityId ||
      event?.orderId ||
      event?.handoverId ||
      event?.documentId ||
      event?.request?.id ||
      event?.order?.id ||
      event?.allocation?.id ||
      event?.paymentId ||
      null;
    if (entityId && UUID_RE.test(entityId)) {
      await recordAudit(client, {
        actorId: typeof event.actor === 'string' ? event.actor : event.actorId ?? event.actor?.id ?? null,
        action: event.type || event.event || 'domain.event',
        entityType: event.entityType || 'order',
        entityId,
        reason: event.reason ?? null,
      });
    }
  };

  const storage = config.storage?.url && config.storage?.key
    ? createSupabaseStorage({ url: config.storage.url, key: config.storage.key })
    : createFailClosedStorage();

  return {
    sharedIdempotency,
    executeIdempotent: createServiceIdempotencyAdapter(sharedIdempotency),
    idempotencyRunner: createRunIdempotencyAdapter(sharedIdempotency),
    idempotencyMiddleware: createMiddlewareIdempotencyAdapter({ db, secret: config.idempotencySecret }),
    notificationService,
    auditService,
    recordAudit,
    recordEvents,
    storage,
  };
}

module.exports = {
  createSharedAdapters,
  createServiceIdempotencyAdapter,
  createRunIdempotencyAdapter,
  createMiddlewareIdempotencyAdapter,
  sanitizeObject,
};
