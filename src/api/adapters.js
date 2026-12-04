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
        return next(new ApiError(401, 'UNAUTHENTICATED', 'Cần đăng nhập.'));
      }
      const key = req.get('Idempotency-Key');
      if (typeof key !== 'string' || !UUID_RE.test(key)) {
        return next(invalid('Idempotency-Key', 'Cần UUID hợp lệ.'));
      }

      const input = canonicalJson({ method: req.method, path: req.originalUrl || req.path, body: req.body ?? null });
      const hash = createHmac('sha256', secret).update(input).digest('hex');

      const state = await db.transaction(async client => {
        const inserted = await client.query(
          `INSERT INTO public.api_idempotency (actor_id, idempotency_key, request_hash)
           VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING actor_id`,
          [actorId, key, hash]
        );
        if (inserted.rows && inserted.rows.length > 0) {
          return { isNew: true, row: null };
        }
        const { rows } = await client.query(
          `SELECT request_hash, response_status, response_body, response_headers, completed_at
           FROM public.api_idempotency WHERE actor_id = $1 AND idempotency_key = $2 FOR UPDATE`,
          [actorId, key]
        );
        return { isNew: false, row: rows[0] || null };
      });

      if (!state.isNew && state.row) {
        if (state.row.request_hash !== hash) {
          return next(new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Khóa giao dịch đã được dùng với nội dung khác.'));
        }
        if (state.row.completed_at) {
          for (const [hName, hVal] of Object.entries(state.row.response_headers || {})) {
            res.set(hName, hVal);
          }
          return res.status(state.row.response_status).json(state.row.response_body);
        }
        return next(new ApiError(409, 'IDEMPOTENCY_IN_PROGRESS', 'Yêu cầu đang được xử lý, vui lòng chờ.'));
      }

      if (state.isNew) {
        const originalJson = res.json.bind(res);
        let settled = false;
        res.json = payload => {
          const headers = {};
          for (const hName of ['etag', 'location']) {
            const val = res.getHeader(hName);
            if (typeof val === 'string') headers[hName] = val;
          }
          const statusCode = res.statusCode || 200;
          if (!settled && statusCode >= 200 && statusCode <= 299) {
            settled = true;
            return db.query(
              `UPDATE public.api_idempotency
               SET response_status = $3, response_body = $4::jsonb, response_headers = $5::jsonb, completed_at = now()
               WHERE actor_id = $1 AND idempotency_key = $2`,
              [actorId, key, statusCode, canonicalJson(payload), JSON.stringify(headers)]
            ).then(() => originalJson(payload), () => originalJson(payload));
          }
          return originalJson(payload);
        };

        res.once('finish', () => {
          if (!settled && res.statusCode >= 400) {
            db.query(
              'DELETE FROM public.api_idempotency WHERE actor_id = $1 AND idempotency_key = $2 AND completed_at IS NULL',
              [actorId, key]
            ).catch(() => {});
          }
        });
      }

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

function createFailClosedStorage() {
  const unavailable = () => new ApiError(503, 'SERVICE_UNAVAILABLE', 'Chưa cấu hình Supabase Storage.');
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
          'SELECT 1 FROM public.registration_cases WHERE order_id = $1 LIMIT 1',
          [event.targetId]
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
      return roles.has('manager') || roles.has('admin') || roles.has('accountant');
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
      title: sanitizeNotificationText(event?.title || 'Thông báo hệ thống', 255) || 'Thông báo hệ thống',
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
        title: 'Hết thời hạn giữ xe', body: 'Thời gian giữ xe đã hết. Nếu khách đã đưa tiền, hãy yêu cầu kiểm tra và hoàn tiền.',
        targetType: event.orderId ? 'order' : null, targetId: event.orderId || null };
    }

    if (kind === 'loan.rejected') {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      return {eventType:kind,eventKey:`${kind}:${event.entityId}`,recipients:[order.sale_id],title:'Hồ sơ vay bị từ chối',
        body:'Đơn đã hủy. Nếu có tiền đã nộp, hãy yêu cầu kiểm tra và hoàn tiền.',targetType:'order',targetId:order.id};
    }

    if (['ford_procurement.submitted','ford_procurement.accounting_pending','ford_procurement.approved','ford_procurement.rejected'].includes(kind)) {
      const recipients=kind==='ford_procurement.submitted'?await activeUsersByRoles(client,['manager','quanly']):kind==='ford_procurement.accounting_pending'?await activeUsersByRoles(client,['accountant','ketoan']):[event.requestedBy].filter(x=>UUID_RE.test(x||''));
      if(!recipients.length)return null;
      return {eventType:kind,eventKey:`${kind}:${event.approvalId || event.entityId}`,recipients,title:kind==='ford_procurement.submitted'?'Phiếu đặt xe chờ Giám đốc duyệt':kind==='ford_procurement.accounting_pending'?'Phiếu đặt xe chờ Kế toán duyệt':kind==='ford_procurement.approved'?'Phiếu đặt xe đã duyệt':'Phiếu đặt xe bị từ chối',
        body:kind==='ford_procurement.rejected'?sanitizeNotificationText(event.reason,400):'Vui lòng xem chi tiết phiếu đặt xe.',targetType:'ford_order',targetId:event.requestId};
    }

    if (kind === 'order.submitted' || kind === 'order.approval.approve' || kind === 'order.approval.reject') {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = kind === 'order.submitted' ? await activeUsersByRoles(client, ['accountant','ketoan'])
        : kind === 'order.approval.reject' ? [order.sale_id]
        : event.stepNo === 1 ? await activeUsersByRoles(client, ['admin'])
        : event.stepNo === 2 ? await activeUsersByRoles(client, ['manager','quanly']) : [order.sale_id];
      if (!recipients.length) return null;
      let body = kind === 'order.approval.reject' ? sanitizeNotificationText(event.reason, 400) : 'Vui lòng xem chi tiết đơn hàng.';
      if (kind === 'order.approval.reject') {
        const payRes = await client.query(
          "SELECT 1 FROM public.payment_requests WHERE order_id = $1 AND status IN ('pending', 'confirmed') LIMIT 1",
          [order.id]
        );
        if (payRes.rowCount > 0) {
          body = `${body} Đơn hàng đã có khoản tiền; hãy đối soát và tạo yêu cầu hoàn tiền.`.trim();
        }
      }
      return {eventType:kind,eventKey:`${kind}:${event.orderId}:${event.stepNo || 0}`,recipients,
        title:kind==='order.submitted'?'Đơn hàng chờ duyệt':kind==='order.approval.reject'?'Đơn hàng bị từ chối':'Cập nhật duyệt đơn',
        body,targetType:'order',targetId:order.id};
    }

    if (kind === 'vehicle_proposal.created') {
      const recipients = await activeUsersByRoles(client, ['admin']);
      if (!recipients.length) return null;
      return {
        eventType: kind,
        eventKey: `${kind}:${event.proposal?.id || event.orderId || randomUUID()}`,
        recipients,
        title: 'Đề xuất phân bổ xe mới',
        body: 'Có đề xuất phân bổ xe theo thứ tự chờ duyệt.',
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
        title: 'Yêu cầu duyệt ngoại lệ phân bổ xe',
        body: sanitizeNotificationText(event.reason || event.exception?.reason || 'Admin gửi yêu cầu phân bổ ngoài thứ tự.', 400),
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
        title: isApproved ? 'Đã duyệt ngoại lệ phân bổ xe' : 'Từ chối ngoại lệ phân bổ xe',
        body: isApproved
          ? 'Giám đốc đã duyệt ngoại lệ; Admin có thể tiến hành phân bổ xe.'
          : (rejectReason ? sanitizeNotificationText(rejectReason, 400) : 'Giám đốc đã từ chối ngoại lệ phân bổ xe.'),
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
        title: 'Đơn hàng chờ Giám đốc duyệt',
        body: 'Admin đã phân bổ xe và duyệt đơn; chờ Giám đốc duyệt.',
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
        title:kind==='order_deletion.requested'?'Yêu cầu xóa đơn mới':kind==='order_deletion.approved'?'Yêu cầu xóa đơn đã duyệt':'Yêu cầu xóa đơn bị từ chối',
        body:kind==='order_deletion.rejected'?sanitizeNotificationText(event.reason,400):'Vui lòng xem chi tiết đơn hàng và đối soát tiền nếu có.',targetType:'order',targetId:order.id};
    }

    if (['refund.requested','refund.approved','refund.rejected','refund.completed'].includes(kind)) {
      const order = await loadOrder(event.orderId);
      if (!order) return null;
      const recipients = kind === 'refund.requested' ? await activeUsersByRoles(client, ['manager','quanly'])
        : kind === 'refund.approved' ? await activeUsersByRoles(client, ['accountant','ketoan']) : [order.sale_id];
      if (!recipients.length) return null;
      const titles = { 'refund.requested':'Yêu cầu hoàn tiền mới', 'refund.approved':'Yêu cầu hoàn tiền đã duyệt', 'refund.rejected':'Yêu cầu hoàn tiền bị từ chối', 'refund.completed':'Đã xác nhận hoàn tiền' };
      return { eventType:kind, eventKey:`${kind}:${event.entityId}`, recipients, title:titles[kind], body:kind==='refund.rejected' ? sanitizeNotificationText(event.reason, 400) : 'Vui lòng xem chi tiết trong đơn hàng.', targetType:'order', targetId:order.id };
    }

    if (kind === 'payment.requested') {
      const order = await loadOrder(event.orderId);
      const recipients = await activeUsersByRoles(client, ['accountant', 'ketoan']);
      if (!order || !recipients.length) return null;
      return {
        eventType: 'payment.requested',
        eventKey: `payment.requested:${event.paymentId || randomUUID()}`,
        recipients,
        title: `Yêu cầu thu tiền mới (${order.order_code})`,
        body: `Đơn ${order.order_code} có yêu cầu thu tiền chờ Kế toán xác nhận.`,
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
        title: kind === 'payment.confirm' ? `Đã xác nhận thu tiền (${order.order_code})` : `Từ chối yêu cầu thu tiền (${order.order_code})`,
        body: kind === 'payment.confirm'
          ? `Đơn ${order.order_code}: Kế toán đã xác nhận khoản thu.`
          : `Đơn ${order.order_code}: Kế toán đã từ chối${reasonText ? ` — Lý do: ${sanitizeNotificationText(reasonText, 400)}` : '.'}`,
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
        title: kind === 'allocation_request.created' ? `Yêu cầu giữ xe mới (${order.order_code})` : `Hủy yêu cầu giữ xe (${order.order_code})`,
        body: kind === 'allocation_request.created'
          ? `Đơn ${order.order_code} gửi yêu cầu giữ xe / phân bổ VIN.`
          : `Đơn ${order.order_code} đã hủy yêu cầu giữ xe.`,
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
        title: kind === 'allocation_request.approved' ? `Đã phân bổ VIN (${order.order_code})` : `Từ chối giữ xe (${order.order_code})`,
        body: kind === 'allocation_request.approved'
          ? `Đơn ${order.order_code} đã được phân bổ xe${vin ? ` VIN ${vin}` : ''}.`
          : `Đơn ${order.order_code} bị từ chối giữ xe${reason ? ` — Lý do: ${sanitizeNotificationText(reason, 400)}` : '.'}`,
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
          title: `Yêu cầu phê duyệt ngoại lệ (${appRow.request_type})`,
          body: sanitizeNotificationText(appRow.reason || 'Có yêu cầu ngoại lệ mới chờ Quản lý xử lý.', 400),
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
        title: approved ? `Đã duyệt ngoại lệ (${appRow.request_type})` : `Từ chối ngoại lệ (${appRow.request_type})`,
        body: appRow.decision_reason
          ? sanitizeNotificationText(appRow.decision_reason, 400)
          : (approved ? 'Quản lý đã phê duyệt yêu cầu ngoại lệ.' : 'Quản lý đã từ chối yêu cầu ngoại lệ.'),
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
          title: `Đề nghị xuất hóa đơn mới (${order.order_code})`,
          body: `Đơn ${order.order_code} có đề nghị ghi nhận hóa đơn GTGT.`,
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
            ? `Đã ghi nhận hóa đơn GTGT (${order.order_code})`
            : kind === 'invoice.request-more'
              ? `Hóa đơn cần bổ sung (${order.order_code})`
              : `Từ chối đề nghị hóa đơn (${order.order_code})`,
          body: noteReason
            ? sanitizeNotificationText(noteReason, 400)
            : `Cập nhật đề nghị hóa đơn cho đơn ${order.order_code}.`,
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
        title: `Phân công hồ sơ đăng ký (${order.order_code})`,
        body: `Hồ sơ đăng ký xe cho đơn ${order.order_code} đã được phân công.`,
        targetType: 'order',
        targetId: order.id,
      };
    }

    return null;
  }

  function resolveSyncMeta(kind, event) {
    const k = String(kind || '').toLowerCase();
    const orderId = event?.orderId || event?.order?.id || event?.request?.order_id || event?.hold?.order_id || null;
    if (k.startsWith('pricing.wholesale')) {
      return { roles: ['admin'], resourceType: 'pricing', resourceId: event?.resourceId || event?.entityId || null };
    }
    if (k.startsWith('pricing.')) {
      return { roles: ['sale', 'admin', 'manager'], resourceType: 'pricing', resourceId: event?.resourceId || event?.entityId || null };
    }
    if (k.startsWith('vehicles.') || k.startsWith('vehicle_batches.') || k.startsWith('dealer_import.') || k.startsWith('vehicle_imports.')) {
      return { roles: ['sale', 'admin', 'manager'], resourceType: 'vehicle', resourceId: event?.resourceId || event?.entityId || null };
    }
    if (k.startsWith('vehicle_hold.') || k.startsWith('vehicle_proposal.') || k.startsWith('allocation')) {
      return { roles: ['sale', 'admin', 'manager'], resourceType: orderId ? 'order' : 'vehicle', resourceId: orderId || event?.vehicle?.id || event?.hold?.vehicle_id || event?.entityId || null };
    }
    if (k.startsWith('ford_procurement.')) {
      return { roles: ['admin', 'manager', 'ketoan'], resourceType: 'ford_order', resourceId: event?.requestId || event?.entityId || null };
    }
    if (k.startsWith('registration.')) {
      return { roles: ['admin', 'manager', 'sale', 'dangky'], resourceType: orderId ? 'order' : 'registration', resourceId: orderId || event?.entityId || null };
    }
    if (k.startsWith('handover.')) {
      return { roles: ['sale', 'admin', 'manager', 'dangky'], resourceType: orderId ? 'order' : 'handover', resourceId: orderId || event?.handoverId || event?.entityId || null };
    }
    if (k.startsWith('payment.') || k.startsWith('loan.') || k.startsWith('invoice.') || k.startsWith('refund.') || k.startsWith('order.') || k.startsWith('order_deletion.') || k.startsWith('approval.')) {
      return { roles: ['sale', 'admin', 'manager', 'ketoan'], resourceType: orderId ? 'order' : 'approval', resourceId: orderId || event?.entityId || null };
    }
    return null;
  }

  const emitSync = async (client, { roles, eventType, resourceType = null, resourceId = null, id = null } = {}) => {
    if (!notificationStream || typeof notificationStream.broadcastSync !== 'function' || !eventType) return;
    const payload = {
      id: id || randomUUID(),
      eventType: String(eventType),
      resourceType: resourceType || null,
      resourceId: resourceId || null,
      updatedAt: new Date().toISOString(),
    };
    const audience = Array.isArray(roles) && roles.length ? roles : ['sale', 'admin', 'manager'];
    const emit = () => notificationStream.broadcastSync(audience, payload);
    if (typeof client?.onCommit === 'function') client.onCommit(emit);
    else emit();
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
    const eventType = event?.type || event?.event || '';
    const syncMeta = resolveSyncMeta(eventType, event);
    if (syncMeta) {
      await emitSync(client, {
        roles: syncMeta.roles,
        eventType,
        resourceType: syncMeta.resourceType,
        resourceId: syncMeta.resourceId,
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
    emitSync,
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
