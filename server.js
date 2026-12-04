require('dotenv').config();

const { createApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { createAuthStore } = require('./src/modules/auth/store');
const { createApiRouter } = require('./src/api');
const { parseHoldSweepConfig, startHoldSweeper } = require('./src/modules/order-workflow/hold-sweeper');

const config = loadConfig();
const holdSweepConfig = parseHoldSweepConfig(process.env);
const db = createDatabase(config.databaseUrl);
const authStore = createAuthStore(db);
const apiRouter = createApiRouter({ db, authStore, config });

let sweeper = null;
const server = createApp({ config, store: authStore, db, apiRouter }).listen(config.port, '0.0.0.0', () => {
  console.log(`Website dang chay tren cong ${config.port}`);
  if (holdSweepConfig.enabled && apiRouter.holdService) {
    sweeper = startHoldSweeper({
      sweep: limit => apiRouter.holdService.sweep(limit),
      intervalMs: holdSweepConfig.intervalMs,
    });
  }
});

async function shutdown() {
  sweeper?.stop();
  apiRouter?.close?.();
  server.close(async () => { await db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
