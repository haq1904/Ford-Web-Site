const cols='a.id,a.created_at,a.updated_at,a.request_type,a.order_id,a.deal_id,a.requested_by,a.status,a.reason,a.decision_by,a.decision_reason,a.decided_at,a.version';
function createApprovalStore(db){
 const owner=(scope,param)=>scope==='own'?` AND a.requested_by=${param}`:'';
 return {
  async list(actor,scope,p){const args=[actor,p.status??null,p.requestType??null,p.orderId??null,p.dealId??null];const where=`WHERE $1::uuid IS NOT NULL AND ($2::text IS NULL OR a.status=$2) AND ($3::text IS NULL OR a.request_type=$3) AND ($4::uuid IS NULL OR a.order_id=$4) AND ($5::uuid IS NULL OR a.deal_id=$5)${owner(scope,'$1')}`;const n=await db.query(`SELECT count(*)::int AS total FROM public.approval_requests a ${where}`,args);const x=await db.query(`SELECT ${cols} FROM public.approval_requests a ${where} ORDER BY a.created_at DESC,a.id LIMIT $6 OFFSET $7`,[...args,p.pageSize,p.offset]);return {rows:x.rows,total:n.rows[0].total};},
  async get(actor,scope,approvalId,tx=db,lock=false){const x=await tx.query(`SELECT ${cols} FROM public.approval_requests a WHERE a.id=$1 AND $2::uuid IS NOT NULL${owner(scope,'$2')}${lock?' FOR UPDATE OF a':''}`,[approvalId,actor]);return x.rows[0]??null;},
  async create(tx,actor,input,status){const x=await tx.query('INSERT INTO public.approval_requests(request_type,order_id,deal_id,requested_by,status,reason) VALUES($1,$2,$3,$4,$5,$6) RETURNING id',[input.requestType,input.orderId??null,input.dealId??null,actor,status,input.reason]);return this.get(actor,'all',x.rows[0].id,tx);},
  async decide(tx,actor,approvalId,status,reason){await tx.query('UPDATE public.approval_requests SET status=$2,decision_by=$3,decision_reason=$4,decided_at=now() WHERE id=$1',[approvalId,status,actor,reason]);return this.get(actor,'all',approvalId,tx);},
 };
}
module.exports={createApprovalStore};
