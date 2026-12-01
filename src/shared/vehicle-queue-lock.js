// Every writer affecting a configuration's queue locks it before order/vehicle rows.
async function lockQueue(client, variantId, colorId) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended('pmf-vehicle-queue:' || $1::text || ':' || $2::text, 0))", [variantId, colorId]);
}
async function lockQueues(client, configurations) {
  const unique = new Map(configurations.map(c => [`${c.variantId}:${c.colorId}`, c]));
  for (const key of [...unique.keys()].sort()) {
    const { variantId, colorId } = unique.get(key);
    await lockQueue(client, variantId, colorId);
  }
}
module.exports = { lockQueue, lockQueues };
