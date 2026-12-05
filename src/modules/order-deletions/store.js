'use strict';
const { escapeLike, foldSearchText, foldVietnameseSql } = require('../../shared/search-helpers');

function createOrderDeletionStore(db) {
  const select = `SELECT a.*,a.version::text AS version FROM public.approval_requests a WHERE a.id=$1 AND a.request_type='order_deletion'`;
  return {
    async order(client,id,lock=false){return (await (client||db).query(`SELECT * FROM public.sales_orders WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
    async get(client,id,lock=false){return (await (client||db).query(select+(lock?' FOR UPDATE OF a':''),[id])).rows[0]||null;},
    async list(client,orderId){return (await (client||db).query("SELECT a.*,a.version::text AS version FROM public.approval_requests a WHERE a.order_id=$1 AND a.request_type='order_deletion' ORDER BY a.created_at DESC,a.id DESC LIMIT 100",[orderId])).rows;},
    async hasApprovedStep(client,orderId){return (await client.query("SELECT 1 FROM public.order_approval_steps WHERE order_id=$1 AND status='approved' LIMIT 1",[orderId])).rowCount>0;},
    async hasPending(client,orderId){return (await client.query("SELECT 1 FROM public.approval_requests WHERE order_id=$1 AND request_type='order_deletion' AND status='pending' LIMIT 1",[orderId])).rowCount>0;},
    async create(client,orderId,actor,reason){return (await client.query("INSERT INTO public.approval_requests(order_id,request_type,requested_by,status,reason) VALUES($1,'order_deletion',$2,'pending',$3) RETURNING *,version::text AS version",[orderId,actor,reason])).rows[0];},
    async decide(client,id,actor,status,reason){return (await client.query("UPDATE public.approval_requests SET status=$2,decision_by=$3,decision_reason=$4,decided_at=clock_timestamp() WHERE id=$1 AND request_type='order_deletion' AND status='pending' RETURNING *,version::text AS version",[id,status,actor,reason])).rows[0]||null;},
    async softDelete(client,id,actor,reason){return (await client.query("UPDATE public.sales_orders SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason=$3,deleted_at=clock_timestamp(),deleted_by=$2 WHERE id=$1 AND cancelled_at IS NULL AND deleted_at IS NULL AND completed_at IS NULL AND locked_at IS NULL AND status NOT IN ('cancelled','closed','completed','delivered') RETURNING *",[id,actor,reason])).rows[0]||null;},
    async listQueue({saleId=null,status=null,q=null,limit=20,offset=0}={}){
      const values=[saleId,status];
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
          a.id::text ILIKE $${rawIdx} ESCAPE '\\'
          OR o.order_code ILIKE $${rawIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('u.full_name')} LIKE $${foldedIdx} ESCAPE '\\'
          OR ${foldVietnameseSql('a.reason')} LIKE $${foldedIdx} ESCAPE '\\'
          OR EXISTS (
            SELECT 1 FROM public.vehicle_allocations va
            JOIN public.vehicles v ON v.id=va.vehicle_id
            WHERE va.order_id=o.id AND va.released_at IS NULL
              AND (v.vin ILIKE $${rawIdx} ESCAPE '\\' OR v.internal_code ILIKE $${rawIdx} ESCAPE '\\')
          )
        )`;
      }
      const joins=`FROM public.approval_requests a
         JOIN public.sales_orders o ON o.id=a.order_id
         LEFT JOIN public.customers c ON c.id=o.customer_id
         LEFT JOIN public.users u ON u.id=o.sale_id`;
      const baseWhere=`WHERE a.request_type='order_deletion'
           AND ($1::uuid IS NULL OR o.sale_id=$1::uuid)
           AND ($2::text IS NULL OR a.status=$2::text)${qClause}`;
      const count=await db.query(
        `SELECT COUNT(*)::int AS total ${joins} ${baseWhere}`,
        values
      );
      const limitIdx=values.length+1;
      const offsetIdx=values.length+2;
      const rows=await db.query(
        `SELECT a.*,a.version::text AS version,o.order_code,u.full_name AS sale_name
         ${joins}
         ${baseWhere}
         ORDER BY a.created_at DESC,a.id DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        [...values,limit,offset]
      );
      return {rows:rows.rows,total:count.rows[0].total};
    },
  };
}
module.exports={createOrderDeletionStore};
