const { foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');

const HEADER_COLUMN_LIST = [
  'id',
  'created_at',
  'updated_at',
  'request_number',
  'ship_to',
  'document_send_to',
  'offset_amount',
  'deduct_amount',
  'actual_paid',
  'bank_details',
  "to_char(request_date, 'YYYY-MM-DD') AS request_date",
  'status',
  'created_by',
  'exported_at',
  'note',
  'version',
];

const HEADER_COLUMNS = HEADER_COLUMN_LIST.join(', ');

const QUALIFIED_HEADER_COLUMNS = HEADER_COLUMN_LIST.map(col =>
  col.startsWith('to_char(') ? "to_char(r.request_date, 'YYYY-MM-DD') AS request_date" : `r.${col}`
).join(', ');

const ITEM_COLUMNS = [
  'id',
  'created_at',
  'updated_at',
  'request_id',
  'variant_id',
  'color_id',
  'model_code_snapshot',
  'model_description_snapshot',
  'color_code_snapshot',
  'color_description_snapshot',
  'quantity',
  'ws_price',
  'line_total',
].join(', ');

const UPDATABLE_COLUMN_MAP = {
  shipTo: { column: 'ship_to', cast: '' },
  documentSendTo: { column: 'document_send_to', cast: '' },
  offsetAmount: { column: 'offset_amount', cast: '' },
  deductAmount: { column: 'deduct_amount', cast: '' },
  actualPaid: { column: 'actual_paid', cast: '' },
  bankDetails: { column: 'bank_details', cast: '' },
  requestDate: { column: 'request_date', cast: '::date' },
  note: { column: 'note', cast: '' },
};

async function insertItems(client, requestId, items) {
  const inserted = [];
  for (const item of items) {
    const result = await client.query(
      `INSERT INTO public.ford_order_request_items (
        request_id,
        variant_id,
        color_id,
        model_code_snapshot,
        model_description_snapshot,
        color_code_snapshot,
        color_description_snapshot,
        quantity,
        ws_price,
        line_total
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      RETURNING ${ITEM_COLUMNS}`,
      [
        requestId,
        item.variantId,
        item.colorId,
        item.modelCodeSnapshot,
        item.modelDescriptionSnapshot,
        item.colorCodeSnapshot,
        item.colorDescriptionSnapshot,
        item.quantity,
        item.wsPrice,
        item.lineTotal,
      ]
    );
    inserted.push(result.rows[0]);
  }
  return inserted;
}

function createFordOrderStore(db) {
  if (!db || typeof db.query !== 'function') {
    throw new TypeError('Database query interface is required');
  }

  return {
    async list(client, filters = {}) {
      const runner = client || db;
      const conditions = [];
      const values = [];
      if (filters.status !== undefined) {
        values.push(filters.status);
        conditions.push(`r.status = $${values.length}`);
      }
      if (filters.from !== undefined) {
        values.push(filters.from);
        conditions.push(`r.request_date >= $${values.length}::date`);
      }
      if (filters.to !== undefined) {
        values.push(filters.to);
        conditions.push(`r.request_date <= $${values.length}::date`);
      }
      if (filters.q !== undefined) {
        const cleanQ = String(filters.q).trim();
        values.push(cleanQ);
        const qIdx = values.length;
        const foldedQ = foldSearchText(cleanQ);
        let foldedExpr = `lower($${qIdx})`;
        if (foldedQ && foldedQ !== cleanQ.toLowerCase()) {
          values.push(foldedQ);
          foldedExpr = `$${values.length}`;
        }
        conditions.push(`(position(lower($${qIdx}) in lower(coalesce(r.request_number,''))) > 0 OR position(lower($${qIdx}) in lower(coalesce(r.note,''))) > 0 OR position(${foldedExpr} in ${foldVietnameseSql('r.note')}) > 0 OR position(lower($${qIdx}) in lower(coalesce(r.created_by::text,''))) > 0 OR position(lower($${qIdx}) in lower(coalesce(u.username,''))) > 0 OR position(${foldedExpr} in ${foldVietnameseSql('u.full_name')}) > 0 OR EXISTS (SELECT 1 FROM public.ford_order_request_items i WHERE i.request_id=r.id AND (position(lower($${qIdx}) in lower(concat_ws(' ', i.model_code_snapshot, i.model_description_snapshot, i.color_code_snapshot, i.color_description_snapshot))) > 0 OR position(${foldedExpr} in ${foldVietnameseSql("concat_ws(' ', i.model_code_snapshot, i.model_description_snapshot, i.color_code_snapshot, i.color_description_snapshot)")}) > 0)))`);
      }
      const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
      const pageSize = filters.pageSize ?? 20;
      const offset = filters.offset ?? ((filters.page ? filters.page - 1 : 0) * pageSize);

      const countResult = await runner.query(
        `SELECT count(*)::int AS total
         FROM public.ford_order_requests r
         LEFT JOIN public.users u ON u.id = r.created_by${where}`,
        values
      );
      const dataResult = await runner.query(
        `SELECT ${QUALIFIED_HEADER_COLUMNS}
         FROM public.ford_order_requests r
         LEFT JOIN public.users u ON u.id = r.created_by${where}
         ORDER BY r.request_date DESC, r.created_at DESC, r.id DESC
         LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
        [...values, pageSize, offset]
      );
      return { rows: dataResult.rows, total: countResult.rows[0].total };
    },

    async get(client, id, lock = false) {
      const runner = client || db;
      const result = await runner.query(
        `SELECT ${HEADER_COLUMNS}
         FROM public.ford_order_requests
         WHERE id = $1${lock ? ' FOR UPDATE' : ''}`,
        [id]
      );
      return result.rows[0];
    },

    async getItems(client, requestId) {
      const runner = client || db;
      const result = await runner.query(
        `SELECT ${ITEM_COLUMNS}
         FROM public.ford_order_request_items
         WHERE request_id = $1
         ORDER BY id ASC`,
        [requestId]
      );
      return result.rows;
    },

    async resolveVariantColor(client, variantId, colorId) {
      const runner = client || db;
      const result = await runner.query(
        `SELECT
          vc.variant_id AS "variantId",
          vc.color_id AS "colorId",
          vv.model_code AS "modelCode",
          COALESCE(NULLIF(BTRIM(vv.description), ''), vv.name) AS "modelDescription",
          c.code AS "colorCode",
          c.name AS "colorDescription"
         FROM public.variant_colors vc
         JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
         JOIN public.vehicle_models vm ON vm.id = vv.model_id
         JOIN public.colors c ON c.id = vc.color_id
         WHERE vc.variant_id = $1
           AND vc.color_id = $2
           AND vc.catalog_status IN ('active', 'procurement_only')
           AND vv.catalog_status IN ('active', 'procurement_only')
           AND vm.catalog_status IN ('active', 'procurement_only')
           AND c.is_active = true`,
        [variantId, colorId]
      );
      return result.rows[0];
    },

    async create(client, header, items) {
      const headerResult = await client.query(
        `INSERT INTO public.ford_order_requests (
          request_number,
          ship_to,
          document_send_to,
          offset_amount,
          deduct_amount,
          actual_paid,
          bank_details,
          request_date,
          status,
          created_by,
          note
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,$11)
        RETURNING ${HEADER_COLUMNS}`,
        [
          header.requestNumber,
          header.shipTo ?? null,
          header.documentSendTo ?? null,
          header.offsetAmount ?? null,
          header.deductAmount ?? null,
          header.actualPaid ?? null,
          header.bankDetails ?? null,
          header.requestDate,
          header.status,
          header.createdBy,
          header.note ?? null,
        ]
      );
      const row = headerResult.rows[0];
      const insertedItems = await insertItems(client, row.id, items);
      return { row, items: insertedItems };
    },

    async update(client, id, expectedVersion, fields = {}, items = undefined) {
      const values = [id, expectedVersion];
      const sets = [];
      for (const [key, value] of Object.entries(fields)) {
        const spec = UPDATABLE_COLUMN_MAP[key];
        if (!spec) throw new Error(`Unsupported update field: ${key}`);
        values.push(value);
        sets.push(`${spec.column} = $${values.length}${spec.cast}`);
      }
      if (!sets.length) {
        sets.push('updated_at = now()');
      }
      const headerResult = await client.query(
        `UPDATE public.ford_order_requests
         SET ${sets.join(', ')}
         WHERE id = $1 AND version = $2
         RETURNING ${HEADER_COLUMNS}`,
        values
      );
      const row = headerResult.rows[0];
      if (!row) return null;

      let nextItems;
      if (items !== undefined) {
        await client.query(
          'DELETE FROM public.ford_order_request_items WHERE request_id = $1',
          [id]
        );
        nextItems = await insertItems(client, id, items);
      } else {
        nextItems = await this.getItems(client, id);
      }
      return { row, items: nextItems };
    },

    async markExported(client, id, expectedVersion) {
      const result = await client.query(
        `UPDATE public.ford_order_requests
         SET exported_at = now()
         WHERE id = $1 AND version = $2
         RETURNING ${HEADER_COLUMNS}`,
        [id, expectedVersion]
      );
      return result.rows[0] || null;
    },
  };
}

module.exports = { createFordOrderStore };
