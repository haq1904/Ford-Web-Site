const { randomUUID } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');
const v = require('./validation');

const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const REQUIRED_POLICY_METHODS = [
  'canList',
  'canRead',
  'canCreate',
  'canUpdate',
  'canExport',
  'canViewBankDetails',
  'canViewWsPrice',
  'allowEditAfterExport',
];

const forbidden = () => new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
const notFound = () => new ApiError(404, 'NOT_FOUND', 'Khong tim thay phieu dat xe Ford.');
const unconfiguredEditAfterExport = () =>
  new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chinh sua phieu sau khi xuat chua duoc cau hinh.');
const unconfiguredExportTemplate = () =>
  new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chua co mau DEALER PAYMENT FORM REQUEST duoc duyet.');

function defaultRequestNumber({ requestDate }) {
  return `FORD-${requestDate.replace(/-/g, '')}-${randomUUID().slice(0, 8).toUpperCase()}`;
}

const formatTimestamp = value => (value instanceof Date ? value.toISOString() : value);

function toHeaderDto(row, { canViewBankDetails }) {
  const dto = {
    id: row.id,
    createdAt: formatTimestamp(row.created_at),
    updatedAt: formatTimestamp(row.updated_at),
    requestNumber: row.request_number,
    shipTo: row.ship_to ?? null,
    documentSendTo: row.document_send_to ?? null,
    offsetAmount: row.offset_amount ?? null,
    deductAmount: row.deduct_amount ?? null,
    actualPaid: row.actual_paid ?? null,
    requestDate: v.formatDateValue(row.request_date),
    status: row.status,
    createdBy: row.created_by,
    exportedAt: row.exported_at == null ? null : formatTimestamp(row.exported_at),
    note: row.note ?? null,
  };
  if (canViewBankDetails === true) {
    dto.bankDetails = row.bank_details ?? null;
  }
  return dto;
}

function toItemDto(item, { canViewWsPrice }) {
  const dto = {
    id: item.id,
    createdAt: formatTimestamp(item.created_at),
    updatedAt: formatTimestamp(item.updated_at),
    requestId: item.request_id,
    variantId: item.variant_id,
    colorId: item.color_id,
    modelCodeSnapshot: item.model_code_snapshot,
    modelDescriptionSnapshot: item.model_description_snapshot,
    colorCodeSnapshot: item.color_code_snapshot,
    colorDescriptionSnapshot: item.color_description_snapshot,
    quantity: item.quantity,
  };
  if (canViewWsPrice === true) {
    dto.wsPrice = item.ws_price;
    dto.lineTotal = item.line_total;
  }
  return dto;
}

function toDetailDto(row, items, visibility) {
  const dto = {
    ...toHeaderDto(row, visibility),
    items: items.map(item => toItemDto(item, visibility)),
  };
  if (visibility.canViewWsPrice === true) {
    dto.total = v.sumMoney(items.map(item => item.line_total), 'total');
  }
  return dto;
}

function createFordOrderService({
  db,
  store,
  policy,
  executeIdempotent,
  recordAudit,
  exportWorkbook,
  generateRequestNumber = defaultRequestNumber,
}) {
  if (!db || typeof db.transaction !== 'function') {
    throw new TypeError('Transaction-capable db dependency is required');
  }
  if (!store || ['list', 'get', 'getItems', 'resolveVariantColor', 'create', 'update', 'markExported'].some(k => typeof store[k] !== 'function')) {
    throw new TypeError('FordOrder store dependency is required');
  }
  if (!policy || REQUIRED_POLICY_METHODS.some(k => typeof policy[k] !== 'function')) {
    throw new TypeError('Explicit FordOrder policy is required');
  }
  if (typeof executeIdempotent !== 'function' || typeof recordAudit !== 'function') {
    throw new TypeError('executeIdempotent and recordAudit dependencies are required');
  }
  if (exportWorkbook !== undefined && typeof exportWorkbook !== 'function') {
    throw new TypeError('exportWorkbook must be a function when provided');
  }
  if (typeof generateRequestNumber !== 'function') {
    throw new TypeError('generateRequestNumber must be a function');
  }

  async function resolveVisibility(actor, row) {
    return {
      canViewBankDetails: (await policy.canViewBankDetails(actor, row)) === true,
      canViewWsPrice: (await policy.canViewWsPrice(actor, row)) === true,
    };
  }

  async function resolveItemSnapshots(client, items) {
    const cache = new Map();
    const resolved = [];
    for (const item of items) {
      const pairKey = `${item.variantId}:${item.colorId}`;
      let snapshot = cache.get(pairKey);
      if (snapshot === undefined) {
        snapshot = await store.resolveVariantColor(client, item.variantId, item.colorId);
        if (!snapshot) {
          throw invalid('items', 'Bien the hoac mau xe khong ton tai hoac da ngung hoat dong.');
        }
        cache.set(pairKey, snapshot);
      }
      resolved.push({
        variantId: item.variantId,
        colorId: item.colorId,
        modelCodeSnapshot: snapshot.modelCode,
        modelDescriptionSnapshot: snapshot.modelDescription,
        colorCodeSnapshot: snapshot.colorCode,
        colorDescriptionSnapshot: snapshot.colorDescription,
        quantity: item.quantity,
        wsPrice: item.wsPrice,
        lineTotal: item.lineTotal,
      });
    }
    return resolved;
  }

  return {
    async list(actor, query = {}) {
      v.validateActor(actor);
      const filters = v.validateListQuery(query);
      if ((await policy.canList(actor)) !== true) throw forbidden();
      const { rows, total } = await store.list(db, filters);
      const data = [];
      for (const row of rows) {
        const canViewBankDetails = (await policy.canViewBankDetails(actor, row)) === true;
        data.push(toHeaderDto(row, { canViewBankDetails }));
      }
      return {
        data,
        meta: {
          page: filters.page,
          pageSize: filters.pageSize,
          total,
          totalPages: Math.ceil(total / filters.pageSize),
        },
      };
    },

    async get(actor, id) {
      v.validateActor(actor);
      v.validateUuid(id, 'id');
      const row = await store.get(db, id, false);
      if (!row) throw notFound();
      if ((await policy.canRead(actor, row)) !== true) throw forbidden();
      const items = await store.getItems(db, id);
      const visibility = await resolveVisibility(actor, row);
      return {
        data: toDetailDto(row, items, visibility),
        etag: v.buildEtag(row, visibility),
      };
    },

    async create(actor, key, input) {
      v.validateActor(actor);
      v.validateUuid(key, 'Idempotency-Key');
      // Authorize before validating request body so unauthorized callers fail with 403 rather than 422.
      if ((await policy.canCreate(actor, input)) !== true) throw forbidden();
      const validated = v.validateBody(input, { isCreate: true });

      return executeIdempotent({
        actor,
        key,
        operation: 'ford-order-requests.create',
        payload: { body: input },
        run: async client => {
          if ((await policy.canCreate(actor, input)) !== true) throw forbidden();
          const resolvedItems = await resolveItemSnapshots(client, validated.items);
          const requestNumber = await generateRequestNumber({
            actor,
            requestDate: validated.requestDate,
          });
          v.validateText(requestNumber, 'requestNumber', { maxChars: 100, maxBytes: 100 });

          const created = await store.create(
            client,
            {
              requestNumber,
              shipTo: validated.shipTo ?? null,
              documentSendTo: validated.documentSendTo ?? null,
              offsetAmount: validated.offsetAmount ?? null,
              deductAmount: validated.deductAmount ?? null,
              actualPaid: validated.actualPaid ?? null,
              bankDetails: validated.bankDetails ?? null,
              requestDate: validated.requestDate,
              status: 'draft',
              createdBy: actor.id,
              note: validated.note ?? null,
            },
            resolvedItems
          );

          await recordAudit(client, {
            actorId: actor.id,
            action: 'ford_orders.create',
            entityType: 'ford_order_request',
            entityId: created.row.id,
            beforeData: null,
            afterData: {
              requestNumber: created.row.request_number,
              requestDate: validated.requestDate,
              status: created.row.status,
              itemCount: resolvedItems.length,
            },
          });

          const visibility = await resolveVisibility(actor, created.row);
          return {
            data: toDetailDto(created.row, created.items, visibility),
            etag: v.buildEtag(created.row, visibility),
          };
        },
      });
    },

    async update(actor, id, ifMatch, input) {
      v.validateActor(actor);
      v.validateUuid(id, 'id');
      v.assertPreconditionHeader(ifMatch, { required: true });

      return db.transaction(async client => {
        const row = await store.get(client, id, true);
        if (!row) throw notFound();
        if ((await policy.canUpdate(actor, row, input)) !== true) throw forbidden();

        const beforeVisibility = await resolveVisibility(actor, row);
        v.assertRowEtag(ifMatch, row, beforeVisibility);
        const validated = v.validateBody(input, { isCreate: false });

        // A rejected request (or one awaiting migration-era reapproval) must remain editable.
        if (row.exported_at !== null && !['rejected', 'legacy_review'].includes(row.status) && (await policy.allowEditAfterExport(actor, row)) !== true) {
          throw unconfiguredEditAfterExport();
        }

        const { items, ...headerFields } = validated;
        const resolvedItems = items !== undefined ? await resolveItemSnapshots(client, items) : undefined;
        const updated = await store.update(client, id, row.version, headerFields, resolvedItems);
        if (!updated) {
          throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.');
        }

        await recordAudit(client, {
          actorId: actor.id,
          action: 'ford_orders.update',
          entityType: 'ford_order_request',
          entityId: id,
          beforeData: { version: String(row.version), status: row.status },
          afterData: {
            version: String(updated.row.version),
            status: updated.row.status,
            updatedFields: Object.keys(input),
          },
        });

        const afterVisibility = await resolveVisibility(actor, updated.row);
        return {
          data: toDetailDto(updated.row, updated.items, afterVisibility),
          etag: v.buildEtag(updated.row, afterVisibility),
        };
      });
    },

    async exportXlsx(actor, key, id, ifMatch) {
      v.validateActor(actor);
      v.validateUuid(key, 'Idempotency-Key');
      v.validateUuid(id, 'id');
      v.assertPreconditionHeader(ifMatch, { required: false });

      const preflightRow = await store.get(db, id, false);
      if (!preflightRow) throw notFound();
      if ((await policy.canExport(actor, preflightRow)) !== true) throw forbidden();
      if (typeof exportWorkbook !== 'function') throw unconfiguredExportTemplate();
      if (preflightRow.status !== 'approved') throw new ApiError(409,'INVALID_TRANSITION','Phieu dat xe chua duoc duyet.');

      return executeIdempotent({
        actor,
        key,
        operation: 'ford-order-requests.export',
        payload: { id, ifMatch: ifMatch ?? null },
        run: async client => {
          const lockedRow = await store.get(client, id, true);
          if (!lockedRow) throw notFound();
          if ((await policy.canExport(actor, lockedRow)) !== true) throw forbidden();
          if (lockedRow.status !== 'approved') throw new ApiError(409,'INVALID_TRANSITION','Phieu dat xe chua duoc duyet.');

          const visibility = await resolveVisibility(actor, lockedRow);
          if (ifMatch !== undefined && ifMatch !== null) {
            v.assertRowEtag(ifMatch, lockedRow, visibility);
          }

          const items = await store.getItems(client, id);
          const exportedRow = await store.markExported(client, id, lockedRow.version);
          if (!exportedRow) {
            throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.');
          }

          const detailDto = toDetailDto(exportedRow, items, visibility);
          const workbookResult = await exportWorkbook(detailDto, {
            actor,
            row: exportedRow,
            items,
          });

          const buffer = Buffer.isBuffer(workbookResult)
            ? workbookResult
            : workbookResult?.buffer;
          if (!Buffer.isBuffer(buffer)) {
            throw new TypeError('exportWorkbook must return a Buffer or { buffer }');
          }

          const rawFilename = (!Buffer.isBuffer(workbookResult) && workbookResult?.filename)
            || `${exportedRow.request_number}.xlsx`;
          const filename = String(rawFilename).replace(/[\r\n"\\/]/g, '_');
          const contentType = (!Buffer.isBuffer(workbookResult) && workbookResult?.contentType)
            || XLSX_CONTENT_TYPE;

          await recordAudit(client, {
            actorId: actor.id,
            action: 'ford_orders.export',
            entityType: 'ford_order_request',
            entityId: id,
            beforeData: { exportedAt: lockedRow.exported_at ?? null },
            afterData: { exportedAt: exportedRow.exported_at ?? null },
          });

          return {
            buffer,
            filename,
            contentType,
          };
        },
      });
    },
  };
}

module.exports = { createFordOrderService, XLSX_CONTENT_TYPE };
