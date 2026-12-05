const { ApiError } = require('../../shared/errors');
const { escapeLike, foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');
// All financial writers must lock sales_orders first, then payment_requests by id.
function createRefundStore(db) {
  return {
    async order(client, id, lock = false) {
      return (await (client || db).query(`SELECT * FROM public.sales_orders WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0] || null;
    },
    async get(client, id, lock = false) {
      return (await (client || db).query(`SELECT r.*,r.amount::text AS amount FROM public.refund_requests r WHERE r.id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0] || null;
    },
    async list(orderId, limit, offset) {
      const count=await db.query('SELECT count(*)::integer AS total FROM public.refund_requests WHERE order_id=$1',[orderId]);
      const rows=await db.query('SELECT r.*,r.amount::text AS amount FROM public.refund_requests r WHERE order_id=$1 ORDER BY created_at DESC,id LIMIT $2 OFFSET $3',[orderId,limit,offset]);
      return {rows:rows.rows,total:count.rows[0].total};
    },
    async listQueue({ saleId = null, status = null, q = null, limit = 20, offset = 0 } = {}) {
      const values = [saleId, status];
      let qClause = '';
      const cleanQ = typeof q === 'string' ? q.trim() : '';
      if (cleanQ) {
        const escapedPat = `%${escapeLike(cleanQ)}%`;
        values.push(escapedPat);
        const rawIdx = values.length;
        const foldedQ = foldSearchText(cleanQ);
        const foldedPat = `%${escapeLike(foldedQ)}%`;
        let foldedIdx = rawIdx;
        if (foldedPat !== escapedPat) {
          values.push(foldedPat);
          foldedIdx = values.length;
        }
        qClause = ` AND (
          r.id::text ILIKE $${rawIdx} ESCAPE '\\'
          OR o.order_code ILIKE $${rawIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('u.full_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('r.reason')} LIKE $${foldedIdx} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM public.vehicle_allocations va
            JOIN public.vehicles v ON v.id=va.vehicle_id
            WHERE va.order_id=o.id AND va.released_at IS NULL
              AND (v.vin ILIKE $${rawIdx} ESCAPE '\\' OR v.internal_code ILIKE $${rawIdx} ESCAPE '\\')
          )
        )`;
      }
      const joins = `FROM public.refund_requests r
         JOIN public.sales_orders o ON o.id=r.order_id
         LEFT JOIN public.customers c ON c.id=o.customer_id
         LEFT JOIN public.users u ON u.id=o.sale_id`;
      const baseWhere = `WHERE ($1::uuid IS NULL OR o.sale_id=$1::uuid)
           AND ($2::text IS NULL OR r.status=$2::text)${qClause}`;
      const count = await db.query(
        `SELECT count(*)::integer AS total ${joins} ${baseWhere}`,
        values
      );
      const limitIdx = values.length + 1;
      const offsetIdx = values.length + 2;
      const rows = await db.query(
        `SELECT r.*, r.amount::text AS amount, o.order_code, u.full_name AS sale_name
         ${joins}
         ${baseWhere}
         ORDER BY r.created_at DESC, r.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...values, limit, offset]
      );
      return { rows: rows.rows, total: count.rows[0].total };
    },
    async payments(client, orderId) {
      const rows = (await client.query(`SELECT p.id,p.status,p.payment_type,p.amount::text AS amount FROM public.payment_requests p WHERE p.order_id=$1 ORDER BY p.id FOR UPDATE`, [orderId])).rows;
      const audit = await client.query(`SELECT EXISTS (
        SELECT 1 FROM public.refund_requests r
        WHERE r.order_id=$1 AND r.status='completed' AND (
          r.amount IS DISTINCT FROM (SELECT COALESCE(SUM(i.amount),0) FROM public.refund_items i WHERE i.refund_request_id=r.id)
          OR EXISTS (SELECT 1 FROM public.refund_items i JOIN public.payment_requests p ON p.id=i.payment_request_id WHERE i.refund_request_id=r.id AND p.order_id<>r.order_id)
        )) OR EXISTS (SELECT 1 FROM public.refund_items i JOIN public.refund_requests r ON r.id=i.refund_request_id JOIN public.payment_requests p ON p.id=i.payment_request_id WHERE r.status='completed' AND p.order_id=$1 AND r.order_id<>p.order_id) AS invalid`, [orderId]);
      if (audit.rows[0]?.invalid !== false) throw new ApiError(422,'REFUND_RECONCILIATION_REQUIRED','Can doi soat lich su hoan tien.');
      const details = (await client.query(`SELECT p.id,
        COUNT(c.id) FILTER (WHERE c.decision='confirmed')::int AS confirmations,
        MIN(c.confirmed_amount) FILTER (WHERE c.decision='confirmed')::text AS confirmed_amount,
        EXISTS (SELECT 1 FROM public.payment_adjustments a WHERE a.payment_request_id=p.id AND a.status IS DISTINCT FROM 'rejected') AS has_adjustments,
        COALESCE((SELECT SUM(i.amount) FROM public.refund_items i JOIN public.refund_requests r ON r.id=i.refund_request_id WHERE i.payment_request_id=p.id AND r.status='completed'),0)::text AS refunded
        FROM public.payment_requests p LEFT JOIN public.payment_confirmations c ON c.payment_request_id=p.id
        WHERE p.order_id=$1 GROUP BY p.id ORDER BY p.id`, [orderId])).rows;
      const byId = new Map(details.map(row => [row.id,row]));
      return rows.map(row => ({...row,...byId.get(row.id)}));
    },
    async items(client, id) {
      return (await client.query('SELECT payment_request_id,amount::text AS amount FROM public.refund_items WHERE refund_request_id=$1 ORDER BY payment_request_id', [id])).rows;
    },
    async create(client, orderId, actor, reason, total, items) {
      const row = (await client.query("INSERT INTO public.refund_requests(order_id,requested_by,reason,amount,status) VALUES($1,$2,$3,$4,'pending') RETURNING *,amount::text AS amount", [orderId,actor,reason,total])).rows[0];
      for (const item of items) await client.query('INSERT INTO public.refund_items(refund_request_id,payment_request_id,amount) VALUES($1,$2,$3)', [row.id,item.paymentRequestId,item.amount]);
      return row;
    },
    async decide(client, id, actor, decision, reason) {
      return (await client.query('UPDATE public.refund_requests SET status=$2,decided_by=$3,decided_at=clock_timestamp(),decision_reason=$4 WHERE id=$1 AND status=\'pending\' RETURNING *,amount::text AS amount', [id,decision,actor,reason])).rows[0] || null;
    },
    async complete(client, id, actor, evidence) {
      return (await client.query("UPDATE public.refund_requests SET status='completed',completed_by=$2,completed_at=clock_timestamp(),evidence_file_id=$3 WHERE id=$1 AND status='approved' RETURNING *,amount::text AS amount", [id,actor,evidence])).rows[0] || null;
    },
  };
}
module.exports = { createRefundStore };
