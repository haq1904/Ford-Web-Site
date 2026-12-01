const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const zlib = require('node:zlib');
const { randomUUID } = require('node:crypto');

const { ApiError } = require('../src/shared/errors');
const {
  TEMPLATE_HEADERS,
  buildImportTemplateXlsx,
  buildXlsxFromRows,
  parseVehicleXlsx,
} = require('../src/modules/vehicles/import-xlsx');
const { createVehicleImportStore } = require('../src/modules/vehicles/import-store');
const { createVehicleImportService } = require('../src/modules/vehicles/import-service');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehiclesRouter } = require('../src/modules/vehicles/router');

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const SALE_ID = '22222222-2222-4222-8222-222222222222';
const VARIANT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const INACTIVE_VARIANT_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const COLOR_WHITE_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const COLOR_BLACK_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function buildSharedStringsZip({ sheetXml, sharedStringsXml }) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = buf => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const entries = [
    {
      name: '[Content_Types].xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-officedocument.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>',
    },
    {
      name: '_rels/.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    },
    {
      name: 'xl/workbook.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="CustomSheet" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    },
    { name: 'xl/sharedStrings.xml', data: sharedStringsXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ];
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const raw = Buffer.from(e.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(comp.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(comp.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

function createInMemoryImportHarness({ existingVehicles = [], onVehicleCreated } = {}) {
  const state = {
    imports: new Map(),
    importRows: [],
    vehicles: existingVehicles.map(v => ({ ...v })),
    statusHistory: [],
    audits: [],
    idempotency: new Map(),
    catalog: {
      variants: [
        {
          id: VARIANT_ID,
          model_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          model_code: 'EV-TIT-4X4',
          name: 'Everest Titanium+ 4x4',
          is_active: true,
          model_is_active: true,
        },
        {
          id: INACTIVE_VARIANT_ID,
          model_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          model_code: 'OLD-VAR',
          name: 'Old Variant',
          is_active: false,
          model_is_active: true,
        },
      ],
      colors: [
        { id: COLOR_WHITE_ID, code: 'TRANG', name: 'Trắng Tuyết', is_active: true },
        { id: COLOR_BLACK_ID, code: 'DEN', name: 'Đen Huyền', is_active: true },
      ],
      variantColors: [
        { variant_id: VARIANT_ID, color_id: COLOR_WHITE_ID, is_active: true },
        { variant_id: VARIANT_ID, color_id: COLOR_BLACK_ID, is_active: false },
      ],
    },
  };

  const db = {
    async query() {
      return { rows: [] };
    },
    async transaction(fn) {
      return fn(db);
    },
  };

  const importStore = {
    async loadCatalogLookup() {
      return state.catalog;
    },
    async findExistingVins(_client, vins) {
      const wanted = new Set(vins);
      return new Set(state.vehicles.map(v => v.vin).filter(vin => wanted.has(vin)));
    },
    async findExistingInternalCodes(_client, codes) {
      const wanted = new Set(codes);
      return new Set(state.vehicles.map(v => v.internal_code).filter(c => c && wanted.has(c)));
    },
    async createPreview(_client, { uploadedBy, sourceFileId, rows }) {
      const now = new Date().toISOString();
      const importRecord = {
        id: randomUUID(),
        uploaded_by: uploadedBy,
        source_file_id: sourceFileId ?? null,
        status: 'preview',
        confirmed_by: null,
        confirmed_at: null,
        created_at: now,
        updated_at: now,
      };
      state.imports.set(importRecord.id, importRecord);
      const inserted = rows.map(r => {
        const row = {
          id: randomUUID(),
          import_id: importRecord.id,
          row_number: r.rowNumber,
          parsed_data: r.parsedData,
          validation_errors: r.validationErrors,
          vehicle_id: null,
        };
        state.importRows.push(row);
        return row;
      });
      return { importRecord, rows: inserted };
    },
    async getImport(_client, importId) {
      return state.imports.get(importId) || null;
    },
    async getImportRows(_client, importId) {
      return state.importRows
        .filter(r => r.import_id === importId)
        .sort((a, b) => a.row_number - b.row_number);
    },
    async markConfirmed(_client, importId, actorId) {
      const imp = state.imports.get(importId);
      imp.status = 'confirmed';
      imp.confirmed_by = actorId;
      imp.confirmed_at = new Date().toISOString();
      imp.updated_at = imp.confirmed_at;
      return imp;
    },
    async linkRowVehicle(_client, rowId, vehicleId) {
      const row = state.importRows.find(r => r.id === rowId);
      if (row) row.vehicle_id = vehicleId;
      return row;
    },
    async insertVehicle(_client, data, actorId) {
      if (state.vehicles.some(v => v.vin === data.vin)) {
        const err = new Error('duplicate vin');
        err.code = '23505';
        err.constraint = 'vehicles_vin_key';
        throw err;
      }
      if (data.internalCode && state.vehicles.some(v => v.internal_code === data.internalCode)) {
        const err = new Error('duplicate internal_code');
        err.code = '23505';
        err.constraint = 'vehicles_internal_code_unique';
        throw err;
      }
      const now = new Date().toISOString();
      const vehicle = {
        id: randomUUID(),
        created_at: now,
        updated_at: now,
        variant_id: data.variantId,
        color_id: data.colorId,
        internal_code: data.internalCode ?? null,
        vin: data.vin,
        engine_number: data.engineNumber ?? null,
        model_year: data.modelYear ?? null,
        source_status: data.sourceStatus,
        availability_status: data.availabilityStatus,
        estimated_arrival_date: null,
        actual_arrival_date: data.actualArrivalDate ?? null,
        location: data.location ?? null,
        note: data.note ?? null,
        version: '1',
      };
      state.vehicles.push(vehicle);
      state.statusHistory.push({
        id: randomUUID(),
        vehicle_id: vehicle.id,
        old_status: null,
        new_status: vehicle.availability_status,
        changed_by: actorId,
        reason: data.historyReason ?? null,
      });
      return vehicle;
    },
  };

  const executeIdempotent = async ({ actor, key, operation, payload, run }) => {
    const cacheKey = `${actor.id}:${key}:${operation}`;
    const serialized = JSON.stringify(payload ?? {});
    if (state.idempotency.has(cacheKey)) {
      const existing = state.idempotency.get(cacheKey);
      if (existing.payload !== serialized) {
        throw new ApiError(409, 'IDEMPOTENCY_CONFLICT', 'Conflict');
      }
      return existing.result;
    }
    const result = await run(db);
    state.idempotency.set(cacheKey, { payload: serialized, result });
    return result;
  };

  const importService = createVehicleImportService({
    db,
    store: importStore,
    executeIdempotent,
    recordAudit: async (_client, event) => {
      state.audits.push(event);
    },
    onVehicleCreated,
  });

  return { state, db, importStore, importService };
}

test('buildImportTemplateXlsx -> parseVehicleXlsx round-trip preserves sheet name and all 12 headers', () => {
  const buf = buildImportTemplateXlsx();
  assert.ok(Buffer.isBuffer(buf));
  assert.equal(buf.subarray(0, 2).toString(), 'PK');

  const parsed = parseVehicleXlsx(buf);
  assert.equal(parsed.sheetName, 'Danh_sach_xe');
  assert.deepEqual(parsed.headers, TEMPLATE_HEADERS);
  assert.deepEqual(parsed.rows, []);
});

test('parseVehicleXlsx handles data round-trip, XML entities, sharedStrings, inlineStr, str, and Excel serial dates', () => {
  const populated = buildXlsxFromRows([
    TEMPLATE_HEADERS,
    [
      'PMF-001',
      'RL0ALL12345678901',
      'ENG-001',
      'EV-TIT-4X4',
      'Everest Titanium+ 4x4',
      'TRANG',
      'Trắng Tuyết',
      'Sẵn',
      2026,
      '2026-12-01',
      'Bãi A & B <1>',
      'Ghi chú "đặc biệt" \'test\'',
    ],
  ]);

  const parsedRoundTrip = parseVehicleXlsx(populated);
  assert.equal(parsedRoundTrip.rows.length, 1);
  assert.deepEqual(parsedRoundTrip.rows[0], {
    rowNumber: 2,
    internalCode: 'PMF-001',
    vin: 'RL0ALL12345678901',
    engineNumber: 'ENG-001',
    variantCode: 'EV-TIT-4X4',
    variantName: 'Everest Titanium+ 4x4',
    colorCode: 'TRANG',
    colorName: 'Trắng Tuyết',
    sourceStatus: 'Sẵn',
    modelYear: '2026',
    actualArrivalDate: '2026-12-01',
    location: 'Bãi A & B <1>',
    note: 'Ghi chú "đặc biệt" \'test\'',
  });

  // Also verify sharedStrings (t="s"), t="str", and Excel serial date (46357 = 2026-12-01)
  const sharedZip = buildSharedStringsZip({
    sharedStringsXml:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">' +
      '<si><t>VIN</t></si>' +
      '<si><r><t>TT </t></r><r><t>Xe</t></r></si>' +
      '<si><t>Ngay ve</t></si>' +
      '<si><t>OK2S</t></si>' +
      '</sst>',
    sheetXml:
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>Ghi chu</t></is></c></row>' +
      '<row r="2"><c r="A2" t="str"><v>VIN-SHARED-1</v></c><c r="B2" t="s"><v>3</v></c><c r="C2"><v>46357</v></c><c r="D2" t="inlineStr"><is><t>A &amp; B</t></is></c></row>' +
      '</sheetData>' +
      '</worksheet>',
  });

  const parsedShared = parseVehicleXlsx(sharedZip);
  assert.equal(parsedShared.sheetName, 'CustomSheet');
  assert.equal(parsedShared.rows.length, 1);
  assert.equal(parsedShared.rows[0].vin, 'VIN-SHARED-1');
  assert.equal(parsedShared.rows[0].sourceStatus, 'OK2S');
  assert.equal(parsedShared.rows[0].actualArrivalDate, '2026-12-01');
  assert.equal(parsedShared.rows[0].note, 'A & B');
});

test('parseVehicleXlsx rejects empty, non-zip, malformed, oversized, and >500 row files with 422 VALIDATION_ERROR', () => {
  assert.throws(() => parseVehicleXlsx(Buffer.alloc(0)), e => e.status === 422 && e.code === 'VALIDATION_ERROR');
  assert.throws(() => parseVehicleXlsx(Buffer.from('not a zip')), e => e.status === 422 && e.code === 'VALIDATION_ERROR');
  assert.throws(() => parseVehicleXlsx(Buffer.alloc(5 * 1024 * 1024 + 1, 0x50)), e => e.status === 422 && e.code === 'VALIDATION_ERROR');

  const tooManyRows = [TEMPLATE_HEADERS];
  for (let i = 1; i <= 501; i++) {
    tooManyRows.push([`INT-${i}`, `VIN-${i}`, '', 'EV-TIT-4X4', '', 'TRANG', '', 'Sẵn', 2026, '', '', '']);
  }
  const tooManyBuf = buildXlsxFromRows(tooManyRows);
  assert.throws(() => parseVehicleXlsx(tooManyBuf), e => e.status === 422 && e.code === 'VALIDATION_ERROR');
});

test('preview validates valid + invalid rows (rejecting OK/OK XE, duplicate VIN, invalid variant/color) and blocks commit with 422', async () => {
  const { importService } = createInMemoryImportHarness({
    existingVehicles: [{ vin: 'VIN-EXISTING', internal_code: 'CODE-EXISTING' }],
  });

  const preview = await importService.preview(
    { id: ADMIN_ID },
    {
      rows: [
        {
          internalCode: 'PMF-100',
          vin: 'VIN-VALID-1',
          variantCode: 'ev-tit-4x4',
          colorCode: 'trang',
          sourceStatus: 'Sẵn',
          modelYear: 2026,
          actualArrivalDate: '01-12-26',
        },
        {
          internalCode: 'PMF-101',
          vin: 'VIN-BAD-SRC',
          variantCode: 'EV-TIT-4X4',
          colorCode: 'TRANG',
          sourceStatus: 'OK XE',
        },
        {
          internalCode: 'CODE-EXISTING',
          vin: 'VIN-EXISTING',
          variantCode: 'EV-TIT-4X4',
          colorCode: 'TRANG',
          sourceStatus: 'OK',
        },
        {
          vin: 'VIN-VALID-1',
          variantCode: 'OLD-VAR',
          colorCode: 'DEN',
          sourceStatus: 'OK2S',
          modelYear: 1995,
          actualArrivalDate: '2026-02-30',
        },
      ],
    }
  );

  assert.equal(preview.status, 'preview');
  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validRows, 1);
  assert.equal(preview.errorRows, 3);
  assert.equal(preview.canCommit, false);
  assert.equal(preview.rows[0].validationErrors.length, 0);
  assert.equal(preview.rows[0].parsedData.availabilityStatus, 'available');
  assert.equal(preview.rows[0].parsedData.actualArrivalDate, '2026-12-01');

  assert.ok(preview.rows[1].validationErrors.some(e => e.message === 'Trang thai nguon chi chap nhan San hoac OK2S.'));
  assert.ok(preview.rows[2].validationErrors.some(e => e.code === 'DUPLICATE_VIN'));
  assert.ok(preview.rows[2].validationErrors.some(e => e.code === 'DUPLICATE_INTERNAL_CODE'));
  assert.ok(preview.rows[2].validationErrors.some(e => e.message === 'Trang thai nguon chi chap nhan San hoac OK2S.'));
  assert.ok(preview.rows[3].validationErrors.some(e => e.code === 'DUPLICATE_IN_FILE'));
  assert.ok(preview.rows[3].validationErrors.some(e => e.field === 'variantId'));
  assert.ok(preview.rows[3].validationErrors.some(e => e.field === 'modelYear'));
  assert.ok(preview.rows[3].validationErrors.some(e => e.field === 'actualArrivalDate'));

  await assert.rejects(
    importService.commit({ id: ADMIN_ID }, preview.importId, randomUUID(), {}),
    e => e.status === 422 && e.code === 'BUSINESS_RULE_UNMET'
  );
});

test('commit creates vehicles atomically, triggers onVehicleCreated FIFO proposal for available vehicles, and supports idempotent replay', async () => {
  const proposalCalls = [];
  const { state, importService } = createInMemoryImportHarness({
    onVehicleCreated: async (_client, vehicle) => {
      proposalCalls.push(vehicle);
      if (vehicle.vin === 'VIN-NO-ORDER') {
        throw new ApiError(409, 'NO_ELIGIBLE_ORDER', 'No eligible order');
      }
      return { id: randomUUID(), vehicleId: vehicle.id, orderId: randomUUID(), status: 'pending' };
    },
  });

  const preview = await importService.preview(
    { id: ADMIN_ID },
    {
      rows: [
        {
          internalCode: 'INT-A1',
          vin: 'VIN-SAN-1',
          variantName: 'Everest Titanium+ 4x4',
          colorName: 'Trắng Tuyết',
          sourceStatus: 'Sẵn',
          modelYear: '2026',
          actualArrivalDate: '05-12-2026',
        },
        {
          vin: 'VIN-NO-ORDER',
          variantCode: 'EV-TIT-4X4',
          colorCode: 'TRANG',
          sourceStatus: 'Sẵn',
        },
        {
          vin: 'VIN-OK2S-1',
          variantCode: 'EV-TIT-4X4',
          colorCode: 'TRANG',
          sourceStatus: 'OK2S',
        },
      ],
    }
  );

  assert.equal(preview.canCommit, true);
  assert.equal(preview.validRows, 3);
  assert.equal(state.vehicles.length, 0);

  const key = randomUUID();
  const committed = await importService.commit({ id: ADMIN_ID }, preview.importId, key, {});
  assert.equal(committed.status, 'confirmed');
  assert.equal(committed.createdCount, 3);
  assert.equal(committed.vehicles.length, 3);
  assert.equal(state.vehicles.length, 3);
  assert.equal(state.statusHistory.length, 3);

  // Only the two 'Sẵn' (available) vehicles trigger onVehicleCreated; OK2S (incoming) does not
  assert.equal(proposalCalls.length, 2);
  assert.equal(committed.autoProposals.length, 1);
  assert.equal(committed.autoProposals[0].vehicleId, committed.vehicles[0].id);

  // Idempotent replay returns identical result without duplicating rows
  const replayed = await importService.commit({ id: ADMIN_ID }, preview.importId, key, {});
  assert.deepEqual(replayed, committed);
  assert.equal(state.vehicles.length, 3);

  // New key on already-confirmed import throws 409 INVALID_TRANSITION
  await assert.rejects(
    importService.commit({ id: ADMIN_ID }, preview.importId, randomUUID(), {}),
    e => e.status === 409 && e.code === 'INVALID_TRANSITION'
  );
});

test('router supports GET /vehicle-imports/:id, multipart XLSX preview, commit, and enforces 403 for non-admin', async t => {
  const { importService, state } = createInMemoryImportHarness({
    onVehicleCreated: async (_client, vehicle) => ({
      id: randomUUID(),
      vehicleId: vehicle.id,
      status: 'pending',
    }),
  });

  const vehicleStore = {
    async get() { return null; },
    async list() { return { rows: [], total: 0 }; },
    async create() {
      return {
        id: randomUUID(),
        variant_id: VARIANT_ID,
        color_id: COLOR_WHITE_ID,
        vin: 'VIN-MANUAL',
        availability_status: 'available',
        source_status: 'Sẵn',
        version: '1',
        created_at: new Date(),
        updated_at: new Date(),
      };
    },
    async update() { return {}; },
    async history() { return { rows: [], total: 0 }; },
    async stock() { return []; },
  };

  let currentRole = 'admin';
  const service = createVehicleService({
    store: vehicleStore,
    policy: {
      canRead: async () => true,
      canListAll: async () => true,
      canCreate: async actor => actor.role === 'admin',
      canUpdate: async actor => actor.role === 'admin',
      allowTransition: async () => true,
      allowBatchQuantity: async () => false,
      canReadHistory: async () => true,
      canViewStock: async () => true,
    },
    exportImportTemplate: async () => ({
      buffer: buildImportTemplateXlsx(),
      filename: 'vehicles-import-template.xlsx',
    }),
    importService,
    onVehicleCreated: async (_client, vehicle) => ({
      id: randomUUID(),
      vehicleId: vehicle.id,
      status: 'pending',
    }),
  });

  // Verify single-vehicle create triggers onVehicleCreated
  const single = await service.create(
    { id: ADMIN_ID, role: 'admin' },
    'vehicles',
    { variantId: VARIANT_ID, colorId: COLOR_WHITE_ID, vin: 'VIN-MANUAL', sourceStatus: 'Sẵn', availabilityStatus: 'available' }
  );
  assert.ok(single.autoProposal);

  const app = express();
  app.use(express.json());
  const authenticate = (req, _res, next) => {
    req.auth = { user: { id: currentRole === 'admin' ? ADMIN_ID : SALE_ID, role: currentRole } };
    next();
  };
  const verifyCsrf = (req, _res, next) => {
    if (req.get('x-csrf-token') !== 'ok') return next(new ApiError(403, 'CSRF_INVALID', 'Invalid CSRF'));
    return next();
  };
  app.use('/api/v1', createVehiclesRouter({ service, authenticate, verifyCsrf }));
  app.use((err, _req, res, _next) => {
    res.status(err.status || 500).json({ error: { code: err.code, message: err.message, details: err.details } });
  });

  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;

  // Multipart upload via FormData
  const xlsxBuf = buildXlsxFromRows([
    TEMPLATE_HEADERS,
    ['PMF-HTTP-1', 'VIN-HTTP-1', 'ENG-HTTP-1', 'EV-TIT-4X4', '', 'TRANG', '', 'Sẵn', 2026, '2026-12-01', 'Kho 1', 'Test multipart'],
  ]);
  const form = new FormData();
  form.append(
    'file',
    new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'vehicles.xlsx'
  );

  currentRole = 'sale';
  const salePreview = await fetch(`${baseUrl}/vehicle-imports/preview`, {
    method: 'POST',
    headers: { 'x-csrf-token': 'ok' },
    body: form,
  });
  assert.equal(salePreview.status, 403);

  currentRole = 'admin';
  const form2 = new FormData();
  form2.append(
    'file',
    new Blob([xlsxBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'vehicles.xlsx'
  );
  const previewRes = await fetch(`${baseUrl}/vehicle-imports/preview`, {
    method: 'POST',
    headers: { 'x-csrf-token': 'ok' },
    body: form2,
  });
  assert.equal(previewRes.status, 200);
  const previewJson = await previewRes.json();
  assert.equal(previewJson.data.canCommit, true);
  assert.equal(previewJson.data.validRows, 1);

  const importId = previewJson.data.importId;

  // Non-admin denied on GET /vehicle-imports/:id and POST /commit
  currentRole = 'sale';
  const saleGet = await fetch(`${baseUrl}/vehicle-imports/${importId}`);
  assert.equal(saleGet.status, 403);

  const saleCommit = await fetch(`${baseUrl}/vehicle-imports/${importId}/commit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-csrf-token': 'ok', 'idempotency-key': randomUUID() },
    body: JSON.stringify({}),
  });
  assert.equal(saleCommit.status, 403);

  // Admin GET /vehicle-imports/:id
  currentRole = 'admin';
  const getRes = await fetch(`${baseUrl}/vehicle-imports/${importId}`);
  assert.equal(getRes.status, 200);
  const getJson = await getRes.json();
  assert.equal(getJson.data.importId, importId);
  assert.equal(getJson.data.status, 'preview');
  assert.equal(getJson.data.rows.length, 1);

  // Admin commit
  const commitRes = await fetch(`${baseUrl}/vehicle-imports/${importId}/commit`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-csrf-token': 'ok',
      'idempotency-key': randomUUID(),
    },
    body: JSON.stringify({}),
  });
  assert.equal(commitRes.status, 200);
  const commitJson = await commitRes.json();
  assert.equal(commitJson.data.status, 'confirmed');
  assert.equal(commitJson.data.createdCount, 1);
  assert.equal(commitJson.data.autoProposals.length, 1);
  assert.equal(state.vehicles.length, 1);
  assert.equal(state.vehicles[0].vin, 'VIN-HTTP-1');
});

test('createVehicleImportStore issues parameterized queries for all operations', async () => {
  const calls = [];
  const db = {
    async query(sql, params) {
      calls.push({ sql, params });
      if (sql.includes('INSERT INTO public.vehicle_imports')) {
        return { rows: [{ id: randomUUID(), status: 'preview' }] };
      }
      if (sql.includes('INSERT INTO public.vehicles')) {
        return { rows: [{ id: randomUUID(), availability_status: 'available' }] };
      }
      return { rows: [] };
    },
    async transaction(fn) {
      return fn(db);
    },
  };

  const store = createVehicleImportStore(db);
  await store.loadCatalogLookup(db);
  await store.findExistingVins(db, ['VIN1']);
  await store.findExistingInternalCodes(db, ['INT1']);
  await store.createPreview(db, {
    uploadedBy: ADMIN_ID,
    sourceFileId: null,
    rows: [{ rowNumber: 1, parsedData: { vin: 'VIN1' }, validationErrors: [] }],
  });
  await store.getImport(db, ADMIN_ID, true);
  await store.getImportRows(db, ADMIN_ID);
  await store.markConfirmed(db, ADMIN_ID, ADMIN_ID);
  await store.linkRowVehicle(db, ADMIN_ID, ADMIN_ID);
  await store.insertVehicle(
    db,
    { variantId: VARIANT_ID, colorId: COLOR_WHITE_ID, vin: 'VIN1', sourceStatus: 'Sẵn', availabilityStatus: 'available' },
    ADMIN_ID
  );

  assert.ok(calls.some(c => c.sql.includes('FROM public.vehicle_variants')));
  assert.ok(calls.some(c => c.sql.includes('FROM public.vehicles WHERE vin = ANY($1::text[])')));
  assert.ok(calls.some(c => c.sql.includes('FROM public.vehicles WHERE internal_code = ANY($1::text[])')));
  assert.ok(calls.some(c => c.sql.includes('INSERT INTO public.vehicle_imports')));
  assert.ok(calls.some(c => c.sql.includes('INSERT INTO public.vehicle_import_rows')));
  assert.ok(calls.some(c => c.sql.includes('FOR UPDATE')));
  assert.ok(calls.some(c => c.sql.includes('INSERT INTO public.vehicle_status_history')));
});
