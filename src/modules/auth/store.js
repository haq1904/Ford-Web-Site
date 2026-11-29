function createAuthStore(db) {
  return {
    async checkLimit(key, limit, windowSeconds) {
      const result = await db.query(
        `SELECT attempts,
          GREATEST(1, CEIL(EXTRACT(EPOCH FROM (window_started_at + ($2 * interval '1 second') - now()))))::integer AS retry_after
        FROM public.auth_login_limits
        WHERE key_hash = $1 AND window_started_at > now() - ($2 * interval '1 second')`,
        [key, windowSeconds]
      );
      const row = result.rows[0];
      return {
        allowed: !row || row.attempts < limit,
        retryAfter: row ? Math.max(1, row.retry_after) : 0,
      };
    },
    async clearLimit(key) {
      await db.query('DELETE FROM public.auth_login_limits WHERE key_hash = $1', [key]);
    },
    async consumeLimit(key, limit, windowSeconds) {
      const result = await db.query(`INSERT INTO public.auth_login_limits (key_hash, window_started_at, attempts)
        VALUES ($1, now(), 1)
        ON CONFLICT (key_hash) DO UPDATE SET
          attempts = CASE WHEN auth_login_limits.window_started_at <= now() - ($2 * interval '1 second') THEN 1 ELSE auth_login_limits.attempts + 1 END,
          window_started_at = CASE WHEN auth_login_limits.window_started_at <= now() - ($2 * interval '1 second') THEN now() ELSE auth_login_limits.window_started_at END
        RETURNING attempts, GREATEST(1, CEIL(EXTRACT(EPOCH FROM (window_started_at + ($2 * interval '1 second') - now()))))::integer AS retry_after`, [key, windowSeconds]);
      return { allowed: result.rows[0].attempts <= limit, retryAfter: result.rows[0].retry_after };
    },
    async findUser(username) {
      const result = await db.query('SELECT * FROM public.users WHERE username = $1', [username]);
      return result.rows[0] || null;
    },
    async createSession(userId, expectedHash, tokenHash, ttl) {
      return db.transaction(async client => {
        const { rows } = await client.query('SELECT id, is_active, password_hash FROM public.users WHERE id = $1 FOR UPDATE', [userId]);
        if (!rows[0] || !rows[0].is_active || rows[0].password_hash !== expectedHash) return false;
        await client.query("INSERT INTO public.auth_sessions (user_id, token_hash, expires_at) VALUES ($1, $2, now() + ($3 * interval '1 second'))", [userId, tokenHash, ttl]);
        await client.query('UPDATE public.users SET last_login_at = now() WHERE id = $1', [userId]);
        return true;
      });
    },
    async getSession(tokenHash) {
      const result = await db.query(`SELECT u.id, u.username, u.full_name, u.is_active, u.last_login_at,
        u.created_at, u.updated_at, u.must_change_password, s.expires_at
        FROM public.auth_sessions s JOIN public.users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active`, [tokenHash]);
      return result.rows[0] || null;
    },
    async getRolesAndPermissions(userId) {
      const result = await db.query(
        `SELECT
          COALESCE(ARRAY(
            SELECT DISTINCT r.code FROM public.roles r
            JOIN public.user_roles ur ON ur.role_id = r.id
            WHERE ur.user_id = $1 ORDER BY r.code
          ), ARRAY[]::text[]) AS roles,
          COALESCE(ARRAY(
            SELECT DISTINCT p.code FROM public.permissions p
            JOIN public.role_permissions rp ON rp.permission_id = p.id
            JOIN public.user_roles ur ON ur.role_id = rp.role_id
            WHERE ur.user_id = $1 ORDER BY p.code
          ), ARRAY[]::text[]) AS permissions`,
        [userId]
      );
      const row = result.rows[0];
      return { roles: row?.roles || [], permissions: row?.permissions || [] };
    },
    async revokeSession(tokenHash) { await db.query('UPDATE public.auth_sessions SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [tokenHash]); },
    async changePassword(userId, sessionHash, oldHash, newHash) {
      return db.transaction(async client => {
        const { rows } = await client.query('SELECT password_hash, is_active FROM public.users WHERE id = $1 FOR UPDATE', [userId]);
        if (!rows[0] || !rows[0].is_active || rows[0].password_hash !== oldHash) return false;
        const session = await client.query('SELECT id FROM public.auth_sessions WHERE user_id = $1 AND token_hash = $2 AND revoked_at IS NULL AND expires_at > now()', [userId, sessionHash]);
        if (!session.rowCount) return false;
        await client.query('UPDATE public.users SET password_hash = $1, must_change_password = false WHERE id = $2', [newHash, userId]);
        await client.query('UPDATE public.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId]);
        return true;
      });
    },
  };
}
module.exports = { createAuthStore };
