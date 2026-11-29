const { ApiError } = require('../../shared/errors');

const AVATAR_SCOPE = 'profile-avatar';

const projection = `u.id, u.username, u.full_name AS "fullName", u.phone, u.email,
  u.version::text AS version,
  COALESCE((SELECT array_agg(r.code ORDER BY r.code)
    FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
    WHERE ur.user_id = u.id), ARRAY[]::varchar[]) AS roles,
  f.id AS avatar_file_id, f.mime_type AS avatar_mime_type,
  f.updated_at AS avatar_updated_at`;

function conflict() {
  return new ApiError(412, 'VERSION_CONFLICT', 'Ho so da thay doi, vui long tai lai.');
}

/**
 * Database boundary for an authenticated user's own profile.  Avatar files are
 * deliberately represented by a private stored_files row, but every lookup
 * additionally verifies its owner and fixed access scope.
 */
function createProfileStore(db) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('Profile database dependency is required');
  }

  async function read(client, userId) {
    const { rows } = await client.query(`SELECT ${projection}
      FROM public.users u
      LEFT JOIN public.stored_files f
        ON f.id = u.avatar_file_id
       AND f.uploaded_by = u.id
       AND f.access_scope = $2
      WHERE u.id = $1`, [userId, AVATAR_SCOPE]);
    return rows[0] || null;
  }

  async function lockUser(client, userId, expectedVersion) {
    const { rows } = await client.query(`SELECT id, version::text AS version, avatar_file_id
      FROM public.users WHERE id = $1 FOR UPDATE`, [userId]);
    const user = rows[0] || null;
    if (!user) return null;
    if (user.version !== expectedVersion) throw conflict();
    return user;
  }

  async function fileForAvatar(client, fileId, userId) {
    if (!fileId) return null;
    const { rows } = await client.query(`SELECT id, bucket, object_key, original_name, mime_type, size_bytes, uploaded_by, access_scope
      FROM public.stored_files
      WHERE id = $1 AND uploaded_by = $2 AND access_scope = $3`, [fileId, userId, AVATAR_SCOPE]);
    return rows[0] || null;
  }

  return {
    getProfile: userId => read(db, userId),

    async updateContact(userId, data, expectedVersion) {
      return db.transaction(async client => {
        const user = await lockUser(client, userId, expectedVersion);
        if (!user) return null;
        const mapping = { phone: 'phone', email: 'email' };
        const entries = Object.entries(data).filter(([key]) => Object.hasOwn(mapping, key));
        const sets = entries.map(([key], index) => `${mapping[key]} = $${index + 2}`);
        await client.query(`UPDATE public.users SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, [userId, ...entries.map(([, value]) => value)]);
        return read(client, userId);
      });
    },

    async replaceAvatar(userId, expectedVersion, file) {
      return db.transaction(async client => {
        const user = await lockUser(client, userId, expectedVersion);
        if (!user) return null;
        const oldAvatar = await fileForAvatar(client, user.avatar_file_id, userId);
        const inserted = await client.query(`INSERT INTO public.stored_files
          (bucket, object_key, original_name, mime_type, size_bytes, uploaded_by, access_scope)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
          RETURNING id`, [file.bucket, file.objectKey, file.originalName, file.mimeType, file.sizeBytes, userId, AVATAR_SCOPE]);
        await client.query('UPDATE public.users SET avatar_file_id = $2, updated_at = now() WHERE id = $1', [userId, inserted.rows[0].id]);
        if (oldAvatar) {
          await client.query(`INSERT INTO public.profile_avatar_cleanup (file_id)
            VALUES ($1) ON CONFLICT (file_id) DO NOTHING`, [oldAvatar.id]);
        }
        return { profile: await read(client, userId), oldAvatar };
      });
    },

    async removeAvatar(userId, expectedVersion) {
      return db.transaction(async client => {
        const user = await lockUser(client, userId, expectedVersion);
        if (!user) return null;
        const oldAvatar = await fileForAvatar(client, user.avatar_file_id, userId);
        if (user.avatar_file_id) {
          await client.query('UPDATE public.users SET avatar_file_id = NULL, updated_at = now() WHERE id = $1', [userId]);
          if (oldAvatar) await client.query('INSERT INTO public.profile_avatar_cleanup (file_id) VALUES ($1) ON CONFLICT (file_id) DO NOTHING', [oldAvatar.id]);
        }
        return { profile: await read(client, userId), oldAvatar };
      });
    },

    async getAvatar(userId) {
      const { rows } = await db.query(`SELECT f.id, f.bucket, f.object_key, f.original_name, f.mime_type, f.size_bytes
        FROM public.users u
        JOIN public.stored_files f
          ON f.id = u.avatar_file_id
         AND f.uploaded_by = u.id
         AND f.access_scope = $2
        WHERE u.id = $1`, [userId, AVATAR_SCOPE]);
      return rows[0] || null;
    },

    async getCleanupCandidate(fileId) {
      const { rows } = await db.query(`SELECT f.id, f.bucket, f.object_key
        FROM public.profile_avatar_cleanup q
        JOIN public.stored_files f ON f.id = q.file_id
        WHERE q.file_id = $1
          AND f.access_scope = $2
          AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.avatar_file_id = f.id)`, [fileId, AVATAR_SCOPE]);
      return rows[0] || null;
    },

    async listCleanupCandidates(limit) {
      const { rows } = await db.query(`SELECT f.id, f.bucket, f.object_key
        FROM public.profile_avatar_cleanup q
        JOIN public.stored_files f ON f.id = q.file_id
        WHERE f.access_scope = $1
          AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.avatar_file_id = f.id)
        ORDER BY q.created_at ASC
        LIMIT $2`, [AVATAR_SCOPE, limit]);
      return rows;
    },

    async finalizeAvatarCleanup(fileId) {
      return db.transaction(async client => {
        const deleted = await client.query(`DELETE FROM public.stored_files f
          WHERE f.id = $1
            AND f.access_scope = $2
            AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.avatar_file_id = f.id)
          RETURNING id`, [fileId, AVATAR_SCOPE]);
        return deleted.rowCount === 1;
      });
    },

    async markAvatarCleanupFailure(fileId) {
      await db.query(`UPDATE public.profile_avatar_cleanup
        SET attempts = attempts + 1, last_attempt_at = now()
        WHERE file_id = $1`, [fileId]);
    },
  };
}

module.exports = { AVATAR_SCOPE, createProfileStore };
