require('dotenv').config({ quiet: true });
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');
const { createPolicies } = require('../src/api/policies');
const { createSharedAdapters } = require('../src/api/adapters');
const { createHoldStore } = require('../src/modules/order-workflow/hold-store');
const { createHoldService } = require('../src/modules/order-workflow/hold-service');

async function main() {
  const config = loadConfig();
  const watch = process.argv.includes('--watch');
  const intervalMs = Number(process.env.HOLD_SWEEP_INTERVAL_MS || 30000);
  if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000 || intervalMs > 300000) throw new Error('HOLD_SWEEP_INTERVAL_MS is invalid');
  const db = createDatabase(config.databaseUrl, config.db);
  let stopping = false;
  let wake;
  const stop = () => { stopping = true; if (wake) wake(); };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    const policies = createPolicies({ db, authStore: createAuthStore(db) });
    const adapters = createSharedAdapters({ db, config, auditPolicy: policies.audit, notificationStream: null });
    const service = createHoldService({ db, store: createHoldStore(db), authorize: async () => false,
      executeIdempotent: adapters.executeIdempotent, recordEvent: adapters.recordEvents });
    do {
      try {
        const result = await service.sweep(100);
        console.log(JSON.stringify(result));
        if (result.failed && !watch) process.exitCode = 1;
      } catch {
        console.error('Hold expiration sweep failed');
        if (!watch) throw new Error('Hold expiration sweep failed');
      }
      if (!watch || stopping) break;
      await new Promise(resolve => {
        const timer = setTimeout(() => { wake = null; resolve(); }, intervalMs);
        wake = () => { clearTimeout(timer); wake = null; resolve(); };
      });
    } while (!stopping);
  } finally { await db.close(); }
}
main().catch(() => { console.error('Hold expiration sweep failed'); process.exitCode = 1; });
