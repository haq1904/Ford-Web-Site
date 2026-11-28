// Run only with a dedicated database already migrated through initial entities; rolls back fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createNotificationStore } = require('../src/modules/notifications/store');
const { createAuditStore } = require('../src/modules/notifications/audit-store');

async function withSavepoint(client, name, fn) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    const result = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

test(
  'PostgreSQL notifications dedup/recipient scoping and immutable audit logs',
  { skip: process.env.RUN_NOTIFICATIONS_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.NOTIFICATIONS_TEST_DATABASE_URL, 'NOTIFICATIONS_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.NOTIFICATIONS_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    await client.query('BEGIN');

    try {
      const suffix = randomUUID().slice(0, 8);
      const userA = randomUUID();
      const userB = randomUUID();
      const targetOrderId = randomUUID();
      const targetCustomerId = randomUUID();

      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true), ($5,$6,$7,$8,true)',
        [userA, `notif_a_${suffix}`, 'hash', 'User A', userB, `notif_b_${suffix}`, 'hash', 'User B']
      );

      const db = {
        query: (...args) => client.query(...args),
        transaction: (fn) => withSavepoint(client, 'notif_tx', () => fn(client)),
      };

      const notificationStore = createNotificationStore(db);
      const auditStore = createAuditStore(db);

      // Notification insert + deduplication via ON CONFLICT (recipient_id, event_type, event_key) DO NOTHING
      const firstInsert = await notificationStore.insert(client, {
        recipientId: userA,
        eventType: 'payment.confirmed',
        eventKey: `pay_${suffix}_1`,
        title: 'Payment confirmed',
        body: 'Deposit confirmed',
        targetType: 'sales_order',
        targetId: targetOrderId,
      });
      assert.equal(firstInsert, true);

      const dupInsert = await notificationStore.insert(client, {
        recipientId: userA,
        eventType: 'payment.confirmed',
        eventKey: `pay_${suffix}_1`,
        title: 'Payment confirmed duplicate',
        body: 'Should be ignored',
        targetType: 'sales_order',
        targetId: targetOrderId,
      });
      assert.equal(dupInsert, false);

      const secondForA = await notificationStore.insert(client, {
        recipientId: userA,
        eventType: 'payment.confirmed',
        eventKey: `pay_${suffix}_2`,
        title: 'Second payment confirmed',
        body: 'Balance confirmed',
        targetType: 'sales_order',
        targetId: targetOrderId,
      });
      assert.equal(secondForA, true);

      // Same eventType/eventKey for a different recipient_id inserts cleanly
      const firstForB = await notificationStore.insert(client, {
        recipientId: userB,
        eventType: 'payment.confirmed',
        eventKey: `pay_${suffix}_1`,
        title: 'User B notification',
        body: 'Scoped to User B',
        targetType: 'sales_order',
        targetId: targetOrderId,
      });
      assert.equal(firstForB, true);

      // unreadCount and list filtered strictly by recipient_id
      assert.equal(await notificationStore.unreadCount(userA), 2);
      assert.equal(await notificationStore.unreadCount(userB), 1);

      const listA = await notificationStore.list(userA, {
        unreadOnly: 'false',
        sort: '-createdAt',
        pageSize: 20,
        offset: 0,
      });
      assert.equal(listA.total, 2);
      assert.equal(listA.rows.length, 2);

      const listB = await notificationStore.list(userB, {
        unreadOnly: 'false',
        sort: '-createdAt',
        pageSize: 20,
        offset: 0,
      });
      assert.equal(listB.total, 1);
      assert.equal(listB.rows[0].title, 'User B notification');

      // read() is scoped strictly to recipient_id
      const notifA1 = listA.rows[0];
      assert.equal(await notificationStore.read(userB, notifA1.id), null);
      assert.equal(await notificationStore.unreadCount(userA), 2);

      const markedRead = await notificationStore.read(userA, notifA1.id);
      assert.ok(markedRead);
      assert.ok(markedRead.read_at);
      assert.equal(await notificationStore.unreadCount(userA), 1);

      const unreadOnlyA = await notificationStore.list(userA, {
        unreadOnly: 'true',
        sort: '-createdAt',
        pageSize: 20,
        offset: 0,
      });
      assert.equal(unreadOnlyA.total, 1);
      assert.notEqual(unreadOnlyA.rows[0].id, notifA1.id);

      // readAll() marks remaining unread for userA only, leaving userB untouched
      const readAllCount = await notificationStore.readAll(userA);
      assert.equal(readAllCount, 1);
      assert.equal(await notificationStore.unreadCount(userA), 0);
      assert.equal(await notificationStore.unreadCount(userB), 1);

      // Audit store insert & list filtered by actor and entityType
      const auditAId = await auditStore.insert(client, {
        actorId: userA,
        action: 'sales_order.created',
        entityType: 'sales_order',
        entityId: targetOrderId,
        beforeData: null,
        afterData: { status: 'new' },
        reason: 'Created by A',
      });
      assert.ok(auditAId);

      const auditBId = await auditStore.insert(client, {
        actorId: userB,
        action: 'customer.updated',
        entityType: 'customer',
        entityId: targetCustomerId,
        beforeData: { legalName: 'Old' },
        afterData: { legalName: 'New' },
        reason: 'Updated by B',
      });
      assert.ok(auditBId);

      const actorScoped = await auditStore.list(
        { id: userA },
        { sort: '-createdAt', pageSize: 20, offset: 0 },
        { kind: 'actor' }
      );
      assert.equal(actorScoped.total, 1);
      assert.equal(actorScoped.rows[0].id, auditAId);
      assert.equal(actorScoped.rows[0].actor_id, userA);

      const byEntityType = await auditStore.list(
        { id: userA },
        {
          entityType: 'customer',
          entityId: targetCustomerId,
          sort: '-createdAt',
          pageSize: 20,
          offset: 0,
        },
        { kind: 'all' }
      );
      assert.equal(byEntityType.total, 1);
      assert.equal(byEntityType.rows[0].id, auditBId);
      assert.equal(byEntityType.rows[0].entity_type, 'customer');

      // prevent_modification trigger blocks UPDATE and DELETE on public.audit_logs
      await assert.rejects(
        withSavepoint(client, 'audit_update_block', () =>
          client.query('UPDATE public.audit_logs SET reason = $2 WHERE id = $1', [auditAId, 'tampered'])
        ),
        /History records cannot be updated or deleted/
      );

      await assert.rejects(
        withSavepoint(client, 'audit_delete_block', () =>
          client.query('DELETE FROM public.audit_logs WHERE id = $1', [auditAId])
        ),
        /History records cannot be updated or deleted/
      );
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
