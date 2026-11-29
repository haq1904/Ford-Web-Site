const columns=`p.id,p.created_at,p.updated_at,p.order_id,p.payment_type,p.amount::text AS amount,p.payment_date,p.method,p.evidence_file_id,p.requested_by,p.status,p.note,p.version`;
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
  async decide(tx,actor,paymentId,decision,body){
   await tx.query('UPDATE public.payment_requests SET status=$2 WHERE id=$1',[paymentId,decision]);
   const result=await tx.query(`INSERT INTO public.payment_confirmations(payment_request_id,decision,confirmed_amount,actor_id,reason,evidence_note,decided_at) VALUES($1,$2,$3,$4,$5,$6,now()) RETURNING id,created_at,payment_request_id,decision,confirmed_amount::text AS confirmed_amount,actor_id,reason,evidence_note,decided_at`,[paymentId,decision,body.confirmedAmount??null,actor,body.reason??null,body.evidenceNote??null]);
   return {request:await this.get(actor,'all',paymentId,tx),confirmation:result.rows[0]};
  },
  async listAdjustments(actor,scope,p){
   const args=[actor,p.paymentRequestId??null,p.orderId??null,p.status??null];
   const where=`WHERE $1::uuid IS NOT NULL AND ($2::uuid IS NULL OR pa.payment_request_id=$2) AND ($3::uuid IS NULL OR pr.order_id=$3) AND ($4::text IS NULL OR pa.status=$4)${owner(scope,'$1')}`;
   const total=await db.query(`SELECT count(*)::int AS n FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id=pa.payment_request_id JOIN public.sales_orders o ON o.id=pr.order_id ${where}`,args);
   const result=await db.query(`SELECT pa.id,pa.created_at,pa.updated_at,pa.payment_request_id,pr.order_id,pa.amount::numeric(18,2)::text AS amount,pa.adjustment_type,pa.reason,pa.approved_by,pa.accountant_id,pa.status FROM public.payment_adjustments pa JOIN public.payment_requests pr ON pr.id=pa.payment_request_id JOIN public.sales_orders o ON o.id=pr.order_id ${where} ORDER BY pa.created_at DESC,pa.id LIMIT $5 OFFSET $6`,[...args,p.pageSize,p.offset]);
   return {rows:result.rows,total:total.rows[0].n};
  },
 };
}
module.exports={createPaymentStore};
