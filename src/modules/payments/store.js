const {lockQueue} = require('../../shared/vehicle-queue-lock');
const {ApiError} = require('../../shared/errors');
const columns=`p.id,p.created_at,p.updated_at,p.order_id,p.payment_type,p.amount::text AS amount,p.payment_date,p.method,p.evidence_file_id,p.requested_by,p.status,p.note,p.version`;
const adjustmentColumns=`pa.id,pa.created_at,pa.updated_at,pa.payment_request_id,pr.order_id,pa.amount::numeric(18,2)::text AS amount,pa.adjustment_type,pa.reason,to_jsonb(pa)->>'decision_reason' AS decision_reason,pa.approved_by,pa.accountant_id,pa.status,to_jsonb(pa)->>'decided_at' AS decided_at,to_jsonb(pa)->>'settled_at' AS settled_at,to_jsonb(pa)->>'version' AS version`;
function createPaymentStore(db){
 const owner=(scope,param)=>scope==='own'?` AND o.sale_id=${param}`:'';
 return {
  async list(actor,scope,p){
   const args=[actor,p.status??null,p.orderId??null,p.paymentType??null];
   const where=`WHERE $1::uuid IS NOT NULL AND ($2::text IS NULL OR p.status=$2) AND ($3::uuid IS NULL OR p.order_id=$3) AND ($4::text IS NULL OR p.payment_type=$4)${owner(scope,'$1')}`;
   const total=await db.query(`SELECT count(*)::int AS n FROM public.payment_requests p JOIN public.sales_orders o ON o.id=p.order_id ${where}`,args);
   const result=await db.query(`SELECT ${columns} FROM public.payment_requests p JOIN public.sales_orders o ON o.id=p.order_id ${where} ORDER BY p.created_at DESC,p.id LIMIT $5 OFFSET $6`,[...args,p.pageSize,p.offset]);
   return {rows:result.rows,total:total.rows[0].n};
  },
  async get(actor,scope,paymentId,client=db,lock=false){
   const args=[paymentId,actor];
   const result=await client.query(`SELECT ${columns} FROM public.payment_requests p JOIN public.sales_orders o ON o.id=p.order_id WHERE p.id=$1 AND $2::uuid IS NOT NULL${owner(scope,'$2')}${lock?' FOR UPDATE OF p':''}`,args);
   return result.rows[0]??null;
  },
  async confirmations(actor,scope,paymentId,pageSize,offset){
   const args=[paymentId,actor];const where=`WHERE p.id=$1 AND $2::uuid IS NOT NULL${owner(scope,'$2')}`;
   const n=await db.query(`SELECT count(*)::int AS total FROM public.payment_confirmations c JOIN public.payment_requests p ON p.id=c.payment_request_id JOIN public.sales_orders o ON o.id=p.order_id ${where}`,args);
   const result=await db.query(`SELECT c.id,c.created_at,c.payment_request_id,c.decision,c.confirmed_amount::text AS confirmed_amount,c.actor_id,c.reason,c.evidence_note,c.decided_at FROM public.payment_confirmations c JOIN public.payment_requests p ON p.id=c.payment_request_id JOIN public.sales_orders o ON o.id=p.order_id ${where} ORDER BY c.decided_at,c.id LIMIT $3 OFFSET $4`,[...args,pageSize,offset]);
   return {rows:result.rows,total:n.rows[0].total};
  },
  async create(tx,actor,orderId,body){
   const result=await tx.query(`INSERT INTO public.payment_requests(order_id,payment_type,amount,payment_date,method,evidence_file_id,requested_by,status,note) VALUES($1,$2,$3,$4,$5,$6,$7,'pending',$8) RETURNING id`,[orderId,body.paymentType,body.amount,body.paymentDate??null,body.method??null,body.evidenceFileId??null,actor,body.note??null]);
   return this.get(actor,'all',result.rows[0].id,tx);
  },
  async lockOrderForPayment(tx,orderId){
   const snapshot=await tx.query('SELECT id,variant_id,color_id FROM public.sales_orders WHERE id=$1',[orderId]);
   if(!snapshot.rows[0])return false;
   if(snapshot.rows[0].variant_id&&snapshot.rows[0].color_id){
    await lockQueue(tx,snapshot.rows[0].variant_id,snapshot.rows[0].color_id);
   }
   const result=await tx.query('SELECT id,variant_id,color_id FROM public.sales_orders WHERE id=$1 FOR UPDATE',[orderId]);
   if(!result.rows[0])return false;
   if(result.rows[0].variant_id!==snapshot.rows[0].variant_id||result.rows[0].color_id!==snapshot.rows[0].color_id){
    throw new ApiError(409,'QUEUE_CHANGED','Cau hinh don da thay doi, vui long thu lai.');
   }
   return true;
  },
  async getOrderPaymentBalance(tx,orderId,excludePaymentId=null){
   const result=await tx.query(
    `SELECT
      (o.sale_price + COALESCE((SELECT SUM(i.amount) FROM public.order_items i WHERE i.order_id = o.id), 0))::numeric(18,2)::text AS total_due,
      COALESCE((
        SELECT SUM(pc.confirmed_amount)
        FROM public.payment_confirmations pc
        JOIN public.payment_requests pr ON pr.id = pc.payment_request_id
        WHERE pr.order_id = o.id
          AND pr.status = 'confirmed'
          AND pc.decision = 'confirmed'
      ), 0)::numeric(18,2)::text AS confirmed_paid,
      COALESCE((
        SELECT SUM(pr.amount)
        FROM public.payment_requests pr
        WHERE pr.order_id = o.id
          AND pr.status = 'pending'
          AND ($2::uuid IS NULL OR pr.id <> $2)
      ), 0)::numeric(18,2)::text AS pending_requested
    FROM public.sales_orders o
    WHERE o.id = $1`,
    [orderId,excludePaymentId]
   );
   return result.rows[0]??null;
  },
  async decide(tx,actor,paymentId,decision,body){
   await tx.query('UPDATE public.payment_requests SET status=$2 WHERE id=$1',[paymentId,decision]);
   const result=await tx.query(`INSERT INTO public.payment_confirmations(payment_request_id,decision,confirmed_amount,actor_id,reason,evidence_note,decided_at) VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()) RETURNING id,created_at,payment_request_id,decision,confirmed_amount::text AS confirmed_amount,actor_id,reason,evidence_note,decided_at`,[paymentId,decision,body.confirmedAmount??null,actor,body.reason??null,body.evidenceNote??null]);
   return {request:await this.get(actor,'all',paymentId,tx),confirmation:result.rows[0]};
  },
  // Caller must hold the parent sales_orders row lock before this check.
  async hasOtherConfirmedDeposit(tx,orderId,paymentId){
   const result=await tx.query(`SELECT 1 FROM public.payment_requests p
    WHERE p.order_id=$1 AND p.id<>$2 AND p.payment_type='deposit'
      AND (p.status='confirmed' OR EXISTS (SELECT 1 FROM public.payment_confirmations c WHERE c.payment_request_id=p.id AND c.decision='confirmed')) LIMIT 1`,[orderId,paymentId]);
   return result.rowCount>0;
  },
  async hasExpiredOpenHold(tx,orderId){
   const result=await tx.query('SELECT 1 FROM public.vehicle_holds WHERE order_id=$1 AND ended_at IS NULL AND expires_at<=clock_timestamp() LIMIT 1',[orderId]);
   return result.rowCount>0;
  },
  async listAdjustments(actor,scope,p){
   const args=[actor,p.paymentRequestId??null,p.orderId??null,p.status??null];
   const where=`WHERE $1::uuid IS NOT NULL AND ($2::uuid IS NULL OR pa.payment_request_id=$2) AND ($3::uuid IS NULL OR pr.order_id=$3) AND ($4::text IS NULL OR pa.status=$4)${owner(scope,'$1')}`;
   const total=await db.query(`SELECT count(*)::int AS n FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id=pa.payment_request_id JOIN public.sales_orders o ON o.id=pr.order_id ${where}`,args);
   const result=await db.query(`SELECT ${adjustmentColumns} FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id=pa.payment_request_id JOIN public.sales_orders o ON o.id=pr.order_id ${where} ORDER BY pa.created_at DESC,pa.id LIMIT $5 OFFSET $6`,[...args,p.pageSize,p.offset]);
   return {rows:result.rows,total:total.rows[0].n};
  },
  /** Locks in the shared financial write order: queue, order, payment request, adjustment. */
  async lockPaymentForFinancialWrite(tx,paymentRequestId){
   const snapshot=await tx.query(`SELECT o.id AS order_id,o.variant_id,o.color_id FROM public.sales_orders o JOIN public.payment_requests p ON p.order_id=o.id WHERE p.id=$1`,[paymentRequestId]);
   if(!snapshot.rows[0])return null;
   await lockQueue(tx,snapshot.rows[0].variant_id,snapshot.rows[0].color_id);
   const parent=await tx.query(`SELECT o.id AS order_id,o.variant_id,o.color_id FROM public.sales_orders o JOIN public.payment_requests p ON p.order_id=o.id WHERE p.id=$1 FOR UPDATE OF o`,[paymentRequestId]);
   if(!parent.rows[0])return null;
   if(parent.rows[0].order_id!==snapshot.rows[0].order_id||parent.rows[0].variant_id!==snapshot.rows[0].variant_id||parent.rows[0].color_id!==snapshot.rows[0].color_id)throw new ApiError(409,'QUEUE_CHANGED','Cau hinh don da thay doi, vui long thu lai.');
   const result=await tx.query(`SELECT ${columns} FROM public.payment_requests p WHERE p.id=$1 FOR UPDATE OF p`,[paymentRequestId]);
   return result.rows[0]??null;
  },
  async lockAdjustmentForWrite(tx,adjustmentId){
   const reference=await tx.query('SELECT payment_request_id FROM public.payment_adjustments WHERE id=$1',[adjustmentId]);
   if(!reference.rows[0])return null;
   const payment=await this.lockPaymentForFinancialWrite(tx,reference.rows[0].payment_request_id);
   if(!payment)return null;
   const result=await tx.query(`SELECT ${adjustmentColumns} FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id=pa.payment_request_id WHERE pa.id=$1 FOR UPDATE OF pa`,[adjustmentId]);
   return result.rows[0]??null;
  },
  async wouldExceedAdjustmentAmount(tx,paymentRequestId,nextAmount){
   const result=await tx.query(`SELECT p.amount < COALESCE((SELECT SUM(pa.amount) FROM public.payment_adjustments pa WHERE pa.payment_request_id=p.id AND pa.adjustment_type='refund' AND pa.status IN ('pending','approved','settled')),0)+$2::numeric AS exceeded FROM public.payment_requests p WHERE p.id=$1`,[paymentRequestId,nextAmount]);
   return result.rows[0]?.exceeded===true;
  },
  async hasValidConfirmation(tx,paymentRequestId){
   const result=await tx.query(`SELECT COUNT(pc.id)=1 AND COALESCE(BOOL_AND(pc.confirmed_amount=p.amount AND pc.confirmed_amount>0),false) AS valid FROM public.payment_requests p LEFT JOIN public.payment_confirmations pc ON pc.payment_request_id=p.id AND pc.decision='confirmed' WHERE p.id=$1 GROUP BY p.id`,[paymentRequestId]);
   return result.rows[0]?.valid===true;
  },
  async createAdjustment(tx,paymentRequestId,data){
   const result=await tx.query(`INSERT INTO public.payment_adjustments(payment_request_id,amount,adjustment_type,reason,status) VALUES($1,$2,$3,$4,'pending') RETURNING id`,[paymentRequestId,data.amount,data.adjustmentType,data.reason]);
   return this.lockAdjustmentForWrite(tx,result.rows[0].id);
  },
  async decideAdjustment(tx,row,status,actor,decisionReason){
   const result=await tx.query(`UPDATE public.payment_adjustments SET status=$3,approved_by=$4,decision_reason=$5,decided_at=now() WHERE id=$1 AND version=$2 RETURNING id`,[row.id,row.version,status,actor,decisionReason]);
   return result.rows.length?this.lockAdjustmentForWrite(tx,row.id):null;
  },
  async settleAdjustment(tx,row,actor){
   const result=await tx.query(`UPDATE public.payment_adjustments SET status='settled',accountant_id=$3,settled_at=now() WHERE id=$1 AND version=$2 RETURNING id`,[row.id,row.version,actor]);
   return result.rows.length?this.lockAdjustmentForWrite(tx,row.id):null;
  },
 };
}
module.exports={createPaymentStore};
