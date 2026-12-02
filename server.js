require('dotenv').config();

const { createApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { createAuthStore } = require('./src/modules/auth/store');
const { createPolicies } = require('./src/api/policies');
const { createSharedAdapters } = require('./src/api/adapters');
const { createHoldStore } = require('./src/modules/order-workflow/hold-store');
const { createHoldService } = require('./src/modules/order-workflow/hold-service');
const { parseHoldSweepConfig, startHoldSweeper } = require('./src/modules/order-workflow/hold-sweeper');

const config = loadConfig();
const holdSweepConfig = parseHoldSweepConfig(process.env);
const db = createDatabase(config.databaseUrl);
const authStore = createAuthStore(db);
const policies = createPolicies({ db, authStore });
const adapters = createSharedAdapters({ db, config, auditPolicy: policies.audit, notificationStream: null });
const holdService = createHoldService({
  db,
  store: createHoldStore(db),
  authorize: async () => false,
  executeIdempotent: adapters.executeIdempotent,
  recordEvent: adapters.recordEvents,
});

let sweeper = null;
const server = createApp({ config, store: authStore, db }).listen(config.port, '0.0.0.0', () => {
  console.log(`Website dang chay tren cong ${config.port}`);
  if (holdSweepConfig.enabled) {
    sweeper = startHoldSweeper({
      sweep: limit => holdService.sweep(limit),
      intervalMs: holdSweepConfig.intervalMs,
    });
  }
});
async function shutdown() {
  sweeper?.stop();
  server.close(async () => { await db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
