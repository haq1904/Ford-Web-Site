function createFileStore(db) {
  if (!db || typeof db.query !== 'function') throw new TypeError('Database is required');
  return {
    async create(file, queryable = db) {
      const { rows } = await queryable.query(`INSERT INTO public.stored_files
        (bucket, object_key, original_name, mime_type, size_bytes, uploaded_by, access_scope)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [file.bucket, file.objectKey, file.originalName, file.mimeType, file.sizeBytes, file.uploadedBy, file.accessScope]);
      return rows[0];
    },
    async get(id, queryable = db) {
      return (await queryable.query('SELECT * FROM public.stored_files WHERE id=$1', [id])).rows[0] || null;
    },
    async reserveUploadIntent({ actorId, idempotencyKey, requestHash, accessScope, targetRef = null, staleMs = 120000 }) {
      if (typeof db.transaction !== 'function') {
        throw new TypeError('Database transaction helper is required for idempotent uploads');
      }
      return db.transaction(async client => {
        const inserted = await client.query(
          `INSERT INTO public.file_upload_intents
             (actor_id, idempotency_key, request_hash, status, access_scope, target_ref)
           VALUES ($1, $2, $3, 'pending', $4, $5)
           ON CONFLICT (actor_id, idempotency_key) DO NOTHING
           RETURNING *`,
          [actorId, idempotencyKey, requestHash, accessScope, targetRef]
        );
        if (inserted.rows[0]) {
          return { kind: 'reserved', intent: inserted.rows[0] };
        }
        const existingRes = await client.query(
          `SELECT *,
                  (created_at < now() - ($3 * interval '1 millisecond')) AS is_stale
           FROM public.file_upload_intents
           WHERE actor_id = $1 AND idempotency_key = $2
           FOR UPDATE`,
          [actorId, idempotencyKey, staleMs]
        );
        const existing = existingRes.rows[0];
        if (!existing || existing.request_hash !== requestHash) {
          return { kind: 'conflict' };
        }
        if (existing.status === 'completed' && existing.file_id) {
          const fileRow = await this.get(existing.file_id, client);
          if (fileRow) return { kind: 'completed', fileRow };
          return { kind: 'conflict' };
        }
        if (existing.status === 'pending') {
          if (existing.is_stale) {
            const reclaimed = await client.query(
              `UPDATE public.file_upload_intents
               SET created_at = now()
               WHERE actor_id = $1 AND idempotency_key = $2 AND status = 'pending'
               RETURNING *`,
              [actorId, idempotencyKey]
            );
            return { kind: 'reserved', intent: reclaimed.rows[0] };
          }
          return { kind: 'in_progress' };
        }
        return { kind: 'conflict' };
      });
    },
    async completeUploadIntent({ actorId, idempotencyKey, requestHash, file }) {
      if (typeof db.transaction !== 'function') {
        throw new TypeError('Database transaction helper is required for idempotent uploads');
      }
      return db.transaction(async client => {
        const lockRes = await client.query(
          `SELECT * FROM public.file_upload_intents
           WHERE actor_id = $1 AND idempotency_key = $2
           FOR UPDATE`,
          [actorId, idempotencyKey]
        );
        const current = lockRes.rows[0];
        if (!current || current.request_hash !== requestHash) {
          return { kind: 'conflict' };
        }
        if (current.status === 'completed' && current.file_id) {
          const existingFile = await this.get(current.file_id, client);
          if (existingFile) return { kind: 'already_completed', fileRow: existingFile };
          return { kind: 'conflict' };
        }
        const createdFile = await this.create(file, client);
        const updated = await client.query(
          `UPDATE public.file_upload_intents
           SET status = 'completed', file_id = $3, completed_at = now()
           WHERE actor_id = $1 AND idempotency_key = $2 AND status = 'pending'
           RETURNING *`,
          [actorId, idempotencyKey, createdFile.id]
        );
        if (!updated.rows[0]) {
          return { kind: 'conflict' };
        }
        return { kind: 'created', fileRow: createdFile };
      });
    },
    async releasePendingUploadIntent({ actorId, idempotencyKey }) {
      await db.query(
        `DELETE FROM public.file_upload_intents
         WHERE actor_id = $1 AND idempotency_key = $2 AND status = 'pending'`,
        [actorId, idempotencyKey]
      );
    },
  };
}
module.exports = { createFileStore };
