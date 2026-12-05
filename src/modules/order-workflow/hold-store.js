'use strict';

function createHoldStore(db) {
  return {
    async reference(client, holdId) {
      return (await client.query('SELECT h.id,h.vehicle_id,h.order_id,v.variant_id,v.color_id FROM public.vehicle_holds h JOIN public.vehicles v ON v.id=h.vehicle_id WHERE h.id=$1', [holdId])).rows[0] || null;
    },
    async openForVehicle(client, vehicleId) {
      return (await client.query('SELECT id,vehicle_id,order_id FROM public.vehicle_holds WHERE vehicle_id=$1 AND ended_at IS NULL', [vehicleId])).rows[0] || null;
    },
    async lockOrder(client, orderId) {
      return (await client.query('SELECT * FROM public.sales_orders WHERE id=$1 FOR UPDATE', [orderId])).rows[0] || null;
    },
    async lockVehicle(client, vehicleId) {
      return (await client.query('SELECT * FROM public.vehicles WHERE id=$1 FOR UPDATE', [vehicleId])).rows[0] || null;
    },
    async lockHold(client, holdId) {
      const hold=(await client.query('SELECT * FROM public.vehicle_holds WHERE id=$1 FOR UPDATE', [holdId])).rows[0];
      if (!hold) return null;
      // Evaluate time in a separate statement after all row locks are acquired.
      const timing=(await client.query(`SELECT clock_timestamp() AS checked_at,
        expires_at <= clock_timestamp() AS expired FROM public.vehicle_holds WHERE id=$1`, [holdId])).rows[0];
      return {...hold,...timing};
    },
    async claims(client, vehicleId) {
      return (await client.query(`SELECT EXISTS(SELECT 1 FROM public.vehicle_holds WHERE vehicle_id=$1 AND ended_at IS NULL)
        OR EXISTS(SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id=$1 AND status IN ('pending','exception_pending'))
        OR EXISTS(SELECT 1 FROM public.vehicle_allocations WHERE vehicle_id=$1 AND released_at IS NULL) AS claimed`, [vehicleId])).rows[0].claimed;
    },
    async insert(client, vehicleId, saleId) {
      return (await client.query(`INSERT INTO public.vehicle_holds(vehicle_id,sale_id,started_at,expires_at)
        SELECT $1,$2,t,t+interval '30 minutes' FROM (SELECT clock_timestamp() AS t) AS time_source RETURNING *`, [vehicleId,saleId])).rows[0];
    },
    async readOwned(client, id, saleId) {
      return (await client.query('SELECT *, clock_timestamp() AS checked_at FROM public.vehicle_holds WHERE id=$1 AND sale_id=$2', [id,saleId])).rows[0] || null;
    },
    async hasApprovedStep(client, orderId) {
      return (await client.query("SELECT 1 FROM public.order_approval_steps WHERE order_id=$1 AND status='approved' LIMIT 1", [orderId])).rowCount > 0;
    },
    async endExpired(client, holdId) {
      return (await client.query("UPDATE public.vehicle_holds SET ended_at=clock_timestamp(),end_reason='expired' WHERE id=$1 AND ended_at IS NULL AND expires_at<=clock_timestamp() RETURNING *", [holdId])).rows[0] || null;
    },
    async endCancelled(client, holdId, saleId) {
      return (await client.query("UPDATE public.vehicle_holds SET ended_at=clock_timestamp(),end_reason='cancelled' WHERE id=$1 AND sale_id=$2 AND order_id IS NULL AND ended_at IS NULL AND expires_at>clock_timestamp() RETURNING *", [holdId,saleId])).rows[0] || null;
    },
    async cancelExpiredOrder(client, orderId) {
      return (await client.query("UPDATE public.sales_orders SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason='Het thoi han giu xe' WHERE id=$1 AND cancelled_at IS NULL AND deleted_at IS NULL AND locked_at IS NULL AND completed_at IS NULL AND status NOT IN ('cancelled','closed','completed','delivered') RETURNING *", [orderId])).rows[0] || null;
    },
    async attach(client, holdId, orderId) {
      return (await client.query('UPDATE public.vehicle_holds SET order_id=$2 WHERE id=$1 AND order_id IS NULL AND ended_at IS NULL AND expires_at>clock_timestamp() RETURNING *', [holdId,orderId])).rows[0] || null;
    },
    async expiredCandidates(limit) {
      return (await db.query('SELECT id FROM public.vehicle_holds WHERE ended_at IS NULL AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT $1', [limit])).rows.map(r=>r.id);
    },
    async overdueOwned(saleId) {
      return (await db.query('SELECT id FROM public.vehicle_holds WHERE sale_id=$1 AND ended_at IS NULL AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT 100', [saleId])).rows.map(r=>r.id);
    },
    async activeOwned(client, saleId) {
      return (await (client || db).query(
        `SELECT h.*, v.internal_code AS vehicle_internal_code, v.variant_id, v.color_id, clock_timestamp() AS checked_at
         FROM public.vehicle_holds h
         JOIN public.vehicles v ON v.id=h.vehicle_id
         WHERE h.sale_id=$1 AND h.ended_at IS NULL AND h.expires_at>clock_timestamp()
         ORDER BY h.started_at DESC, h.id DESC`,
        [saleId]
      )).rows;
    },
  };
}
module.exports={createHoldStore};
