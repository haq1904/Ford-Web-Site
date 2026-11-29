require('dotenv').config();

const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createSupabaseStorage } = require('../src/modules/files/storage');
const { createProfileStore } = require('../src/modules/profile/store');
const { createProfileService } = require('../src/modules/profile/service');

async function main() {
  // Cleanup touches private Storage and is deliberately opt-in. It must only
  // run after the migration and bucket are verified in the target environment.
  if (process.env.PROFILE_AVATAR_CLEANUP !== '1') {
    throw new Error('Set PROFILE_AVATAR_CLEANUP=1 to run profile-avatar cleanup.');
  }
  const config = loadConfig();
  if (!config.storage.url || !config.storage.key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
  }
  const limit = Number(process.env.PROFILE_AVATAR_CLEANUP_LIMIT || 20);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('PROFILE_AVATAR_CLEANUP_LIMIT must be an integer from 1 to 100.');
  }

  const db = createDatabase(config.databaseUrl);
  try {
    const storage = createSupabaseStorage({ url: config.storage.url, key: config.storage.key });
    const profile = createProfileService({
      store: createProfileStore(db),
      storage,
      bucket: config.profile.avatarBucket,
      maxAvatarBytes: config.profile.avatarMaxBytes,
    });
    const removed = await profile.cleanupPending(limit);
    console.log(`Profile avatar cleanup completed: ${removed} object(s) removed.`);
  } finally {
    await db.close();
  }
}

main().catch(error => {
  // Do not print database URLs, storage keys, or object keys.
  console.error(`Profile avatar cleanup failed: ${error.message}`);
  process.exitCode = 1;
});
