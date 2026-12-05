'use strict';

const { ApiError } = require('../../shared/errors');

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

function createCatalogStore(db, audit = null) {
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
        if (opts.query.catalogStatus !== undefined) {
          baseClauses.push(`t.catalog_status = ${addBase(opts.query.catalogStatus)}`);
        }
        if (opts.excludeProcurementOnly) {
          baseClauses.push(`t.catalog_status <> 'procurement_only'`);
          baseClauses.push(`(vm.id IS NULL OR vm.catalog_status <> 'procurement_only')`);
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
            `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code, vm.catalog_status AS model_catalog_status ${baseFrom}${baseWhere} ORDER BY t.${opts.sortColumn} ${opts.direction}, t.id ASC LIMIT 500`,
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
          `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code, vm.catalog_status AS model_catalog_status ${baseFrom}${where} ORDER BY ${orderBySql} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, opts.pageSize, (opts.page - 1) * opts.pageSize]
        );
        return { rows: rows.rows, total };
      }

      if (def.table === 'variant_colors') {
        const clauses = [];
        const values = [];
        const add = value => { values.push(value); return `$${values.length}`; };
        if (opts.query.isActive !== undefined) clauses.push(`t.is_active = ${add(opts.query.isActive === 'true')}`);
        if (opts.query.catalogStatus !== undefined) clauses.push(`t.catalog_status = ${add(opts.query.catalogStatus)}`);
        if (opts.excludeProcurementOnly) {
          clauses.push(`t.catalog_status <> 'procurement_only'`);
          clauses.push(`(vv.id IS NULL OR vv.catalog_status <> 'procurement_only')`);
          clauses.push(`(vm.id IS NULL OR vm.catalog_status <> 'procurement_only')`);
        }
        for (const key of def.filter || []) if (opts.query[key] !== undefined) clauses.push(`t.${def.fields[key][0]} = ${add(opts.query[key])}`);
        const fromSql = `FROM public.variant_colors t
          LEFT JOIN public.vehicle_variants vv ON vv.id = t.variant_id
          LEFT JOIN public.vehicle_models vm ON vm.id = vv.model_id
          LEFT JOIN public.colors c ON c.id = t.color_id`;
        const where = clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '';
        const count = await db.query(`SELECT count(*)::int AS total ${fromSql}${where}`, values);
        const rows = await db.query(
          `SELECT t.*,
                  vv.model_id AS model_id, vv.model_code AS variant_code, vv.name AS variant_name, vv.catalog_status AS variant_catalog_status,
                  vm.name AS model_name, vm.code AS model_family_code, vm.catalog_status AS model_catalog_status,
                  c.code AS color_code, c.name AS color_name, c.is_active AS color_is_active
           ${fromSql}${where}
           ORDER BY t.${opts.sortColumn} ${opts.direction}, t.id ASC
           LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
          [...values, opts.pageSize, (opts.page - 1) * opts.pageSize]
        );
        return { rows: rows.rows, total: count.rows[0].total };
      }

      const clauses = [], values = [];
      const add = value => { values.push(value); return `$${values.length}`; };
      if (opts.query.isActive !== undefined) clauses.push(`is_active = ${add(opts.query.isActive === 'true')}`);
      if (def.hasCatalogStatus && opts.query.catalogStatus !== undefined) clauses.push(`catalog_status = ${add(opts.query.catalogStatus)}`);
      if (def.hasCatalogStatus && opts.excludeProcurementOnly) clauses.push(`catalog_status <> 'procurement_only'`);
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
          `SELECT t.*, vm.name AS model_name, vm.code AS model_family_code, vm.catalog_status AS model_catalog_status
           FROM public.vehicle_variants t
           LEFT JOIN public.vehicle_models vm ON vm.id = t.model_id
           WHERE t.id = $1`,
          [id]
        )).rows[0];
      }
      if (def.table === 'variant_colors') {
        return (await db.query(
          `SELECT t.*,
                  vv.model_id AS model_id, vv.model_code AS variant_code, vv.name AS variant_name, vv.catalog_status AS variant_catalog_status,
                  vm.name AS model_name, vm.code AS model_family_code, vm.catalog_status AS model_catalog_status,
                  c.code AS color_code, c.name AS color_name, c.is_active AS color_is_active
           FROM public.variant_colors t
           LEFT JOIN public.vehicle_variants vv ON vv.id = t.variant_id
           LEFT JOIN public.vehicle_models vm ON vm.id = vv.model_id
           LEFT JOIN public.colors c ON c.id = t.color_id
           WHERE t.id = $1`,
          [id]
        )).rows[0];
      }
      return (await db.query(`SELECT * FROM public.${def.table} WHERE id = $1`, [id])).rows[0];
    },
    async create(def, body) {
      const keys = Object.keys(body);
      const cols = keys.map(k => def.fields[k][0]);
      return (await db.query(`INSERT INTO public.${def.table} (${cols.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, keys.map(k => body[k]))).rows[0];
    },
    async update(def, id, version, body) {
      const keys = Object.keys(body);
      const sets = keys.map((k, i) => `${def.fields[k][0]} = $${i + 3}`);
      return (await db.query(`UPDATE public.${def.table} SET ${sets.join(', ')} WHERE id = $1 AND version = $2 RETURNING *`, [id, version, ...keys.map(k => body[k])])).rows[0];
    },
    async createProcurementConfig(actorId, input) {
      return db.transaction(async client => {
        await client.query("SELECT pg_advisory_xact_lock(hashtextextended('pmf-dealer-catalog-import', 0))");

        let model = (await client.query('SELECT * FROM public.vehicle_models WHERE upper(code) = upper($1) FOR UPDATE', [input.modelCode])).rows[0];
        if (!model) {
          model = (await client.query(
            `INSERT INTO public.vehicle_models (code, name, is_active, catalog_status) VALUES ($1, $2, false, 'procurement_only') RETURNING *`,
            [input.modelCode, input.modelName]
          )).rows[0];
        } else if ((model.catalog_status || (model.is_active ? 'active' : 'discontinued')) === 'discontinued') {
          throw new ApiError(409, 'CATALOG_DISCONTINUED', 'Dòng xe đã ngừng kinh doanh, không thể lập cấu hình đặt xe mới.');
        }

        let variant = (await client.query('SELECT * FROM public.vehicle_variants WHERE upper(model_code) = upper($1) FOR UPDATE', [input.variantCode])).rows[0];
        if (!variant) {
          variant = (await client.query(
            `INSERT INTO public.vehicle_variants (model_id, model_code, name, description, ws_price, is_active, catalog_status)
             VALUES ($1, $2, $3, $4, $5, false, 'procurement_only') RETURNING *`,
            [model.id, input.variantCode, input.variantName, input.variantName, input.wsPrice ?? null]
          )).rows[0];
        } else {
          if (variant.model_id !== model.id) {
            throw new ApiError(409, 'CONFLICT', 'Mã phiên bản đã thuộc dòng xe khác trong danh mục.');
          }
          if ((variant.catalog_status || (variant.is_active ? 'active' : 'discontinued')) === 'discontinued') {
            throw new ApiError(409, 'CATALOG_DISCONTINUED', 'Phiên bản xe đã ngừng kinh doanh, không thể lập cấu hình đặt xe mới.');
          }
        }

        let color = (await client.query('SELECT * FROM public.colors WHERE upper(code) = upper($1) FOR UPDATE', [input.colorCode])).rows[0];
        if (!color) {
          color = (await client.query(
            `INSERT INTO public.colors (code, name, is_active) VALUES ($1, $2, true) RETURNING *`,
            [input.colorCode, input.colorName]
          )).rows[0];
        } else if (!color.is_active) {
          throw new ApiError(409, 'CATALOG_DISCONTINUED', 'Màu xe đã ngừng hoạt động.');
        }

        let pair = (await client.query('SELECT * FROM public.variant_colors WHERE variant_id = $1 AND color_id = $2 FOR UPDATE', [variant.id, color.id])).rows[0];
        if (!pair) {
          pair = (await client.query(
            `INSERT INTO public.variant_colors (variant_id, color_id, ws_price, is_active, catalog_status)
             VALUES ($1, $2, $3, false, 'procurement_only') RETURNING *`,
            [variant.id, color.id, input.wsPrice ?? null]
          )).rows[0];
        } else {
          if ((pair.catalog_status || (pair.is_active ? 'active' : 'discontinued')) === 'discontinued') {
            throw new ApiError(409, 'CATALOG_DISCONTINUED', 'Cấu hình phiên bản và màu đã ngừng kinh doanh.');
          }
          if (input.wsPrice && pair.ws_price == null) {
            pair = (await client.query(
              'UPDATE public.variant_colors SET ws_price = $2 WHERE id = $1 RETURNING *',
              [pair.id, input.wsPrice]
            )).rows[0];
          }
        }

        const joinedPair = {
          ...pair,
          model_id: model.id,
          model_name: model.name,
          model_family_code: model.code,
          model_catalog_status: model.catalog_status,
          variant_code: variant.model_code,
          variant_name: variant.name,
          variant_catalog_status: variant.catalog_status,
          color_code: color.code,
          color_name: color.name,
          color_is_active: color.is_active,
        };

        if (typeof audit === 'function' && actorId) {
          await audit(client, {
            actorId,
            action: 'vehicle_catalog.procurement_config_created',
            entityType: 'variant_color',
            entityId: pair.id,
            afterData: {
              modelCode: model.code,
              variantCode: variant.model_code,
              colorCode: color.code,
              catalogStatus: pair.catalog_status,
            },
          });
        }

        return { model, variant, color, variantColor: joinedPair };
      });
    },
  };
}

module.exports = { createCatalogStore };
