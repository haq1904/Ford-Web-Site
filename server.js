require('dotenv').config();

const { createApp } = require('./src/app');
const { loadConfig } = require('./src/config');
const { createDatabase } = require('./src/db');
const { createAuthStore } = require('./src/modules/auth/store');
const config = loadConfig();
const db = createDatabase(config.databaseUrl);
const authStore = createAuthStore(db);

const server = createApp({ config, store: authStore, db }).listen(config.port, '0.0.0.0', () => {
  console.log(`Website dang chay tren cong ${config.port}`);
});
async function shutdown() {
  server.close(async () => { await db.close(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
