'use strict';

// All SQL identifiers originate in the module's static definitions, never request data.
const {
  VI_FROM,
  VI_TO,
  foldVietnamese,
  normalizeCompact,
  tokenizeQuery,
  expandToken,
  rankSmartVehicleMatches,
} = require('../../../public/js/smart-vehicle-search');

function escapeLikePattern(value) {
  return String(value ?? '').replace(/[\\%_]/g, '\\$&');
}

function createCatalogStore(db) {
  return {
    async list(def, opts) {
      if (def.table === 'vehicle_variants') {
        const baseClauses = [];
        const baseValues = [];
        const addBase = value => {
          baseValues.push(value);
          return `$${baseValues.length}`;
        };
        if (opts.query.isActive !== undefined) {
          const activeBool = opts.query.isActive === 'true';
          baseClauses.push(`t.is_active = ${addBase(activeBool)}`);
          if (activeBool) {
            baseClauses.push('(vm.id IS NULL OR vm.is_active = true)');
          }
        }
        for (const key of def.filter || []) {
          if (opts.query[key] !== undefined) {
            baseClauses.push(`t.${def.fields[key][0]} = ${addBase(opts.query[key])}`);
          }
        }

        const clauses = [...baseClauses];
        const values = [...baseValues];
        const add = value => {
          values.push(value);
          return `$${values.length}`;
        };

        const rawQ = opts.query.q !== undefined ? String(opts.query.q).trim() : '';
        const tokens = rawQ ? tokenizeQuery(rawQ) : [];
        let orderBySql = `t.${opts.sortColumn} ${opts.direction}, t.id ASC`;
        let rankSql;

        if (rawQ && tokens.length > 0) {
          const fromParam = add(VI_FROM);
          const toParam = add(VI_TO);
          const foldedWhole = foldVietnamese(rawQ).replace(/\s+/g, ' ').trim();
          const foldedDoc = `translate(lower(COALESCE(vm.code, '') || ' ' || COALESCE(vm.name, '') || ' ' || COALESCE(t.model_code, '') || ' ' || COALESCE(t.name, '')), ${fromParam}, ${toParam})`;
          const compactDoc = `regexp_replace(${foldedDoc}, '[^a-z0-9]+', '', 'g')`;

          for (const tok of tokens) {
            const expandedTerms = expandToken(tok);
            const termPreds = [];
            const seenPatterns = new Set();
            for (const term of expandedTerms) {
              const pFold = `%${escapeLikePattern(term)}%`;
              if (!seenPatterns.has(`f:${pFold}`)) {
                seenPatterns.add(`f:${pFold}`);
                termPreds.push(`${foldedDoc} LIKE ${add(pFold)} ESCAPE E'\\\\'`);
              }
              const compactTerm = normalizeCompact(term);
              if (compactTerm) {
                const pComp = `%${escapeLikePattern(compactTerm)}%`;
                if (!seenPatterns.has(`c:${pComp}`)) {
                  seenPatterns.add(`c:${pComp}`);
                  termPreds.push(`${compactDoc} LIKE ${add(pComp)} ESCAPE E'\\\\'`);
                }
              }
            }
            if (termPreds.length > 0) {
              clauses.push(`(${termPreds.join(' OR ')})`);
            }
          }

          // Only the data query needs ranking parameters; adding them before COUNT
          // leaves untyped placeholder gaps in the count query on PostgreSQL.
          rankSql = () => {
            const pWholeFolded = add(`%${escapeLikePattern(foldedWhole)}%`);
            const pWholePrefix = add(`${escapeLikePattern(foldedWhole)}%`);
            const pRawExact = add(rawQ);
            return `CASE
            WHEN lower(COALESCE(t.model_code, '')) = lower(${pRawExact})
              OR lower(COALESCE(vm.code, '')) = lower(${pRawExact}) THEN 0
            WHEN translate(lower(COALESCE(vm.name, '')), ${fromParam}, ${toParam}) LIKE ${pWholePrefix} ESCAPE E'\\\\'
              OR translate(lower(COALESCE(t.name, '')), ${fromParam}, ${toParam}) LIKE ${pWholePrefix} ESCAPE E'\\\\' THEN 1
            WHEN ${foldedDoc} LIKE ${pWholeFolded} ESCAPE E'\\\\' THEN 2
            ELSE 3
          END ASC, ${orderBySql}`;
          };
        }

        const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
        const baseFrom = 'FROM public.vehicle_variants t LEFT JOIN public.vehicle_models vm ON vm.id = t.model_id';
        const count = await db.query(`SELECT count(*)::int AS total ${baseFrom}${where}`, [...values]);
        const total = Number(count.rows[0]?.total ?? 0);

        if (total === 0 && rawQ && tokens.length > 0) {
          const baseWhere = baseClauses.length ? ` WHERE ${baseClauses.join(' AND ')}` : '';
          const fallbackRes = await db.query(
            `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code ${baseFrom}${baseWhere} ORDER BY t.${opts.sortColumn} ${opts.direction}, t.id ASC LIMIT 500`,
            baseValues
          );
          const ranked = rankSmartVehicleMatches(
            fallbackRes.rows || [],
            rawQ,
            r => ({
              primary: `${r.model_name || ''} ${r.name || ''}`.trim(),
              code: `${r.model_code || ''} ${r.model_family_code || ''}`.trim(),
            })
          );
          const offset = (opts.page - 1) * opts.pageSize;
          return {
            rows: ranked.items.slice(offset, offset + opts.pageSize),
            total: ranked.items.length,
          };
        }

        if (rankSql) orderBySql = rankSql();
        const rows = await db.query(
          `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code ${baseFrom}${where} ORDER BY ${orderBySql} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, opts.pageSize, (opts.page - 1) * opts.pageSize]
        );
        return { rows: rows.rows, total };
      }

      const clauses = [], values = [];
      const add = value => { values.push(value); return `$${values.length}`; };
      if (opts.query.isActive !== undefined) clauses.push(`is_active = ${add(opts.query.isActive === 'true')}`);
      for (const key of def.filter || []) if (opts.query[key] !== undefined) clauses.push(`${def.fields[key][0]} = ${add(opts.query[key])}`);
      if (opts.query.q !== undefined) { const p = add(`%${escapeLikePattern(opts.query.q)}%`); clauses.push(`(${def.search.map(column => `${column} ILIKE ${p} ESCAPE E'\\\\'`).join(' OR ')})`); }
      const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
      const count = await db.query(`SELECT count(*)::int AS total FROM public.${def.table}${where}`, values);
      const rows = await db.query(`SELECT * FROM public.${def.table}${where} ORDER BY ${opts.sortColumn} ${opts.direction}, id ASC LIMIT $${values.length + 1} OFFSET $${values.length + 2}`, [...values, opts.pageSize, (opts.page - 1) * opts.pageSize]);
      return { rows: rows.rows, total: count.rows[0].total };
    },
    async get(def, id) {
      if (def.table === 'vehicle_variants') {
        return (await db.query(
          `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code
           FROM public.vehicle_variants t
           LEFT JOIN public.vehicle_models vm ON vm.id = t.model_id
           WHERE t.id = $1`,
          [id]
        )).rows[0];
      }
      return (await db.query(`SELECT * FROM public.${def.table} WHERE id = $1`, [id])).rows[0];
    },
    async create(def, body) { const keys = Object.keys(body); const cols = keys.map(k => def.fields[k][0]); return (await db.query(`INSERT INTO public.${def.table} (${cols.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map(k => body[k]))).rows[0]; },
    async update(def, id, version, body) { const keys = Object.keys(body); const sets = keys.map((k, i) => `${def.fields[k][0]} = $${i + 3}`); return (await db.query(`UPDATE public.${def.table} SET ${sets.join(', ')} WHERE id = $1 AND version = $2 RETURNING *`, [id, version, ...keys.map(k => body[k])])).rows[0]; },
  };
}
module.exports = { createCatalogStore };
