'use strict';

const DISABLED_VALUES = new Set(['false', '0', 'off', 'no']);

/**
 * Parse and validate hold sweeper configuration from environment variables.
 */
function parseHoldSweepConfig(env = process.env) {
  const rawEnabled = String(env?.HOLD_SWEEP_ENABLED || '').trim().toLowerCase();
  const enabled = !DISABLED_VALUES.has(rawEnabled);
  const intervalMs = Number(env?.HOLD_SWEEP_INTERVAL_MS || 30000);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000 || intervalMs > 300000) {
    throw new Error('HOLD_SWEEP_INTERVAL_MS is invalid');
  }
  return { enabled, intervalMs };
}

/**
 * Start a periodic background sweeper that expires overdue vehicle holds without overlap.
 */
function startHoldSweeper({ sweep, intervalMs = 30000, limit = 100, logger = console, runOnStart = true } = {}) {
  if (typeof sweep !== 'function') {
    throw new TypeError('Hold sweep function is required');
  }

  let inFlight = false;

  async function runOnce() {
    if (inFlight) return;
    inFlight = true;
    try {
      await sweep(limit);
    } catch {
      logger?.error?.('Hold expiration sweep failed');
    } finally {
      inFlight = false;
    }
  }

  const timer = setInterval(runOnce, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  if (runOnStart === true) {
    void runOnce();
  }

  function stop() {
    clearInterval(timer);
  }

  return { stop, runOnce };
}

module.exports = { parseHoldSweepConfig, startHoldSweeper };
