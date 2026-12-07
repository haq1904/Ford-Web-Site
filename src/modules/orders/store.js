const { lockQueues } = require('../../shared/vehicle-queue-lock');
const { ApiError } = require('../../shared/errors');
function whereScope(scope,values,alias='o') {
  if(scope.kind==='all') return 'TRUE';
  if(scope.kind==='registration') return `EXISTS (SELECT 1 FROM public.registration_cases _reg WHERE _reg.order_id = ${alias}.id)`;
  if(scope.kind!=='sale' || typeof scope.userId!=='string') throw new Error('Invalid order scope');
  values.push(scope.userId); return `${alias}.sale_id = $${values.length}::uuid`;
}
function createOrderStore(db) {
  return {
    async list(scope,opt) { const v=[]; const where=[whereScope(scope,v)];
      for(const [key,column] of [['status','status'],['saleId','sale_id'],['variantId','variant_id'],['purchaseType','purchase_type']]) if(opt[key]) {v.push(opt[key]);where.push(`o.${column} = $${v.length}`);}
      if(opt.q){v.push(opt.q);where.push(`position(lower($${v.length}) in lower(o.order_code)) > 0`)}
      for(const [key,op] of [['from','>='],['to','<=']]) if(opt[key]) {v.push(opt[key]);where.push(`o.created_at ${op} $${v.length}::date${key==='to'?" + interval '1 day' - interval '1 microsecond'":''}`);}
      const clause=where.join(' AND ');const sort={createdAt:'o.created_at',orderCode:'o.order_code',status:'o.status'}[opt.sort]; if(!sort)throw new Error('Invalid sort');
      const count=await db.query(
        `SELECT count(*)::int AS total,
           count(*) FILTER (WHERE o.status IN ('new', 'pending_deposit', 'pending_approval'))::int AS pending_deposit_count,
           count(*) FILTER (WHERE o.purchase_type = 'bank_loan')::int AS bank_loan_count,
           count(*) FILTER (WHERE o.status IN ('ready_for_handover', 'ready_delivery'))::int AS ready_delivery_count
         FROM public.sales_orders o WHERE ${clause}`,
        v
      );
      const result=await db.query(
        `SELECT o.*,
           _c.legal_name AS customer_name,
           _c.customer_type AS customer_type,
           _vv.name AS variant_name,
           _col.name AS color_name,
           _u.full_name AS sale_name
         FROM public.sales_orders o
         LEFT JOIN public.customers _c ON _c.id = o.customer_id
         LEFT JOIN public.vehicle_variants _vv ON _vv.id = o.variant_id
         LEFT JOIN public.colors _col ON _col.id = o.color_id
         LEFT JOIN public.users _u ON _u.id = o.sale_id
         WHERE ${clause} ORDER BY ${sort} ${opt.desc?'DESC':'ASC'}, o.id LIMIT $${v.length+1} OFFSET $${v.length+2}`,
        [...v,opt.pageSize,(opt.page-1)*opt.pageSize]
      );
      const countRow=count.rows[0]||{};
      const total=Number(countRow.total||0);
      return {
        rows:result.rows,
        total,
        summary:{
          total,
          pendingDepositCount:Number(countRow.pending_deposit_count||0),
          bankLoanCount:Number(countRow.bank_loan_count||0),
          readyDeliveryCount:Number(countRow.ready_delivery_count||0),
        },
      }; },
    async get(scope,id,client=db,lock=false,changes={}) {
      const v=[id],scopeSql=whereScope(scope,v);
      const baseSql=`SELECT o.* FROM public.sales_orders o WHERE o.id=$1 AND ${scopeSql}`;
      if(!lock) {
        const readSql=`SELECT o.*,
           _c.legal_name AS customer_name,
           _c.customer_type AS customer_type,
           _vv.name AS variant_name,
           _col.name AS color_name,
           _u.full_name AS sale_name
         FROM public.sales_orders o
         LEFT JOIN public.customers _c ON _c.id = o.customer_id
         LEFT JOIN public.vehicle_variants _vv ON _vv.id = o.variant_id
         LEFT JOIN public.colors _col ON _col.id = o.color_id
         LEFT JOIN public.users _u ON _u.id = o.sale_id
         WHERE o.id=$1 AND ${scopeSql}`;
        return (await client.query(readSql,v)).rows[0];
      }
      const snapshot=(await client.query(baseSql,v)).rows[0];
      if(!snapshot)return undefined;
      await lockQueues(client,[{variantId:snapshot.variant_id,colorId:snapshot.color_id},
        {variantId:changes.variantId??snapshot.variant_id,colorId:changes.colorId??snapshot.color_id}]);
      const row=(await client.query(`${baseSql} FOR UPDATE`,v)).rows[0];
      if(row&&(row.variant_id!==snapshot.variant_id||row.color_id!==snapshot.color_id))throw new ApiError(409,'QUEUE_CHANGED','Cau hinh don da thay doi, vui long thu lai.');
      return row;
    },
    async retailPrice(client,variantId,colorId) {return (await client.query(`SELECT vc.id,vc.approved_retail_price,vc.retail_price_approved_by,vc.retail_price_approved_at,vc.catalog_status AS pair_catalog_status,vv.catalog_status AS variant_catalog_status,vm.catalog_status AS model_catalog_status FROM public.variant_colors vc JOIN public.vehicle_variants vv ON vv.id=vc.variant_id JOIN public.vehicle_models vm ON vm.id=vv.model_id JOIN public.colors c ON c.id=vc.color_id WHERE vc.variant_id=$1 AND vc.color_id=$2 AND vc.catalog_status IN ('active','discontinued','procurement_only') AND vv.catalog_status IN ('active','discontinued','procurement_only') AND vm.catalog_status IN ('active','discontinued','procurement_only') AND c.is_active FOR SHARE OF vc`,[variantId,colorId])).rows[0];},
    async insert(client,data) {return (await client.query(`INSERT INTO public.sales_orders (order_code,customer_id,deal_id,sale_id,purchase_type,variant_id,color_id,sale_price,status,estimated_delivery_date,note,approved_retail_price_snapshot,retail_price_approved_by_snapshot,retail_price_approved_at_snapshot,sale_price_adjusted_at,sale_price_adjusted_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new',$9,$10,$11,$12,$13,CASE WHEN $14 THEN clock_timestamp() END,CASE WHEN $14 THEN $4::uuid END) RETURNING *`,[data.orderCode,data.customerId,data.dealId??null,data.saleId,data.purchaseType,data.variantId,data.colorId,data.salePrice,data.estimatedDeliveryDate??null,data.note??null,data.retailPrice.approved_retail_price,data.retailPrice.retail_price_approved_by,data.retailPrice.retail_price_approved_at,data.adjusted])).rows[0];},
    async insertItem(client,orderId,item) {return (await client.query('INSERT INTO public.order_items (order_id,item_type,description,quantity,unit_price,amount,note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',[orderId,item.itemType,item.description,item.quantity,item.unitPrice,item.amount,item.note??null])).rows[0];},
    async update(client,scope,id,version,data,pricing={}) {const fields={purchaseType:'purchase_type',variantId:'variant_id',colorId:'color_id',salePrice:'sale_price',estimatedDeliveryDate:'estimated_delivery_date',note:'note'};const v=[id,version],clause=whereScope(scope,v); const sets=Object.keys(data).map(k=>{v.push(data[k]);return `${fields[k]} = $${v.length}`});if(pricing.adjustedBy){v.push(pricing.adjustedBy);sets.push(`sale_price_adjusted_at=clock_timestamp(), sale_price_adjusted_by=$${v.length}`);}if(pricing.retailPrice){v.push(pricing.retailPrice.approved_retail_price,pricing.retailPrice.retail_price_approved_by,pricing.retailPrice.retail_price_approved_at);sets.push(`approved_retail_price_snapshot=$${v.length-2}, retail_price_approved_by_snapshot=$${v.length-1}, retail_price_approved_at_snapshot=$${v.length}`);}return (await client.query(`UPDATE public.sales_orders o SET ${sets.join(', ')} WHERE o.id=$1 AND o.version=$2 AND ${clause} RETURNING o.*`,v)).rows[0];},
    async items(scope,id) {const v=[id],clause=whereScope(scope,v);return (await db.query(`SELECT i.* FROM public.order_items i JOIN public.sales_orders o ON o.id=i.order_id WHERE o.id=$1 AND ${clause} ORDER BY i.created_at,i.id`,v)).rows;},
    async getItem(scope,itemId,client=db) {const v=[itemId],clause=whereScope(scope,v);return (await client.query(`SELECT i.* FROM public.order_items i JOIN public.sales_orders o ON o.id=i.order_id WHERE i.id=$1 AND ${clause}`,v)).rows[0];},
    async updateItem(client,itemId,version,item) {return (await client.query('UPDATE public.order_items SET description=$3,quantity=$4,unit_price=$5,amount=$6,note=$7 WHERE id=$1 AND version=$2 RETURNING *',[itemId,version,item.description,item.quantity,item.unitPrice,item.amount,item.note])).rows[0];},
    async paymentSummary(scope,orderId,client=db) {
      const v=[orderId],scopeSql=whereScope(scope,v);
      const result=await client.query(
        `SELECT
          o.id,
          o.sale_price::numeric(18,2)::text AS vehicle_amount,
          COALESCE((SELECT SUM(i.amount) FROM public.order_items i WHERE i.order_id = o.id), 0)::numeric(18,2)::text AS items_amount,
          (o.sale_price + COALESCE((SELECT SUM(i.amount) FROM public.order_items i WHERE i.order_id = o.id), 0))::numeric(18,2)::text AS total_due,
          COALESCE((
            SELECT SUM(pc.confirmed_amount)
            FROM public.payment_confirmations pc
            JOIN public.payment_requests pr ON pr.id = pc.payment_request_id
            WHERE pr.order_id = o.id
              AND pr.status = 'confirmed'
              AND pc.decision = 'confirmed'
          ), 0)::numeric(18,2)::text AS confirmed_paid,
          (
            o.sale_price
            + COALESCE((SELECT SUM(i.amount) FROM public.order_items i WHERE i.order_id = o.id), 0)
            - COALESCE((
                SELECT SUM(pc.confirmed_amount)
                FROM public.payment_confirmations pc
                JOIN public.payment_requests pr ON pr.id = pc.payment_request_id
                WHERE pr.order_id = o.id
                  AND pr.status = 'confirmed'
                  AND pc.decision = 'confirmed'
              ), 0)
          )::numeric(18,2)::text AS balance_without_adjustments,
          COALESCE((
            SELECT SUM(pr.amount)
            FROM public.payment_requests pr
            WHERE pr.order_id = o.id
              AND pr.status = 'pending'
          ), 0)::numeric(18,2)::text AS pending_requested,
          (SELECT COUNT(*)::int FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id = pa.payment_request_id WHERE pr.order_id = o.id) AS adjustment_count,
          now() AS as_of
        FROM public.sales_orders o
        WHERE o.id = $1 AND ${scopeSql}`,
        v
      );
      return result.rows[0]??null;
    },
    async summarySections(scope,orderId,sections={},client=db) {
      const out={};
      if(sections.items) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.items=(await client.query(`SELECT i.* FROM public.order_items i JOIN public.sales_orders o ON o.id=i.order_id WHERE o.id=$1 AND ${scopeSql} ORDER BY i.created_at, i.id`,v)).rows;
      }
      if(sections.allocation) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.allocation=(await client.query(`SELECT va.* FROM public.vehicle_allocations va JOIN public.sales_orders o ON o.id=va.order_id WHERE va.order_id=$1 AND ${scopeSql} AND va.released_at IS NULL ORDER BY va.allocated_at DESC, va.created_at DESC, va.id DESC LIMIT 1`,v)).rows[0]??null;
      }
      if(sections.loan) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.loan=(await client.query(`SELECT l.id,l.created_at,l.updated_at,l.order_id,l.bank_name,l.status,l.approval_notice_file_id,l.approval_notice_date,l.expected_financed_amount::numeric(18,2)::text AS expected_financed_amount,l.note FROM public.bank_loans l JOIN public.sales_orders o ON o.id=l.order_id WHERE l.order_id=$1 AND ${scopeSql} LIMIT 1`,v)).rows[0]??null;
      }
      if(sections.documents) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.documents=(await client.query(`SELECT d.* FROM public.documents d JOIN public.sales_orders o ON o.id=d.order_id WHERE d.order_id=$1 AND ${scopeSql} ORDER BY d.created_at, d.id`,v)).rows;
      }
      if(sections.registration) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        const extra=[];
        if(typeof sections.registration==='object'&&sections.registration!==null) {
          if(sections.registration.assignedTo){v.push(sections.registration.assignedTo);extra.push(`rc.assigned_to = $${v.length}::uuid`);}
          if(sections.registration.saleId){v.push(sections.registration.saleId);extra.push(`o.sale_id = $${v.length}::uuid`);}
        }
        const extraSql=extra.length?` AND ${extra.join(' AND ')}`:'';
        out.registration=(await client.query(`SELECT rc.* FROM public.registration_cases rc JOIN public.sales_orders o ON o.id=rc.order_id WHERE rc.order_id=$1 AND ${scopeSql}${extraSql} LIMIT 1`,v)).rows[0]??null;
      }
      if(sections.handover) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.handover=(await client.query(`SELECT h.* FROM public.handovers h JOIN public.sales_orders o ON o.id=h.order_id WHERE h.order_id=$1 AND ${scopeSql} LIMIT 1`,v)).rows[0]??null;
      }
      if(sections.workflow!==false) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.approvalSteps=(await client.query(`SELECT s.* FROM public.order_approval_steps s JOIN public.sales_orders o ON o.id=s.order_id WHERE s.order_id=$1 AND ${scopeSql} ORDER BY s.step_no`,v)).rows;
        out.activeHold=(await client.query(`SELECT h.*, v.internal_code AS vehicle_internal_code, clock_timestamp() AS server_time FROM public.vehicle_holds h JOIN public.sales_orders o ON o.id=h.order_id LEFT JOIN public.vehicles v ON v.id=h.vehicle_id WHERE h.order_id=$1 AND ${scopeSql} AND h.ended_at IS NULL ORDER BY h.started_at DESC, h.id DESC LIMIT 1`,v)).rows[0]??null;
        out.deletionRequests=(await client.query(`SELECT a.*, a.version::text AS version FROM public.approval_requests a JOIN public.sales_orders o ON o.id=a.order_id WHERE a.order_id=$1 AND ${scopeSql} AND a.request_type='order_deletion' ORDER BY a.created_at DESC, a.id DESC`,v)).rows;
        out.activeProposal=(await client.query(
          `SELECT vp.id, vp.vehicle_id, vp.order_id, vp.status, vp.proposed_at,
             v.internal_code AS vehicle_internal_code, v.vin AS vehicle_vin,
             ex.id AS exception_id, ex.target_order_id, ex.status AS exception_status,
             COALESCE(s1.status,'not_submitted') AS step1_status
           FROM public.vehicle_proposals vp
           JOIN public.vehicles v ON v.id=vp.vehicle_id
           LEFT JOIN public.vehicle_proposal_exceptions ex ON ex.proposal_id=vp.id AND ex.status IN ('pending','approved')
           LEFT JOIN public.order_approval_steps s1 ON s1.order_id=$1 AND s1.step_no=1
           WHERE vp.status IN ('pending','exception_pending')
             AND (vp.order_id=$1 OR (ex.target_order_id=$1 AND ex.status IN ('pending','approved')))
             AND EXISTS (SELECT 1 FROM public.sales_orders o WHERE o.id=$1 AND ${scopeSql})
           ORDER BY vp.proposed_at DESC, vp.id DESC LIMIT 1`,
          v
        )).rows[0]??null;
        const ordMeta=(await client.query(
          `SELECT o.id, o.variant_id, o.color_id, o.status, o.cancelled_at, o.deleted_at, o.completed_at, o.locked_at,
             COALESCE(s1.status,'not_submitted') AS step1_status,
             COALESCE(s2.status,'not_submitted') AS step2_status,
             EXISTS (SELECT 1 FROM public.order_approval_steps rej WHERE rej.order_id=o.id AND rej.status='rejected') AS has_rejected_step,
             EXISTS (SELECT 1 FROM public.vehicle_allocations va WHERE va.order_id=o.id AND va.released_at IS NULL) AS has_allocation,
             EXISTS (SELECT 1 FROM public.vehicle_holds vh WHERE vh.order_id=o.id AND vh.ended_at IS NULL) AS has_hold,
             (
               SELECT min(pc.decided_at)
               FROM public.payment_requests pr
               JOIN public.payment_confirmations pc ON pc.payment_request_id=pr.id AND pc.decision='confirmed'
               WHERE pr.order_id=o.id AND pr.payment_type IN ('deposit','full') AND pr.status='confirmed'
                 AND pc.confirmed_amount=pr.amount AND pc.confirmed_amount>0
                 AND (SELECT count(*) FROM public.payment_confirmations x WHERE x.payment_request_id=pr.id AND x.decision='confirmed')=1
             ) AS priority_at
           FROM public.sales_orders o
           LEFT JOIN public.order_approval_steps s1 ON s1.order_id=o.id AND s1.step_no=1
           LEFT JOIN public.order_approval_steps s2 ON s2.order_id=o.id AND s2.step_no=2
           WHERE o.id=$1 AND ${scopeSql}`,
          v
        )).rows[0]??null;
        if(!ordMeta || ordMeta.cancelled_at || ordMeta.deleted_at || ordMeta.completed_at || ordMeta.locked_at || ['cancelled','closed','completed','delivered'].includes(ordMeta.status) || ordMeta.has_allocation || ordMeta.has_hold) {
          out.waitingQueue=null;
        } else {
          const queueStats=(await client.query(
            `WITH eligible AS (
               SELECT o2.id, min(pc.decided_at) AS priority_at
               FROM public.sales_orders o2
               LEFT JOIN public.order_approval_steps a1 ON a1.order_id=o2.id AND a1.step_no=1
               LEFT JOIN public.order_approval_steps a2 ON a2.order_id=o2.id AND a2.step_no=2
               JOIN public.payment_requests p2 ON p2.order_id=o2.id AND p2.payment_type IN ('deposit','full') AND p2.status='confirmed'
               JOIN public.payment_confirmations pc ON pc.payment_request_id=p2.id AND pc.decision='confirmed' AND pc.confirmed_amount=p2.amount AND pc.confirmed_amount>0
               WHERE o2.variant_id=$1 AND o2.color_id=$2
                 AND o2.cancelled_at IS NULL AND o2.deleted_at IS NULL AND o2.completed_at IS NULL AND o2.locked_at IS NULL
                 AND o2.status NOT IN ('cancelled','closed','completed','delivered')
                 AND (a1.status IS NULL OR a1.status IN ('pending','approved'))
                 AND (a2.status IS NULL OR a2.status='pending')
                 AND NOT EXISTS (SELECT 1 FROM public.order_approval_steps r2 WHERE r2.order_id=o2.id AND r2.status='rejected')
                 AND (SELECT count(*) FROM public.payment_confirmations x2 WHERE x2.payment_request_id=p2.id AND x2.decision='confirmed')=1
                 AND NOT EXISTS (SELECT 1 FROM public.vehicle_allocations al2 WHERE al2.order_id=o2.id AND al2.released_at IS NULL)
                 AND NOT EXISTS (SELECT 1 FROM public.vehicle_holds vh2 WHERE vh2.order_id=o2.id AND vh2.ended_at IS NULL)
               GROUP BY o2.id
             )
             SELECT count(*)::int AS total_in_queue,
               count(*) FILTER (WHERE $3::timestamptz IS NOT NULL AND EXISTS (SELECT 1 FROM eligible e WHERE e.id=$4::uuid) AND (priority_at < (SELECT e.priority_at FROM eligible e WHERE e.id=$4::uuid) OR (priority_at = (SELECT e.priority_at FROM eligible e WHERE e.id=$4::uuid) AND id <= $4::uuid)))::int AS position,
               EXISTS (SELECT 1 FROM eligible WHERE id=$4::uuid) AS self_eligible
             FROM eligible`,
            [ordMeta.variant_id, ordMeta.color_id, ordMeta.priority_at, ordMeta.id]
          )).rows[0];
          const inQueue=Boolean(queueStats?.self_eligible && ordMeta.priority_at && !ordMeta.has_rejected_step);
          out.waitingQueue={
            inQueue,
            hasConfirmedDeposit:Boolean(ordMeta.priority_at),
            position:inQueue?Number(queueStats.position):null,
            totalInQueue:Number(queueStats?.total_in_queue??0),
            priorityAt:ordMeta.priority_at??null,
            step1Status:ordMeta.step1_status,
            step2Status:ordMeta.step2_status,
          };
        }
      }
      if(sections.paymentSummary) {
        const v=[orderId],scopeSql=whereScope(scope,v);
        out.refundRequests=(await client.query(`SELECT r.*, r.amount::text AS amount FROM public.refund_requests r JOIN public.sales_orders o ON o.id=r.order_id WHERE r.order_id=$1 AND ${scopeSql} ORDER BY r.created_at DESC, r.id DESC`,v)).rows;
        const pending=(await client.query(`SELECT COUNT(*)::int AS unverified_payment_count FROM public.payment_requests p JOIN public.sales_orders o ON o.id=p.order_id WHERE p.order_id=$1 AND ${scopeSql} AND p.status='pending'`,v)).rows[0];
        out.unverifiedPaymentCount=Number(pending?.unverified_payment_count??0);
      }
      return out;
    },
  };
}
module.exports={createOrderStore};
