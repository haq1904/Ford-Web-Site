'use strict';

const { ApiError } = require('../../shared/errors');

const TIME_ZONE = 'Asia/Ho_Chi_Minh';

function getVietnamDateKey(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function secondsUntilNextVietnamMidnight(date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date);
  const val = type => Number(parts.find(p => p.type === type)?.value || 0);
  const elapsed = (val('hour') % 24) * 3600 + val('minute') * 60 + val('second');
  return Math.max(1, 86400 - elapsed);
}

/**
 * Single-process in-memory quota & rate limiter for chat turns and provider call stats.
 * Resets daily counters at 00:00 Asia/Ho_Chi_Minh.
 */
function createChatQuota({
  perUserPerDay = 20,
  systemPerDay = 200,
  perUserPerMinute = 10,
  clock = () => new Date(),
} = {}) {
  let activeDayKey = getVietnamDateKey(clock());
  let systemDayTurns = 0;
  let systemDayProviderCalls = 0;
  const userDayTurns = new Map();
  const userDayProviderCalls = new Map();
  const userDayTokens = new Map();
  const userMinuteBuckets = new Map();

  function syncDay(now) {
    const key = getVietnamDateKey(now);
    if (key !== activeDayKey) {
      activeDayKey = key;
      systemDayTurns = 0;
      systemDayProviderCalls = 0;
      userDayTurns.clear();
      userDayProviderCalls.clear();
      userDayTokens.clear();
    }
    return key;
  }

  function pruneMinuteBucket(userId, nowMs) {
    const list = userMinuteBuckets.get(userId);
    if (!list || !list.length) return [];
    const cutoff = nowMs - 60000;
    const recent = list.filter(ts => ts > cutoff);
    if (recent.length) userMinuteBuckets.set(userId, recent);
    else userMinuteBuckets.delete(userId);
    return recent;
  }

  function quotaError(message, retryAfter) {
    const err = new ApiError(429, 'CHAT_QUOTA_EXCEEDED', message);
    err.retryAfter = retryAfter;
    return err;
  }

  function reserveTurn(userId) {
    if (!userId || typeof userId !== 'string') {
      throw new TypeError('userId is required for quota reservation');
    }
    const now = clock();
    const nowMs = now.valueOf();
    syncDay(now);

    const recent = pruneMinuteBucket(userId, nowMs);
    if (recent.length >= perUserPerMinute) {
      const retryAfter = Math.max(1, Math.ceil((recent[0] + 60000 - nowMs) / 1000));
      throw quotaError(
        `Bạn đã gửi quá ${perUserPerMinute} lượt trong 1 phút. Vui lòng thử lại sau ${retryAfter} giây.`,
        retryAfter
      );
    }

    const userUsed = userDayTurns.get(userId) || 0;
    if (userUsed >= perUserPerDay) {
      throw quotaError(
        `Bạn đã dùng hết hạn mức ${perUserPerDay} lượt hỏi AI trong ngày hôm nay.`,
        secondsUntilNextVietnamMidnight(now)
      );
    }

    if (systemDayTurns >= systemPerDay) {
      throw quotaError(
        'Hệ thống trợ lý AI đã đạt hạn mức lượt sử dụng trong ngày hôm nay. Vui lòng quay lại vào ngày mai.',
        secondsUntilNextVietnamMidnight(now)
      );
    }

    // Reserve synchronously so concurrent requests cannot overshoot limits.
    const nextMinute = [...recent, nowMs];
    userMinuteBuckets.set(userId, nextMinute);
    userDayTurns.set(userId, userUsed + 1);
    systemDayTurns += 1;

    let released = false;
    return {
      release() {
        if (released) return;
        released = true;
        const currentUser = userDayTurns.get(userId) || 0;
        if (currentUser > 0) userDayTurns.set(userId, currentUser - 1);
        if (systemDayTurns > 0) systemDayTurns -= 1;
        const bucket = userMinuteBuckets.get(userId);
        if (bucket && bucket.length) {
          const idx = bucket.lastIndexOf(nowMs);
          if (idx !== -1) bucket.splice(idx, 1);
          if (bucket.length === 0) userMinuteBuckets.delete(userId);
        }
      },
    };
  }

  function recordProviderCall({ userId, totalTokens = 0 } = {}) {
    syncDay(clock());
    systemDayProviderCalls += 1;
    if (userId) {
      userDayProviderCalls.set(userId, (userDayProviderCalls.get(userId) || 0) + 1);
      if (Number.isFinite(totalTokens) && totalTokens > 0) {
        userDayTokens.set(userId, (userDayTokens.get(userId) || 0) + totalTokens);
      }
    }
  }

  function getStatus(userId) {
    const dayKey = syncDay(clock());
    const userDayUsed = userDayTurns.get(userId) || 0;
    return {
      dayKey,
      timeZone: TIME_ZONE,
      scope: 'single_process_memory',
      userDayUsed,
      userDayLimit: perUserPerDay,
      userDayRemaining: Math.max(0, perUserPerDay - userDayUsed),
      systemDayUsed: systemDayTurns,
      systemDayLimit: systemPerDay,
      systemDayRemaining: Math.max(0, systemPerDay - systemDayTurns),
      perMinuteLimit: perUserPerMinute,
      userProviderCallsToday: userDayProviderCalls.get(userId) || 0,
      systemProviderCallsToday: systemDayProviderCalls,
      userTokensToday: userDayTokens.get(userId) || 0,
    };
  }

  return {
    reserveTurn,
    recordProviderCall,
    getStatus,
  };
}

module.exports = {
  createChatQuota,
  getVietnamDateKey,
  secondsUntilNextVietnamMidnight,
};
