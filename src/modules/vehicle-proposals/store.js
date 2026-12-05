const {lockQueue}=require('./queue-lock');
const { escapeLike, foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');
function createProposalStore(db) {
  const candidateSql = `SELECT o.id, o.order_code, o.variant_id, o.color_id, o.submitted_at,
      COALESCE(accounting.status,'not_submitted') AS step1_status,
      COALESCE(admin.status,'not_submitted') AS step2_status,
      COALESCE(accounting.status='approved' AND admin.status='pending',false) AS ready_for_allocation,
      min(c.decided_at) AS priority_at
    FROM public.sales_orders o
    LEFT JOIN public.order_approval_steps accounting ON accounting.order_id=o.id AND accounting.step_no=1
    LEFT JOIN public.order_approval_steps admin ON admin.order_id=o.id AND admin.step_no=2
    JOIN public.payment_requests p ON p.order_id=o.id AND p.payment_type IN ('deposit','full') AND p.status='confirmed'
    JOIN public.payment_confirmations c ON c.payment_request_id=p.id AND c.decision='confirmed' AND c.confirmed_amount=p.amount AND c.confirmed_amount>0
    WHERE o.variant_id=$1 AND o.color_id=$2 AND o.cancelled_at IS NULL AND o.deleted_at IS NULL AND o.completed_at IS NULL AND o.locked_at IS NULL
      AND o.status NOT IN ('cancelled','closed','completed','delivered')
      AND (accounting.status IS NULL OR accounting.status IN ('pending','approved'))
      AND (admin.status IS NULL OR admin.status='pending')
      AND NOT EXISTS (SELECT 1 FROM public.order_approval_steps rej WHERE rej.order_id=o.id AND rej.status='rejected')
      AND (SELECT count(*) FROM public.payment_confirmations x WHERE x.payment_request_id=p.id AND x.decision='confirmed')=1
      AND NOT EXISTS (SELECT 1 FROM public.vehicle_allocations a WHERE a.order_id=o.id AND a.released_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.vehicle_holds h WHERE h.order_id=o.id AND h.ended_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM public.vehicle_proposals vp WHERE vp.order_id=o.id AND vp.status IN ('pending','exception_pending') AND ($3::uuid IS NULL OR vp.id<>$3))
    GROUP BY o.id, o.order_code, o.variant_id, o.color_id, o.submitted_at, accounting.status, admin.status ORDER BY priority_at,o.id`;
  return {
    lockQueue,
    async candidate(client,variant,color,proposalId=null){return (await client.query(candidateSql+' LIMIT 1',[variant,color,proposalId])).rows[0]||null},
    async eligible(client,variant,color,proposalId,orderId){return (await client.query(`SELECT * FROM (${candidateSql}) q WHERE q.id=$4`,[variant,color,proposalId,orderId])).rows[0]||null},
    async vehicle(client,id,lock=false){return (await client.query('SELECT * FROM public.vehicles WHERE id=$1'+(lock?' FOR UPDATE':''),[id])).rows[0]||null},
    async order(client,id,lock=false){return (await client.query('SELECT * FROM public.sales_orders WHERE id=$1'+(lock?' FOR UPDATE':''),[id])).rows[0]||null},
    async proposal(client,id,lock=false){return (await client.query('SELECT * FROM public.vehicle_proposals WHERE id=$1'+(lock?' FOR UPDATE':''),[id])).rows[0]||null},
    async exception(client,id,lock=false){return (await client.query('SELECT * FROM public.vehicle_proposal_exceptions WHERE id=$1'+(lock?' FOR UPDATE':''),[id])).rows[0]||null},
    async latestException(client,id){return (await client.query('SELECT * FROM public.vehicle_proposal_exceptions WHERE proposal_id=$1 ORDER BY created_at DESC,id DESC LIMIT 1',[id])).rows[0]||null},
    async vehicleClaim(client,id){return (await client.query(`SELECT 1 FROM public.vehicle_holds WHERE vehicle_id=$1 AND ended_at IS NULL UNION ALL SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id=$1 AND status IN ('pending','exception_pending') UNION ALL SELECT 1 FROM public.vehicle_allocations WHERE vehicle_id=$1 AND released_at IS NULL LIMIT 1`,[id])).rowCount>0},
    async otherVehicleClaim(client,id,proposalId){return (await client.query(`SELECT 1 FROM public.vehicle_holds WHERE vehicle_id=$1 AND ended_at IS NULL UNION ALL SELECT 1 FROM public.vehicle_proposals WHERE vehicle_id=$1 AND id<>$2 AND status IN ('pending','exception_pending') UNION ALL SELECT 1 FROM public.vehicle_allocations WHERE vehicle_id=$1 AND released_at IS NULL LIMIT 1`,[id,proposalId])).rowCount>0},
    async create(client,vehicleId,orderId){return (await client.query("INSERT INTO public.vehicle_proposals(vehicle_id,order_id,status) VALUES($1,$2,'pending') RETURNING *",[vehicleId,orderId])).rows[0]},
    async status(client,id,status,actor,reason=null){return (await client.query('UPDATE public.vehicle_proposals SET status=$2,processed_by=$3,processed_at=clock_timestamp(),reason=$4 WHERE id=$1 RETURNING *',[id,status,actor,reason])).rows[0]},
    async createException(client,proposalId,targetId,actor,reason){return (await client.query("INSERT INTO public.vehicle_proposal_exceptions(proposal_id,target_order_id,requested_by,reason,status) VALUES($1,$2,$3,$4,'pending') RETURNING *",[proposalId,targetId,actor,reason])).rows[0]},
    async decideException(client,id,actor,decision,reason){return (await client.query('UPDATE public.vehicle_proposal_exceptions SET status=$2,decided_by=$3,decided_at=clock_timestamp(),decision_reason=$4 WHERE id=$1 AND status=\'pending\' RETURNING *',[id,decision,actor,reason])).rows[0]},
    async allocate(client,orderId,vehicleId,actor){return (await client.query("INSERT INTO public.vehicle_allocations(order_id,vehicle_id,status,allocated_by,allocated_at) VALUES($1,$2,'held',$3,clock_timestamp()) RETURNING *",[orderId,vehicleId,actor])).rows[0]},
    async approveAdmin(client,orderId,actor){return (await client.query("UPDATE public.order_approval_steps SET status='approved',decided_by=$2,decided_at=clock_timestamp() WHERE order_id=$1 AND step_no=2 AND status='pending' RETURNING *",[orderId,actor])).rows[0]},
    async markVehicle(client,id,actor,old){await client.query("UPDATE public.vehicles SET availability_status='held' WHERE id=$1",[id]);await client.query("INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES($1,$2,'held',$3,'Phan bo theo de xuat',clock_timestamp())",[id,old,actor])},
    async findAvailableVehicles(client,variantId,colorId){return (await client.query(`SELECT v.id FROM public.vehicles v WHERE v.variant_id=$1 AND v.color_id=$2 AND v.source_status='Sẵn' AND v.availability_status='available' AND v.vin IS NOT NULL AND btrim(v.vin) <> '' AND NOT EXISTS (SELECT 1 FROM public.vehicle_holds h WHERE h.vehicle_id=v.id AND h.ended_at IS NULL) AND NOT EXISTS (SELECT 1 FROM public.vehicle_allocations a WHERE a.vehicle_id=v.id AND a.released_at IS NULL) AND NOT EXISTS (SELECT 1 FROM public.vehicle_proposals vp WHERE vp.vehicle_id=v.id AND vp.status IN ('pending','exception_pending')) ORDER BY v.created_at ASC, v.id ASC FOR UPDATE OF v`,[variantId,colorId])).rows},
    async queue(variant,color,limit,offset){return (await db.query(candidateSql+' LIMIT $4 OFFSET $5',[variant,color,null,limit,offset])).rows},
    async list({status=null,q=null,limit=20,offset=0}={}){
      const values=[status];
      let qClause='';
      const cleanQ=typeof q==='string'?q.trim():'';
      if(cleanQ){
        const escapedPat=`%${escapeLike(cleanQ)}%`;
        values.push(escapedPat);
        const rawIdx=values.length;
        const foldedQ=foldSearchText(cleanQ);
        const foldedPat=`%${escapeLike(foldedQ)}%`;
        let foldedIdx=rawIdx;
        if(foldedPat!==escapedPat){
          values.push(foldedPat);
          foldedIdx=values.length;
        }
        qClause=` AND (
          o.order_code ILIKE $${rawIdx} ESCAPE '\\'
          OR to_ord.order_code ILIKE $${rawIdx} ESCAPE '\\'
          OR eff_ord.order_code ILIKE $${rawIdx} ESCAPE '\\'
          OR v.vin ILIKE $${rawIdx} ESCAPE '\\'
          OR v.internal_code ILIKE $${rawIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('eff_c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('vp.reason')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('ex.reason')} LIKE $${foldedIdx} ESCAPE '\\'
        )`;
      }
      const fromAndJoins=`FROM public.vehicle_proposals vp
         JOIN public.vehicles v ON v.id=vp.vehicle_id
         JOIN public.sales_orders o ON o.id=vp.order_id
         LEFT JOIN public.customers c ON c.id=o.customer_id
         LEFT JOIN LATERAL (
           SELECT e.*
           FROM public.vehicle_proposal_exceptions e
           WHERE e.proposal_id=vp.id
           ORDER BY e.created_at DESC, e.id DESC
           LIMIT 1
         ) ex ON true
         LEFT JOIN public.sales_orders to_ord ON to_ord.id=ex.target_order_id
         LEFT JOIN public.sales_orders eff_ord ON eff_ord.id=COALESCE(CASE WHEN ex.status='approved' THEN ex.target_order_id END, vp.order_id)
         LEFT JOIN public.customers eff_c ON eff_c.id=eff_ord.customer_id`;
      const count=await db.query(
        `SELECT COUNT(*)::int AS total
         ${fromAndJoins}
         WHERE ($1::text IS NULL OR vp.status=$1::text)${qClause}`,
        values
      );
      const limitIdx=values.length+1;
      const offsetIdx=values.length+2;
      const rows=await db.query(
        `SELECT vp.*,
           v.internal_code AS vehicle_internal_code,
           v.vin AS vehicle_vin,
           v.variant_id AS vehicle_variant_id,
           v.color_id AS vehicle_color_id,
           o.order_code,
           ex.id AS exception_id,
           ex.target_order_id AS exception_target_order_id,
           to_ord.order_code AS exception_target_order_code,
           ex.status AS exception_status,
           ex.reason AS exception_reason,
           eff_ord.id AS effective_order_id,
           eff_ord.order_code AS effective_order_code,
           COALESCE(s1.status,'not_submitted') AS step1_status,
           COALESCE(s2.status,'not_submitted') AS step2_status,
           COALESCE(s1.status='approved' AND s2.status='pending',false) AS ready_for_allocation,
           pay_meta.priority_at AS priority_at
         ${fromAndJoins}
         LEFT JOIN public.order_approval_steps s1 ON s1.order_id=eff_ord.id AND s1.step_no=1
         LEFT JOIN public.order_approval_steps s2 ON s2.order_id=eff_ord.id AND s2.step_no=2
         LEFT JOIN LATERAL (
           SELECT min(pc.decided_at) AS priority_at
           FROM public.payment_requests pr
           JOIN public.payment_confirmations pc ON pc.payment_request_id=pr.id AND pc.decision='confirmed'
           WHERE pr.order_id=eff_ord.id
             AND pr.payment_type IN ('deposit','full')
             AND pr.status='confirmed'
             AND pc.confirmed_amount=pr.amount
             AND pc.confirmed_amount>0
         ) pay_meta ON true
         WHERE ($1::text IS NULL OR vp.status=$1::text)${qClause}
         ORDER BY vp.proposed_at DESC, vp.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...values,limit,offset]
      );
      return {rows:rows.rows,total:count.rows[0].total};
    },
  };
}
module.exports={createProposalStore};
