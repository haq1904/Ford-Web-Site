'use strict';

// Run only against an isolated migrated PostgreSQL test database:
// RUN_CHAT_DB_TEST=1 CHAT_TEST_DATABASE_URL=... node --test tests/chat-quota.postgres.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createPostgresChatQuota } = require('../src/modules/chat/quota-postgres');

test(
  'PostgreSQL shared chat quota reserves atomically, rolls back on limit, releases, and records tokens',
  { skip: process.env.RUN_CHAT_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.CHAT_TEST_DATABASE_URL, 'CHAT_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.CHAT_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();

    const userId = randomUUID();
    const dayKey = '2099-01-01';
    const fixedClock = () => new Date(`${dayKey}T05:00:00.000Z`); // 12:00 Asia/Ho_Chi_Minh

    const db = {
      query: (sql, params) => client.query(sql, params),
      async transaction(fn) {
        await client.query('BEGIN');
        try {
          const out = await fn(client);
          await client.query('COMMIT');
          return out;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        }
      },
    };

    try {
      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true)',
        [userId, `chat_quota_${userId.slice(0, 8)}`, 'hash', 'Chat Quota Tester']
      );

      const quota = createPostgresChatQuota({
        db,
        perUserPerDay: 2,
        systemPerDay: 10,
        perUserPerMinute: 2,
        clock: fixedClock,
      });

      const r1 = await quota.reserveTurn(userId);
      await quota.reserveTurn(userId);
      await assert.rejects(() => quota.reserveTurn(userId), { code: 'CHAT_QUOTA_EXCEEDED' });

      await r1.release();
      await quota.recordProviderCall({ userId, totalTokens: 77 });
      const status = await quota.getStatus(userId);
      assert.equal(status.scope, 'postgres_shared');
      assert.equal(status.userDayUsed, 1);
      assert.equal(status.userTokensToday, 77);
    } finally {
      await client.query('DELETE FROM public.chat_quota_daily WHERE day_key = $1::date AND scope_id IN ($2, $3)', [
        dayKey,
        'global',
        userId,
      ]);
      await client.query('DELETE FROM public.users WHERE id = $1', [userId]);
      await client.end();
    }
  }
);
