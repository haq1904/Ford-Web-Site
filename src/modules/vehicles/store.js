const { randomUUID } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');
const { STOCK_SOURCE, NON_SELLABLE_AVAILABILITY_STATUSES, NON_HELD_AVAILABILITY_STATUSES, saleAvailableSql } = require('./stock-rules');
const { escapeLike, foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');

const columns = {
  vehicles: { variantId:'variant_id', colorId:'color_id', internalCode:'internal_code', vin:'vin', engineNumber:'engine_number', modelYear:'model_year', sourceStatus:'source_status', availabilityStatus:'availability_status', estimatedArrivalDate:'estimated_arrival_date', actualArrivalDate:'actual_arrival_date', location:'location', note:'note' },
  batches: { variantId:'variant_id', colorId:'color_id', quantityRemaining:'quantity_remaining', sourceStatus:'source_status', estimatedArrivalDate:'estimated_arrival_date', note:'note' },
};
const table = resource => resource === 'vehicles' ? 'vehicles' : resource === 'batches' ? 'vehicle_batches' : (() => { throw new TypeError('Unknown resource'); })();

function translateConstraintError(error) {
  if (error?.code === '23505' && error?.constraint === 'vehicles_vin_key') throw new ApiError(409, 'DUPLICATE_VIN', 'Số VIN đã tồn tại trong hệ thống.');
  if (error?.code === '23505' && error?.constraint === 'vehicles_internal_code_unique') throw new ApiError(409, 'DUPLICATE_INTERNAL_CODE', 'Mã nội bộ xe đã tồn tại trong hệ thống.');
  throw error;
}

function createVehicleStore(db, audit) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function' || typeof audit !== 'function') {
    throw new TypeError('Database and transaction-aware audit are required');
  }

  async function activePair(client, variant, color) {
    const result = await client.query(
      `SELECT 1 FROM public.variant_colors vc
       JOIN public.vehicle_variants v ON v.id=vc.variant_id
       JOIN public.vehicle_models m ON m.id=v.model_id
       JOIN public.colors c ON c.id=vc.color_id
       WHERE vc.variant_id=$1 AND vc.color_id=$2
         AND vc.catalog_status = 'active'
         AND v.catalog_status = 'active'
         AND m.catalog_status = 'active'
         AND c.is_active
       FOR SHARE OF vc,v,m,c`,
      [variant, color]
    );
    if (!result.rowCount) throw invalid('variantId', 'Cấu hình xe và màu sắc hiện không còn hoạt động.');
  }

  async function createWithClient(client, resource, input, actor) {
    await activePair(client, input.variantId, input.colorId);
    const map = columns[resource];
    const normalizedInput = resource === 'vehicles' && (!input.internalCode || !String(input.internalCode).trim())
      ? { ...input, internalCode: `PMF-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}` }
      : input;
    const keys = Object.keys(normalizedInput);
    const result = await client.query(
      `INSERT INTO public.${table(resource)} (${keys.map(k => map[k]).join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING *`,
      keys.map(k => normalizedInput[k])
    );
    const row = result.rows[0];
    if (resource === 'vehicles') {
      await client.query(
        'INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES ($1,NULL,$2,$3,NULL,now())',
        [row.id, row.availability_status, actor.id]
      );
    }
    await audit(client, { actorId: actor.id, action: `${resource}.create`, entityId: row.id });
    return row;
  }

  return {
    translateConstraintError,
    createWithClient,
    async get(resource, id) {
      return (await db.query(`SELECT * FROM public.${table(resource)} WHERE id=$1`, [id])).rows[0] || null;
    },
    async salesVehicles(params) {
      const values = [STOCK_SOURCE.AVAILABLE];
      const claim = `(v.availability_status IN ('held','allocated') OR EXISTS (SELECT 1 FROM public.vehicle_holds h WHERE h.vehicle_id=v.id AND h.ended_at IS NULL) OR EXISTS (SELECT 1 FROM public.vehicle_allocations a WHERE a.vehicle_id=v.id AND a.released_at IS NULL) OR EXISTS (SELECT 1 FROM public.vehicle_proposals p WHERE p.vehicle_id=v.id AND p.status IN ('pending','exception_pending')))`;
      const where = [
        `((v.source_status=$1 AND v.availability_status='available') OR ${claim})`,
        `v.availability_status NOT IN ('sold','delivered','locked','unavailable')`,
        `v.vin IS NOT NULL AND btrim(v.vin) <> ''`,
        `EXISTS (SELECT 1 FROM public.variant_colors vc JOIN public.vehicle_variants vv ON vv.id=vc.variant_id JOIN public.vehicle_models vm ON vm.id=vv.model_id JOIN public.colors c ON c.id=vc.color_id WHERE vc.variant_id=v.variant_id AND vc.color_id=v.color_id AND vc.catalog_status IN ('active','discontinued') AND vv.catalog_status IN ('active','discontinued') AND vm.catalog_status IN ('active','discontinued') AND c.is_active)`,
      ];
      for (const [key, col] of [['variantId', 'v.variant_id'], ['colorId', 'v.color_id']]) {
        if (params[key] !== undefined) {
          values.push(params[key]);
          where.push(`${col}=$${values.length}`);
        }
      }
      for (const [key, col] of [['internalCode', 'v.internal_code'], ['vin', 'v.vin']]) {
        if (params[key] !== undefined) {
          values.push(params[key]);
          where.push(`${col}=$${values.length}`);
        }
      }
      if (params.modelId !== undefined) {
        values.push(params.modelId);
        where.push(`EXISTS (SELECT 1 FROM public.vehicle_variants vm_filter WHERE vm_filter.id=v.variant_id AND vm_filter.model_id=$${values.length})`);
      }
      const filter = where.join(' AND ');
      const count = await db.query(`SELECT count(*)::integer AS total FROM public.vehicles v WHERE ${filter}`, values);
      const data = await db.query(
        `SELECT v.id,v.variant_id,v.color_id,v.internal_code,v.vin,v.engine_number,v.model_year,v.source_status,v.availability_status,${claim} AS has_active_claim
         FROM public.vehicles v WHERE ${filter}
         ORDER BY v.created_at ${params.sort.startsWith('-') ? 'DESC' : 'ASC'},v.id
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, params.pageSize, params.offset]
      );
      return { rows: data.rows, total: count.rows[0].total };
    },
    async list(resource, params, scope = { kind: 'all' }) {
      const t = table(resource);
      const values = [];
      const where = [];
      const mapping = { variantId:'variant_id', colorId:'color_id', availabilityStatus:'availability_status', sourceStatus:'source_status' };
      for (const [key, column] of Object.entries(mapping)) {
        if (params[key] !== undefined) {
          values.push(params[key]);
          where.push(`v.${column}=$${values.length}`);
        }
      }
      for (const [key, column] of [['internalCode', 'internal_code'], ['vin', 'vin']]) {
        if (params[key] !== undefined) {
          values.push(params[key]);
          where.push(`v.${column}=$${values.length}`);
        }
      }
      if (resource === 'vehicles' && typeof params.q === 'string' && params.q.trim()) {
        const q = params.q.trim();
        const escapedPat = `%${escapeLike(q)}%`;
        values.push(escapedPat);
        const rawIdx = values.length;
        const foldedQ = foldSearchText(q);
        const foldedPat = `%${escapeLike(foldedQ)}%`;
        let foldedIdx = rawIdx;
        if (foldedPat !== escapedPat) {
          values.push(foldedPat);
          foldedIdx = values.length;
        }
        where.push(`(
          v.vin ILIKE $${rawIdx} ESCAPE '\\'
          OR v.internal_code ILIKE $${rawIdx} ESCAPE '\\'
          OR v.engine_number ILIKE $${rawIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('v.location')} LIKE $${foldedIdx} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM public.vehicle_variants _vv
            JOIN public.vehicle_models _vm ON _vm.id = _vv.model_id
            WHERE _vv.id = v.variant_id AND (
              ${foldVietnameseSql('_vm.name')} LIKE $${foldedIdx} ESCAPE '\\'
              OR _vm.code ILIKE $${rawIdx} ESCAPE '\\'
              OR ${foldVietnameseSql('_vv.name')} LIKE $${foldedIdx} ESCAPE '\\'
              OR _vv.model_code ILIKE $${rawIdx} ESCAPE '\\'
            )
          )
          OR EXISTS (
            SELECT 1 FROM public.colors _c
            WHERE _c.id = v.color_id AND (
              ${foldVietnameseSql('_c.name')} LIKE $${foldedIdx} ESCAPE '\\'
              OR _c.code ILIKE $${rawIdx} ESCAPE '\\'
            )
          )
        )`);
      }
      if (resource === 'vehicles' && params.modelId !== undefined) {
        values.push(params.modelId);
        where.push(`EXISTS (SELECT 1 FROM public.vehicle_variants model_variant WHERE model_variant.id = v.variant_id AND model_variant.model_id = $${values.length})`);
      }
      for (const [key, op] of [['from', '>='], ['to', '<=']]) {
        if (params[key] !== undefined) {
          values.push(params[key]);
          where.push(`v.created_at ${op} $${values.length}::date${key === 'to' ? " + interval '1 day' - interval '1 microsecond'" : ''}`);
        }
      }
      const scopeKind = typeof scope === 'string' ? scope : scope?.kind;
      if (scopeKind === 'saleAvailable' && resource === 'vehicles') {
        values.push(STOCK_SOURCE.AVAILABLE);
        where.push(saleAvailableSql('v', `$${values.length}`));
      } else if (scopeKind === 'saleAvailableOrAssignedRegistration' && resource === 'vehicles' && scope?.userId) {
        values.push(STOCK_SOURCE.AVAILABLE);
        const available = saleAvailableSql('v', `$${values.length}`);
        where.push(`(${available} OR EXISTS (SELECT 1 FROM public.vehicle_allocations va JOIN public.registration_cases rc ON rc.order_id = va.order_id WHERE va.vehicle_id = v.id AND va.released_at IS NULL))`);
      } else if (scopeKind === 'assignedRegistration') {
        if (resource !== 'vehicles' || typeof scope?.userId !== 'string' || !scope.userId) {
          throw new TypeError('assignedRegistration scope requires vehicles resource and userId');
        }
        where.push(`EXISTS (SELECT 1 FROM public.vehicle_allocations va JOIN public.registration_cases rc ON rc.order_id = va.order_id WHERE va.vehicle_id = v.id AND va.released_at IS NULL)`);
      } else if (scopeKind !== 'all') {
        throw new TypeError('Invalid vehicle list scope');
      }
      const filter = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const count = await db.query(`SELECT count(*)::integer AS total FROM public.${t} v ${filter}`, values);
      const selectColumns = resource === 'vehicles'
        ? `v.*,
          (
            EXISTS (SELECT 1 FROM public.vehicle_holds h WHERE h.vehicle_id = v.id AND h.ended_at IS NULL AND h.expires_at > now())
            OR EXISTS (SELECT 1 FROM public.vehicle_proposals p WHERE p.vehicle_id = v.id AND p.status IN ('pending', 'exception_pending'))
            OR EXISTS (SELECT 1 FROM public.vehicle_allocations a WHERE a.vehicle_id = v.id AND a.released_at IS NULL)
          ) AS has_active_claim`
        : 'v.*';
      const data = await db.query(
        `SELECT ${selectColumns} FROM public.${t} v ${filter}
         ORDER BY v.created_at ${params.sort.startsWith('-') ? 'DESC' : 'ASC'}, v.id
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, params.pageSize, params.offset]
      );
      return { rows: data.rows, total: count.rows[0].total };
    },
    async create(resource, input, actor, afterCreate) {
      try {
        return await db.transaction(async client => {
          const row = await createWithClient(client, resource, input, actor);
          if (typeof afterCreate === 'function') {
            await afterCreate(client, row);
          }
          return row;
        });
      } catch (e) {
        translateConstraintError(e);
      }
    },
    async update(resource, id, version, input, actor, authorize, reason = null, afterUpdate = null) {
      try {
        return await db.transaction(async client => {
          const rows = await client.query(`SELECT * FROM public.${table(resource)} WHERE id=$1 FOR UPDATE`, [id]);
          const row = rows.rows[0];
          if (!row) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi xe.');
          await authorize(row);
          if (String(row.version) !== version) throw new ApiError(412, 'VERSION_CONFLICT', 'Dữ liệu đã được cập nhật bởi người khác.');
          if (resource === 'vehicles' && ['vin', 'internalCode', 'variantId', 'colorId', 'sourceStatus', 'availabilityStatus'].some(k => Object.hasOwn(input, k))) {
            const allocated = await client.query('SELECT 1 FROM public.vehicle_allocations WHERE vehicle_id=$1 AND released_at IS NULL LIMIT 1', [id]);
            if (allocated.rowCount) throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Xe đã phân bổ, cần xử lý theo quy trình duyệt.');
            const claimed = await client.query(
              `SELECT 1 FROM public.vehicle_holds WHERE vehicle_id=$1 AND ended_at IS NULL
               UNION ALL SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id=$1 AND status IN ('pending','exception_pending') LIMIT 1`,
              [id]
            );
            if (claimed.rowCount) throw new ApiError(409, 'VEHICLE_CLAIMED', 'Xe đang được giữ tạm hoặc đang có đề xuất phân bổ.');
          }
          if (Object.hasOwn(input, 'variantId') || Object.hasOwn(input, 'colorId')) {
            await activePair(client, input.variantId || row.variant_id, input.colorId || row.color_id);
          }
          const keys = Object.keys(input);
          const map = columns[resource];
          const updated = (await client.query(
            `UPDATE public.${table(resource)} SET ${keys.map((k, i) => `${map[k]}=$${i + 2}`).join(', ')} WHERE id=$1 RETURNING *`,
            [id, ...keys.map(k => input[k])]
          )).rows[0];
          if (resource === 'vehicles' && Object.hasOwn(input, 'availabilityStatus') && input.availabilityStatus !== row.availability_status) {
            await client.query(
              'INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES ($1,$2,$3,$4,$5,now())',
              [id, row.availability_status, updated.availability_status, actor.id, reason]
            );
          }
          await audit(client, { actorId: actor.id, action: `${resource}.update`, entityId: id });
          if (typeof afterUpdate === 'function') {
            await afterUpdate(client, updated);
          }
          return updated;
        });
      } catch (e) {
        translateConstraintError(e);
      }
    },
    async history(id, params) {
      const total = await db.query('SELECT count(*)::integer AS total FROM public.vehicle_status_history WHERE vehicle_id=$1', [id]);
      const rows = await db.query(
        `SELECT * FROM public.vehicle_status_history WHERE vehicle_id=$1
         ORDER BY created_at ${params.sort.startsWith('-') ? 'DESC' : 'ASC'},id LIMIT $2 OFFSET $3`,
        [id, params.pageSize, params.offset]
      );
      return { rows: rows.rows, total: total.rows[0].total };
    },
    async stock(params) {
      const args = [];
      const where = [
        "vc.catalog_status IN ('active', 'discontinued')",
        "v.catalog_status IN ('active', 'discontinued')",
        "m.catalog_status IN ('active', 'discontinued')",
        'c.is_active',
      ];
      for (const [key, col] of [['modelId', 'm.id'], ['variantId', 'v.id'], ['colorId', 'c.id']]) {
        if (params[key]) {
          args.push(params[key]);
          where.push(`${col}=$${args.length}`);
        }
      }
      const sourceAvailableIndex = args.push(STOCK_SOURCE.AVAILABLE);
      const sourceIncomingIndex = args.push(STOCK_SOURCE.INCOMING);
      const excludedStatusIndex = args.push(NON_SELLABLE_AVAILABILITY_STATUSES);
      const nonHeldStatusIndex = args.push(NON_HELD_AVAILABILITY_STATUSES);
      return (await db.query(`
        SELECT
          m.id AS model_id,
          v.id AS variant_id,
          c.id AS color_id,
          m.name AS model_name,
          v.name AS variant_name,
          c.name AS color_name,
          count(DISTINCT vehicle.id) FILTER (
            WHERE vehicle.source_status=$${sourceAvailableIndex}
                AND vehicle.availability_status = 'available'
                AND vehicle.vin IS NOT NULL AND btrim(vehicle.vin) <> ''
              AND allocation.vehicle_id IS NULL
              AND hold.vehicle_id IS NULL AND proposal.vehicle_id IS NULL
              AND vehicle.availability_status <> ALL($${excludedStatusIndex}::text[])
          )::integer AS available_count,
          count(DISTINCT vehicle.id) FILTER (
            WHERE vehicle.source_status=$${sourceIncomingIndex}
                AND vehicle.availability_status = 'incoming'
                AND vehicle.vin IS NOT NULL AND btrim(vehicle.vin) <> ''
              AND allocation.vehicle_id IS NULL
              AND hold.vehicle_id IS NULL AND proposal.vehicle_id IS NULL
              AND vehicle.availability_status <> ALL($${excludedStatusIndex}::text[])
          )::integer AS incoming_count,
          count(DISTINCT vehicle.id) FILTER (
            WHERE (allocation.vehicle_id IS NOT NULL OR hold.vehicle_id IS NOT NULL OR proposal.vehicle_id IS NOT NULL)
              AND vehicle.availability_status <> ALL($${nonHeldStatusIndex}::text[])
          )::integer AS held,
          count(DISTINCT vehicle.id) FILTER (
            WHERE allocation.vehicle_id IS NULL
              AND hold.vehicle_id IS NULL AND proposal.vehicle_id IS NULL
              AND vehicle.availability_status <> ALL($${excludedStatusIndex}::text[])
                AND (vehicle.vin IS NULL OR btrim(vehicle.vin) = ''
                  OR NOT ((vehicle.source_status IS NOT DISTINCT FROM $${sourceAvailableIndex} AND vehicle.availability_status = 'available')
                    OR (vehicle.source_status IS NOT DISTINCT FROM $${sourceIncomingIndex} AND vehicle.availability_status = 'incoming')))
          )::integer AS unknown
        FROM public.variant_colors vc
        JOIN public.vehicle_variants v ON v.id=vc.variant_id
        JOIN public.vehicle_models m ON m.id=v.model_id
        JOIN public.colors c ON c.id=vc.color_id
        LEFT JOIN public.vehicles vehicle ON vehicle.variant_id=v.id AND vehicle.color_id=c.id
        LEFT JOIN public.vehicle_allocations allocation
          ON allocation.vehicle_id=vehicle.id AND allocation.released_at IS NULL
        LEFT JOIN public.vehicle_holds hold
          ON hold.vehicle_id=vehicle.id AND hold.ended_at IS NULL
        LEFT JOIN public.vehicle_proposals proposal
          ON proposal.vehicle_id=vehicle.id AND proposal.status IN ('pending','exception_pending')
        WHERE ${where.join(' AND ')}
        GROUP BY m.id,v.id,c.id
        HAVING (
          bool_and(vc.catalog_status = 'active' AND v.catalog_status = 'active' AND m.catalog_status = 'active')
          OR count(DISTINCT vehicle.id) FILTER (
            WHERE vehicle.id IS NOT NULL AND vehicle.availability_status <> ALL($${excludedStatusIndex}::text[])
          ) > 0
        )
        ORDER BY m.id,v.id,c.id`, args)).rows.map(row => ({
          ...row,
          // An unmapped, sellable vehicle might be either Sẵn or OK2S. Do not
          // claim that either category is zero in that configuration.
          available: Number(row.unknown) > 0 ? null : row.available_count,
          incoming: Number(row.unknown) > 0 ? null : row.incoming_count,
        }));
    },
    async stockSummary(params = {}) {
      const args = [];
      const where = [];
      if (params.variantId) {
        args.push(params.variantId);
        where.push(`v.variant_id = $${args.length}`);
      }
      if (params.colorId) {
        args.push(params.colorId);
        where.push(`v.color_id = $${args.length}`);
      }
      if (params.modelId) {
        args.push(params.modelId);
        where.push(`EXISTS (SELECT 1 FROM public.vehicle_variants vv_f WHERE vv_f.id = v.variant_id AND vv_f.model_id = $${args.length})`);
      }
      const pAvail = args.push(STOCK_SOURCE.AVAILABLE);
      const pIncom = args.push(STOCK_SOURCE.INCOMING);
      const pNonSellable = args.push(NON_SELLABLE_AVAILABILITY_STATUSES);
      const pNonHeld = args.push(NON_HELD_AVAILABILITY_STATUSES);

      const filterSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const activeCatalog = `EXISTS (
        SELECT 1 FROM public.variant_colors vc
        JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
        JOIN public.vehicle_models vm ON vm.id = vv.model_id
        JOIN public.colors c ON c.id = vc.color_id
        WHERE vc.variant_id = v.variant_id AND vc.color_id = v.color_id
          AND vc.catalog_status IN ('active', 'discontinued')
          AND vv.catalog_status IN ('active', 'discontinued')
          AND vm.catalog_status IN ('active', 'discontinued')
          AND c.is_active
      )`;
      const activeClaim = `(
        v.availability_status IN ('held', 'allocated')
        OR EXISTS (SELECT 1 FROM public.vehicle_allocations va WHERE va.vehicle_id = v.id AND va.released_at IS NULL)
        OR EXISTS (SELECT 1 FROM public.vehicle_holds vh WHERE vh.vehicle_id = v.id AND vh.ended_at IS NULL)
        OR EXISTS (SELECT 1 FROM public.vehicle_proposals vp WHERE vp.vehicle_id = v.id AND vp.status IN ('pending', 'exception_pending'))
      )`;
      const sellable = saleAvailableSql('v', `$${pAvail}`);

      const { rows } = await db.query(
        `SELECT
          count(DISTINCT v.id) FILTER (WHERE ${sellable})::integer AS available,
          count(DISTINCT v.id) FILTER (
            WHERE v.source_status = $${pAvail}
              AND v.availability_status <> ALL($${pNonHeld}::text[])
          )::integer AS source_ready,
          count(DISTINCT v.id) FILTER (
            WHERE ${activeClaim}
              AND v.availability_status <> ALL($${pNonHeld}::text[])
          )::integer AS held,
          count(DISTINCT v.id) FILTER (
            WHERE v.source_status = $${pAvail}
              AND v.availability_status NOT IN ('sold', 'delivered', 'unavailable')
          )::integer AS on_hand,
          count(DISTINCT v.id) FILTER (
            WHERE v.source_status = $${pAvail}
              AND v.availability_status NOT IN ('sold', 'delivered', 'unavailable')
              AND NOT ${activeCatalog}
          )::integer AS inactive_catalog_on_hand,
          count(DISTINCT v.id) FILTER (
            WHERE v.source_status = $${pIncom}
              AND v.availability_status = 'incoming'
              AND v.vin IS NOT NULL AND btrim(v.vin) <> ''
              AND ${activeCatalog}
              AND NOT ${activeClaim}
              AND v.availability_status <> ALL($${pNonSellable}::text[])
          )::integer AS incoming,
          count(DISTINCT v.id) FILTER (
            WHERE NOT ${activeClaim}
              AND v.availability_status <> ALL($${pNonSellable}::text[])
              AND (
                v.vin IS NULL OR btrim(v.vin) = ''
                OR NOT ${activeCatalog}
                OR NOT (
                  (v.source_status IS NOT DISTINCT FROM $${pAvail} AND v.availability_status = 'available')
                  OR (v.source_status IS NOT DISTINCT FROM $${pIncom} AND v.availability_status = 'incoming')
                )
              )
          )::integer AS unknown
         FROM public.vehicles v
         ${filterSql}`,
        args
      );
      const r = rows[0] || {};
      return {
        available: Number(r.available || 0),
        sourceReady: Number(r.source_ready || 0),
        held: Number(r.held || 0),
        onHand: Number(r.on_hand || 0),
        inactiveCatalogOnHand: Number(r.inactive_catalog_on_hand || 0),
        incoming: Number(r.incoming || 0),
        unknown: Number(r.unknown || 0),
        scope: (params.modelId || params.variantId || params.colorId) ? 'filtered' : 'dealer_inventory',
      };
    },
  };
}

module.exports = { createVehicleStore };
