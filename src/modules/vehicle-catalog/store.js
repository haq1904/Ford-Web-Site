// All SQL identifiers originate in the module's static definitions, never request data.
function createCatalogStore(db) {
  return {
    async list(def, opts) {
      const clauses = [], values = [];
      const add = value => { values.push(value); return `$${values.length}`; };
      if (opts.query.isActive !== undefined) clauses.push(`is_active = ${add(opts.query.isActive === 'true')}`);
      for (const key of def.filter || []) if (opts.query[key] !== undefined) clauses.push(`${def.fields[key][0]} = ${add(opts.query[key])}`);
      if (opts.query.q !== undefined) { const p = add(`%${opts.query.q.replace(/[\\%_]/g, '\\$&')}%`); clauses.push(`(${def.search.map(column => `${column} ILIKE ${p} ESCAPE E'\\\\'`).join(' OR ')})`); }
      const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
      const count = await db.query(`SELECT count(*)::int AS total FROM public.${def.table}${where}`, values);
      const rows = await db.query(`SELECT * FROM public.${def.table}${where} ORDER BY ${opts.sortColumn} ${opts.direction}, id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, opts.pageSize, (opts.page - 1) * opts.pageSize]);
      return { rows: rows.rows, total: count.rows[0].total };
    },
    async get(def, id) { return (await db.query(`SELECT * FROM public.${def.table} WHERE id = $1`, [id])).rows[0]; },
    async create(def, body) { const keys = Object.keys(body); const cols = keys.map(k => def.fields[k][0]); return (await db.query(`INSERT INTO public.${def.table} (${cols.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map(k => body[k]))).rows[0]; },
    async update(def, id, version, body) { const keys = Object.keys(body); const sets = keys.map((k, i) => `${def.fields[k][0]} = $${i + 3}`); return (await db.query(`UPDATE public.${def.table} SET ${sets.join(', ')} WHERE id = $1 AND version = $2 RETURNING *`, [id, version, ...keys.map(k => body[k])])).rows[0]; },
  };
}
module.exports = { createCatalogStore };
