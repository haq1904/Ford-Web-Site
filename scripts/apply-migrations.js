require('dotenv').config({ quiet: true });
const fs = require('node:fs');
const path = require('node:path');
const { Client } = require('pg');

const MIGRATIONS = [
  { file: '20261128020000_vehicle_catalog.sql', table: 'vehicle_models', column: 'version' },
  { file: '20261128030000_idempotency.sql', table: 'api_idempotency', column: null },
  { file: '20261128040000_account_revision.sql', table: 'users', column: 'version' },
  { file: '20261128050000_customer_version.sql', table: 'customers', column: 'version' },
  { file: '20261128051000_deals_revision.sql', table: 'deals', column: 'version' },
  { file: '20261128052000_order_versions.sql', table: 'sales_orders', column: 'version' },
  { file: '20261128053000_payment_revision.sql', table: 'payment_requests', column: 'version' },
  { file: '20261128054000_vehicles_revision.sql', table: 'vehicles', column: 'version' },
  { file: '20261128055000_allocation_request_version.sql', table: 'allocation_requests', column: 'version' },
  { file: '20261128056000_finance_revisions.sql', table: 'bank_loans', column: 'version' },
  { file: '20261128057000_documents_draft_revision.sql', table: 'documents', column: 'version' },
  { file: '20261128058000_registration_revision.sql', table: 'registration_cases', column: 'version' },
  { file: '20261128059000_approval_revision.sql', table: 'approval_requests', column: 'version' },
  { file: '20261128060000_handover_revision.sql', table: 'handovers', column: 'version' },
  { file: '20261128061000_ford_orders_revision.sql', table: 'ford_order_requests', column: 'version' },
  { file: '20261128070000_vehicle_images.sql', table: 'vehicle_variants', column: 'image_url' },
];

async function isAlreadyApplied(client, entry) {
  if (entry.column === null) {
    const res = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = $1`,
      [entry.table]
    );
    return res.rowCount > 0;
  }
  const res = await client.query(
    `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2`,
    [entry.table, entry.column]
  );
  return res.rowCount > 0;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required');
  }
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 15000,
  });
  await client.connect();

  const migrationsDir = path.join(__dirname, '..', 'supabase', 'migrations');
  const appliedNow = [];
  const skipped = [];

  try {
    await client.query('BEGIN');

    for (const entry of MIGRATIONS) {
      const exists = await isAlreadyApplied(client, entry);
      if (exists) {
        skipped.push(entry.file);
        continue;
      }
      const sqlPath = path.join(migrationsDir, entry.file);
      const sql = fs.readFileSync(sqlPath, 'utf8');
      await client.query(sql);
      appliedNow.push(entry.file);

      const version = entry.file.slice(0, 14);
      const name = entry.file.slice(15, -4);
      await client.query('SAVEPOINT sp_mig');
      try {
        await client.query(
          `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [version, name]
        );
        await client.query('RELEASE SAVEPOINT sp_mig');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT sp_mig');
        console.warn(`Warning: could not record ${entry.file} in supabase_migrations.schema_migrations (${err.message})`);
      }
    }

    await client.query('COMMIT');

    const verifyCols = await client.query(
      `SELECT table_name, column_name
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND column_name IN ('version', 'draft_clauses', 'draft_note', 'must_change_password')
       ORDER BY table_name, column_name`
    );
    const idempExists = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'api_idempotency'`
    );

    console.log('Applied migrations:', appliedNow.length, appliedNow);
    console.log('Skipped (already present):', skipped.length, skipped);
    console.log('api_idempotency exists:', idempExists.rowCount === 1);
    console.log('Verified version/extra columns (' + verifyCols.rows.length + '):', verifyCols.rows.map(r => `${r.table_name}.${r.column_name}`).join(', '));
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.end();
  }
}

main().catch(err => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
