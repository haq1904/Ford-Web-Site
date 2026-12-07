'use strict';

const { ApiError } = require('../../shared/errors');
const { getVietnamDateKey, secondsUntilNextVietnamMidnight } = require('./quota');

const TIME_ZONE = 'Asia/Ho_Chi_Minh';
const SYSTEM_SCOPE_ID = 'global';

function getMinuteBucketIso(now) {
  const ms = Math.floor(now.valueOf() / 60000) * 60000;
  return new Date(ms).toISOString();
}

function secondsUntilNextMinute(now) {
  const msIntoMinute = now.valueOf() % 60000;
  return Math.max(1, Math.ceil((60000 - msIntoMinute) / 1000));
}

function quotaError(message, retryAfter) {
  const err = new ApiError(429, 'CHAT_QUOTA_EXCEEDED', message);
  err.retryAfter = retryAfter;
  return err;
}

/**
 * Multi-process shared PostgreSQL quota & usage store.
 * Stores only metadata counters (no prompts, answers, or PII).
 */
function createPostgresChatQuota({
  db,
  perUserPerDay = 20,
  systemPerDay = 200,
  perUserPerMinute = 10,
  clock = () => new Date(),
} = {}) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('Transaction-capable db dependency is required for createPostgresChatQuota');
  }

  async function reserveTurn(userId) {
    if (!userId || typeof userId !== 'string') {
      throw new TypeError('userId is required for quota reservation');
    }

    const now = clock();
    const dayKey = getVietnamDateKey(now);
    const minuteBucket = getMinuteBucketIso(now);

    await db.transaction(async tx => {
      // Seed rows idempotently in deterministic order before locking
      await tx.query(
        `INSERT INTO public.chat_quota_daily (day_key, scope_type, scope_id)
         VALUES ($1::date, 'system', $2), ($1::date, 'user', $3)
         ON CONFLICT (day_key, scope_type, scope_id) DO NOTHING`,
        [dayKey, SYSTEM_SCOPE_ID, userId]
      );
      await tx.query(
        `INSERT INTO public.chat_quota_minute (user_id, minute_bucket)
         VALUES ($1::uuid, $2::timestamptz)
         ON CONFLICT (user_id, minute_bucket) DO NOTHING`,
        [userId, minuteBucket]
      );

      // Lock daily rows in deterministic order (system before user)
      const dailyRes = await tx.query(
        `SELECT scope_type, turns_used
         FROM public.chat_quota_daily
         WHERE day_key = $1::date
           AND ((scope_type = 'system' AND scope_id = $2) OR (scope_type = 'user' AND scope_id = $3))
         ORDER BY scope_type ASC, scope_id ASC
         FOR UPDATE`,
        [dayKey, SYSTEM_SCOPE_ID, userId]
      );
      const minuteRes = await tx.query(
        `SELECT turns_used
         FROM public.chat_quota_minute
         WHERE user_id = $1::uuid AND minute_bucket = $2::timestamptz
         FOR UPDATE`,
        [userId, minuteBucket]
      );

      const sysRow = dailyRes.rows.find(r => r.scope_type === 'system');
      const usrRow = dailyRes.rows.find(r => r.scope_type === 'user');
      const minRow = minuteRes.rows[0];

      const minuteUsed = Number(minRow?.turns_used || 0);
      const userUsed = Number(usrRow?.turns_used || 0);
      const systemUsed = Number(sysRow?.turns_used || 0);

      if (minuteUsed >= perUserPerMinute) {
        const retryAfter = secondsUntilNextMinute(now);
        throw quotaError(
          `Bạn đã gửi quá ${perUserPerMinute} lượt trong 1 phút. Vui lòng thử lại sau ${retryAfter} giây.`,
          retryAfter
        );
      }
      if (userUsed >= perUserPerDay) {
        throw quotaError(
          `Bạn đã dùng hết hạn mức ${perUserPerDay} lượt hỏi AI trong ngày hôm nay.`,
          secondsUntilNextVietnamMidnight(now)
        );
      }
      if (systemUsed >= systemPerDay) {
        throw quotaError(
          'Hệ thống trợ lý AI đã đạt hạn mức lượt sử dụng trong ngày hôm nay. Vui lòng quay lại vào ngày mai.',
          secondsUntilNextVietnamMidnight(now)
        );
      }

      await tx.query(
        `UPDATE public.chat_quota_daily
         SET turns_used = turns_used + 1, updated_at = now()
         WHERE day_key = $1::date
           AND ((scope_type = 'system' AND scope_id = $2) OR (scope_type = 'user' AND scope_id = $3))`,
        [dayKey, SYSTEM_SCOPE_ID, userId]
      );
      await tx.query(
        `UPDATE public.chat_quota_minute
         SET turns_used = turns_used + 1, updated_at = now()
         WHERE user_id = $1::uuid AND minute_bucket = $2::timestamptz`,
        [userId, minuteBucket]
      );
    });

    let released = false;
    return {
      async release() {
        if (released) return;
        released = true;
        await db.transaction(async tx => {
          await tx.query(
            `UPDATE public.chat_quota_daily
             SET turns_used = GREATEST(turns_used - 1, 0), updated_at = now()
             WHERE day_key = $1::date
               AND ((scope_type = 'system' AND scope_id = $2) OR (scope_type = 'user' AND scope_id = $3))`,
            [dayKey, SYSTEM_SCOPE_ID, userId]
          );
          await tx.query(
            `UPDATE public.chat_quota_minute
             SET turns_used = GREATEST(turns_used - 1, 0), updated_at = now()
             WHERE user_id = $1::uuid AND minute_bucket = $2::timestamptz`,
            [userId, minuteBucket]
          );
        });
      },
    };
  }

  async function recordProviderCall({ userId, totalTokens = 0 } = {}) {
    const dayKey = getVietnamDateKey(clock());
    const tokens = Number.isFinite(totalTokens) && totalTokens > 0 ? Math.trunc(totalTokens) : 0;

    await db.query(
      `INSERT INTO public.chat_quota_daily (day_key, scope_type, scope_id, turns_used, provider_calls, total_tokens)
       VALUES ($1::date, 'system', $2, 0, 1, $3::bigint)
       ON CONFLICT (day_key, scope_type, scope_id)
       DO UPDATE SET provider_calls = public.chat_quota_daily.provider_calls + 1,
                     total_tokens = public.chat_quota_daily.total_tokens + EXCLUDED.total_tokens,
                     updated_at = now()`,
      [dayKey, SYSTEM_SCOPE_ID, tokens]
    );

    if (userId) {
      await db.query(
        `INSERT INTO public.chat_quota_daily (day_key, scope_type, scope_id, turns_used, provider_calls, total_tokens)
         VALUES ($1::date, 'user', $2, 0, 1, $3::bigint)
         ON CONFLICT (day_key, scope_type, scope_id)
         DO UPDATE SET provider_calls = public.chat_quota_daily.provider_calls + 1,
                       total_tokens = public.chat_quota_daily.total_tokens + EXCLUDED.total_tokens,
                       updated_at = now()`,
        [dayKey, userId, tokens]
      );
    }
  }

  async function getStatus(userId) {
    const dayKey = getVietnamDateKey(clock());
    const res = await db.query(
      `SELECT scope_type, turns_used, provider_calls, total_tokens
       FROM public.chat_quota_daily
       WHERE day_key = $1::date
         AND ((scope_type = 'system' AND scope_id = $2) OR (scope_type = 'user' AND scope_id = $3))`,
      [dayKey, SYSTEM_SCOPE_ID, userId]
    );
    const sysRow = res.rows.find(r => r.scope_type === 'system') || {};
    const usrRow = res.rows.find(r => r.scope_type === 'user') || {};

    const userDayUsed = Number(usrRow.turns_used || 0);
    const systemDayUsed = Number(sysRow.turns_used || 0);
    return {
      dayKey,
      timeZone: TIME_ZONE,
      scope: 'postgres_shared',
      userDayUsed,
      userDayLimit: perUserPerDay,
      userDayRemaining: Math.max(0, perUserPerDay - userDayUsed),
      systemDayUsed,
      systemDayLimit: systemPerDay,
      systemDayRemaining: Math.max(0, systemPerDay - systemDayUsed),
      perMinuteLimit: perUserPerMinute,
      userProviderCallsToday: Number(usrRow.provider_calls || 0),
      systemProviderCallsToday: Number(sysRow.provider_calls || 0),
      userTokensToday: Number(usrRow.total_tokens || 0),
    };
  }

  return {
    reserveTurn,
    recordProviderCall,
    getStatus,
  };
}

module.exports = { createPostgresChatQuota };
