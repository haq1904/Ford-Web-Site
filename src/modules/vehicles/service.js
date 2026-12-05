const { ApiError, invalid } = require('../../shared/errors');
const v = require('./validation');
const { STOCK_SOURCE } = require('./stock-rules');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fields = {
  vehicles: { variantId:'variant_id', colorId:'color_id', internalCode:'internal_code', vin:'vin', engineNumber:'engine_number', modelYear:'model_year', sourceStatus:'source_status', availabilityStatus:'availability_status', estimatedArrivalDate:'estimated_arrival_date', actualArrivalDate:'actual_arrival_date', location:'location', note:'note' },
  batches: { variantId:'variant_id', colorId:'color_id', quantityRemaining:'quantity_remaining', sourceStatus:'source_status', estimatedArrivalDate:'estimated_arrival_date', note:'note' },
};
const isoDate = value => value instanceof Date ? value.toISOString().slice(0, 10) : value;
const isoTimestamp = value => value instanceof Date ? value.toISOString() : value;

function dto(resource, row) {
  const output = { id: row.id, createdAt: isoTimestamp(row.created_at), updatedAt: isoTimestamp(row.updated_at) };
  for (const [key, col] of Object.entries(fields[resource])) {
    output[key] = key.endsWith('Date') ? isoDate(row[col]) : (key === 'internalCode' ? row[col] ?? null : row[col]);
  }
  if (resource === 'vehicles' && Object.hasOwn(row, 'has_active_claim')) {
    output.hasActiveClaim = Boolean(row.has_active_claim);
  }
  return output;
}

function summarizeStockItems(items, query) {
  let availableSum = 0;
  let hasNullAvailable = false;
  let incomingSum = 0;
  let hasNullIncoming = false;
  let heldSum = 0;
  let unknownSum = 0;

  for (const row of items) {
    if (row.available === null || row.available === undefined) hasNullAvailable = true;
    else availableSum += Number(row.available || 0);
    if (row.incoming === null || row.incoming === undefined) hasNullIncoming = true;
    else incomingSum += Number(row.incoming || 0);
    heldSum += Number(row.held || 0);
    unknownSum += Number(row.unknown || 0);
  }

  return {
    available: hasNullAvailable && availableSum === 0 ? null : availableSum,
    sourceReady: null,
    held: heldSum,
    onHand: null,
    inactiveCatalogOnHand: null,
    incoming: hasNullIncoming && incomingSum === 0 ? null : incomingSum,
    unknown: unknownSum,
    scope: (query.modelId || query.variantId || query.colorId) ? 'filtered' : 'dealer_inventory',
  };
}

const denied = () => new ApiError(403, 'FORBIDDEN', 'Bạn không có quyền thực hiện thao tác này.');

function createVehicleService({
  store,
  policy,
  exportImportTemplate,
  exportStockXlsx,
  importService,
  onVehicleCreated,
  executeIdempotent,
  onInventoryChanged,
}) {
  const callbacks = ['canRead', 'canListAll', 'canCreate', 'canUpdate', 'allowTransition', 'allowBatchQuantity', 'canReadHistory', 'canViewStock'];
  if (!store || !policy || callbacks.some(k => typeof policy[k] !== 'function')) {
    throw new TypeError('Explicit vehicle policy is required');
  }
  if (exportImportTemplate !== undefined && typeof exportImportTemplate !== 'function') throw new TypeError('exportImportTemplate must be a function');
  if (exportStockXlsx !== undefined && typeof exportStockXlsx !== 'function') throw new TypeError('exportStockXlsx must be a function');
  if (importService !== undefined && (!importService || typeof importService !== 'object')) throw new TypeError('importService must be an object');
  if (onVehicleCreated !== undefined && typeof onVehicleCreated !== 'function') throw new TypeError('onVehicleCreated must be a function');
  if (executeIdempotent !== undefined && typeof executeIdempotent !== 'function') throw new TypeError('executeIdempotent must be a function');
  if (onInventoryChanged !== undefined && typeof onInventoryChanged !== 'function') throw new TypeError('onInventoryChanged must be a function');

  async function read(actor, resource, id) {
    v.id(id);
    const row = await store.get(resource, id);
    if (!row || await policy.canRead(actor, resource, row) !== true) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi xe.');
    return row;
  }

  async function assertCanImport(actor, input) {
    const allowed = typeof policy.canImport === 'function'
      ? await policy.canImport(actor, input)
      : await policy.canCreate(actor, 'vehicles', {});
    if (allowed !== true) throw denied();
  }

  const configured = () => new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Quy tắc nghiệp vụ chưa được cấu hình.');

  return {
    async list(actor, resource, query) {
      const params = v.list(query, resource === 'vehicles' ? ['modelId', 'variantId', 'colorId', 'internalCode', 'vin', 'availabilityStatus', 'sourceStatus', 'from', 'to', 'q'] : ['variantId', 'colorId', 'sourceStatus']);
      let scope = null;
      if (typeof policy.listScope === 'function') {
        const resolved = await policy.listScope(actor, resource);
        if (resolved?.kind === 'all') {
          scope = { kind: 'all' };
        } else if (resolved?.kind === 'saleAvailable' && resource === 'vehicles') {
          scope = { kind: 'saleAvailable' };
        } else if (resolved?.kind === 'saleAvailableOrAssignedRegistration' && resource === 'vehicles' && typeof resolved.userId === 'string') {
          v.id(resolved.userId, 'userId');
          scope = { kind: resolved.kind, userId: resolved.userId };
        } else if (resolved?.kind === 'assignedRegistration' && resource === 'vehicles' && typeof resolved.userId === 'string') {
          v.id(resolved.userId, 'userId');
          scope = { kind: 'assignedRegistration', userId: resolved.userId };
        } else {
          throw denied();
        }
      } else if (await policy.canListAll(actor, resource) !== true) {
        throw denied();
      }
      const { rows, total } = scope && scope.kind !== 'all'
        ? await store.list(resource, params, scope)
        : await store.list(resource, params);
      return {
        data: rows.map(row => dto(resource, row)),
        meta: { page: params.page, pageSize: params.pageSize, total, totalPages: Math.ceil(total / params.pageSize) },
      };
    },
    async get(actor, resource, id) {
      const row = await read(actor, resource, id);
      return { data: dto(resource, row), etag: v.tag(row) };
    },
    async create(actor, resource, input, idempotencyKey = null) {
      v.id(actor?.id, 'actor');
      // Authorize before payload validation so unauthorized callers always fail with 403 rather than leaking schema rules.
      if (await policy.canCreate(actor, resource, input) !== true) throw denied();
      if (resource === 'batches') throw configured();
      v.vehicleCreatePayload(input);
      if (![STOCK_SOURCE.AVAILABLE, STOCK_SOURCE.INCOMING].includes(input.sourceStatus)) {
        throw invalid('sourceStatus', 'Trạng thái nguồn phải là Sẵn hoặc OK2S.');
      }
      if (resource === 'vehicles' && await policy.allowTransition(actor, null, input) !== true) throw configured();

      if (idempotencyKey !== undefined && idempotencyKey !== null && String(idempotencyKey).trim() !== '') {
        const cleanKey = String(idempotencyKey).trim();
        if (!UUID_RE.test(cleanKey)) {
          throw invalid('Idempotency-Key', 'Khóa giao dịch (Idempotency-Key) phải là UUID hợp lệ.');
        }
        if (typeof executeIdempotent === 'function') {
          try {
            return await executeIdempotent({
              actor: actor.id,
              key: cleanKey,
              operation: `${resource}.create`,
              payload: input,
              run: async client => {
                const row = typeof store.createWithClient === 'function'
                  ? await store.createWithClient(client, resource, input, actor)
                  : await store.create(resource, input, actor);
                let autoProposal = null;
                if (resource === 'vehicles' && row.availability_status === 'available' && typeof onVehicleCreated === 'function') {
                  try {
                    autoProposal = await onVehicleCreated(client, row, actor);
                  } catch (error) {
                    if (error?.code !== 'NO_ELIGIBLE_ORDER') throw error;
                  }
                }
                if (typeof onInventoryChanged === 'function') {
                  await onInventoryChanged(client, { eventType: `${resource}.created`, resourceType: 'vehicle', resourceId: row.id, actorId: actor.id });
                }
                return autoProposal ? { data: dto(resource, row), etag: v.tag(row), autoProposal } : { data: dto(resource, row), etag: v.tag(row) };
              },
            });
          } catch (error) {
            if (typeof store.translateConstraintError === 'function') {
              store.translateConstraintError(error);
            }
            throw error;
          }
        }
      }

      let autoProposal = null;
      let afterRan = false;
      const afterCreate = async (client, row) => {
        if (afterRan) return;
        afterRan = true;
        if (resource === 'vehicles' && row.availability_status === 'available' && typeof onVehicleCreated === 'function') {
          try {
            autoProposal = await onVehicleCreated(client, row, actor);
          } catch (error) {
            if (error?.code !== 'NO_ELIGIBLE_ORDER') throw error;
          }
        }
        if (typeof onInventoryChanged === 'function') {
          await onInventoryChanged(client, { eventType: `${resource}.created`, resourceType: 'vehicle', resourceId: row.id, actorId: actor.id });
        }
      };

      const row = await store.create(resource, input, actor, afterCreate);
      if (!afterRan) {
        await afterCreate(null, row);
      }
      return autoProposal ? { data: dto(resource, row), etag: v.tag(row), autoProposal } : { data: dto(resource, row), etag: v.tag(row) };
    },
    async update(actor, resource, id, input, header, reason = null) {
      v.id(actor?.id, 'actor');
      v.id(id);
      if (resource === 'batches') throw configured();
      v.payload(resource, input, true);
      if (Object.hasOwn(input, 'vin')) throw new ApiError(422, 'IMMUTABLE_VIN', 'Không được thu hồi hoặc thay đổi số VIN.');
      if (Object.hasOwn(input, 'sourceStatus') && ![STOCK_SOURCE.AVAILABLE, STOCK_SOURCE.INCOMING].includes(input.sourceStatus)) {
        throw invalid('sourceStatus', 'Trạng thái nguồn phải là Sẵn hoặc OK2S.');
      }
      const version = v.match(header, id);
      const authorize = async row => {
        if (await policy.canUpdate(actor, resource, row, input) !== true) throw denied();
        if (resource === 'vehicles' && (Object.hasOwn(input, 'availabilityStatus') || Object.hasOwn(input, 'sourceStatus')) && await policy.allowTransition(actor, row, input) !== true) throw configured();
        if (resource === 'batches' && Object.hasOwn(input, 'quantityRemaining') && await policy.allowBatchQuantity(actor, row, input) !== true) throw configured();
      };
      const afterUpdate = typeof onInventoryChanged === 'function'
        ? async (client, updatedRow) => {
            await onInventoryChanged(client, { eventType: `${resource}.updated`, resourceType: 'vehicle', resourceId: updatedRow.id, actorId: actor.id });
          }
        : null;
      const row = await store.update(resource, id, version, input, actor, authorize, reason, afterUpdate);
      return { data: dto(resource, row), etag: v.tag(row) };
    },
    async history(actor, id, query) {
      const row = await read(actor, 'vehicles', id);
      if (await policy.canReadHistory(actor, row) !== true) throw denied();
      const params = v.list(query, []);
      const { rows, total } = await store.history(id, params);
      return {
        data: rows.map(r => ({
          id: r.id,
          createdAt: isoTimestamp(r.created_at),
          vehicleId: r.vehicle_id,
          oldStatus: r.old_status,
          newStatus: r.new_status,
          changedBy: r.changed_by,
          reason: r.reason,
          changedAt: isoTimestamp(r.changed_at),
        })),
        meta: { page: params.page, pageSize: params.pageSize, total, totalPages: Math.ceil(total / params.pageSize) },
      };
    },
    async salesVehicles(actor, query) {
      if (typeof policy.canViewSalesVehicles !== 'function' || await policy.canViewSalesVehicles(actor) !== true) throw denied();
      const params = v.list(query, ['modelId', 'variantId', 'colorId', 'internalCode', 'vin']);
      if (params.vin !== undefined && (!params.vin.trim() || params.vin.includes('\0') || params.vin.length > 100)) throw invalid('vin', 'Số VIN không hợp lệ.');
      const { rows, total } = await store.salesVehicles(params);
      return {
        data: rows.map(row => ({
          id: row.id,
          variantId: row.variant_id,
          colorId: row.color_id,
          internalCode: row.internal_code ?? null,
          vin: row.vin,
          engineNumber: row.engine_number ?? null,
          modelYear: row.model_year ?? null,
          sourceStatus: row.source_status,
          availabilityStatus: row.availability_status,
          hasActiveClaim: Boolean(row.has_active_claim),
          salesStatus: row.has_active_claim ? 'held' : 'available',
        })),
        meta: { page: params.page, pageSize: params.pageSize, total, totalPages: Math.ceil(total / params.pageSize) },
      };
    },
    async stock(actor, query) {
      const allowed = ['modelId', 'variantId', 'colorId'];
      for (const key of Object.keys(query)) {
        if (!allowed.includes(key)) throw invalid(key, 'Bộ lọc không được hỗ trợ.');
        v.id(query[key], key);
      }
      if (await policy.canViewStock(actor, query) !== true) throw denied();
      const rows = await store.stock(query);
      const items = rows.map(row => ({
        modelId: row.model_id,
        variantId: row.variant_id,
        colorId: row.color_id,
        available: row.available === null ? null : Number(row.available),
        incoming: row.incoming === null ? null : Number(row.incoming),
        held: Number(row.held || 0),
        unknown: Number(row.unknown || 0),
      }));
      const summary = typeof store.stockSummary === 'function'
        ? await store.stockSummary(query)
        : summarizeStockItems(items, query);
      return { asOf: new Date().toISOString(), summary, items };
    },
    async importTemplate(actor) {
      v.id(actor?.id, 'actor');
      await assertCanImport(actor);
      if (typeof exportImportTemplate !== 'function') {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Mẫu Excel nhập kho xe chưa được phê duyệt.');
      }
      return exportImportTemplate(actor);
    },
    async previewImport(actor, input) {
      v.id(actor?.id, 'actor');
      await assertCanImport(actor, input);
      if (!importService) {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Quy trình nhập xe từ Excel chưa được phê duyệt.');
      }
      return importService.preview(actor, input);
    },
    async getImport(actor, importId) {
      v.id(actor?.id, 'actor');
      await assertCanImport(actor);
      v.id(importId);
      if (!importService) {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Quy trình nhập xe từ Excel chưa được phê duyệt.');
      }
      return importService.getPreview(actor, importId);
    },
    async commitImport(actor, importId, key, input) {
      v.id(actor?.id, 'actor');
      await assertCanImport(actor, input);
      v.id(importId);
      if (!importService) {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Quy trình nhập xe từ Excel chưa được phê duyệt.');
      }
      return importService.commit(actor, importId, key, input);
    },
    async exportStock(actor, query = {}) {
      v.id(actor?.id, 'actor');
      const allowed = ['modelId', 'variantId', 'colorId'];
      for (const key of Object.keys(query)) {
        if (!allowed.includes(key)) throw invalid(key, 'Bộ lọc không được hỗ trợ.');
        v.id(query[key], key);
      }
      const canExport = typeof policy.canExportStock === 'function'
        ? await policy.canExportStock(actor, query)
        : await policy.canViewStock(actor, query);
      if (canExport !== true) throw denied();
      if (typeof exportStockXlsx !== 'function') {
        throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chưa cấu hình xuất báo cáo tồn kho XLSX.');
      }
      const rows = await store.stock(query);
      const stock = {
        asOf: new Date().toISOString(),
        items: rows.map(row => ({
          modelId: row.model_id,
          variantId: row.variant_id,
          colorId: row.color_id,
          modelName: row.model_name,
          variantName: row.variant_name,
          colorName: row.color_name,
          available: row.available === null ? null : Number(row.available),
          incoming: row.incoming === null ? null : Number(row.incoming),
          held: Number(row.held || 0),
          unknown: Number(row.unknown || 0),
        })),
      };
      const exported = await exportStockXlsx({ actor, query, stock });
      if (Buffer.isBuffer(exported)) {
        return { buffer: exported, filename: 'stock.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
      }
      if (!exported || !Buffer.isBuffer(exported.buffer)) {
        throw new TypeError('exportStockXlsx must return a Buffer or { buffer, filename, contentType }');
      }
      return {
        buffer: exported.buffer,
        filename: exported.filename || 'stock.xlsx',
        contentType: exported.contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    },
    async materialize(actor, id) {
      v.id(actor?.id, 'actor');
      const row = await read(actor, 'batches', id);
      if (await policy.canUpdate(actor, 'batches', row, {}) !== true) throw denied();
      throw configured();
    },
  };
}

module.exports = { createVehicleService };
