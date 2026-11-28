/** Read-only account administration catalog. Authorization is required at the router boundary. */
function createAccountCatalogStore(db) {
  async function list(table, limit, offset) {
    // table is selected exclusively by the two methods below, never by a caller.
    const result = await db.query(`SELECT id, code, name, description, created_at AS "createdAt", updated_at AS "updatedAt", count(*) OVER()::integer AS total
      FROM public.${table} ORDER BY code, id LIMIT $1 OFFSET $2`, [limit, offset]);
    // A window count is empty past the last page, so count separately in that case.
    const total = result.rows.length ? result.rows[0].total :
      Number((await db.query(`SELECT count(*)::integer AS total FROM public.${table}`)).rows[0].total);
    return { rows: result.rows.map(({ total: _total, ...row }) => row), total };
  }
  return {
    listRoles: (limit, offset) => list('roles', limit, offset),
    listPermissions: (limit, offset) => list('permissions', limit, offset),
  };
}
module.exports = { createAccountCatalogStore };
