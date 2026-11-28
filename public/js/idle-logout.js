/**
 * 5-minute idle auto-logout watcher (desktop, mobile background-safe, cross-tab sync).
 * UMD export: attaches window.pmfIdleLogout in browsers and exports module in Node.js for tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.pmfIdleLogout = factory();
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes (300000 ms)
  const DEFAULT_WARNING_LEAD_MS = 30 * 1000; // Warn 30s before logout
  const STORAGE_KEY = 'pmf_last_activity_at';
  const CHECK_INTERVAL_MS = 5000;

  function createIdleWatcher(opts) {
    const options = opts || {};
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const warningLeadMs = options.warningLeadMs !== undefined ? Math.max(0, Number(options.warningLeadMs)) : DEFAULT_WARNING_LEAD_MS;
    const now = typeof options.now === 'function' ? options.now : () => Date.now();
    const storage = options.storage || null;
    const onWarn = typeof options.onWarn === 'function' ? options.onWarn : null;
    const onTimeout = typeof options.onTimeout === 'function' ? options.onTimeout : null;

    let lastActivityAt = now();
    let lastStorageWriteAt = 0;
    let warned = false;
    let triggered = false;
    let stopped = false;

    function writeStorage(ts, force) {
      if (!storage || typeof storage.setItem !== 'function') return;
      if (!force && ts - lastStorageWriteAt < 1000) return;
      try {
        storage.setItem(STORAGE_KEY, String(ts));
        lastStorageWriteAt = ts;
      } catch (_err) {
        // Ignore storage quota/privacy mode errors
      }
    }

    writeStorage(lastActivityAt, true);

    function syncFromStorage(rawTs) {
      if (stopped || triggered) return;
      const ts = Number(rawTs);
      if (!Number.isFinite(ts) || ts <= lastActivityAt) return;
      lastActivityAt = ts;
      const elapsed = Math.max(0, now() - lastActivityAt);
      if (warningLeadMs <= 0 || elapsed < timeoutMs - warningLeadMs) {
        warned = false;
      }
    }

    function recordActivity(forceWrite) {
      if (stopped || triggered) return;
      const ts = now();
      lastActivityAt = ts;
      warned = false;
      writeStorage(ts, Boolean(forceWrite));
    }

    function check() {
      if (stopped || triggered) return { status: 'stopped', remainingMs: 0 };

      if (storage && typeof storage.getItem === 'function') {
        try {
          syncFromStorage(storage.getItem(STORAGE_KEY));
        } catch (_err) {
          // Ignore storage read errors
        }
      }

      const elapsed = Math.max(0, now() - lastActivityAt);
      const remainingMs = Math.max(0, timeoutMs - elapsed);

      if (elapsed >= timeoutMs) {
        triggered = true;
        stopped = true;
        if (onTimeout) onTimeout();
        return { status: 'timeout', remainingMs: 0 };
      }

      if (warningLeadMs > 0 && elapsed >= timeoutMs - warningLeadMs) {
        const remainingSeconds = Math.max(1, Math.ceil(remainingMs / 1000));
        if (!warned) {
          warned = true;
          if (onWarn) onWarn(remainingSeconds);
        }
        return { status: 'warning', remainingMs, remainingSeconds };
      }

      return { status: 'active', remainingMs };
    }

    function stop() {
      stopped = true;
    }

    return {
      timeoutMs,
      warningLeadMs,
      recordActivity,
      syncFromStorage,
      check,
      stop,
      getLastActivityAt: () => lastActivityAt,
    };
  }

  let activeController = null;

  function start(opts) {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    if (activeController) return activeController;

    const options = opts || {};
    let ls = null;
    try {
      ls = window.localStorage;
    } catch (_err) {
      ls = null;
    }

    const watcher = createIdleWatcher({
      timeoutMs: options.timeoutMs || DEFAULT_TIMEOUT_MS,
      warningLeadMs: options.warningLeadMs !== undefined ? options.warningLeadMs : DEFAULT_WARNING_LEAD_MS,
      storage: ls,
      onWarn: options.onWarn,
      onTimeout: function () {
        cleanup();
        if (typeof options.onTimeout === 'function') {
          options.onTimeout();
        }
      },
    });

    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'pointerdown', 'scroll', 'click'];
    const handleActivity = () => watcher.recordActivity(false);
    const handleVisibilityOrFocus = () => watcher.check();
    const handleStorage = (ev) => {
      if (ev && ev.key === STORAGE_KEY && ev.newValue) {
        watcher.syncFromStorage(ev.newValue);
      }
    };

    activityEvents.forEach(evt => {
      document.addEventListener(evt, handleActivity, { passive: true, capture: true });
    });
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('storage', handleStorage);

    const intervalId = window.setInterval(() => watcher.check(), CHECK_INTERVAL_MS);

    function cleanup() {
      watcher.stop();
      window.clearInterval(intervalId);
      activityEvents.forEach(evt => {
        document.removeEventListener(evt, handleActivity, { capture: true });
      });
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('storage', handleStorage);
      activeController = null;
    }

    activeController = {
      stop: cleanup,
      check: watcher.check,
      recordActivity: () => watcher.recordActivity(true),
    };
    return activeController;
  }

  function stop() {
    if (activeController) activeController.stop();
  }

  return {
    DEFAULT_TIMEOUT_MS,
    DEFAULT_WARNING_LEAD_MS,
    STORAGE_KEY,
    createIdleWatcher,
    start,
    stop,
  };
});
