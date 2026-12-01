'use strict';

const { ApiError } = require('../../shared/errors');
const unmet = message => new ApiError(422, 'BUSINESS_RULE_UNMET', message);
const conflict = message => new ApiError(409, 'INVALID_TRANSITION', message);

/** These hooks require the caller to hold the sales_orders row lock first.
 * Mutations lock vehicle rows in id order before touching claims. All effects
 * share the caller's transaction and are rolled back when a hook throws.
 */
function createApprovalHooks() {
  async function lockClaims(tx, orderId) {
    const ids = await tx.query(`SELECT vehicle_id FROM public.vehicle_holds WHERE order_id=$1 AND ended_at IS NULL
      UNION SELECT vehicle_id FROM public.vehicle_allocations WHERE order_id=$1 AND released_at IS NULL
      UNION SELECT vehicle_id FROM public.vehicle_proposals WHERE order_id=$1 AND status IN ('pending','exception_pending')
      ORDER BY vehicle_id`, [orderId]);
    for (const row of ids.rows) await tx.query('SELECT id FROM public.vehicles WHERE id=$1 FOR UPDATE', [row.vehicle_id]);
    return ids.rows;
  }
  async function assertHoldHistory(tx, orderId, holds) {
    if (holds.length) return;
    const previous = await tx.query('SELECT 1 FROM public.vehicle_holds WHERE order_id=$1 LIMIT 1', [orderId]);
    if (previous.rowCount) throw conflict('Luot giu xe cua don da ket thuc; can doi soat.');
  }

  return {
    async beforeSubmit(tx, { order }) {
      // The uploaded signed contract version is tied to this order. Do not
      // infer a signature from a generic uploaded file.
      const evidence = await tx.query(`SELECT 1 FROM public.documents d
        JOIN public.document_versions v ON v.document_id=d.id
        JOIN public.stored_files f ON f.id=v.file_id
        WHERE d.order_id=$1 AND d.document_type='contract' AND v.is_signed=true LIMIT 1`, [order.id]);
      if (!evidence.rowCount) throw unmet('Can ban hop dong da ky truoc khi gui duyet.');
      await lockClaims(tx, order.id);
      const holds = await tx.query(`SELECT id, expires_at <= clock_timestamp() AS expired
        FROM public.vehicle_holds WHERE order_id=$1 AND ended_at IS NULL FOR UPDATE`, [order.id]);
      if (holds.rows.length > 1) throw conflict('Don co nhieu luot giu xe, can doi soat.');
      if (holds.rows[0]?.expired) throw conflict('Luot giu xe da het han.');
      await assertHoldHistory(tx, order.id, holds.rows);
      return true;
    },

    async beforeApprove(tx, { actor, order, stepNo }) {
      if (stepNo === 1) {
        const payment = await tx.query(`SELECT 1 FROM public.payment_requests p
          JOIN public.payment_confirmations c ON c.payment_request_id=p.id AND c.decision='confirmed'
          WHERE p.order_id=$1 AND p.payment_type IN ('deposit','full') AND p.status='confirmed'
            AND c.confirmed_amount=p.amount AND c.confirmed_amount>0
            AND (SELECT count(*) FROM public.payment_confirmations x WHERE x.payment_request_id=p.id AND x.decision='confirmed')=1
          LIMIT 1`, [order.id]);
        if (!payment.rowCount) throw unmet('Can xac nhan coc hoac thanh toan du truoc khi duyet.');
        await lockClaims(tx, order.id);
        const holds = await tx.query(`SELECT h.*, h.expires_at<=clock_timestamp() AS expired
          FROM public.vehicle_holds h WHERE h.order_id=$1 AND h.ended_at IS NULL FOR UPDATE`, [order.id]);
        if (holds.rows.length > 1) throw conflict('Don co nhieu luot giu xe, can doi soat.');
        await assertHoldHistory(tx, order.id, holds.rows);
        if (holds.rows.length) {
          const hold = holds.rows[0];
          if (hold.expired) throw conflict('Luot giu xe da het han.');
          const claims = await tx.query(`SELECT 1 FROM public.vehicle_allocations WHERE (vehicle_id=$1 OR order_id=$2) AND released_at IS NULL
            UNION ALL SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id=$1 AND status IN ('pending','exception_pending') LIMIT 1`, [hold.vehicle_id, order.id]);
          if (claims.rowCount) throw conflict('Xe hoac don da co phan bo hay de xuat.');
          const vehicle = await tx.query('SELECT * FROM public.vehicles WHERE id=$1', [hold.vehicle_id]);
          if (!vehicle.rows[0] || vehicle.rows[0].variant_id !== order.variant_id || vehicle.rows[0].color_id !== order.color_id || vehicle.rows[0].availability_status !== 'available') throw conflict('Cau hinh hoac trang thai xe da thay doi.');
          const ended = await tx.query("UPDATE public.vehicle_holds SET ended_at=clock_timestamp(),end_reason='approved' WHERE id=$1 AND ended_at IS NULL AND expires_at>clock_timestamp() RETURNING id", [hold.id]);
          if (!ended.rowCount) throw conflict('Luot giu xe da het han.');
          await tx.query("INSERT INTO public.vehicle_allocations(order_id,vehicle_id,status,allocated_by,allocated_at) VALUES($1,$2,'held',$3,clock_timestamp())", [order.id,hold.vehicle_id,actor]);
          await tx.query("UPDATE public.vehicles SET availability_status='held' WHERE id=$1", [hold.vehicle_id]);
          await tx.query("INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES($1,$2,'held',$3,'Ke toan duyet don',clock_timestamp())", [hold.vehicle_id,vehicle.rows[0].availability_status,actor]);
        }
      } else if (stepNo === 2) {
        const allocation = await tx.query('SELECT 1 FROM public.vehicle_allocations WHERE order_id=$1 AND released_at IS NULL LIMIT 1', [order.id]);
        if (!allocation.rowCount) throw unmet('Don chua duoc phan bo xe; hay xu ly de xuat.');
      } else if (stepNo === 3) {
        if (order.purchase_type === 'bank_loan') {
          const loan = await tx.query("SELECT 1 FROM public.bank_loans WHERE order_id=$1 AND status IN ('reviewing','approved') LIMIT 1", [order.id]);
          if (!loan.rowCount) throw unmet('Don vay ngan hang can tao ho so vay truoc khi Giam doc duyet.');
        }
      }
      return true;
    },

    async beforeReject(tx, { actor, order, reason }) {
      await lockClaims(tx, order.id);
      // An open exception may concern a different order. Do not silently
      // decide it as part of a rejection; resolve that state explicitly.
      const exception = await tx.query(`SELECT 1 FROM public.vehicle_proposal_exceptions e
        JOIN public.vehicle_proposals p ON p.id=e.proposal_id
        WHERE p.status IN ('pending','exception_pending') AND e.status IN ('pending','approved') AND (p.order_id=$1 OR e.target_order_id=$1) LIMIT 1`, [order.id]);
      if (exception.rowCount) throw conflict('Can xu ly ngoai le phan bo dang cho.');
      await tx.query("UPDATE public.vehicle_holds SET ended_at=clock_timestamp(),end_reason='order_rejected' WHERE order_id=$1 AND ended_at IS NULL", [order.id]);
      await tx.query("UPDATE public.vehicle_proposals SET status='cancelled',processed_by=$2,processed_at=clock_timestamp(),reason=$3 WHERE order_id=$1 AND status IN ('pending','exception_pending')", [order.id,actor,reason]);
      const allocations = await tx.query("UPDATE public.vehicle_allocations SET released_at=clock_timestamp(),release_reason=$2 WHERE order_id=$1 AND released_at IS NULL RETURNING vehicle_id", [order.id,reason]);
      for (const { vehicle_id: vehicleId } of allocations.rows) {
        const vehicle = await tx.query('SELECT availability_status FROM public.vehicles WHERE id=$1', [vehicleId]);
        const old = vehicle.rows[0]?.availability_status;
        if (old !== 'held') throw conflict('Trang thai xe can doi soat truoc khi mo lai.');
        await tx.query("UPDATE public.vehicles SET availability_status='available' WHERE id=$1", [vehicleId]);
        await tx.query("INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES($1,$2,'available',$3,$4,clock_timestamp())", [vehicleId,old,actor,reason]);
      }
      return true;
    },
  };
}
module.exports = { createApprovalHooks };
