'use strict';

const { ApiError, invalid } = require('../../shared/errors');
const { STOCK_SOURCE, saleAvailableSql } = require('../vehicles/stock-rules');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_PROVISIONAL_PRICE_VND = '50000000.00';

function checkUuid(value, field = 'id') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw invalid(field, 'UUID khong hop le.');
  }
  return value;
}

function normalizeReason(reason) {
  if (reason === undefined || reason === null || String(reason).trim() === '') return null;
  if (typeof reason !== 'string' || reason.includes('\0') || reason.trim().length > 1000) {
    throw invalid('reason', 'Ly do dong suat khong hop le (toi da 1000 ky tu).');
  }
  return reason.trim();
}

function isoTimestamp(value) {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function isoDate(value) {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function activeCatalogSql(alias = 'vc', variantAlias = 'vv', modelAlias = 'vm', colorAlias = 'c') {
  return `(
    ${alias}.catalog_status IN ('active', 'procurement_only')
    AND ${variantAlias}.catalog_status IN ('active', 'procurement_only')
    AND ${modelAlias}.catalog_status IN ('active', 'procurement_only')
    AND ${colorAlias}.is_active = true
  )`;
}

function waitingOrderDepositConditionSql(orderAlias = 'o2') {
  return `(
    ${orderAlias}.cancelled_at IS NULL
    AND ${orderAlias}.deleted_at IS NULL
    AND ${orderAlias}.completed_at IS NULL
    AND ${orderAlias}.locked_at IS NULL
    AND ${orderAlias}.status NOT IN ('cancelled', 'closed', 'completed', 'delivered')
    AND NOT EXISTS (SELECT 1 FROM public.order_approval_steps _r WHERE _r.order_id = ${orderAlias}.id AND _r.status = 'rejected')
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_allocations _al WHERE _al.order_id = ${orderAlias}.id AND _al.released_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM public.vehicle_holds _vh WHERE _vh.order_id = ${orderAlias}.id AND _vh.ended_at IS NULL)
    AND EXISTS (
      SELECT 1
      FROM public.payment_requests _pr
      JOIN public.payment_confirmations _pc
        ON _pc.payment_request_id = _pr.id
       AND _pc.decision = 'confirmed'
       AND _pc.confirmed_amount = _pr.amount
       AND _pc.confirmed_amount > 0
      WHERE _pr.order_id = ${orderAlias}.id
        AND _pr.payment_type IN ('deposit', 'full')
        AND _pr.status = 'confirmed'
        AND (
          SELECT count(*)
          FROM public.payment_confirmations _x
          WHERE _x.payment_request_id = _pr.id
            AND _x.decision = 'confirmed'
        ) = 1
    )
  )`;
}

function createIncomingSlotsService({ db, recordAudit = null, onInventoryChanged = null }) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('Database dependency with query and transaction is required');
  }

  async function getSlotStatusForConfig(client, variantId, colorId, { excludeOrderId = null } = {}) {
    checkUuid(variantId, 'variantId');
    checkUuid(colorId, 'colorId');
    if (excludeOrderId !== null && excludeOrderId !== undefined) {
      checkUuid(excludeOrderId, 'excludeOrderId');
    }
    const runner = client || db;

    const availableSql = saleAvailableSql('v', '$3');
    const availRes = await runner.query(
      `SELECT count(DISTINCT v.id)::int AS available_count
       FROM public.vehicles v
       WHERE v.variant_id = $1
         AND v.color_id = $2
         AND ${availableSql}`,
      [variantId, colorId, STOCK_SOURCE.AVAILABLE]
    );

    const incomingRes = await runner.query(
      `SELECT COALESCE(SUM(GREATEST(i.quantity - i.received_quantity, 0)), 0)::int AS incoming_ordered
       FROM public.ford_order_request_items i
       JOIN public.ford_order_requests r ON r.id = i.request_id
       JOIN public.variant_colors vc ON vc.variant_id = i.variant_id AND vc.color_id = i.color_id
       JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
       JOIN public.vehicle_models vm ON vm.id = vv.model_id
       JOIN public.colors c ON c.id = vc.color_id
       WHERE i.variant_id = $1
         AND i.color_id = $2
         AND r.status = 'approved'
         AND i.closed_at IS NULL
         AND ${activeCatalogSql('vc', 'vv', 'vm', 'c')}`,
      [variantId, colorId]
    );

    const waitingParams = [variantId, colorId];
    let excludeClause = '';
    if (excludeOrderId) {
      waitingParams.push(excludeOrderId);
      excludeClause = ` AND o2.id <> $${waitingParams.length}::uuid`;
    }
    const waitingRes = await runner.query(
      `SELECT count(DISTINCT o2.id)::int AS confirmed_waiting_deposits
       FROM public.sales_orders o2
       WHERE o2.variant_id = $1
         AND o2.color_id = $2
         ${excludeClause}
         AND ${waitingOrderDepositConditionSql('o2')}`,
      waitingParams
    );

    const availableStock = Number(availRes.rows[0]?.available_count ?? 0);
    const incomingOrdered = Number(incomingRes.rows[0]?.incoming_ordered ?? 0);
    const confirmedWaitingDeposits = Number(waitingRes.rows[0]?.confirmed_waiting_deposits ?? 0);
    const netIncomingSlots = incomingOrdered - confirmedWaitingDeposits;
    const remainingIncomingSlots = Math.max(netIncomingSlots, 0);
    const hasIncomingSlot = netIncomingSlots > 0;
    const hasSupply = availableStock > 0 || hasIncomingSlot;

    return {
      variantId,
      colorId,
      availableStock,
      incomingOrdered,
      confirmedWaitingDeposits,
      netIncomingSlots,
      remainingIncomingSlots,
      hasIncomingSlot,
      hasSupply,
    };
  }

  async function consumeIncomingOnVehicleReceived(client, { variantId, colorId, count = 1 }) {
    checkUuid(variantId, 'variantId');
    checkUuid(colorId, 'colorId');
    const qtyToConsume = Number.isInteger(count) && count > 0 ? count : 1;

    const { rows } = await client.query(
      `SELECT i.id, i.quantity, i.received_quantity
       FROM public.ford_order_request_items i
       JOIN public.ford_order_requests r ON r.id = i.request_id
       WHERE i.variant_id = $1
         AND i.color_id = $2
         AND r.status = 'approved'
         AND i.closed_at IS NULL
         AND i.received_quantity < i.quantity
       ORDER BY r.request_date ASC, r.created_at ASC, i.created_at ASC, i.id ASC
       FOR UPDATE OF i`,
      [variantId, colorId]
    );

    let remaining = qtyToConsume;
    let consumed = 0;
    const updatedItemIds = [];

    for (const row of rows) {
      if (remaining <= 0) break;
      const capacity = Number(row.quantity) - Number(row.received_quantity);
      if (capacity <= 0) continue;
      const delta = Math.min(capacity, remaining);
      await client.query(
        `UPDATE public.ford_order_request_items
         SET received_quantity = received_quantity + $2
         WHERE id = $1`,
        [row.id, delta]
      );
      remaining -= delta;
      consumed += delta;
      updatedItemIds.push(row.id);
    }

    return { consumed, updatedItemIds };
  }

  async function closeIncomingItem(actor, itemId, { reason = null } = {}) {
    checkUuid(actor?.id, 'actor');
    checkUuid(itemId, 'itemId');
    const cleanReason = normalizeReason(reason);

    return db.transaction(async client => {
      const res = await client.query(
        `SELECT i.*, r.status AS request_status, r.request_number
         FROM public.ford_order_request_items i
         JOIN public.ford_order_requests r ON r.id = i.request_id
         WHERE i.id = $1
         FOR UPDATE OF i`,
        [itemId]
      );
      const row = res.rows[0];
      if (!row) {
        throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay dong dat xe nha may.');
      }
      if (row.request_status !== 'approved') {
        throw new ApiError(409, 'INVALID_TRANSITION', 'Chi co the dong suat tren phieu dat xe da duoc duyet.');
      }
      if (row.closed_at !== null) {
        throw new ApiError(409, 'INVALID_TRANSITION', 'Dong dat xe nay da duoc dong suat truoc do.');
      }

      const updated = (
        await client.query(
          `UPDATE public.ford_order_request_items
           SET closed_at = now(), closed_by = $2, close_reason = $3
           WHERE id = $1
           RETURNING *`,
          [itemId, actor.id, cleanReason]
        )
      ).rows[0];

      if (typeof recordAudit === 'function') {
        await recordAudit(client, {
          actorId: actor.id,
          action: 'ford_orders.incoming_item_closed',
          entityType: 'ford_order_request_item',
          entityId: itemId,
          beforeData: {
            requestId: row.request_id,
            requestNumber: row.request_number,
            quantity: row.quantity,
            receivedQuantity: row.received_quantity,
            closedAt: null,
          },
          afterData: {
            requestId: row.request_id,
            requestNumber: row.request_number,
            quantity: updated.quantity,
            receivedQuantity: updated.received_quantity,
            closedAt: isoTimestamp(updated.closed_at),
            closeReason: updated.close_reason ?? null,
          },
        });
      }

      if (typeof onInventoryChanged === 'function') {
        await onInventoryChanged(client, {
          eventType: 'ford_orders.incoming_closed',
          resourceType: 'vehicle',
          resourceId: itemId,
          roles: ['sale', 'admin', 'manager'],
          actorId: actor.id,
        });
      }

      return {
        id: updated.id,
        requestId: updated.request_id,
        variantId: updated.variant_id,
        colorId: updated.color_id,
        quantity: Number(updated.quantity),
        receivedQuantity: Number(updated.received_quantity),
        closedAt: isoTimestamp(updated.closed_at),
        closedBy: updated.closed_by,
        closeReason: updated.close_reason ?? null,
      };
    });
  }

  async function listAdminIncomingSummary() {
    const itemsRes = await db.query(
      `SELECT
         i.id,
         i.request_id,
         i.variant_id,
         i.color_id,
         i.model_code_snapshot,
         i.model_description_snapshot,
         i.color_code_snapshot,
         i.color_description_snapshot,
         i.quantity,
         i.received_quantity,
         i.closed_at,
         i.closed_by,
         i.close_reason,
         i.created_at,
         r.request_number,
         r.request_date,
         r.created_at AS request_created_at,
         r.note AS request_note,
         vm.id AS model_id,
         vm.code AS model_code,
         vm.name AS model_name,
         vm.catalog_status AS model_catalog_status,
         vv.model_code AS variant_code,
         vv.name AS variant_name,
         vv.catalog_status AS variant_catalog_status,
         c.code AS color_code,
         c.name AS color_name,
         c.is_active AS color_is_active,
         vc.catalog_status AS pair_catalog_status,
         vc.approved_retail_price
       FROM public.ford_order_request_items i
       JOIN public.ford_order_requests r ON r.id = i.request_id
       LEFT JOIN public.vehicle_variants vv ON vv.id = i.variant_id
       LEFT JOIN public.vehicle_models vm ON vm.id = vv.model_id
       LEFT JOIN public.colors c ON c.id = i.color_id
       LEFT JOIN public.variant_colors vc ON vc.variant_id = i.variant_id AND vc.color_id = i.color_id
       WHERE r.status = 'approved'
       ORDER BY r.request_date ASC, r.created_at ASC, i.created_at ASC, i.id ASC`
    );

    const waitingRes = await db.query(
      `SELECT o2.variant_id, o2.color_id, count(DISTINCT o2.id)::int AS confirmed_waiting_deposits
       FROM public.sales_orders o2
       WHERE ${waitingOrderDepositConditionSql('o2')}
       GROUP BY o2.variant_id, o2.color_id`
    );

    const waitingByPair = new Map();
    for (const row of waitingRes.rows) {
      waitingByPair.set(`${row.variant_id}:${row.color_id}`, Number(row.confirmed_waiting_deposits || 0));
    }

    const remainingDepositsByPair = new Map(waitingByPair);
    const configMap = new Map();
    const rawItems = [];

    for (const row of itemsRes.rows) {
      const key = `${row.variant_id}:${row.color_id}`;
      const orderedQty = Number(row.quantity || 0);
      const receivedQty = Number(row.received_quantity || 0);
      const isClosed = row.closed_at !== null;
      const catalogEligible =
        ['active', 'procurement_only'].includes(row.pair_catalog_status) &&
        ['active', 'procurement_only'].includes(row.variant_catalog_status) &&
        ['active', 'procurement_only'].includes(row.model_catalog_status) &&
        row.color_is_active === true;
      const pendingArrival = isClosed || !catalogEligible ? 0 : Math.max(orderedQty - receivedQty, 0);

      let depositedForItem = 0;
      if (pendingArrival > 0) {
        const pool = remainingDepositsByPair.get(key) || 0;
        depositedForItem = Math.min(pendingArrival, pool);
        remainingDepositsByPair.set(key, Math.max(pool - depositedForItem, 0));
      }

      const remainingSlots = Math.max(pendingArrival - depositedForItem, 0);
      let slotStatus = 'available';
      if (isClosed) slotStatus = 'closed';
      else if (orderedQty - receivedQty <= 0) slotStatus = 'received_full';
      else if (!catalogEligible) slotStatus = 'closed';
      else if (remainingSlots <= 0) slotStatus = 'sold_out';

      const itemDto = {
        id: row.id,
        requestId: row.request_id,
        requestNumber: row.request_number,
        requestDate: isoDate(row.request_date),
        requestNote: row.request_note ?? null,
        modelId: row.model_id ?? null,
        modelCode: row.model_code ?? null,
        modelName: row.model_name ?? null,
        variantId: row.variant_id,
        variantCode: row.variant_code || row.model_code_snapshot,
        variantName: row.variant_name || row.model_description_snapshot,
        colorId: row.color_id,
        colorCode: row.color_code || row.color_code_snapshot,
        colorName: row.color_name || row.color_description_snapshot,
        catalogStatus: row.pair_catalog_status || null,
        approvedRetailPrice: row.approved_retail_price ?? null,
        quantity: orderedQty,
        receivedQuantity: receivedQty,
        pendingArrivalQuantity: pendingArrival,
        depositedWaitingCount: depositedForItem,
        remainingSlots,
        slotStatus,
        closedAt: isoTimestamp(row.closed_at),
        closedBy: row.closed_by ?? null,
        closeReason: row.close_reason ?? null,
      };
      rawItems.push(itemDto);

      if (!configMap.has(key)) {
        configMap.set(key, {
          variantId: row.variant_id,
          colorId: row.color_id,
          modelId: row.model_id ?? null,
          modelName: row.model_name ?? null,
          variantName: itemDto.variantName,
          variantCode: itemDto.variantCode,
          colorName: itemDto.colorName,
          colorCode: itemDto.colorCode,
          catalogStatus: itemDto.catalogStatus,
          totalOrdered: 0,
          totalReceived: 0,
          pendingArrival: 0,
          confirmedWaitingDeposits: waitingByPair.get(key) || 0,
          remainingSlots: 0,
          hasIncomingSlot: false,
        });
      }
      const cfg = configMap.get(key);
      cfg.totalOrdered += orderedQty;
      cfg.totalReceived += receivedQty;
      cfg.pendingArrival += pendingArrival;
    }

    const configs = [];
    for (const cfg of configMap.values()) {
      const net = cfg.pendingArrival - cfg.confirmedWaitingDeposits;
      cfg.remainingSlots = Math.max(net, 0);
      cfg.hasIncomingSlot = net > 0;
      cfg.slotStatus = cfg.pendingArrival <= 0
        ? 'received_full'
        : (cfg.hasIncomingSlot ? 'available' : 'sold_out');
      configs.push(cfg);
    }

    // Most recent requests first for Admin UI display
    const items = [...rawItems].reverse();
    const totals = {
      itemCount: items.length,
      openItemCount: items.filter(x => !x.closedAt && x.pendingArrivalQuantity > 0).length,
      availableSlotItemCount: items.filter(x => x.slotStatus === 'available').length,
      soldOutItemCount: items.filter(x => x.slotStatus === 'sold_out').length,
      totalOrdered: items.reduce((s, x) => s + x.quantity, 0),
      totalReceived: items.reduce((s, x) => s + x.receivedQuantity, 0),
      totalPendingArrival: items.reduce((s, x) => s + x.pendingArrivalQuantity, 0),
      totalRemainingSlots: configs.reduce((s, c) => s + c.remainingSlots, 0),
    };

    return { asOf: new Date().toISOString(), totals, configs, items };
  }

  async function listSalesIncomingAvailability() {
    const supplyRes = await db.query(
      `SELECT
         i.variant_id,
         i.color_id,
         vm.id AS model_id,
         vm.code AS model_code,
         vm.name AS model_name,
         vm.image_url AS model_image_url,
         vm.catalog_status AS model_catalog_status,
         vv.model_code AS variant_code,
         vv.name AS variant_name,
         vv.image_url AS variant_image_url,
         vv.catalog_status AS variant_catalog_status,
         c.code AS color_code,
         c.name AS color_name,
         vc.image_url AS pair_image_url,
         vc.catalog_status AS pair_catalog_status,
         vc.approved_retail_price,
         COALESCE(SUM(CASE WHEN i.closed_at IS NULL THEN GREATEST(i.quantity - i.received_quantity, 0) ELSE 0 END), 0)::int AS pending_arrival,
         BOOL_OR(i.closed_at IS NULL AND i.received_quantity < i.quantity) AS has_open_unreceived
       FROM public.ford_order_request_items i
       JOIN public.ford_order_requests r ON r.id = i.request_id
       JOIN public.variant_colors vc ON vc.variant_id = i.variant_id AND vc.color_id = i.color_id
       JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
       JOIN public.vehicle_models vm ON vm.id = vv.model_id
       JOIN public.colors c ON c.id = vc.color_id
       WHERE r.status = 'approved'
         AND ${activeCatalogSql('vc', 'vv', 'vm', 'c')}
       GROUP BY
         i.variant_id, i.color_id,
         vm.id, vm.code, vm.name, vm.image_url, vm.catalog_status,
         vv.model_code, vv.name, vv.image_url, vv.catalog_status,
         c.code, c.name,
         vc.image_url, vc.catalog_status, vc.approved_retail_price
       HAVING BOOL_OR(i.closed_at IS NULL AND i.received_quantity < i.quantity)
       ORDER BY vm.name ASC, vv.name ASC, c.name ASC`
    );

    const waitingRes = await db.query(
      `SELECT o2.variant_id, o2.color_id, count(DISTINCT o2.id)::int AS confirmed_waiting_deposits
       FROM public.sales_orders o2
       WHERE ${waitingOrderDepositConditionSql('o2')}
       GROUP BY o2.variant_id, o2.color_id`
    );

    const waitingByPair = new Map();
    for (const row of waitingRes.rows) {
      waitingByPair.set(`${row.variant_id}:${row.color_id}`, Number(row.confirmed_waiting_deposits || 0));
    }

    // Never expose quantities, deposit counts, wholesale prices, or request numbers to Sale.
    return supplyRes.rows.map(row => {
      const key = `${row.variant_id}:${row.color_id}`;
      const pendingArrival = Number(row.pending_arrival || 0);
      const deposits = waitingByPair.get(key) || 0;
      const hasIncomingSlot = pendingArrival - deposits > 0;
      const effectiveStatus =
        row.pair_catalog_status === 'procurement_only' ||
        row.variant_catalog_status === 'procurement_only' ||
        row.model_catalog_status === 'procurement_only'
          ? 'procurement_only'
          : 'active';

      return {
        modelId: row.model_id,
        modelCode: row.model_code,
        modelName: row.model_name,
        modelImageUrl: row.model_image_url ?? null,
        variantId: row.variant_id,
        variantCode: row.variant_code,
        variantName: row.variant_name,
        variantImageUrl: row.variant_image_url ?? null,
        colorId: row.color_id,
        colorCode: row.color_code,
        colorName: row.color_name,
        pairImageUrl: row.pair_image_url ?? null,
        catalogStatus: effectiveStatus,
        approvedRetailPrice: row.approved_retail_price ?? null,
        hasIncomingSlot,
        incomingStatus: hasIncomingSlot ? 'available' : 'exhausted',
        minProvisionalPrice: MIN_PROVISIONAL_PRICE_VND,
      };
    });
  }

  return {
    getSlotStatusForConfig,
    consumeIncomingOnVehicleReceived,
    closeIncomingItem,
    listAdminIncomingSummary,
    listSalesIncomingAvailability,
  };
}

module.exports = {
  createIncomingSlotsService,
  MIN_PROVISIONAL_PRICE_VND,
};
