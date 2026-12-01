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
const ROLE_MAP = {
  admin: 'admin',
  sale: 'sale',
  accountant: 'accountant',
  ketoan: 'accountant',
  manager: 'manager',
  quanly: 'manager',
  registration: 'registration',
  dangky: 'registration',
};

function sanitizeNotificationText(value, maxLength = 300) {
  if (value === null || value === undefined) return '';
  let str = String(value);
  str = str.replace(/\b\d{9,12}\b/g, '***');
  str = str.replace(/(password|passwd|secret|token|cookie|cccd|identityNumber)\s*[:=]\s*\S+/gi, '$1:[redacted]');
  str = str.replace(/\s+/g, ' ').trim();
  return str.slice(0, maxLength);
}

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
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? JSON.stringify(value.toISOString()) : 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort().filter(k => value[k] !== undefined);
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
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

function createSharedAdapters({ db, config, auditPolicy, notificationStream, overrides = {} }) {
  const sharedIdempotency = createIdempotency({ db, secret: config.idempotencySecret });

  async function activeUsersByRoles(client, roles) {
    const codes = [...new Set(roles.map(r => String(r).toLowerCase()))];
    const { rows } = await client.query(
      `SELECT DISTINCT u.id
       FROM public.users u
       JOIN public.user_roles ur ON ur.user_id = u.id
       JOIN public.roles r ON r.id = ur.role_id
       WHERE u.is_active = true AND LOWER(r.code) = ANY($1::text[])`,
      [codes]
    );
    return rows.map(r => r.id).filter(id => UUID_RE.test(id));
  }

  async function userRoles(client, userId) {
    const { rows } = await client.query(
      `SELECT u.is_active, LOWER(r.code) AS role_code
       FROM public.users u
       LEFT JOIN public.user_roles ur ON ur.user_id = u.id
       LEFT JOIN public.roles r ON r.id = ur.role_id
       WHERE u.id = $1`,
      [userId]
    );
    if (!rows.length || rows[0].is_active !== true) return null;
    const set = new Set();
    for (const row of rows) {
      if (row.role_code && ROLE_MAP[row.role_code]) set.add(ROLE_MAP[row.role_code]);
    }
    return set;
  }

  const defaultCanReceive = async (client, recipientId, event) => {
    const roles = await userRoles(client, recipientId);
    if (!roles || roles.size === 0) return false;
    if (event.targetType === 'order' && event.targetId) {
      const { rows } = await client.query('SELECT sale_id FROM public.sales_orders WHERE id = $1', [event.targetId]);
      const order = rows[0];
      if (!order) return false;
      if (order.sale_id === recipientId) return true;
      if (['admin', 'accountant', 'manager'].some(r => roles.has(r))) return true;
      if (roles.has('registration')) {
        const reg = await client.query(
          'SELECT 1 FROM public.registration_cases WHERE order_id = $1 AND assigned_to = $2 LIMIT 1',
          [event.targetId, recipientId]
        );
        return reg.rowCount > 0;
      }
      return false;
    }
    if (event.targetType === 'approval' && event.targetId) {
      const { rows } = await client.query('SELECT requested_by FROM public.approval_requests WHERE id = $1', [event.targetId]);
      const appRow = rows[0];
      if (!appRow) return false;
      return roles.has('manager') || appRow.requested_by === recipientId;
    }
    if (event.targetType === 'ford_order' && event.targetId) {
      const { rowCount } = await client.query('SELECT 1 FROM public.ford_order_requests WHERE id = $1', [event.targetId]);
      if (!rowCount) return false;
      return roles.has('manager') || roles.has('admin');
    }
    return event.targetType === null && event.targetId === null;
  };

  const notificationStore = createNotificationStore(db);
  const notificationService = createNotificationService({
    store: notificationStore,
    buildEvent: overrides.buildNotificationEvent || (async event => ({
      eventType: String(event?.eventType || 'system.event').slice(0, 100),
      eventKey: String(event?.eventKey || randomUUID()).slice(0, 150),
      recipients: Array.isArray(event?.recipients) ? event.recipients : [],
      title: sanitizeNotificationText(event?.title || 'Thong bao he thong', 255) || 'Thong bao he thong',
      body: event?.body !== undefined && event?.body !== null ? sanitizeNotificationText(event.body, 1000) : null,
      targetType: event?.targetType ?? null,
      targetId: event?.targetId ?? null,
    })),
    canReceive: overrides.canReceiveNotification || defaultCanReceive,
    onInserted: (client, payload) => {
      if (notificationStream && typeof notificationStream.emitToRecipients === 'function') {
        const emit = () => notificationStream.emitToRecipients([payload]);
        if (typeof client?.onCommit === 'function') client.onCommit(emit);
        else emit();
      }
    },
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

  async function buildDomainNotification(client, event) {
    const kind = event?.type || event?.event || '';
    const actorId = typeof event?.actor === 'string' ? event.actor : event?.actorId ?? event?.actor?.id ?? null;

    const loadOrder = async orderId => {
      if (!orderId || !UUID_RE.test(orderId)) return null;
      const { rows } = await client.query('SELECT id, order_code, sale_id FROM public.sales_orders WHERE id = $1', [orderId]);
      return rows[0] || null;
    };

    if (kind === 'vehicle_hold.expired' && UUID_RE.test(event.saleId || '')) {
      return { eventType: kind, eventKey: `vehicle_hold.expired:${event.hold.id}`, recipients: [event.saleId],
        title: 'Het thoi han giu xe', body: 'Thoi gian giu xe da het. Neu khach da dua tien, hay yeu cau kiem tra va hoan tien.',
        targetType: event.orderId ? 'order' : null, targetId: event.orderId || null };
    }

    if (kind === 'loan.rejected') {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      return {eventType:kind,eventKey:`${kind}:${event.entityId}`,recipients:[order.sale_id],title:'Ho so vay bi tu choi',
        body:'Don da huy. Neu co tien da nop, hay yeu cau kiem tra va hoan tien.',targetType:'order',targetId:order.id};
    }

    if (['ford_procurement.submitted','ford_procurement.approved','ford_procurement.rejected'].includes(kind)) {
      const recipients=kind==='ford_procurement.submitted'?await activeUsersByRoles(client,['manager','quanly']):[event.requestedBy].filter(x=>UUID_RE.test(x||''));
      if(!recipients.length)return null;
      return {eventType:kind,eventKey:`${kind}:${event.entityId}`,recipients,title:kind==='ford_procurement.submitted'?'Phieu dat xe cho duyet':kind==='ford_procurement.approved'?'Phieu dat xe da duyet':'Phieu dat xe bi tu choi',
        body:kind==='ford_procurement.rejected'?sanitizeNotificationText(event.reason,400):'Vui long xem chi tiet phieu dat xe.',targetType:'ford_order',targetId:event.requestId};
    }

    if (kind === 'order.submitted' || kind === 'order.approval.approve' || kind === 'order.approval.reject') {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = kind === 'order.submitted' ? await activeUsersByRoles(client, ['accountant','ketoan'])
        : kind === 'order.approval.reject' ? [order.sale_id]
        : event.stepNo === 1 ? await activeUsersByRoles(client, ['admin'])
        : event.stepNo === 2 ? await activeUsersByRoles(client, ['manager','quanly']) : [order.sale_id];
      if (!recipients.length) return null;
      let body = kind === 'order.approval.reject' ? sanitizeNotificationText(event.reason, 400) : 'Vui long xem chi tiet don hang.';
      if (kind === 'order.approval.reject') {
        const payRes = await client.query(
          "SELECT 1 FROM public.payment_requests WHERE order_id = $1 AND status IN ('pending', 'confirmed') LIMIT 1",
          [order.id]
        );
        if (payRes.rowCount > 0) {
          body = `${body} Don hang da co khoan tien; hay doi soat va tao yeu cau hoan tien.`.trim();
        }
      }
      return {eventType:kind,eventKey:`${kind}:${event.orderId}:${event.stepNo || 0}`,recipients,
        title:kind==='order.submitted'?'Don hang cho duyet':kind==='order.approval.reject'?'Don hang bi tu choi':'Cap nhat duyet don',
        body,targetType:'order',targetId:order.id};
    }

    if (kind === 'vehicle_proposal.created') {
      const recipients = await activeUsersByRoles(client, ['admin']);
      if (!recipients.length) return null;
      return {
        eventType: kind,
        eventKey: `${kind}:${event.proposal?.id || event.orderId || randomUUID()}`,
        recipients,
        title: 'De xuat phan bo xe moi',
        body: 'Co de xuat phan bo xe theo thu tu cho duyet.',
        targetType: 'order',
        targetId: event.orderId || null,
      };
    }

    if (kind === 'vehicle_proposal.exception_requested') {
      const recipients = await activeUsersByRoles(client, ['manager', 'quanly']);
      if (!recipients.length) return null;
      return {
        eventType: kind,
        eventKey: `${kind}:${event.exception?.id || event.proposal?.id || randomUUID()}`,
        recipients,
        title: 'Yeu cau duyet ngoai le phan bo xe',
        body: sanitizeNotificationText(event.reason || event.exception?.reason || 'Admin gui yeu cau phan bo ngoai thu tu.', 400),
        targetType: 'order',
        targetId: event.orderId || null,
      };
    }

    if (kind === 'vehicle_proposal.exception_approved' || kind === 'vehicle_proposal.exception_rejected') {
      const recipients = await activeUsersByRoles(client, ['admin']);
      if (!recipients.length) return null;
      const isApproved = kind === 'vehicle_proposal.exception_approved';
      const rejectReason = event.reason || event.exception?.decision_reason || null;
      return {
        eventType: kind,
        eventKey: `${kind}:${event.exception?.id || event.proposal?.id || randomUUID()}`,
        recipients,
        title: isApproved ? 'Da duyet ngoai le phan bo xe' : 'Tu choi ngoai le phan bo xe',
        body: isApproved
          ? 'Giam doc da duyet ngoai le; Admin co the tien hanh phan bo xe.'
          : (rejectReason ? sanitizeNotificationText(rejectReason, 400) : 'Giam doc da tu choi ngoai le phan bo xe.'),
        targetType: 'order',
        targetId: event.orderId || null,
      };
    }

    if (kind === 'vehicle_proposal.approved') {
      const recipients = await activeUsersByRoles(client, ['manager', 'quanly']);
      if (!recipients.length) return null;
      return {
        eventType: kind,
        eventKey: `${kind}:${event.proposal?.id || event.orderId || randomUUID()}`,
        recipients,
        title: 'Don hang cho Giam doc duyet',
        body: 'Admin da phan bo xe va duyet don; cho Giam doc duyet.',
        targetType: 'order',
        targetId: event.orderId || null,
      };
    }

    if (['order_deletion.requested','order_deletion.approved','order_deletion.rejected'].includes(kind)) {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = kind === 'order_deletion.requested' ? await activeUsersByRoles(client, ['manager','quanly']) : [order.sale_id];
      if (!recipients.length) return null;
      return {eventType:kind,eventKey:`${kind}:${event.entityId}`,recipients,
        title:kind==='order_deletion.requested'?'Yeu cau xoa don moi':kind==='order_deletion.approved'?'Yeu cau xoa don da duyet':'Yeu cau xoa don bi tu choi',
        body:kind==='order_deletion.rejected'?sanitizeNotificationText(event.reason,400):'Vui long xem chi tiet don hang va doi soat tien neu co.',targetType:'order',targetId:order.id};
    }

    if (['refund.requested','refund.approved','refund.rejected','refund.completed'].includes(kind)) {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = kind === 'refund.requested' ? await activeUsersByRoles(client, ['manager','quanly'])
        : kind === 'refund.approved' ? await activeUsersByRoles(client, ['accountant','ketoan']) : [order.sale_id];
      if (!recipients.length) return null;
      const titles = { 'refund.requested':'Yeu cau hoan tien moi', 'refund.approved':'Yeu cau hoan tien da duyet', 'refund.rejected':'Yeu cau hoan tien bi tu choi', 'refund.completed':'Da xac nhan hoan tien' };
      return { eventType:kind, eventKey:`${kind}:${event.entityId}`, recipients, title:titles[kind], body:kind==='refund.rejected' ? sanitizeNotificationText(event.reason, 400) : 'Vui long xem chi tiet trong don hang.', targetType:'order', targetId:order.id };
    }

    if (kind === 'payment.requested') {
      const order = await loadOrder(event.orderId);
      const recipients = await activeUsersByRoles(client, ['accountant', 'ketoan']);
      if (!order || !recipients.length) return null;
      return {
        eventType: 'payment.requested',
        eventKey: `payment.requested:${event.paymentId || randomUUID()}`,
        recipients,
        title: `Yeu cau thu tien moi (${order.order_code})`,
        body: `Don ${order.order_code} co yeu cau thu tien cho Ke toan xac nhan.`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    if (kind === 'payment.confirm' || kind === 'payment.reject') {
      const order = await loadOrder(event.orderId);
      if (!order || !order.sale_id) return null;
      let reasonText = event.reason || null;
      if (kind === 'payment.reject' && !reasonText && event.paymentId && UUID_RE.test(event.paymentId)) {
        const { rows } = await client.query(
          `SELECT reason FROM public.payment_confirmations WHERE payment_request_id = $1 AND decision = 'rejected' ORDER BY created_at DESC LIMIT 1`,
          [event.paymentId]
        );
        reasonText = rows[0]?.reason || null;
      }
      return {
        eventType: kind,
        eventKey: `${kind}:${event.paymentId || randomUUID()}`,
        recipients: [order.sale_id],
        title: kind === 'payment.confirm' ? `Da xac nhan thu tien (${order.order_code})` : `Tu choi yeu cau thu tien (${order.order_code})`,
        body: kind === 'payment.confirm'
          ? `Don ${order.order_code}: Ke toan da xac nhan khoan thu.`
          : `Don ${order.order_code}: Ke toan da tu choi${reasonText ? ` — Ly do: ${sanitizeNotificationText(reasonText, 400)}` : '.'}`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    if (kind === 'allocation_request.created' || kind === 'allocation_request.cancelled') {
      const orderId = event.order?.id || event.request?.order_id;
      const order = await loadOrder(orderId);
      const recipients = await activeUsersByRoles(client, ['admin']);
      if (!order || !recipients.length) return null;
      const reqId = event.request?.id || randomUUID();
      return {
        eventType: kind,
        eventKey: `${kind}:${reqId}`,
        recipients,
        title: kind === 'allocation_request.created' ? `Yeu cau giu xe moi (${order.order_code})` : `Huy yeu cau giu xe (${order.order_code})`,
        body: kind === 'allocation_request.created'
          ? `Don ${order.order_code} gui yeu cau giu xe / phan bo VIN.`
          : `Don ${order.order_code} da huy yeu cau giu xe.`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    if (kind === 'allocation_request.approved' || kind === 'allocation_request.rejected') {
      const orderId = event.order?.id || event.request?.order_id;
      const order = await loadOrder(orderId);
      if (!order) return null;
      const recipients = [...new Set([order.sale_id, event.request?.requested_by].filter(x => x && UUID_RE.test(x)))];
      if (!recipients.length) return null;
      const reqId = event.request?.id || randomUUID();
      const vin = event.vehicle?.vin ? sanitizeNotificationText(event.vehicle.vin, 50) : '';
      const reason = event.request?.reason || event.reason || null;
      return {
        eventType: kind,
        eventKey: `${kind}:${reqId}`,
        recipients,
        title: kind === 'allocation_request.approved' ? `Da phan bo VIN (${order.order_code})` : `Tu choi giu xe (${order.order_code})`,
        body: kind === 'allocation_request.approved'
          ? `Don ${order.order_code} da duoc phan bo xe${vin ? ` VIN ${vin}` : ''}.`
          : `Don ${order.order_code} bi tu choi giu xe${reason ? ` — Ly do: ${sanitizeNotificationText(reason, 400)}` : '.'}`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    if (kind === 'approval.requested' || kind === 'approval.approve' || kind === 'approval.reject') {
      const approvalId = event.approvalId || event.entityId;
      if (!approvalId || !UUID_RE.test(approvalId)) return null;
      const { rows } = await client.query(
        'SELECT id, request_type, order_id, deal_id, requested_by, decision_reason, reason FROM public.approval_requests WHERE id = $1',
        [approvalId]
      );
      const appRow = rows[0];
      if (!appRow) return null;
      const targetType = appRow.order_id ? 'order' : 'approval';
      const targetId = appRow.order_id || appRow.id;
      if (kind === 'approval.requested') {
        const recipients = await activeUsersByRoles(client, ['manager', 'quanly']);
        if (!recipients.length) return null;
        return {
          eventType: 'approval.requested',
          eventKey: `approval.requested:${appRow.id}`,
          recipients,
          title: `Yeu cau phe duyet ngoai le (${appRow.request_type})`,
          body: sanitizeNotificationText(appRow.reason || 'Co yeu cau ngoai le moi cho Quan ly xu ly.', 400),
          targetType,
          targetId,
        };
      }
      if (!appRow.requested_by || !UUID_RE.test(appRow.requested_by)) return null;
      const approved = kind === 'approval.approve';
      return {
        eventType: kind,
        eventKey: `${kind}:${appRow.id}`,
        recipients: [appRow.requested_by],
        title: approved ? `Da duyet ngoai le (${appRow.request_type})` : `Tu choi ngoai le (${appRow.request_type})`,
        body: appRow.decision_reason
          ? sanitizeNotificationText(appRow.decision_reason, 400)
          : (approved ? 'Quan ly da phe duyet yeu cau ngoai le.' : 'Quan ly da tu choi yeu cau ngoai le.'),
        targetType,
        targetId,
      };
    }

    if (kind.startsWith('invoice.')) {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      if (kind === 'invoice.requested') {
        const recipients = await activeUsersByRoles(client, ['accountant', 'ketoan']);
        if (!recipients.length) return null;
        return {
          eventType: 'invoice.requested',
          eventKey: `invoice.requested:${event.entityId || randomUUID()}`,
          recipients,
          title: `De nghi xuat hoa don moi (${order.order_code})`,
          body: `Don ${order.order_code} co de nghi ghi nhan hoa don GTGT.`,
          targetType: 'order',
          targetId: order.id,
        };
      }
      if (['invoice.complete', 'invoice.reject', 'invoice.request-more'].includes(kind) && order.sale_id) {
        let noteReason = event.reason || null;
        if (!noteReason && event.entityId && UUID_RE.test(event.entityId)) {
          const { rows } = await client.query('SELECT note FROM public.invoice_requests WHERE id = $1', [event.entityId]);
          noteReason = rows[0]?.note || null;
        }
        return {
          eventType: kind,
          eventKey: `${kind}:${event.entityId || randomUUID()}`,
          recipients: [order.sale_id],
          title: kind === 'invoice.complete'
            ? `Da ghi nhan hoa don GTGT (${order.order_code})`
            : kind === 'invoice.request-more'
              ? `Hoa don can bo sung (${order.order_code})`
              : `Tu choi de nghi hoa don (${order.order_code})`,
          body: noteReason
            ? sanitizeNotificationText(noteReason, 400)
            : `Cap nhat de nghi hoa don cho don ${order.order_code}.`,
          targetType: 'order',
          targetId: order.id,
        };
      }
    }

    if (kind === 'registration.assigned' && event.assignedTo && event.orderId) {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = [...new Set([event.assignedTo, order.sale_id].filter(x => x && UUID_RE.test(x) && x !== actorId))];
      if (!recipients.length) return null;
      return {
        eventType: 'registration.assigned',
        eventKey: `registration.assigned:${event.entityId || order.id}`,
        recipients,
        title: `Phan cong ho so dang ky (${order.order_code})`,
        body: `Ho so dang ky xe cho don ${order.order_code} da duoc phan cong.`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    return null;
  }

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
      event?.hold?.id ||
      event?.paymentId ||
      event?.approvalId ||
      null;
    if (entityId && UUID_RE.test(entityId)) {
      await recordAudit(client, {
        actorId: typeof event.actor === 'string' ? event.actor : event.actorId ?? event.actor?.id ?? null,
        action: event.type || event.event || 'domain.event',
        entityType: event.entityType || (String(event.type || '').startsWith('vehicle_hold.') ? 'vehicle_hold' : 'order'),
        entityId,
        reason: event.reason ?? null,
      });
    }
    const notif = await buildDomainNotification(client, event);
    if (notif && Array.isArray(notif.recipients) && notif.recipients.length > 0) {
      await notificationService.publish(client, notif);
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
