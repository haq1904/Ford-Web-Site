const v = require('./validation');
const { dto } = require('./service');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
const MAX_TRACKED_IDS = 500;

function toNotificationDto(item) {
  if (item && item.event_type !== undefined) {
    return dto(item);
  }
  return {
    id: item?.id ?? null,
    createdAt: item?.createdAt ?? item?.created_at ?? null,
    updatedAt: item?.updatedAt ?? item?.updated_at ?? null,
    eventType: item?.eventType ?? item?.event_type,
    title: item?.title,
    body: item?.body ?? null,
    targetType: item?.targetType ?? item?.target_type ?? null,
    targetId: item?.targetId ?? item?.target_id ?? null,
    readAt: item?.readAt ?? item?.read_at ?? null,
  };
}

function formatSseEvent(notification) {
  const safe = toNotificationDto(notification);
  const idLine = safe.id ? `id: ${safe.id}\n` : '';
  return `${idLine}event: notification\ndata: ${JSON.stringify(safe)}\n\n`;
}

function getHeader(req, name) {
  if (typeof req.get === 'function') {
    return req.get(name);
  }
  const lower = name.toLowerCase();
  return req.headers?.[lower] ?? req.headers?.[name];
}

/**
 * Creates an in-memory SSE notification stream with offline replay via `store.listSince`.
 */
function createNotificationStream({ store, heartbeatMs = 25000 } = {}) {
  if (!Number.isFinite(heartbeatMs) || heartbeatMs <= 0) {
    throw new TypeError('Valid heartbeatMs required');
  }

  const clients = new Map();

  function safeWrite(conn, chunk) {
    if (conn.closed || conn.res.writableEnded || conn.res.destroyed) {
      return false;
    }
    try {
      conn.res.write(chunk);
      return true;
    } catch {
      conn.cleanup();
      return false;
    }
  }

  function writeNotification(conn, notification) {
    const safe = toNotificationDto(notification);
    if (safe.id) {
      if (conn.sentIds.has(safe.id)) {
        return;
      }
      if (conn.sentIds.size >= MAX_TRACKED_IDS) {
        conn.sentIds.clear();
      }
      conn.sentIds.add(safe.id);
    }
    safeWrite(conn, formatSseEvent(safe));
  }

  async function replayMissed(conn, req) {
    if (!store || typeof store.listSince !== 'function') {
      return;
    }
    const rawLastEventId = getHeader(req, 'Last-Event-ID');
    const trimmedId = typeof rawLastEventId === 'string' ? rawLastEventId.trim() : '';
    const sinceId = UUID_RE.test(trimmedId) ? trimmedId : undefined;

    const rawSince = typeof req.query?.since === 'string' ? req.query.since.trim() : '';
    const sinceTimestamp =
      rawSince && ISO_TIMESTAMP_RE.test(rawSince) && Number.isFinite(Date.parse(rawSince))
        ? rawSince
        : undefined;

    if (!sinceId && !sinceTimestamp) {
      return;
    }

    conn.replaying = true;
    try {
      const missed = await store.listSince(conn.userId, { sinceId, sinceTimestamp, limit: 100 });
      if (!conn.closed && Array.isArray(missed)) {
        for (const item of missed) {
          if (conn.closed) break;
          writeNotification(conn, item);
        }
      }
    } catch {
      // Degrade gracefully so live SSE stays open if replay lookup fails.
    } finally {
      conn.replaying = false;
      if (!conn.closed && conn.pendingLive.length > 0) {
        const queued = conn.pendingLive.splice(0, conn.pendingLive.length);
        for (const item of queued) {
          if (conn.closed) break;
          writeNotification(conn, item);
        }
      } else {
        conn.pendingLive.length = 0;
      }
    }
  }

  return {
    async subscribe(req, res, userId) {
      if (!req || !res) {
        throw new TypeError('Request and response required');
      }
      v.id(userId, 'userId');

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      if (typeof res.flushHeaders === 'function') {
        res.flushHeaders();
      }

      const conn = {
        userId,
        res,
        closed: false,
        replaying: false,
        pendingLive: [],
        sentIds: new Set(),
        timer: null,
        cleanup: null,
      };

      const onClose = () => conn.cleanup();
      conn.cleanup = () => {
        if (conn.closed) return;
        conn.closed = true;
        if (conn.timer) {
          clearInterval(conn.timer);
          conn.timer = null;
        }
        const set = clients.get(userId);
        if (set) {
          set.delete(conn);
          if (set.size === 0) {
            clients.delete(userId);
          }
        }
        req.removeListener?.('close', onClose);
        req.removeListener?.('aborted', onClose);
        res.removeListener?.('close', onClose);
        res.removeListener?.('error', onClose);
      };

      let set = clients.get(userId);
      if (!set) {
        set = new Set();
        clients.set(userId, set);
      }
      set.add(conn);

      req.on('close', onClose);
      req.on('aborted', onClose);
      res.on('close', onClose);
      res.on('error', onClose);

      conn.timer = setInterval(() => {
        safeWrite(conn, ': keepalive\n\n');
      }, heartbeatMs);
      if (typeof conn.timer.unref === 'function') {
        conn.timer.unref();
      }

      safeWrite(conn, ': connected\n\n');
      await replayMissed(conn, req);
    },

    emitToRecipients(entries) {
      const list = Array.isArray(entries) ? entries : (entries ? [entries] : []);
      for (const entry of list) {
        if (!entry || !entry.recipientId || !entry.notification) continue;
        const set = clients.get(entry.recipientId);
        if (!set || set.size === 0) continue;
        const safe = toNotificationDto(entry.notification);
        for (const conn of [...set]) {
          if (conn.closed) continue;
          if (conn.replaying) {
            conn.pendingLive.push(safe);
          } else {
            writeNotification(conn, safe);
          }
        }
      }
    },

    activeConnectionCount(userId) {
      if (userId !== undefined) {
        return clients.get(userId)?.size || 0;
      }
      let total = 0;
      for (const set of clients.values()) {
        total += set.size;
      }
      return total;
    },

    close() {
      for (const set of [...clients.values()]) {
        for (const conn of [...set]) {
          const res = conn.res;
          conn.cleanup();
          try {
            if (res && !res.writableEnded && !res.destroyed) {
              res.end();
            }
          } catch {
            // ignore shutdown errors
          }
        }
      }
      clients.clear();
    },
  };
}

module.exports = { createNotificationStream };
