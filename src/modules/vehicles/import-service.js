const { ApiError, invalid } = require('../../shared/errors');
const v = require('./validation');
const { STOCK_SOURCE } = require('./stock-rules');
const { MAX_IMPORT_ROWS, parseVehicleXlsx } = require('./import-xlsx');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toIsoDate(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value ?? null;
}

function toIsoTimestamp(value) {
  return value instanceof Date ? value.toISOString() : value ?? null;
}

function cleanText(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str === '' ? null : str;
}

function parseFlexibleDate(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  if (typeof value !== 'string') return { ok: false, value: null };
  const raw = value.trim();
  if (!raw) return { ok: true, value: null };

  let year;
  let month;
  let day;

  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (m) {
    year = Number.parseInt(m[1], 10);
    month = Number.parseInt(m[2], 10);
    day = Number.parseInt(m[3], 10);
  } else if ((m = /^(0?[1-9]|[12]\d|3[01])[-\/](0?[1-9]|1[0-2])[-\/](\d{4})$/.exec(raw))) {
    day = Number.parseInt(m[1], 10);
    month = Number.parseInt(m[2], 10);
    year = Number.parseInt(m[3], 10);
  } else if ((m = /^(0?[1-9]|[12]\d|3[01])[-\/](0?[1-9]|1[0-2])[-\/](\d{2})$/.exec(raw))) {
    day = Number.parseInt(m[1], 10);
    month = Number.parseInt(m[2], 10);
    const yy = Number.parseInt(m[3], 10);
    year = yy <= 69 ? 2000 + yy : 1900 + yy;
  } else {
    return { ok: false, value: null };
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    !Number.isFinite(dt.valueOf()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { ok: false, value: null };
  }

  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return { ok: true, value: `${yyyy}-${mm}-${dd}` };
}

function parseModelYear(value) {
  if (value === null || value === undefined || value === '') return { ok: true, value: null };
  let num;
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) return { ok: false, value: null };
    num = value;
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: null };
    if (!/^\d{4}$/.test(trimmed)) return { ok: false, value: null };
    num = Number.parseInt(trimmed, 10);
  } else {
    return { ok: false, value: null };
  }
  if (num < 2000 || num > 2100) return { ok: false, value: null };
  return { ok: true, value: num };
}

function buildCatalogIndexes(catalog) {
  const variantsById = new Map();
  const variantsByCode = new Map();
  const variantsByName = new Map();
  for (const row of catalog?.variants || []) {
    variantsById.set(String(row.id).toLowerCase(), row);
    if (row.model_code) variantsByCode.set(String(row.model_code).trim().toLowerCase(), row);
    if (row.name) variantsByName.set(String(row.name).trim().toLowerCase(), row);
  }

  const colorsById = new Map();
  const colorsByCode = new Map();
  const colorsByName = new Map();
  for (const row of catalog?.colors || []) {
    colorsById.set(String(row.id).toLowerCase(), row);
    if (row.code) colorsByCode.set(String(row.code).trim().toLowerCase(), row);
    if (row.name) colorsByName.set(String(row.name).trim().toLowerCase(), row);
  }

  const activePairs = new Set();
  for (const pair of catalog?.variantColors || []) {
    if (pair.is_active) {
      activePairs.add(`${String(pair.variant_id).toLowerCase()}:${String(pair.color_id).toLowerCase()}`);
    }
  }

  return { variantsById, variantsByCode, variantsByName, colorsById, colorsByCode, colorsByName, activePairs };
}

function toSet(result) {
  if (!result) return new Set();
  return result instanceof Set ? result : new Set(result);
}

function vehicleDto(row) {
  return {
    id: row.id,
    createdAt: toIsoTimestamp(row.created_at),
    updatedAt: toIsoTimestamp(row.updated_at),
    variantId: row.variant_id,
    colorId: row.color_id,
    internalCode: row.internal_code ?? null,
    vin: row.vin,
    engineNumber: row.engine_number ?? null,
    modelYear: row.model_year ?? null,
    sourceStatus: row.source_status ?? null,
    availabilityStatus: row.availability_status,
    estimatedArrivalDate: toIsoDate(row.estimated_arrival_date),
    actualArrivalDate: toIsoDate(row.actual_arrival_date),
    location: row.location ?? null,
    note: row.note ?? null,
  };
}

function formatImportRow(row) {
  return {
    id: row.id,
    rowNumber: row.row_number,
    parsedData: row.parsed_data || {},
    validationErrors: Array.isArray(row.validation_errors) ? row.validation_errors : [],
    vehicleId: row.vehicle_id ?? null,
  };
}

function createVehicleImportService({ db, store, executeIdempotent, recordAudit, onVehicleCreated, onInventoryChanged }) {
  if (!db || typeof db.transaction !== 'function') {
    throw new TypeError('Database with transaction support is required');
  }
  if (!store) {
    throw new TypeError('Vehicle import store is required');
  }
  if (typeof executeIdempotent !== 'function') {
    throw new TypeError('executeIdempotent is required');
  }
  if (recordAudit !== undefined && typeof recordAudit !== 'function') {
    throw new TypeError('recordAudit must be a function');
  }
  if (onVehicleCreated !== undefined && typeof onVehicleCreated !== 'function') {
    throw new TypeError('onVehicleCreated must be a function');
  }

  const audit = recordAudit || (async () => null);

  function addError(errors, field, code, message) {
    errors.push({ field, code, message });
  }

  function validateRow(rawRow, rowNumber, indexes, existingVins, existingInternalCodes, seenVins, seenInternalCodes) {
    const errors = [];

    const rawVariantId = cleanText(rawRow.variantId);
    const rawVariantCode = cleanText(rawRow.variantCode);
    const rawVariantName = cleanText(rawRow.variantName);
    let variant = null;

    if (rawVariantId !== null) {
      if (!UUID_RE.test(rawVariantId)) {
        addError(errors, 'variantId', 'INVALID', 'UUID phien ban xe khong hop le.');
      } else {
        variant = indexes.variantsById.get(rawVariantId.toLowerCase()) || null;
        if (!variant) addError(errors, 'variantId', 'NOT_FOUND', 'Phien ban xe khong ton tai.');
      }
    } else if (rawVariantCode !== null) {
      variant = indexes.variantsByCode.get(rawVariantCode.toLowerCase()) || null;
      if (!variant) addError(errors, 'variantCode', 'NOT_FOUND', 'Ma phien ban khong ton tai.');
    } else if (rawVariantName !== null) {
      variant = indexes.variantsByName.get(rawVariantName.toLowerCase()) || null;
      if (!variant) addError(errors, 'variantName', 'NOT_FOUND', 'Ten phien ban khong ton tai.');
    } else {
      addError(errors, 'variantCode', 'REQUIRED', 'Phien ban xe bat buoc.');
    }

    if (variant && (!variant.is_active || variant.model_is_active === false)) {
      addError(errors, 'variantId', 'INACTIVE', 'Phien ban xe da ngung hoat dong.');
    }

    const rawColorId = cleanText(rawRow.colorId);
    const rawColorCode = cleanText(rawRow.colorCode);
    const rawColorName = cleanText(rawRow.colorName);
    let color = null;

    if (rawColorId !== null) {
      if (!UUID_RE.test(rawColorId)) {
        addError(errors, 'colorId', 'INVALID', 'UUID mau xe khong hop le.');
      } else {
        color = indexes.colorsById.get(rawColorId.toLowerCase()) || null;
        if (!color) addError(errors, 'colorId', 'NOT_FOUND', 'Mau xe khong ton tai.');
      }
    } else if (rawColorCode !== null) {
      color = indexes.colorsByCode.get(rawColorCode.toLowerCase()) || null;
      if (!color) addError(errors, 'colorCode', 'NOT_FOUND', 'Ma mau khong ton tai.');
    } else if (rawColorName !== null) {
      color = indexes.colorsByName.get(rawColorName.toLowerCase()) || null;
      if (!color) addError(errors, 'colorName', 'NOT_FOUND', 'Ten mau khong ton tai.');
    } else {
      addError(errors, 'colorCode', 'REQUIRED', 'Mau xe bat buoc.');
    }

    if (color && !color.is_active) {
      addError(errors, 'colorId', 'INACTIVE', 'Mau xe da ngung hoat dong.');
    }

    if (
      variant &&
      color &&
      variant.is_active &&
      variant.model_is_active !== false &&
      color.is_active &&
      !indexes.activePairs.has(`${String(variant.id).toLowerCase()}:${String(color.id).toLowerCase()}`)
    ) {
      addError(errors, 'variantId', 'INACTIVE_VARIANT_COLOR', 'Cau hinh phien ban va mau khong con hoat dong.');
    }

    const vin = cleanText(rawRow.vin);
    if (vin === null) {
      addError(errors, 'vin', 'REQUIRED', 'So khung (VIN) bat buoc.');
    } else if (vin.includes('\0') || vin.length > 100) {
      addError(errors, 'vin', 'INVALID', 'So khung (VIN) khong hop le (toi da 100 ky tu).');
    } else {
      if (seenVins.has(vin)) {
        addError(errors, 'vin', 'DUPLICATE_IN_FILE', 'So khung (VIN) bi trung trong file import.');
      }
      seenVins.add(vin);
      if (existingVins.has(vin)) {
        addError(errors, 'vin', 'DUPLICATE_VIN', 'So khung (VIN) da ton tai trong he thong.');
      }
    }

    let internalCode = null;
    if (
      rawRow.internalCode !== undefined &&
      rawRow.internalCode !== null &&
      rawRow.internalCode !== '' &&
      typeof rawRow.internalCode === 'string' &&
      !rawRow.internalCode.trim()
    ) {
      addError(errors, 'internalCode', 'INVALID', 'Ma noi bo khong duoc chi chua khoang trang.');
    } else {
      internalCode = cleanText(rawRow.internalCode);
      if (internalCode !== null) {
        if (internalCode.includes('\0') || internalCode.length > 10000) {
          addError(errors, 'internalCode', 'INVALID', 'Ma noi bo khong hop le.');
        } else {
          if (seenInternalCodes.has(internalCode)) {
            addError(errors, 'internalCode', 'DUPLICATE_IN_FILE', 'Ma noi bo bi trung trong file import.');
          }
          seenInternalCodes.add(internalCode);
          if (existingInternalCodes.has(internalCode)) {
            addError(errors, 'internalCode', 'DUPLICATE_INTERNAL_CODE', 'Ma noi bo da ton tai trong he thong.');
          }
        }
      }
    }

    const engineNumber = cleanText(rawRow.engineNumber);
    if (engineNumber !== null && (engineNumber.includes('\0') || engineNumber.length > 100)) {
      addError(errors, 'engineNumber', 'INVALID', 'So may khong hop le (toi da 100 ky tu).');
    }

    const sourceStatus = cleanText(rawRow.sourceStatus);
    let availabilityStatus = null;
    if (sourceStatus === STOCK_SOURCE.AVAILABLE) {
      availabilityStatus = 'available';
    } else if (sourceStatus === STOCK_SOURCE.INCOMING) {
      availabilityStatus = 'incoming';
    } else {
      addError(errors, 'sourceStatus', 'INVALID_SOURCE_STATUS', 'Trang thai nguon chi chap nhan San hoac OK2S.');
    }

    const parsedYear = parseModelYear(rawRow.modelYear);
    if (!parsedYear.ok) {
      addError(errors, 'modelYear', 'INVALID', 'Nam san xuat khong hop le (2000-2100).');
    }

    const parsedArrival = parseFlexibleDate(
      rawRow.actualArrivalDate !== null && rawRow.actualArrivalDate !== undefined
        ? String(rawRow.actualArrivalDate)
        : rawRow.actualArrivalDate
    );
    if (!parsedArrival.ok) {
      addError(errors, 'actualArrivalDate', 'INVALID', 'Ngay ve thuc te khong hop le.');
    }

    const location = cleanText(rawRow.location);
    if (location !== null && (location.includes('\0') || location.length > 10000)) {
      addError(errors, 'location', 'INVALID', 'Vi tri khong hop le.');
    }

    const note = cleanText(rawRow.note);
    if (note !== null && (note.includes('\0') || note.length > 10000)) {
      addError(errors, 'note', 'INVALID', 'Ghi chu khong hop le.');
    }

    return {
      rowNumber,
      parsedData: {
        rowNumber,
        internalCode,
        vin,
        engineNumber,
        variantId: variant?.id ?? null,
        variantCode: variant?.model_code ?? rawVariantCode,
        variantName: variant?.name ?? rawVariantName,
        colorId: color?.id ?? null,
        colorCode: color?.code ?? rawColorCode,
        colorName: color?.name ?? rawColorName,
        sourceStatus,
        availabilityStatus,
        modelYear: parsedYear.value,
        actualArrivalDate: parsedArrival.value,
        location,
        note,
      },
      validationErrors: errors,
    };
  }

  return {
    async preview(actor, input) {
      v.id(actor?.id, 'actor');
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        throw invalid(null, 'Can tep Excel hoac danh sach xe (rows).');
      }

      let sourceFileId = null;
      if (input.sourceFileId !== undefined && input.sourceFileId !== null) {
        sourceFileId = v.id(input.sourceFileId, 'sourceFileId');
      }

      let rawRows;
      let fromXlsx = false;
      if (input.upload !== undefined && input.upload !== null) {
        const parsed = parseVehicleXlsx(input.upload.buffer);
        rawRows = parsed.rows;
        fromXlsx = true;
      } else if (Array.isArray(input.rows)) {
        if (input.rows.length > MAX_IMPORT_ROWS) {
          throw invalid('rows', `Toi da ${MAX_IMPORT_ROWS} dong du lieu moi lan nhap.`);
        }
        for (const item of input.rows) {
          if (!item || typeof item !== 'object' || Array.isArray(item)) {
            throw invalid('rows', 'Moi dong du lieu phai la mot doi tuong.');
          }
        }
        rawRows = input.rows;
      } else {
        throw invalid(null, 'Can tep Excel hoac danh sach xe (rows).');
      }

      const candidateVins = [...new Set(rawRows.map(r => cleanText(r.vin)).filter(Boolean))];
      const candidateCodes = [...new Set(rawRows.map(r => cleanText(r.internalCode)).filter(Boolean))];

      const { importRecord, rows: storedRows } = await db.transaction(async client => {
        const [catalog, existingVinsRaw, existingCodesRaw] = await Promise.all([
          store.loadCatalogLookup(client),
          store.findExistingVins(client, candidateVins),
          store.findExistingInternalCodes(client, candidateCodes),
        ]);

        const indexes = buildCatalogIndexes(catalog);
        const existingVins = toSet(existingVinsRaw);
        const existingCodes = toSet(existingCodesRaw);
        const seenVins = new Set();
        const seenInternalCodes = new Set();

        let lastRowNumber = 0;
        const validatedRows = rawRows.map((rawRow, idx) => {
          let rowNumber = idx + 1;
          if (fromXlsx && Number.isInteger(rawRow.rowNumber) && rawRow.rowNumber > lastRowNumber) {
            rowNumber = rawRow.rowNumber;
          } else if (rowNumber <= lastRowNumber) {
            rowNumber = lastRowNumber + 1;
          }
          lastRowNumber = rowNumber;
          return validateRow(
            rawRow,
            rowNumber,
            indexes,
            existingVins,
            existingCodes,
            seenVins,
            seenInternalCodes
          );
        });

        const created = await store.createPreview(client, {
          uploadedBy: actor.id,
          sourceFileId,
          rows: validatedRows,
        });

        const errorCount = validatedRows.filter(r => r.validationErrors.length > 0).length;
        await audit(client, {
          actorId: actor.id,
          action: 'vehicle_imports.preview',
          entityType: 'vehicle_import',
          entityId: created.importRecord.id,
          afterData: {
            totalRows: validatedRows.length,
            validRows: validatedRows.length - errorCount,
            errorRows: errorCount,
          },
        });

        return created;
      });

      const formattedRows = storedRows.map(formatImportRow);
      const totalRows = formattedRows.length;
      const errorRows = formattedRows.filter(r => r.validationErrors.length > 0).length;
      const validRows = totalRows - errorRows;

      return {
        importId: importRecord.id,
        status: importRecord.status,
        totalRows,
        validRows,
        errorRows,
        canCommit: errorRows === 0 && totalRows > 0,
        rows: formattedRows,
      };
    },

    async getPreview(actor, importId) {
      v.id(actor?.id, 'actor');
      v.id(importId);

      const importRecord = await store.getImport(db, importId, false);
      if (!importRecord) {
        throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay phien import.');
      }

      const rows = (await store.getImportRows(db, importId)).map(formatImportRow);
      const totalRows = rows.length;
      const errorRows = rows.filter(r => r.validationErrors.length > 0).length;
      const validRows = totalRows - errorRows;

      return {
        importId: importRecord.id,
        status: importRecord.status,
        uploadedBy: importRecord.uploaded_by,
        sourceFileId: importRecord.source_file_id ?? null,
        confirmedBy: importRecord.confirmed_by ?? null,
        confirmedAt: toIsoTimestamp(importRecord.confirmed_at),
        createdAt: toIsoTimestamp(importRecord.created_at),
        updatedAt: toIsoTimestamp(importRecord.updated_at),
        totalRows,
        validRows,
        errorRows,
        canCommit: importRecord.status === 'preview' && errorRows === 0 && totalRows > 0,
        rows,
      };
    },

    async commit(actor, importId, idempotencyKey, body = {}) {
      v.id(actor?.id, 'actor');
      v.id(importId);
      v.id(idempotencyKey, 'Idempotency-Key');
      if (body !== undefined && body !== null && (typeof body !== 'object' || Array.isArray(body))) {
        throw invalid(null, 'Du lieu xac nhan khong hop le.');
      }

      return executeIdempotent({
        actor,
        key: idempotencyKey,
        operation: `vehicle-imports.commit.${importId}`,
        payload: body ?? {},
        run: async client => {
          const imp = await store.getImport(client, importId, true);
          if (!imp) {
            throw new ApiError(404, 'NOT_FOUND', 'Khong tim thay phien import.');
          }
          if (imp.status !== 'preview') {
            throw new ApiError(409, 'INVALID_TRANSITION', 'Phien import khong o trang thai cho xac nhan.');
          }

          const rows = await store.getImportRows(client, importId);
          if (
            rows.length === 0 ||
            rows.some(r => Array.isArray(r.validation_errors) && r.validation_errors.length > 0)
          ) {
            throw new ApiError(
              422,
              'BUSINESS_RULE_UNMET',
              'Phien import khong co du lieu hop le hoac van con dong loi.'
            );
          }

          const vins = rows.map(r => r.parsed_data?.vin).filter(Boolean);
          const codes = rows.map(r => r.parsed_data?.internalCode).filter(Boolean);

          const [catalog, existingVinsRaw, existingCodesRaw] = await Promise.all([
            store.loadCatalogLookup(client),
            store.findExistingVins(client, vins),
            store.findExistingInternalCodes(client, codes),
          ]);

          const indexes = buildCatalogIndexes(catalog);
          const existingVins = toSet(existingVinsRaw);
          const existingCodes = toSet(existingCodesRaw);
          const seenVins = new Set();
          const seenCodes = new Set();

          for (const row of rows) {
            const data = row.parsed_data || {};
            if (!data.vin || seenVins.has(data.vin) || existingVins.has(data.vin)) {
              throw new ApiError(409, 'DUPLICATE_VIN', 'Số VIN đã tồn tại trong hệ thống.');
            }
            seenVins.add(data.vin);

            if (data.internalCode) {
              if (seenCodes.has(data.internalCode) || existingCodes.has(data.internalCode)) {
                throw new ApiError(409, 'DUPLICATE_INTERNAL_CODE', 'Mã nội bộ xe đã tồn tại.');
              }
              seenCodes.add(data.internalCode);
            }

            if (
              !data.variantId ||
              !data.colorId ||
              !indexes.activePairs.has(`${String(data.variantId).toLowerCase()}:${String(data.colorId).toLowerCase()}`)
            ) {
              throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Cấu hình phiên bản và màu hiện không còn hoạt động.');
            }

            if (
              ![STOCK_SOURCE.AVAILABLE, STOCK_SOURCE.INCOMING].includes(data.sourceStatus) ||
              !['available', 'incoming'].includes(data.availabilityStatus)
            ) {
              throw new ApiError(422, 'BUSINESS_RULE_UNMET', 'Trạng thái nguồn chỉ chấp nhận Sẵn hoặc OK2S.');
            }
          }

          const createdRows = [];
          for (const row of rows) {
            const data = row.parsed_data;
            let inserted;
            try {
              inserted = await store.insertVehicle(
                client,
                {
                  variantId: data.variantId,
                  colorId: data.colorId,
                  internalCode: data.internalCode ?? null,
                  vin: data.vin,
                  engineNumber: data.engineNumber ?? null,
                  modelYear: data.modelYear ?? null,
                  sourceStatus: data.sourceStatus,
                  availabilityStatus: data.availabilityStatus,
                  actualArrivalDate: data.actualArrivalDate ?? null,
                  location: data.location ?? null,
                  note: data.note ?? null,
                  historyReason: 'Import Excel',
                },
                actor.id
              );
            } catch (error) {
              if (error?.code === '23505' && error?.constraint === 'vehicles_vin_key') {
                throw new ApiError(409, 'DUPLICATE_VIN', 'Số VIN đã tồn tại trong hệ thống.');
              }
              if (error?.code === '23505' && error?.constraint === 'vehicles_internal_code_unique') {
                throw new ApiError(409, 'DUPLICATE_INTERNAL_CODE', 'Mã nội bộ xe đã tồn tại.');
              }
              throw error;
            }
            await store.linkRowVehicle(client, row.id, inserted.id);
            createdRows.push(inserted);
          }

          await store.markConfirmed(client, importId, actor.id);
          await audit(client, {
            actorId: actor.id,
            action: 'vehicle_imports.commit',
            entityType: 'vehicle_import',
            entityId: importId,
            afterData: { createdCount: createdRows.length },
          });

          if (typeof onInventoryChanged === 'function') {
            await onInventoryChanged(client, {
              eventType: 'vehicle_imports.commit',
              resourceType: 'vehicle',
              resourceId: importId,
              roles: ['sale', 'admin', 'manager'],
              actorId: actor.id,
            });
          }

          const autoProposals = [];
          if (typeof onVehicleCreated === 'function') {
            for (const vehicle of createdRows) {
              if (vehicle.availability_status === 'available') {
                try {
                  const proposal = await onVehicleCreated(client, vehicle, actor);
                  if (proposal) autoProposals.push(proposal);
                } catch (error) {
                  if (error?.code !== 'NO_ELIGIBLE_ORDER') throw error;
                }
              }
            }
          }

          return {
            importId,
            status: 'confirmed',
            createdCount: createdRows.length,
            vehicles: createdRows.map(vehicleDto),
            autoProposals,
          };
        },
      });
    },
  };
}

module.exports = {
  createVehicleImportService,
  parseFlexibleDate,
  parseModelYear,
};
