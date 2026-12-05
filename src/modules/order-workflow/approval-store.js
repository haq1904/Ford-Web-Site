'use strict';
const { escapeLike, foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');

function createOrderApprovalStore(db) {
  return {
    async order(client,id,lock=false){return (await (client||db).query(`SELECT * FROM public.sales_orders WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
    async steps(client,orderId){return (await (client||db).query('SELECT * FROM public.order_approval_steps WHERE order_id=$1 ORDER BY step_no',[orderId])).rows;},
    async createSteps(client,orderId){return (await client.query("INSERT INTO public.order_approval_steps(order_id,step_no,status) SELECT $1,n,'pending' FROM generate_series(1,3) n RETURNING *",[orderId])).rows.sort((a,b)=>a.step_no-b.step_no);},
    async submitOrder(client,orderId){return (await client.query('UPDATE public.sales_orders SET submitted_at=clock_timestamp() WHERE id=$1 AND submitted_at IS NULL RETURNING *',[orderId])).rows[0]||null;},
    async decideStep(client,orderId,stepNo,actor,status,reason){return (await client.query("UPDATE public.order_approval_steps SET status=$3,decided_by=$4,decided_at=clock_timestamp(),reason=$5 WHERE order_id=$1 AND step_no=$2 AND status='pending' RETURNING *",[orderId,stepNo,status,actor,reason])).rows[0]||null;},
    async touchOrder(client,orderId){return (await client.query('UPDATE public.sales_orders SET updated_at=clock_timestamp() WHERE id=$1 RETURNING *',[orderId])).rows[0]||null;},
    async cancelOrder(client,orderId,reason){return (await client.query("UPDATE public.sales_orders SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason=$2 WHERE id=$1 AND cancelled_at IS NULL AND deleted_at IS NULL AND locked_at IS NULL AND completed_at IS NULL RETURNING *",[orderId,reason])).rows[0]||null;},
    async getOrder(orderId){return this.order(db,orderId,false);},
    async queue(stepNo,limit,offset,q=null){
      const values=[stepNo];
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
          OR ${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('vv.name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('col.name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('u.full_name')} LIKE $${foldedIdx} ESCAPE '\\'
        )`;
      }
      const joins=`FROM public.sales_orders o
         JOIN public.order_approval_steps s ON s.order_id=o.id AND s.step_no=$1 AND s.status='pending'
         LEFT JOIN public.customers c ON c.id=o.customer_id
         LEFT JOIN public.vehicle_variants vv ON vv.id=o.variant_id
         LEFT JOIN public.colors col ON col.id=o.color_id
         LEFT JOIN public.users u ON u.id=o.sale_id`;
      const baseWhere=`WHERE o.submitted_at IS NOT NULL
           AND o.cancelled_at IS NULL
           AND o.deleted_at IS NULL
           AND o.completed_at IS NULL
           AND o.locked_at IS NULL
           AND o.status NOT IN ('cancelled','closed','completed','delivered')
           AND (
             SELECT COUNT(*)
             FROM public.order_approval_steps prev
             WHERE prev.order_id=o.id AND prev.step_no<$1 AND prev.status='approved'
           )=($1::int - 1)${qClause}`;
      const count=await db.query(
        `SELECT COUNT(*)::int AS total ${joins} ${baseWhere}`,
        values
      );
      const limitIdx=values.length+1;
      const offsetIdx=values.length+2;
      const rows=await db.query(
        `SELECT o.id, o.order_code, o.customer_id, o.sale_id, o.purchase_type,
                o.variant_id, o.color_id, o.status, o.submitted_at, o.version::text AS version,
                s.step_no,
                c.legal_name AS customer_name,
                vv.name AS variant_name,
                col.name AS color_name,
                u.full_name AS sale_name
         ${joins}
         ${baseWhere}
         ORDER BY o.submitted_at ASC, o.id ASC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...values,limit,offset]
      );
      return {rows:rows.rows,total:count.rows[0].total};
    },
  };
}
module.exports={createOrderApprovalStore};
