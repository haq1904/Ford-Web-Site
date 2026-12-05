const { ApiError, invalid } = require('../../shared/errors');
const projection = `u.id, u.username, u.full_name AS "fullName", u.phone, u.email, u.is_active AS "isActive", u.created_at AS "createdAt", u.updated_at AS "updatedAt", u.last_login_at AS "lastLoginAt",
  COALESCE((SELECT array_agg(r.code ORDER BY r.code) FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id WHERE ur.user_id = u.id), ARRAY[]::varchar[]) AS roles`;
function createAccountStore(db) {
  async function read(client, userId) {
    const { rows } = await client.query(`SELECT ${projection}, u.version::text AS version FROM public.users u WHERE u.id = $1`, [userId]);
    if (!rows[0]) return null;
    const { version, ...user } = rows[0]; return { user, etag: `"${version}"` };
  }
  async function lock(client, userId, expected) {
    const { rows } = await client.query('SELECT version::text AS version FROM public.users WHERE id = $1 FOR UPDATE', [userId]);
    if (!rows.length) return false;
    if (rows[0].version !== expected) throw new ApiError(412, 'VERSION_CONFLICT', 'Tai khoan da thay doi, vui long tai lai.');
    return true;
  }
  async function setRoles(client, userId, roles, actor) {
    if (roles.length) {
      const result = await client.query('SELECT id FROM public.roles WHERE id = ANY($1::uuid[]) FOR KEY SHARE', [roles]);
      if (result.rowCount !== roles.length) throw invalid('roleIds', 'Vai tro khong ton tai.');
    }
    await client.query('DELETE FROM public.user_roles WHERE user_id = $1 AND NOT (role_id = ANY($2::uuid[]))', [userId, roles]);
    await client.query(`INSERT INTO public.user_roles (user_id, role_id, assigned_by, assigned_at)
      SELECT $1, role_id, $3, now() FROM unnest($2::uuid[]) AS role_id
      ON CONFLICT (user_id, role_id) DO NOTHING`, [userId, roles, actor]);
  }
  return {
    async listUsers(p) {
      const params = [p.query || null, p.isActive ?? null, p.role || null];
      const where = `WHERE ($1::text IS NULL OR position(lower($1) in lower(u.username)) > 0 OR position(lower($1) in lower(u.full_name)) > 0 OR position(lower($1) in lower(COALESCE(u.email, ''))) > 0 OR position(lower($1) in lower(COALESCE(u.phone, ''))) > 0 OR position(lower($1) in lower(u.id::text)) > 0)
        AND ($2::boolean IS NULL OR u.is_active = $2)
        AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = $3))`;
      const sorting = { createdAt: 'u.created_at ASC', '-createdAt': 'u.created_at DESC', username: 'u.username ASC', '-username': 'u.username DESC', fullName: 'u.full_name ASC', '-fullName': 'u.full_name DESC' };
      const order = sorting[p.sort];
      if (!order) throw new Error('Invalid sort');
      const count = await db.query(`SELECT count(*)::integer AS total FROM public.users u ${where}`, params);
      const result = await db.query(`SELECT ${projection} FROM public.users u ${where} ORDER BY ${order}, u.id LIMIT $4 OFFSET $5`, [...params, p.pageSize, p.offset]);
      return { rows: result.rows, total: count.rows[0].total };
    },
    getUser: userId => read(db, userId),
    async createUser(data, actor) {
      try { return await db.transaction(async client => {
        const { rows } = await client.query(`INSERT INTO public.users (username, password_hash, full_name, phone, email, is_active)
          VALUES ($1, $2, $3, $4, $5, true) RETURNING id`, [data.username, data.passwordHash, data.fullName, data.phone ?? null, data.email ?? null]);
        await setRoles(client, rows[0].id, data.roleIds, actor); return read(client, rows[0].id);
      }); } catch (e) {
        if (e.code === '23505' && e.constraint === 'users_username_key') throw new ApiError(409, 'CONFLICT', 'Ten dang nhap da ton tai.');
        throw e;
      }
    },
    updateUser(userId, data, actor, expected) {
      return db.transaction(async client => {
        if (!await lock(client, userId, expected)) return null;
        const mapping = { fullName: 'full_name', phone: 'phone', email: 'email', isActive: 'is_active' };
        const entries = Object.entries(data).filter(([key]) => Object.hasOwn(mapping, key));
        // Always touch the user row so role-only updates change the version.
        const sets = entries.map(([key], i) => `${mapping[key]} = $${i + 2}`);
        await client.query(`UPDATE public.users SET ${sets.length ? sets.join(', ') + ', ' : ''}updated_at = now() WHERE id = $1`, [userId, ...entries.map(([, value]) => value)]);
        if (data.roleIds) await setRoles(client, userId, data.roleIds, actor);
        if (data.isActive === false) await client.query('UPDATE public.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
        return read(client, userId);
      });
    },
    resetPassword(userId, hash, expected) {
      return db.transaction(async client => {
        if (!await lock(client, userId, expected)) return null;
        await client.query('UPDATE public.users SET password_hash = $2, must_change_password = true WHERE id = $1', [userId, hash]);
        await client.query('UPDATE public.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
        return true;
      });
    },
  };
}
module.exports = { createAccountStore };

