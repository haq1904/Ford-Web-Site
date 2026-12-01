function createVehicleImportStore(db) {
  if (!db || typeof db.query !== 'function' || typeof db.transaction !== 'function') {
    throw new TypeError('Database is required for vehicle import store');
  }

  return {
    async loadCatalogLookup(client) {
      const executor = client || db;
      const [variantsResult, colorsResult, pairsResult] = await Promise.all([
        executor.query(
          `SELECT vv.id, vv.model_id, vv.model_code, vv.name, vv.is_active, vm.is_active AS model_is_active
           FROM public.vehicle_variants vv
           JOIN public.vehicle_models vm ON vm.id = vv.model_id`
        ),
        executor.query(
          `SELECT id, code, name, is_active
           FROM public.colors`
        ),
        executor.query(
          `SELECT variant_id, color_id, is_active
           FROM public.variant_colors`
        ),
      ]);

      return {
        variants: variantsResult.rows,
        colors: colorsResult.rows,
        variantColors: pairsResult.rows,
      };
    },

    async findExistingVins(client, vins) {
      if (!Array.isArray(vins) || vins.length === 0) return new Set();
      const executor = client || db;
      const { rows } = await executor.query(
        `SELECT vin FROM public.vehicles WHERE vin = ANY($1::text[])`,
        [vins]
      );
      return new Set(rows.map(r => r.vin));
    },

    async findExistingInternalCodes(client, codes) {
      if (!Array.isArray(codes) || codes.length === 0) return new Set();
      const executor = client || db;
      const { rows } = await executor.query(
        `SELECT internal_code FROM public.vehicles WHERE internal_code = ANY($1::text[])`,
        [codes]
      );
      return new Set(rows.map(r => r.internal_code));
    },

    async createPreview(client, { uploadedBy, sourceFileId = null, rows }) {
      const executor = client || db;
      const { rows: impRows } = await executor.query(
        `INSERT INTO public.vehicle_imports (uploaded_by, source_file_id, status)
         VALUES ($1, $2, 'preview')
         RETURNING *`,
        [uploadedBy, sourceFileId]
      );
      const importRecord = impRows[0];

      if (!Array.isArray(rows) || rows.length === 0) {
        return { importRecord, rows: [] };
      }

      const rowNumbers = rows.map(r => r.rowNumber);
      const parsedPayloads = rows.map(r => JSON.stringify(r.parsedData || {}));
      const validationErrors = rows.map(r => JSON.stringify(r.validationErrors || []));

      const { rows: insertedRows } = await executor.query(
        `INSERT INTO public.vehicle_import_rows (import_id, row_number, parsed_data, validation_errors)
         SELECT $1, t.row_number, t.parsed_data, t.validation_errors
         FROM unnest($2::integer[], $3::jsonb[], $4::jsonb[]) AS t(row_number, parsed_data, validation_errors)
         RETURNING *`,
        [importRecord.id, rowNumbers, parsedPayloads, validationErrors]
      );

      insertedRows.sort((a, b) => a.row_number - b.row_number);
      return { importRecord, rows: insertedRows };
    },

    async getImport(client, importId, lock = false) {
      const executor = client || db;
      const { rows } = await executor.query(
        `SELECT * FROM public.vehicle_imports WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
        [importId]
      );
      return rows[0] || null;
    },

    async getImportRows(client, importId) {
      const executor = client || db;
      const { rows } = await executor.query(
        `SELECT * FROM public.vehicle_import_rows WHERE import_id = $1 ORDER BY row_number ASC`,
        [importId]
      );
      return rows;
    },

    async markConfirmed(client, importId, actorId) {
      const executor = client || db;
      const { rows } = await executor.query(
        `UPDATE public.vehicle_imports
         SET status = 'confirmed', confirmed_by = $2, confirmed_at = now()
         WHERE id = $1
         RETURNING *`,
        [importId, actorId]
      );
      return rows[0] || null;
    },

    async linkRowVehicle(client, rowId, vehicleId) {
      const executor = client || db;
      const { rows } = await executor.query(
        `UPDATE public.vehicle_import_rows
         SET vehicle_id = $2
         WHERE id = $1
         RETURNING *`,
        [rowId, vehicleId]
      );
      return rows[0] || null;
    },

    async insertVehicle(client, data, actorId) {
      const executor = client || db;
      const { rows } = await executor.query(
        `INSERT INTO public.vehicles (
           variant_id,
           color_id,
           internal_code,
           vin,
           engine_number,
           model_year,
           source_status,
           availability_status,
           actual_arrival_date,
           location,
           note
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         RETURNING *`,
        [
          data.variantId,
          data.colorId,
          data.internalCode ?? null,
          data.vin,
          data.engineNumber ?? null,
          data.modelYear ?? null,
          data.sourceStatus,
          data.availabilityStatus,
          data.actualArrivalDate ?? null,
          data.location ?? null,
          data.note ?? null,
        ]
      );
      const vehicle = rows[0];
      await executor.query(
        `INSERT INTO public.vehicle_status_history (
           vehicle_id, old_status, new_status, changed_by, reason, changed_at
         ) VALUES ($1, NULL, $2, $3, $4, now())`,
        [vehicle.id, vehicle.availability_status, actorId, data.historyReason ?? 'Import Excel']
      );
      return vehicle;
    },
  };
}

module.exports = { createVehicleImportStore };
