const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const { createNotificationStore } = require('../src/modules/notifications/store');
const { createNotificationService } = require('../src/modules/notifications/service');
const { createNotificationsRouter } = require('../src/modules/notifications/router');
const { createNotificationStream } = require('../src/modules/notifications/stream');

const USER_A = '7d5f6255-3346-42ac-a9d2-e9afc34b8901';
const USER_B = '7d5f6255-3346-42ac-a9d2-e9afc34b8902';
const NOTIF_1 = '7d5f6255-3346-42ac-a9d2-e9afc34b8903';
const NOTIF_2 = '7d5f6255-3346-42ac-a9d2-e9afc34b8904';
const NOTIF_3 = '7d5f6255-3346-42ac-a9d2-e9afc34b8905';
const ORDER_1 = '7d5f6255-3346-42ac-a9d2-e9afc34b8906';

function createTestApp({ stream, storeOverride, resolveRoles } = {}) {
  const store = storeOverride || {
    insertRow: async () => null,
    insert: async () => true,
    list: async () => ({ rows: [], total: 0 }),
    listSince: async () => [],
    unreadCount: async () => 0,
    read: async () => null,
    readAll: async () => 0,
  };
  const notifications = createNotificationService({
    store,
    buildEvent: async (input) => input,
    canReceive: async () => true,
    onInserted: stream
      ? async (_client, entry) => {
          stream.emitToRecipients([entry]);
        }
      : undefined,
  });

  const app = express();
  app.use(express.json());
  const authenticate = (req, res, next) => {
    const auth = req.headers.authorization;
    if (auth === 'user-a') {
      req.auth = { user: { id: USER_A } };
      return next();
    }
    if (auth === 'user-b') {
      req.auth = { user: { id: USER_B } };
      return next();
    }
    return res.sendStatus(401);
  };
  const verifyCsrf = (_req, _res, next) => next();

  app.use(
    createNotificationsRouter({
      notifications,
      audit: { list: async () => ({ data: [] }) },
      authenticate,
      verifyCsrf,
      stream,
      resolveRoles,
    })
  );
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ code: err.code, message: err.message });
  });

  return { app, notifications };
}

function listenServer(app) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function openSse(url, headers = {}) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const waiters = [];
    const req = http.get(url, { headers }, (res) => {
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        buffer += chunk;
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].predicate(buffer)) {
            const w = waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(buffer);
          }
        }
      });
      res.on('error', () => {});
      resolve({
        status: res.statusCode,
        headers: res.headers,
        req,
        res,
        getBuffer: () => buffer,
        waitFor(predicate, timeoutMs = 2000) {
          if (predicate(buffer)) return Promise.resolve(buffer);
          return new Promise((resWait, rejWait) => {
            const timer = setTimeout(() => {
              const idx = waiters.indexOf(entry);
              if (idx !== -1) waiters.splice(idx, 1);
              rejWait(new Error(`Timed out waiting for SSE chunk. Buffer:\n${buffer}`));
            }, timeoutMs);
            const entry = { predicate, resolve: resWait, timer };
            waiters.push(entry);
          });
        },
        close() {
          for (const w of waiters.splice(0)) clearTimeout(w.timer);
          req.destroy();
          res.destroy();
        },
      });
    });
    req.on('error', (err) => {
      if (!err || err.code !== 'ECONNRESET') reject(err);
    });
  });
}

function httpJson(url, headers = {}) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => {
          raw += c;
        });
        res.on('end', () => {
          resolve({ status: res.statusCode, headers: res.headers, raw });
        });
      })
      .on('error', reject);
  });
}

test('without stream, GET /notifications/events fails closed with 422 BUSINESS_RULE_UNCONFIGURED', async () => {
  const { app } = createTestApp();
  const { server, baseUrl } = await listenServer(app);
  try {
    const res = await httpJson(`${baseUrl}/notifications/events`, { authorization: 'user-a' });
    assert.equal(res.status, 422);
    assert.match(res.raw, /BUSINESS_RULE_UNCONFIGURED/);
  } finally {
    await closeServer(server);
  }
});

test('with stream, GET /notifications/events requires authentication (401)', async () => {
  const stream = createNotificationStream({ heartbeatMs: 25000 });
  const { app } = createTestApp({ stream });
  const { server, baseUrl } = await listenServer(app);
  try {
    const res = await httpJson(`${baseUrl}/notifications/events`);
    assert.equal(res.status, 401);
    assert.equal(stream.activeConnectionCount(), 0);
  } finally {
    stream.close();
    await closeServer(server);
  }
});

test('authenticated SSE client receives : connected and only recipient-scoped live notifications', async () => {
  const stream = createNotificationStream({ heartbeatMs: 25000 });
  const { app } = createTestApp({ stream });
  const { server, baseUrl } = await listenServer(app);
  const sseA = await openSse(`${baseUrl}/notifications/events`, { authorization: 'user-a' });
  try {
    assert.equal(sseA.status, 200);
    assert.match(sseA.headers['content-type'], /^text\/event-stream/);
    assert.match(sseA.headers['cache-control'], /no-cache/);

    await sseA.waitFor((buf) => buf.includes(': connected\n\n'));
    assert.equal(stream.activeConnectionCount(USER_A), 1);
    assert.equal(stream.activeConnectionCount(USER_B), 0);
    assert.equal(stream.activeConnectionCount(), 1);

    stream.emitToRecipients([
      {
        recipientId: USER_B,
        notification: {
          id: NOTIF_1,
          createdAt: '2026-11-29T01:00:00.000Z',
          updatedAt: '2026-11-29T01:00:00.000Z',
          eventType: 'order.other',
          title: 'Private for B',
          body: 'Should not reach A',
          targetType: 'order',
          targetId: ORDER_1,
          readAt: null,
          recipientId: USER_B,
        },
      },
      {
        recipientId: USER_A,
        notification: {
          id: NOTIF_2,
          createdAt: '2026-11-29T01:01:00.000Z',
          updatedAt: '2026-11-29T01:01:00.000Z',
          eventType: 'order.approved',
          title: 'For A',
          body: 'Approved',
          targetType: 'order',
          targetId: ORDER_1,
          readAt: null,
          recipientId: USER_A,
        },
      },
    ]);

    const buf = await sseA.waitFor((b) => b.includes(`id: ${NOTIF_2}\n`));
    assert.ok(!buf.includes('Private for B'));
    assert.ok(!buf.includes(USER_A), 'SSE payload must never expose recipientId');
    assert.ok(!buf.includes('recipientId'));
    assert.match(
      buf,
      new RegExp(`id: ${NOTIF_2}\\nevent: notification\\ndata: \\{.*"title":"For A".*\\}\\n\\n`)
    );
  } finally {
    sseA.close();
    await new Promise((r) => setTimeout(r, 25));
    assert.equal(stream.activeConnectionCount(), 0);
    stream.close();
    await closeServer(server);
  }
});

test('service.publish with store.insertRow + onInserted pushes live SSE and skips duplicates', async () => {
  const insertedKeys = new Set();
  const stream = createNotificationStream({ heartbeatMs: 25000 });
  const store = {
    async insertRow(_client, event) {
      const k = `${event.recipientId}:${event.eventType}:${event.eventKey}`;
      if (insertedKeys.has(k)) return null;
      insertedKeys.add(k);
      return {
        id: NOTIF_1,
        created_at: '2026-11-29T01:10:00.000Z',
        updated_at: '2026-11-29T01:10:00.000Z',
        recipient_id: event.recipientId,
        event_type: event.eventType,
        title: event.title,
        body: event.body,
        target_type: event.targetType,
        target_id: event.targetId,
        read_at: null,
      };
    },
    list: async () => ({ rows: [], total: 0 }),
    unreadCount: async () => 0,
    read: async () => null,
    readAll: async () => 0,
  };

  const { app, notifications } = createTestApp({ stream, storeOverride: store });
  const { server, baseUrl } = await listenServer(app);
  const sseA = await openSse(`${baseUrl}/notifications/events`, { authorization: 'user-a' });
  try {
    await sseA.waitFor((b) => b.includes(': connected\n\n'));
    const txClient = { query: async () => ({ rows: [], rowCount: 0 }) };
    const first = await notifications.publish(txClient, {
      eventType: 'payment.confirmed',
      eventKey: 'pay-1',
      recipients: [USER_A],
      title: 'Da xac nhan thu tien',
      body: null,
      targetType: 'order',
      targetId: ORDER_1,
    });
    assert.deepEqual(first, { inserted: 1 });

    const dup = await notifications.publish(txClient, {
      eventType: 'payment.confirmed',
      eventKey: 'pay-1',
      recipients: [USER_A],
      title: 'Da xac nhan thu tien',
      body: null,
      targetType: 'order',
      targetId: ORDER_1,
    });
    assert.deepEqual(dup, { inserted: 0 });

    const buf = await sseA.waitFor((b) => b.includes('Da xac nhan thu tien'));
    const occurrences = buf.split('Da xac nhan thu tien').length - 1;
    assert.equal(occurrences, 1);
  } finally {
    sseA.close();
    stream.close();
    await closeServer(server);
  }
});

test('reconnect with Last-Event-ID replays missed offline notifications without duplicating concurrent live events', async () => {
  const listSinceCalls = [];
  let streamRef;
  const store = {
    async listSince(actorId, opts) {
      listSinceCalls.push({ actorId, opts });
      // Simulate concurrent live delivery while async replay is in flight
      streamRef.emitToRecipients([
        {
          recipientId: actorId,
          notification: {
            id: NOTIF_2,
            createdAt: '2026-11-29T01:02:00.000Z',
            updatedAt: '2026-11-29T01:02:00.000Z',
            eventType: 'order.updated',
            title: 'Missed #2',
            body: null,
            targetType: 'order',
            targetId: ORDER_1,
            readAt: null,
          },
        },
        {
          recipientId: actorId,
          notification: {
            id: NOTIF_3,
            createdAt: '2026-11-29T01:03:00.000Z',
            updatedAt: '2026-11-29T01:03:00.000Z',
            eventType: 'order.updated',
            title: 'Live #3',
            body: null,
            targetType: 'order',
            targetId: ORDER_1,
            readAt: null,
          },
        },
      ]);
      return [
        {
          id: NOTIF_2,
          created_at: '2026-11-29T01:02:00.000Z',
          updated_at: '2026-11-29T01:02:00.000Z',
          recipient_id: actorId,
          event_type: 'order.updated',
          title: 'Missed #2',
          body: null,
          target_type: 'order',
          target_id: ORDER_1,
          read_at: null,
        },
      ];
    },
  };

  const stream = createNotificationStream({ store, heartbeatMs: 25000 });
  streamRef = stream;
  const { app } = createTestApp({ stream, storeOverride: { ...store, insert: async () => true, list: async () => ({ rows: [], total: 0 }), unreadCount: async () => 0, read: async () => null, readAll: async () => 0 } });
  const { server, baseUrl } = await listenServer(app);
  const sse = await openSse(`${baseUrl}/notifications/events`, {
    authorization: 'user-a',
    'Last-Event-ID': NOTIF_1,
  });
  try {
    const buf = await sse.waitFor((b) => b.includes('Live #3'));
    assert.equal(listSinceCalls.length, 1);
    assert.equal(listSinceCalls[0].actorId, USER_A);
    assert.equal(listSinceCalls[0].opts.sinceId, NOTIF_1);
    assert.equal(buf.split(`id: ${NOTIF_2}`).length - 1, 1, 'Missed #2 should not be duplicated');
    assert.equal(buf.split(`id: ${NOTIF_3}`).length - 1, 1);
    assert.ok(!buf.includes('recipient_id'));
    assert.ok(!buf.includes('recipientId'));
  } finally {
    sse.close();
    stream.close();
    await closeServer(server);
  }
});

test('reconnect with ?since= ISO timestamp replays missed notifications and malformed Last-Event-ID or failing store degrades gracefully', async () => {
  const calls = [];
  let shouldFail = false;
  const store = {
    async listSince(actorId, opts) {
      calls.push({ actorId, opts });
      if (shouldFail) throw new Error('DB hiccup');
      return [
        {
          id: NOTIF_2,
          created_at: '2026-11-29T02:00:00.000Z',
          updated_at: '2026-11-29T02:00:00.000Z',
          event_type: 'delivery.ready',
          title: 'Since replay',
          body: null,
          target_type: 'order',
          target_id: ORDER_1,
          read_at: null,
        },
      ];
    },
  };
  const stream = createNotificationStream({ store, heartbeatMs: 25 });
  const { app } = createTestApp({
    stream,
    storeOverride: {
      ...store,
      insert: async () => true,
      list: async () => ({ rows: [], total: 0 }),
      unreadCount: async () => 0,
      read: async () => null,
      readAll: async () => 0,
    },
  });
  const { server, baseUrl } = await listenServer(app);
  try {
    const sse1 = await openSse(
      `${baseUrl}/notifications/events?since=${encodeURIComponent('2026-11-29T01:50:00.000Z')}`,
      { authorization: 'user-a', 'Last-Event-ID': 'not-a-uuid' }
    );
    const buf1 = await sse1.waitFor((b) => b.includes('Since replay') && b.includes(': keepalive\n\n'));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].opts.sinceId, undefined);
    assert.equal(calls[0].opts.sinceTimestamp, '2026-11-29T01:50:00.000Z');
    assert.match(buf1, /: keepalive\n\n/);
    sse1.close();

    shouldFail = true;
    const sse2 = await openSse(`${baseUrl}/notifications/events`, {
      authorization: 'user-b',
      'Last-Event-ID': NOTIF_1,
    });
    await sse2.waitFor((b) => b.includes(': connected\n\n'));
    stream.emitToRecipients([
      {
        recipientId: USER_B,
        notification: {
          id: NOTIF_3,
          createdAt: '2026-11-29T02:05:00.000Z',
          updatedAt: '2026-11-29T02:05:00.000Z',
          eventType: 'order.ok',
          title: 'Still alive after error',
          body: null,
          targetType: null,
          targetId: null,
          readAt: null,
        },
      },
    ]);
    await sse2.waitFor((b) => b.includes('Still alive after error'));
    sse2.close();
  } finally {
    stream.close();
    await closeServer(server);
  }
});

test('stream.close() terminates open connections cleanly and store.listSince / service.listSince enforce recipient scoping & validation', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('SELECT created_at,id FROM public.notifications')) {
        return { rows: [{ created_at: '2026-11-29T01:00:00.000Z', id: NOTIF_1 }], rowCount: 1 };
      }
      return {
        rows: [
          {
            id: NOTIF_2,
            created_at: '2026-11-29T01:05:00.000Z',
            updated_at: '2026-11-29T01:05:00.000Z',
            event_type: 'order.changed',
            title: 'Follow-up',
            body: null,
            target_type: 'order',
            target_id: ORDER_1,
            read_at: null,
          },
        ],
        rowCount: 1,
      };
    },
    transaction: (fn) => fn(db),
  };
  const store = createNotificationStore(db);
  const rowsById = await store.listSince(USER_A, { sinceId: NOTIF_1, limit: 50 });
  assert.equal(rowsById.length, 1);
  assert.match(calls[0].sql, /id=\$1 AND recipient_id=\$2/);
  assert.equal(calls[0].params[1], USER_A);
  assert.match(calls[1].sql, /recipient_id=\$1 AND \(created_at,id\) > \(\$2::timestamptz,\$3::uuid\)/);
  assert.equal(calls[1].params[0], USER_A);

  const rowsByTs = await store.listSince(USER_A, { sinceTimestamp: '2026-11-29T01:00:00.000Z' });
  assert.equal(rowsByTs.length, 1);
  assert.match(calls[2].sql, /recipient_id=\$1 AND created_at > \$2::timestamptz/);

  assert.deepEqual(await store.listSince(USER_A, {}), []);

  const service = createNotificationService({
    store,
    buildEvent: async (x) => x,
    canReceive: async () => true,
  });
  const dtoList = await service.listSince({ id: USER_A }, { sinceId: NOTIF_1 });
  assert.equal(dtoList[0].id, NOTIF_2);
  assert.equal(dtoList[0].recipientId, undefined);
  await assert.rejects(service.listSince({ id: USER_A }, { sinceId: 'bad' }), (e) => e.status === 422);
  await assert.rejects(service.listSince({ id: USER_A }, { sinceTimestamp: 'not-iso' }), (e) => e.status === 422);

  // Verify stream.close() cleanly closes open connections
  const stream = createNotificationStream({ heartbeatMs: 50 });
  const { app } = createTestApp({ stream });
  const { server, baseUrl } = await listenServer(app);
  const sse = await openSse(`${baseUrl}/notifications/events`, { authorization: 'user-a' });
  try {
    await sse.waitFor((b) => b.includes(': connected\n\n'));
    assert.equal(stream.activeConnectionCount(), 1);
    stream.close();
    assert.equal(stream.activeConnectionCount(), 0);
  } finally {
    sse.close();
    await closeServer(server);
  }
});

test('GET /notifications/events resolves roles via resolveRoles when req.auth.roles is absent and filters broadcastSync by role', async () => {
  const stream = createNotificationStream({ heartbeatMs: 25000 });
  const { app } = createTestApp({
    stream,
    resolveRoles: async (userId) => (userId === USER_A ? ['sale'] : ['registration']),
  });
  const { server, baseUrl } = await listenServer(app);
  const sseSale = await openSse(`${baseUrl}/notifications/events`, { authorization: 'user-a' });
  const sseReg = await openSse(`${baseUrl}/notifications/events`, { authorization: 'user-b' });
  try {
    await sseSale.waitFor((b) => b.includes(': connected\n\n'));
    await sseReg.waitFor((b) => b.includes(': connected\n\n'));

    stream.broadcastSync(['sale', 'admin'], {
      id: 'sync-role-test-1',
      eventType: 'vehicles.created',
      resourceType: 'vehicle',
      resourceId: 'veh-123',
    });

    const saleBuf = await sseSale.waitFor((b) => b.includes('sync-role-test-1'));
    assert.match(saleBuf, /event: sync\n/);
    assert.match(saleBuf, /"eventType":"vehicles\.created"/);

    await new Promise((r) => setTimeout(r, 80));
    const regBuf = sseReg.getBuffer();
    assert.equal(regBuf.includes('sync-role-test-1'), false, 'Non-matching role must not receive broadcastSync');
  } finally {
    sseSale.close();
    sseReg.close();
    stream.close();
    await closeServer(server);
  }
});
