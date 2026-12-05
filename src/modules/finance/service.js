const {ApiError,invalid}=require('../../shared/errors');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay ho so.');
function id(v,k='id'){if(typeof v!=='string'||!UUID.test(v))throw invalid(k,'UUID khong hop le.');return v;}
function object(v,keys){if(!v||typeof v!=='object'||Array.isArray(v))throw invalid(null,'Can doi tuong JSON.');for(const k of Object.keys(v))if(!keys.includes(k))throw invalid(k,'Truong khong duoc ho tro.');}
function text(v,k,max){if(typeof v!=='string'||!v.trim()||v.length>max)throw invalid(k,'Gia tri khong hop le.');return v;}
function date(v,k){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw invalid(k,'Ngay khong hop le.');return v;}
function decimal(v,k){if(typeof v!=='string'||!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(v))throw invalid(k,'Can chuoi decimal numeric(18,2).');const [whole,fraction='']=v.split('.');return `${whole}.${fraction.padEnd(2,'0')}`;}
function page(q,filters=[]){object(q,['page','pageSize',...filters]);const num=(k,d,max)=>{const v=q[k];if(v===undefined)return d;if(typeof v!=='string'||!/^[1-9]\d*$/.test(v)||!Number.isSafeInteger(+v)||+v>max)throw invalid(k,'Phan trang khong hop le.');return +v;};const page=num('page',1,1000000),pageSize=num('pageSize',20,100);return {page,pageSize,offset:(page-1)*pageSize};}
function tag(row){return `"${row.id}:${row.version}"`;}
function absentLoanTag(orderId){return `"loan-${orderId.toLowerCase()}-absent"`;}
function version(header,row){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');if(header!==tag(row))throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');}
function reqDto(r){return {id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,orderId:r.order_id,requestedBy:r.requested_by,status:r.status,requestedAt:r.requested_at,processedBy:r.processed_by,note:r.note};}
async function loanDto(actor,r,view){const out={id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,orderId:r.order_id,bankName:r.bank_name,status:r.status,approvalNoticeDate:r.approval_notice_date,note:r.note};if(await view(actor,'approvalNoticeFileId',r)===true)out.approvalNoticeFileId=r.approval_notice_file_id;if(await view(actor,'expectedFinancedAmount',r)===true)out.expectedFinancedAmount=r.expected_financed_amount;return out;}
async function invoiceDto(actor,r,view){const out={id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,orderId:r.order_id,requestId:r.request_id,invoiceNumber:r.invoice_number,issuedDate:r.issued_date,status:r.status,confirmedBy:r.confirmed_by};if(await view(actor,'fileId',r)===true)out.fileId=r.file_id;return out;}
function meta(p,n){return {page:p.page,pageSize:p.pageSize,total:n,totalPages:Math.ceil(n/p.pageSize)};}

/** Mutating callbacks run on the idempotency transaction client; authorization and policies fail closed. */
function createFinanceService({store,authorize,authorizeOrder,verifyFile,canViewField,idempotency,recordAudit,recordEvent,invoiceInitialStatus,invoiceTransition,loanTransition,beforeLoanRejected,onAfterLoanRejected}){
 if(!store||[authorize,authorizeOrder,verifyFile,canViewField,recordAudit,recordEvent].some(f=>typeof f!=='function')||typeof idempotency?.run!=='function')throw new Error('Finance requires security, audit, event, and atomic idempotency dependencies');
 async function scope(actor,action){id(actor,'actor');const s=await authorize(actor,action);if(!['own','all'].includes(s))throw new ApiError(403,'FORBIDDEN','Khong du quyen.');return s;}
 async function check(tx,actor,action,orderId){if(await authorizeOrder(tx,actor,action,orderId)!==true)throw missing();}
 async function file(tx,actor,orderId,fileId){if(fileId&&await verifyFile(tx,actor,fileId,orderId)!==true)throw missing();}
 async function events(tx,actor,action,entityId,orderId,reason){await recordAudit(tx,{actorId:actor,action,entityId,reason:reason??null});await recordEvent(tx,{actorId:actor,event:action,entityId,orderId,reason:reason??null});}
 return {
  async getLoan(actor,orderId){await scope(actor,'loan.read');id(orderId,'orderId');await check(null,actor,'loan.read',orderId);const row=await store.getLoan(orderId);return row?{data:await loanDto(actor,row,canViewField),etag:tag(row)}:{data:null,etag:absentLoanTag(orderId)};},
  async putLoan(actor,orderId,body,ifMatch,key){
   await scope(actor,'loan.write');id(orderId,'orderId');id(key,'Idempotency-Key');object(body,['bankName','status','approvalNoticeFileId','approvalNoticeDate','expectedFinancedAmount','note']);
   text(body.status,'status',50);if(body.status==='disbursed')throw new ApiError(422,'BUSINESS_RULE_UNMET','Giai ngan chi duoc xac nhan qua thanh toan.');
   if(body.status==='rejected')await scope(actor,'loan.reject');
   const d={status:body.status};for(const [k,max] of [['bankName',200],['note',10000]])if(body[k]!==undefined)d[k]=body[k]===null?null:text(body[k],k,max);
   if(body.approvalNoticeFileId!==undefined)d.approvalNoticeFileId=body.approvalNoticeFileId===null?null:id(body.approvalNoticeFileId,'approvalNoticeFileId');
   if(body.approvalNoticeDate!==undefined)d.approvalNoticeDate=body.approvalNoticeDate===null?null:date(body.approvalNoticeDate,'approvalNoticeDate');
   if(body.expectedFinancedAmount!==undefined)d.expectedFinancedAmount=body.expectedFinancedAmount===null?null:decimal(body.expectedFinancedAmount,'expectedFinancedAmount');
   if(!ifMatch)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');
   const row=await idempotency.run({actorId:actor,key,operation:'loan.put',resourceId:orderId,body,ifMatch},async tx=>{
    if(d.status==='rejected')await scope(actor,'loan.reject');await check(tx,actor,'loan.write',orderId);const order=await store.lockOrder(tx,orderId);if(!order)throw missing();await check(tx,actor,'loan.write',orderId);const old=await store.getLoan(orderId,tx,true);
    if(old)version(ifMatch,old);else if(ifMatch!==absentLoanTag(orderId))throw new ApiError(412,'VERSION_CONFLICT','Ho so vay da thay doi.');
    await file(tx,actor,orderId,d.approvalNoticeFileId);
    if(typeof loanTransition!=='function'||await loanTransition(tx,actor,old,d,order)!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh chuyen trang thai vay.');
    if(d.status==='rejected'){
      if(typeof beforeLoanRejected!=='function'||await beforeLoanRejected(tx,{actor,order,reason:d.note})!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh xu ly tu choi vay.');
      if(!await store.cancelOrderForRejectedLoan(tx,orderId,d.note))throw new ApiError(409,'INVALID_TRANSITION','Don hang da thay doi.');
    }
    const changed=old?await store.updateLoan(tx,orderId,d):await store.createLoan(tx,orderId,d);
    if(!changed)throw new ApiError(412,'VERSION_CONFLICT','Ho so vay da thay doi.');
    await events(tx,actor,d.status==='rejected'?'loan.rejected':old?'loan.updated':'loan.created',changed.id,orderId,d.status==='rejected'?d.note:null);
    if(d.status==='rejected'&&typeof onAfterLoanRejected==='function'){await onAfterLoanRejected(tx,{actor,order});}
    return changed;
   });await check(null,actor,'loan.read',orderId);return {data:await loanDto(actor,row,canViewField),etag:tag(row)};
  },
  async listRequests(actor,q){const s=await scope(actor,'invoice.read');const p=page(q,['orderId','status']);if(q.orderId!==undefined)id(q.orderId,'orderId');if(q.status!==undefined)text(q.status,'status',40);const result=await store.listRequests(actor,s,{...p,orderId:q.orderId,status:q.status});return {data:result.rows.map(reqDto),meta:meta(p,result.total)};},
  async getRequest(actor,requestId){await scope(actor,'invoice.read');id(requestId);const row=await store.getRequest(null,requestId);if(!row)throw missing();await check(null,actor,'invoice.read',row.order_id);return {data:reqDto(row),etag:tag(row)};},
  async createRequest(actor,orderId,body,key){
   await scope(actor,'invoice.create');id(orderId,'orderId');id(key,'Idempotency-Key');object(body,['note']);const note=body.note===undefined||body.note===null?null:text(body.note,'note',10000);
   if(typeof invoiceInitialStatus!=='string'||!invoiceInitialStatus||invoiceInitialStatus.length>40)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh trang thai yeu cau hoa don.');
   const row=await idempotency.run({actorId:actor,key,operation:'invoice.request',resourceId:orderId,body},async tx=>{await check(tx,actor,'invoice.create',orderId);const order=await store.lockOrder(tx,orderId);if(!order)throw missing();await check(tx,actor,'invoice.create',orderId);if(order.locked_at||order.completed_at||order.cancelled_at||order.deleted_at||['cancelled','closed','completed','delivered'].includes(order.status))throw new ApiError(409,'ORDER_LOCKED','Don hang da ket thuc hoac bi khoa.');const r=await store.createRequest(tx,actor,orderId,note,invoiceInitialStatus);await events(tx,actor,'invoice.requested',r.id,orderId);return r;});
   await check(null,actor,'invoice.read',orderId);return {data:reqDto(row),etag:tag(row)};
  },
  async decide(actor,requestId,action,body,key,ifMatch){
   await scope(actor,`invoice.${action}`);id(requestId);id(key,'Idempotency-Key');if(!['request-more','reject','complete'].includes(action))throw invalid('action','Khong hop le.');
   object(body,action==='complete'?['invoiceNumber','issuedDate','fileId','note']:['reason']);
   const d=action==='complete'?{invoiceNumber:text(body.invoiceNumber,'invoiceNumber',100),issuedDate:date(body.issuedDate,'issuedDate')}:{reason:text(body.reason,'reason',10000)};
   if(action==='complete'&&body.fileId!==undefined)d.fileId=body.fileId===null?null:id(body.fileId,'fileId');
   if(action==='complete'&&body.note!==undefined)d.note=body.note===null?null:text(body.note,'note',10000);
   if(!ifMatch)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');
   const result=await idempotency.run({actorId:actor,key,operation:`invoice.${action}`,resourceId:requestId,body,ifMatch},async tx=>{
    const preliminary=await store.getRequest(tx,requestId);if(!preliminary)throw missing();await check(tx,actor,`invoice.${action}`,preliminary.order_id);const order=await store.lockOrder(tx,preliminary.order_id);if(!order)throw missing();const row=await store.getRequest(tx,requestId,true);if(!row||row.order_id!==order.id)throw missing();await check(tx,actor,`invoice.${action}`,row.order_id);version(ifMatch,row);await file(tx,actor,row.order_id,d.fileId);
    if(action==='complete'&&await store.invoiceForRequest(tx,requestId))throw new ApiError(409,'INVALID_TRANSITION','Yeu cau da co hoa don.');
    if(typeof invoiceTransition!=='function')throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh quy trinh hoa don.');
    const rule=await invoiceTransition(tx,actor,row,action,d,order);
    if(!rule||typeof rule.status!=='string'||!rule.status.trim()||rule.status.length>40||(action==='complete'&&(typeof rule.invoiceStatus!=='string'||!rule.invoiceStatus.trim()||rule.invoiceStatus.length>40)))throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh chuyen trang thai hoa don.');
    const changed=await store.transition(tx,actor,row,rule.status,d,action==='complete'?rule.invoiceStatus:null);await events(tx,actor,`invoice.${action}`,requestId,row.order_id,d.reason);return changed;
   });
   await check(null,actor,'invoice.read',result.request.order_id);
   return {data:action==='complete'?{request:reqDto(result.request),invoice:await invoiceDto(actor,result.invoice,canViewField)}:reqDto(result.request),etag:tag(result.request)};
  },
  async listInvoices(actor,orderId,q){await scope(actor,'invoice.read');id(orderId,'orderId');const p=page(q);await check(null,actor,'invoice.read',orderId);const result=await store.listInvoices(orderId,p.pageSize,p.offset);return {data:await Promise.all(result.rows.map(r=>invoiceDto(actor,r,canViewField))),meta:meta(p,result.total)};},
 };
}
// Transaction-aware entry point for an order's initial, unapproved loan estimate.
function createInitialLoanWriter({store}) {
 if(!store || typeof store.createLoan!=='function')throw new TypeError('Finance store required');
 return async (tx,{order,data})=>{
  if(order.purchase_type!=='bank_loan')throw new ApiError(422,'BUSINESS_RULE_UNMET','Don khong phai don vay.');
  const result=await store.createLoan(tx,order.id,{status:'reviewing',bankName:data.bankName,expectedFinancedAmount:data.expectedFinancedAmount});
  if(!result)throw new ApiError(409,'INVALID_TRANSITION','Ho so vay da ton tai.');
  return result;
 };
}
module.exports={createFinanceService,createInitialLoanWriter,decimal};
