const { escapeLike, SEARCH_TYPES } = require('./validation');

const TASK_KINDS = [
  'pending_allocations',
  'pending_payments',
  'pending_approvals',
  'assigned_registrations',
  'draft_handovers',
];

function resolveClient(client, fallbackDb) {
  const runner = client || fallbackDb;
  if (!runner || typeof runner.query !== 'function') {
    throw new TypeError('Database client with query() is required');
  }
  return runner;
}

function netMoney(receipts, refunds) {
  const cents = value => {
    const match = /^(\d+)\.(\d{2})$/.exec(value);
    if (!match) throw new TypeError('Invalid monetary aggregate');
    return BigInt(match[1]) * 100n + BigInt(match[2]);
  };
  const net = cents(receipts) - cents(refunds);
  const absolute = net < 0n ? -net : net;
  return `${net < 0n ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`;
}

function appendDateBounds(where, values, columnExpr, { from, to }) {
  if (from !== undefined) {
    values.push(from);
    where.push(`${columnExpr} >= $${values.length}::date`);
  }
  if (to !== undefined) {
    values.push(to);
    where.push(`${columnExpr} <= $${values.length}::date`);
  }
}

function assertValidScope(scope, allowedKinds) {
  if (!scope || !allowedKinds.includes(scope.kind)) {
    throw new Error('Invalid reporting scope');
  }
  if (scope.kind !== 'all' && (typeof scope.userId !== 'string' || !scope.userId)) {
    throw new Error('Scoped query requires userId');
  }
}

function createReportingStore(db) {
  if (!db || typeof db.query !== 'function') {
    throw new TypeError('Database is required');
  }

  return {
    async stockSummary(client) {
      const runner = resolveClient(client, db);
      const res = await runner.query(
        `SELECT COUNT(*)::int AS delivered
         FROM public.vehicles
         WHERE availability_status = 'delivered'`
      );
      return {
        delivered: Number(res.rows[0]?.delivered ?? 0),
        asOf: new Date().toISOString(),
      };
    },

    async ordersByStatus(client, { scope, from, to }) {
      const runner = resolveClient(client, db);
      assertValidScope(scope, ['all', 'sale']);
      const values = [];
      const where = [];
      if (scope.kind === 'sale') {
        values.push(scope.userId);
        where.push(`o.sale_id = $${values.length}::uuid`);
      }
      appendDateBounds(where, values, 'o.created_at::date', { from, to });
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const res = await runner.query(
        `SELECT o.status, COUNT(*)::int AS count
         FROM public.sales_orders o
         ${clause}
         GROUP BY o.status
         ORDER BY o.status ASC`,
        values
      );
      return res.rows.map((row) => ({
        status: row.status,
        count: Number(row.count),
      }));
    },

    async pendingPayments(client, { scope, from, to }) {
      const runner = resolveClient(client, db);
      assertValidScope(scope, ['all', 'sale']);
      const values = [];
      const where = [`pr.status = 'pending'`];
      if (scope.kind === 'sale') {
        values.push(scope.userId);
        where.push(`o.sale_id = $${values.length}::uuid`);
      }
      appendDateBounds(where, values, 'pr.created_at::date', { from, to });
      const res = await runner.query(
        `SELECT
           COUNT(*)::int AS count,
           COALESCE(SUM(pr.amount), 0)::numeric(18,2)::text AS total_amount
         FROM public.payment_requests pr
         JOIN public.sales_orders o ON o.id = pr.order_id
         WHERE ${where.join(' AND ')}`,
        values
      );
      const row = res.rows[0] || { count: 0, total_amount: '0.00' };
      return {
        count: Number(row.count ?? 0),
        totalAmount: String(row.total_amount ?? '0.00'),
      };
    },

    async overdueRegistrations(client, { scope }) {
      const runner = resolveClient(client, db);
      assertValidScope(scope, ['all', 'sale', 'assigned']);
      const values = [];
      const where = [
        `rc.status NOT IN ('completed', 'cancelled')`,
        `rc.estimated_completion_date < CURRENT_DATE`,
      ];
      if (scope.kind === 'sale') {
        values.push(scope.userId);
        where.push(`o.sale_id = $${values.length}::uuid`);
      } else if (scope.kind === 'assigned') {
        values.push(scope.userId);
        where.push(`rc.assigned_to = $${values.length}::uuid`);
      }
      const res = await runner.query(
        `SELECT COUNT(*)::int AS count
         FROM public.registration_cases rc
         JOIN public.sales_orders o ON o.id = rc.order_id
         WHERE ${where.join(' AND ')}`,
        values
      );
      return { count: Number(res.rows[0]?.count ?? 0) };
    },

    async myTasks(client, { actorId, taskKinds, limit = 20 }) {
      const runner = resolveClient(client, db);
      if (!Array.isArray(taskKinds)) {
        throw new TypeError('taskKinds must be an array');
      }
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new RangeError('limit must be an integer between 1 and 100');
      }
      const seen = new Set();
      const tasks = [];

      for (const kind of taskKinds) {
        if (!TASK_KINDS.includes(kind)) {
          throw new Error(`Unsupported task kind: ${kind}`);
        }
        if (seen.has(kind)) continue;
        seen.add(kind);

        if (kind === 'pending_allocations') {
          const res = await runner.query(
            `SELECT ar.id, o.order_code, ar.status
             FROM public.allocation_requests ar
             JOIN public.sales_orders o ON o.id = ar.order_id
             WHERE ar.status = 'pending'
             ORDER BY ar.requested_at ASC, ar.id ASC
             LIMIT $1`,
            [limit]
          );
          for (const row of res.rows) {
            tasks.push({
              type: 'pending_allocations',
              id: row.id,
              title: row.order_code,
              status: row.status,
            });
          }
        } else if (kind === 'pending_payments') {
          const res = await runner.query(
            `SELECT pr.id, o.order_code, pr.payment_type, pr.status
             FROM public.payment_requests pr
             JOIN public.sales_orders o ON o.id = pr.order_id
             WHERE pr.status = 'pending'
             ORDER BY pr.created_at ASC, pr.id ASC
             LIMIT $1`,
            [limit]
          );
          for (const row of res.rows) {
            tasks.push({
              type: 'pending_payments',
              id: row.id,
              title: `${row.order_code} (${row.payment_type})`,
              status: row.status,
            });
          }
        } else if (kind === 'pending_approvals') {
          const res = await runner.query(
            `SELECT a.id, a.request_type, o.order_code, a.status
             FROM public.approval_requests a
             LEFT JOIN public.sales_orders o ON o.id = a.order_id
             WHERE a.status = 'pending'
             ORDER BY a.created_at ASC, a.id ASC
             LIMIT $1`,
            [limit]
          );
          for (const row of res.rows) {
            tasks.push({
              type: 'pending_approvals',
              id: row.id,
              title: row.order_code ? `${row.request_type} (${row.order_code})` : row.request_type,
              status: row.status,
            });
          }
        } else if (kind === 'assigned_registrations') {
          if (typeof actorId !== 'string' || !actorId) {
            throw new Error('actorId is required for assigned_registrations');
          }
          const res = await runner.query(
            `SELECT rc.id, o.order_code, rc.status
             FROM public.registration_cases rc
             JOIN public.sales_orders o ON o.id = rc.order_id
             WHERE rc.assigned_to = $1::uuid
               AND rc.status NOT IN ('completed', 'cancelled')
             ORDER BY rc.estimated_completion_date ASC NULLS LAST, rc.id ASC
             LIMIT $2`,
            [actorId, limit]
          );
          for (const row of res.rows) {
            tasks.push({
              type: 'assigned_registrations',
              id: row.id,
              title: row.order_code,
              status: row.status,
            });
          }
        } else if (kind === 'draft_handovers') {
          if (typeof actorId !== 'string' || !actorId) {
            throw new Error('actorId is required for draft_handovers');
          }
          const res = await runner.query(
            `SELECT h.id, o.order_code, h.status
             FROM public.handovers h
             JOIN public.sales_orders o ON o.id = h.order_id
             WHERE h.sale_id = $1::uuid
               AND h.status = 'draft'
             ORDER BY h.created_at ASC, h.id ASC
             LIMIT $2`,
            [actorId, limit]
          );
          for (const row of res.rows) {
            tasks.push({
              type: 'draft_handovers',
              id: row.id,
              title: row.order_code,
              status: row.status,
            });
          }
        }
      }

      return tasks;
    },

    async search(client, { q, allowedTypes, scopes, page, pageSize }) {
      const runner = resolveClient(client, db);
      if (!Array.isArray(allowedTypes) || !allowedTypes.length) {
        return { rows: [], total: 0 };
      }

      const pattern = `%${escapeLike(q)}%`;
      const values = [pattern];
      const branches = [];

      for (const type of allowedTypes) {
        if (!SEARCH_TYPES.includes(type)) {
          throw new Error(`Unsupported search type: ${type}`);
        }
        const scope = scopes?.[type];
        if (type === 'order') {
          assertValidScope(scope, ['all', 'sale']);
          let scopeClause = '';
          if (scope.kind === 'sale') {
            values.push(scope.userId);
            scopeClause = ` AND o.sale_id = $${values.length}::uuid`;
          }
          branches.push(
            `SELECT 'order'::text AS type,
                    o.id,
                    o.order_code::text AS label,
                    o.status::text AS status,
                    ('/orders/' || o.id::text) AS target_path
             FROM public.sales_orders o
             WHERE o.order_code ILIKE $1 ESCAPE '\\'${scopeClause}`
          );
        } else if (type === 'customer') {
          assertValidScope(scope, ['all', 'sale', 'createdBy']);
          let scopeClause = '';
          if (scope.kind === 'sale') {
            values.push(scope.userId);
            const idx = values.length;
            scopeClause = ` AND (c.created_by = $${idx}::uuid OR EXISTS (SELECT 1 FROM public.sales_orders so WHERE so.customer_id = c.id AND so.sale_id = $${idx}::uuid))`;
          } else if (scope.kind === 'createdBy') {
            values.push(scope.userId);
            scopeClause = ` AND c.created_by = $${values.length}::uuid`;
          }
          branches.push(
            `SELECT 'customer'::text AS type,
                    c.id,
                    c.legal_name::text AS label,
                    NULL::text AS status,
                    ('/customers/' || c.id::text) AS target_path
             FROM public.customers c
             WHERE c.legal_name ILIKE $1 ESCAPE '\\'${scopeClause}`
          );
        } else if (type === 'vehicle') {
          assertValidScope(scope, ['all']);
          branches.push(
            `SELECT 'vehicle'::text AS type,
                    v.id,
                    COALESCE(v.vin, v.engine_number, v.id::text)::text AS label,
                    v.availability_status::text AS status,
                    ('/vehicles/' || v.id::text) AS target_path
             FROM public.vehicles v
             WHERE (v.vin ILIKE $1 ESCAPE '\\' OR v.engine_number ILIKE $1 ESCAPE '\\')`
          );
        } else if (type === 'model') {
          assertValidScope(scope, ['all']);
          branches.push(
            `SELECT 'model'::text AS type,
                    m.id,
                    (m.code || ' - ' || m.name)::text AS label,
                    (CASE WHEN m.is_active THEN 'active' ELSE 'inactive' END)::text AS status,
                    ('/vehicle-models/' || m.id::text) AS target_path
             FROM public.vehicle_models m
             WHERE (m.code ILIKE $1 ESCAPE '\\' OR m.name ILIKE $1 ESCAPE '\\')`
          );
        }
      }

      const offset = (page - 1) * pageSize;
      values.push(pageSize, offset);
      const limitParam = `$${values.length - 1}`;
      const offsetParam = `$${values.length}`;

      const sql = `WITH results AS (
        ${branches.join('\n        UNION ALL\n        ')}
      ),
      total_cte AS (
        SELECT COUNT(*)::int AS total FROM results
      ),
      paged AS (
        SELECT type, id, label, status, target_path
        FROM results
        ORDER BY type ASC, label ASC, id ASC
        LIMIT ${limitParam} OFFSET ${offsetParam}
      )
      SELECT t.total, p.type, p.id, p.label, p.status, p.target_path
      FROM total_cte t
      LEFT JOIN paged p ON true`;

      const res = await runner.query(sql, values);
      const total = Number(res.rows[0]?.total ?? 0);
      const rows = res.rows
        .filter((row) => row.id !== null && row.id !== undefined)
        .map((row) => ({
          type: row.type,
          id: row.id,
          label: row.label,
          status: row.status,
          targetPath: row.target_path,
        }));

      return { rows, total };
    },

    async salesReport(client, { scope, from, to, saleId }) {
      const runner = resolveClient(client, db);
      assertValidScope(scope, ['all', 'sale']);
      const values = [];
      const where = [];

      if (scope.kind === 'sale') {
        values.push(scope.userId);
        where.push(`o.sale_id = $${values.length}::uuid`);
      } else if (saleId) {
        values.push(saleId);
        where.push(`o.sale_id = $${values.length}::uuid`);
      }
      appendDateBounds(where, values, 'o.created_at::date', { from, to });

      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const res = await runner.query(
        `SELECT
           o.sale_id,
           COUNT(*)::int AS order_count,
           COUNT(*) FILTER (
             WHERE h.status = 'completed'
                OR hv.availability_status = 'delivered'
                OR EXISTS (
                  SELECT 1
                  FROM public.vehicle_allocations va
                  JOIN public.vehicles v ON v.id = va.vehicle_id
                  WHERE va.order_id = o.id
                    AND va.released_at IS NULL
                    AND v.availability_status = 'delivered'
                )
           )::int AS completed_vehicles,
           COALESCE(SUM(o.sale_price), 0)::numeric(18,2)::text AS sales_amount
         FROM public.sales_orders o
         LEFT JOIN public.handovers h ON h.order_id = o.id
         LEFT JOIN public.vehicles hv ON hv.id = h.vehicle_id
         ${clause}
         GROUP BY o.sale_id
         ORDER BY o.sale_id ASC`,
        values
      );

      return res.rows.map((row) => ({
        saleId: row.sale_id,
        orderCount: Number(row.order_count),
        completedVehicles: Number(row.completed_vehicles),
        salesAmount: String(row.sales_amount),
      }));
    },

    /**
     * Descriptive statistics for exactly one Sale account. `from` is inclusive
     * and `toExclusive` is exclusive, both interpreted at midnight in
     * Asia/Ho_Chi_Minh by PostgreSQL so the server's own timezone cannot shift
     * calendar-boundary records.
     */
    async personalSalesStats(client, { saleId, from, toExclusive }) {
      const runner = resolveClient(client, db);
      if (typeof saleId !== 'string' || !saleId) {
        throw new TypeError('saleId is required');
      }
      if (
        typeof from !== 'string' ||
        typeof toExclusive !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(from) ||
        !/^\d{4}-\d{2}-\d{2}$/.test(toExclusive)
      ) {
        throw new TypeError('from and toExclusive must be ISO calendar dates');
      }

      const res = await runner.query(
        `WITH bounds AS (
           SELECT
             ($2::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS starts_at,
             ($3::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS ends_at
         )
         SELECT
           (
             SELECT COUNT(*)::int
             FROM public.sales_orders o
             CROSS JOIN bounds b
             WHERE o.sale_id = $1::uuid
               AND o.created_at >= b.starts_at
               AND o.created_at < b.ends_at
           ) AS orders_created,
           (
             SELECT COALESCE(SUM(o.sale_price), 0)::numeric(18,2)::text
             FROM public.sales_orders o
             CROSS JOIN bounds b
             WHERE o.sale_id = $1::uuid
               AND o.created_at >= b.starts_at
               AND o.created_at < b.ends_at
           ) AS listed_order_amount,
           (
             SELECT COALESCE(SUM(pc.confirmed_amount), 0)
             FROM public.payment_confirmations pc
             JOIN public.payment_requests pr ON pr.id = pc.payment_request_id
             JOIN public.sales_orders o ON o.id = pr.order_id
             CROSS JOIN bounds b
             WHERE o.sale_id = $1::uuid AND pr.status = 'confirmed'
               AND pc.decision = 'confirmed'
               AND pc.decided_at >= b.starts_at AND pc.decided_at < b.ends_at
           )::numeric(18,2)::text AS confirmed_receipts,
           (
             SELECT COALESCE(SUM(pa.amount), 0)
             FROM public.payment_adjustments pa
             JOIN public.payment_requests pr ON pr.id = pa.payment_request_id
             JOIN public.sales_orders o ON o.id = pr.order_id
             CROSS JOIN bounds b
             WHERE o.sale_id = $1::uuid AND pa.status = 'settled'
               AND pa.adjustment_type = 'refund'
               AND NULLIF(to_jsonb(pa)->>'settled_at', '')::timestamptz >= b.starts_at
               AND NULLIF(to_jsonb(pa)->>'settled_at', '')::timestamptz < b.ends_at
           )::numeric(18,2)::text AS settled_refunds,
           EXISTS (
             SELECT 1 FROM public.payment_requests pr
             JOIN public.sales_orders o ON o.id = pr.order_id
             LEFT JOIN public.payment_confirmations pc ON pc.payment_request_id = pr.id AND pc.decision = 'confirmed'
             WHERE o.sale_id = $1::uuid AND pr.status = 'confirmed'
             GROUP BY pr.id HAVING COUNT(pc.id) <> 1 OR COUNT(pc.confirmed_amount) <> 1
               OR BOOL_OR(pc.confirmed_amount <= 0 OR pc.confirmed_amount <> pr.amount)
           ) AS ambiguous_confirmations,
           EXISTS (
             SELECT 1 FROM public.payment_adjustments pa
             JOIN public.payment_requests pr ON pr.id = pa.payment_request_id
             JOIN public.sales_orders o ON o.id = pr.order_id
             WHERE o.sale_id = $1::uuid AND pa.status = 'settled'
               AND (pa.amount IS NULL OR pa.amount <= 0
                 OR pa.adjustment_type IS NULL OR pa.adjustment_type NOT IN ('refund', 'internal_allocation')
                 OR NULLIF(to_jsonb(pa)->>'settled_at', '') IS NULL)
           ) AS ambiguous_adjustments,
           (
             SELECT COUNT(*)::int
             FROM public.handovers h
             CROSS JOIN bounds b
             WHERE h.sale_id = $1::uuid
               AND h.status = 'delivered'
               AND h.handover_at >= b.starts_at
               AND h.handover_at < b.ends_at
           ) AS handovers_delivered
         `,
        [saleId, from, toExclusive]
      );
      const row = res.rows[0] || {};
      const receipts = String(row.confirmed_receipts ?? '0.00');
      const refunds = String(row.settled_refunds ?? '0.00');
      return {
        ordersCreated: Number(row.orders_created ?? 0),
        listedOrderAmount: String(row.listed_order_amount ?? '0.00'),
        confirmedReceipts: row.ambiguous_confirmations || row.ambiguous_adjustments ? null : receipts,
        settledRefunds: row.ambiguous_confirmations || row.ambiguous_adjustments ? null : refunds,
        netReceipts: row.ambiguous_confirmations || row.ambiguous_adjustments ? null : netMoney(receipts, refunds),
        handoversDelivered: Number(row.handovers_delivered ?? 0),
      };
    },

    async stockByStatus(client) {
      const runner = resolveClient(client, db);
      const res = await runner.query(
        `SELECT availability_status AS status, COUNT(*)::int AS count
         FROM public.vehicles
         GROUP BY availability_status
         ORDER BY availability_status`
      );
      return res.rows.map((row) => ({
        status: row.status,
        count: Number(row.count),
      }));
    },
  };
}

module.exports = { createReportingStore, TASK_KINDS };
