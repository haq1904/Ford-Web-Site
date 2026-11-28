// Run only with a dedicated database already migrated through initial entities; rolls back fixtures.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');

const { createFileStore } = require('../src/modules/files/store');

async function withSavepoint(client, name, fn) {
  await client.query(`SAVEPOINT ${name}`);
  try {
    const result = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

test(
  'PostgreSQL stored_files create and get preserve exact integer-string size_bytes and object_key',
  { skip: process.env.RUN_FILES_DB_TEST !== '1' },
  async () => {
    assert.ok(process.env.FILES_TEST_DATABASE_URL, 'FILES_TEST_DATABASE_URL required');
    const client = new Client({
      connectionString: process.env.FILES_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5000,
    });
    await client.connect();
    await client.query('BEGIN');

    try {
      const suffix = randomUUID().slice(0, 8);
      const userId = randomUUID();
      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true)',
        [userId, `files_user_${suffix}`, 'hash', 'Files User']
      );

      const store = createFileStore(client);
      const objectKey = `orders/${suffix}/${randomUUID()}.pdf`;
      // > Number.MAX_SAFE_INTEGER to verify pg bigint stays an exact decimal string
      const largeSizeBytes = '9007199254740993';

      const created = await store.create({
        bucket: 'private-docs',
        objectKey,
        originalName: 'hop-dong-xe.pdf',
        mimeType: 'application/pdf',
        sizeBytes: largeSizeBytes,
        uploadedBy: userId,
        accessScope: 'order_document',
      });

      assert.ok(created.id);
      assert.equal(created.bucket, 'private-docs');
      assert.equal(created.object_key, objectKey);
      assert.equal(created.original_name, 'hop-dong-xe.pdf');
      assert.equal(created.mime_type, 'application/pdf');
      assert.equal(typeof created.size_bytes, 'string');
      assert.equal(created.size_bytes, largeSizeBytes);
      assert.equal(created.uploaded_by, userId);
      assert.equal(created.access_scope, 'order_document');

      const fetched = await store.get(created.id);
      assert.ok(fetched);
      assert.equal(fetched.id, created.id);
      assert.equal(fetched.object_key, objectKey);
      assert.equal(typeof fetched.size_bytes, 'string');
      assert.equal(fetched.size_bytes, largeSizeBytes);

      assert.equal(await store.get(randomUUID()), null);

      // Unique (bucket, object_key) constraint
      await assert.rejects(
        withSavepoint(client, 'dup_file_key', () =>
          store.create({
            bucket: 'private-docs',
            objectKey,
            originalName: 'dup.pdf',
            mimeType: 'application/pdf',
            sizeBytes: '1024',
            uploadedBy: userId,
            accessScope: 'order_document',
          })
        ),
        (err) => err.code === '23505'
      );

      // Non-negative size_bytes check constraint
      await assert.rejects(
        withSavepoint(client, 'neg_file_size', () =>
          store.create({
            bucket: 'private-docs',
            objectKey: `orders/${suffix}/neg.pdf`,
            originalName: 'neg.pdf',
            mimeType: 'application/pdf',
            sizeBytes: '-1',
            uploadedBy: userId,
            accessScope: 'order_document',
          })
        ),
        (err) => err.code === '23514'
      );
    } finally {
      await client.query('ROLLBACK');
      await client.end();
    }
  }
);
