const loan=`l.id,l.created_at,l.updated_at,l.order_id,l.bank_name,l.status,l.approval_notice_file_id,l.approval_notice_date,l.expected_financed_amount::text AS expected_financed_amount,l.note,l.version`;
const request=`r.id,r.created_at,r.updated_at,r.order_id,r.requested_by,r.status,r.requested_at,r.processed_by,r.note,r.version`;
const invoice=`i.id,i.created_at,i.updated_at,i.order_id,i.request_id,i.invoice_number,i.issued_date,i.status,i.file_id,i.confirmed_by`;
const {lockQueue}=require('../../shared/vehicle-queue-lock');
const {ApiError}=require('../../shared/errors');
function createFinanceStore(db){
 const owner=(scope,p)=>scope==='own'?` AND o.sale_id=${p}`:'';
 return {
  async lockOrder(tx,orderId){const before=(await tx.query('SELECT variant_id,color_id FROM public.sales_orders WHERE id=$1',[orderId])).rows[0];if(!before)return null;await lockQueue(tx,before.variant_id,before.color_id);const row=(await tx.query('SELECT * FROM public.sales_orders WHERE id=$1 FOR UPDATE',[orderId])).rows[0]??null;if(row&&(row.variant_id!==before.variant_id||row.color_id!==before.color_id))throw new ApiError(409,'QUEUE_CHANGED','Cau hinh don da thay doi, vui long thu lai.');return row;},
  async cancelOrderForRejectedLoan(tx,orderId,reason){return (await tx.query("UPDATE public.sales_orders SET status='cancelled',cancelled_at=clock_timestamp(),cancel_reason=$2 WHERE id=$1 AND cancelled_at IS NULL AND deleted_at IS NULL AND locked_at IS NULL AND completed_at IS NULL AND status NOT IN ('cancelled','closed','completed','delivered') RETURNING id",[orderId,reason])).rows[0]??null;},
  async getLoan(orderId,client=db,lock=false){const x=await client.query(`SELECT ${loan} FROM public.bank_loans l WHERE l.order_id=$1${lock?' FOR UPDATE OF l':''}`,[orderId]);return x.rows[0]??null;},
  async createLoan(tx,orderId,data){const x=await tx.query(`INSERT INTO public.bank_loans(order_id,bank_name,status,approval_notice_file_id,approval_notice_date,expected_financed_amount,note) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (order_id) DO NOTHING RETURNING id`,[orderId,data.bankName??null,data.status,data.approvalNoticeFileId??null,data.approvalNoticeDate??null,data.expectedFinancedAmount??null,data.note??null]);return x.rows.length?this.getLoan(orderId,tx):null;},
  async updateLoan(tx,orderId,data){const map={bankName:'bank_name',status:'status',approvalNoticeFileId:'approval_notice_file_id',approvalNoticeDate:'approval_notice_date',expectedFinancedAmount:'expected_financed_amount',note:'note'};const keys=Object.keys(data);const set=keys.map((key,i)=>`${map[key]}=$${i+2}`);await tx.query(`UPDATE public.bank_loans SET ${set.join(',')} WHERE order_id=$1`,[orderId,...keys.map(k=>data[k])]);return this.getLoan(orderId,tx);},
  async listRequests(actor,scope,p){const args=[actor,p.orderId??null,p.status??null];const where=`WHERE $1::uuid IS NOT NULL AND ($2::uuid IS NULL OR r.order_id=$2) AND ($3::text IS NULL OR r.status=$3)${owner(scope,'$1')}`;const n=await db.query(`SELECT count(*)::int AS total FROM public.invoice_requests r JOIN public.sales_orders o ON o.id=r.order_id ${where}`,args);const rows=await db.query(`SELECT ${request} FROM public.invoice_requests r JOIN public.sales_orders o ON o.id=r.order_id ${where} ORDER BY r.created_at DESC,r.id LIMIT $4 OFFSET $5`,[...args,p.pageSize,p.offset]);return {rows:rows.rows,total:n.rows[0].total};},
  async getRequest(tx,requestId,lock=false){const result=await (tx||db).query(`SELECT ${request} FROM public.invoice_requests r WHERE r.id=$1${lock?' FOR UPDATE OF r':''}`,[requestId]);return result.rows[0]??null;},
  async invoiceForRequest(tx,requestId){const x=await tx.query('SELECT 1 FROM public.invoices WHERE request_id=$1 LIMIT 1',[requestId]);return x.rows.length>0;},
  async createRequest(tx,actor,orderId,note,status){const x=await tx.query('INSERT INTO public.invoice_requests(order_id,requested_by,status,requested_at,note) VALUES($1,$2,$3,now(),$4) RETURNING id',[orderId,actor,status,note??null]);return this.getRequest(tx,x.rows[0].id);},
  async transition(tx,actor,row,status,body,invoiceStatus){
   await tx.query('UPDATE public.invoice_requests SET status=$2,processed_by=$3,note=$4 WHERE id=$1',[row.id,status,actor,body.note??body.reason??null]);
   let issued=null;
   if(invoiceStatus){const x=await tx.query('INSERT INTO public.invoices(order_id,request_id,invoice_number,issued_date,status,file_id,confirmed_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id',[row.order_id,row.id,body.invoiceNumber,body.issuedDate,invoiceStatus,body.fileId??null,actor]);const r=await tx.query(`SELECT ${invoice} FROM public.invoices i WHERE i.id=$1`,[x.rows[0].id]);issued=r.rows[0];}
   return {request:await this.getRequest(tx,row.id),invoice:issued};
  },
  async listInvoices(orderId,pageSize,offset){const n=await db.query('SELECT count(*)::int AS total FROM public.invoices WHERE order_id=$1',[orderId]);const rows=await db.query(`SELECT ${invoice} FROM public.invoices i WHERE i.order_id=$1 ORDER BY i.created_at DESC,i.id LIMIT $2 OFFSET $3`,[orderId,pageSize,offset]);return {rows:rows.rows,total:n.rows[0].total};},
 };
}
module.exports={createFinanceStore};
