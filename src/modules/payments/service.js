const {ApiError,invalid}=require('../../shared/errors');
const {createPaymentAdjustmentWorkflow,adjustmentDto: workflowAdjustmentDto}=require('./adjustments');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES=['deposit','full','installment','customer_equity','bank_disbursement'];
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau thanh toan.');
function id(v,k='id'){if(typeof v!=='string'||!UUID.test(v))throw invalid(k,'UUID khong hop le.');return v;}
function object(v,keys){if(!v||typeof v!=='object'||Array.isArray(v))throw invalid(null,'Can doi tuong JSON.');for(const k of Object.keys(v))if(!keys.includes(k))throw invalid(k,'Truong khong duoc ho tro.');}
function text(v,k,max){if(typeof v!=='string'||!v.trim()||v.length>max)throw invalid(k,'Gia tri khong hop le.');return v;}
function amount(v,k='amount') {if(typeof v!=='string'||!/^(?:0|[1-9]\d{0,15})(?:\.\d{1,2})?$/.test(v))throw invalid(k,'Can chuoi decimal duong, toi da numeric(18,2).');const [whole,frac='']=v.split('.');const cents=BigInt(whole)*100n+BigInt(frac.padEnd(2,'0'));if(cents<=0n)throw invalid(k,'So tien phai lon hon 0.');return `${whole}.${frac.padEnd(2,'0')}`;}
function toCents(v){const match=/^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(String(v??'0.00').trim());if(!match)return 0n;const sign=match[1]?-1n:1n;return sign*(BigInt(match[2])*100n+BigInt((match[3]||'').padEnd(2,'0')));}
function fromCents(cents){const neg=cents<0n;const abs=neg?-cents:cents;return `${neg?'-':''}${abs/100n}.${String(abs%100n).padStart(2,'0')}`;}
function dt(v,k){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||Number.isNaN(Date.parse(v))||new Date(v).toISOString().slice(0,10)!==v)throw invalid(k,'Ngay khong hop le.');return v;}
function pagination(q,filters=[]){object(q,['page','pageSize',...filters]);function num(key,def,max){const v=q[key];if(v===undefined)return def;if(typeof v!=='string'||!/^[1-9]\d*$/.test(v)||!Number.isSafeInteger(+v)||+v>max)throw invalid(key,'Phan trang khong hop le.');return +v;}const page=num('page',1,1000000),pageSize=num('pageSize',20,100);return {page,pageSize,offset:(page-1)*pageSize};}
function tag(row){return `"${row.id}:${row.version}"`;}
function version(header,paymentId){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');const m=/^"([0-9a-f-]+):([1-9]\d*)"$/i.exec(header);if(!m||m[1].toLowerCase()!==paymentId.toLowerCase())throw new ApiError(412,'VERSION_CONFLICT','Phien ban khong hop le.');return m[2];}
function isoDateTime(v){return v instanceof Date?v.toISOString():v;}
function isoDateOnly(v){
 if(v===null||v===undefined)return v??null;
 if(v instanceof Date){
  if(v.getUTCHours()===0&&v.getUTCMinutes()===0&&v.getUTCSeconds()===0&&v.getUTCMilliseconds()===0){
   return v.toISOString().slice(0,10);
  }
  return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`;
 }
 if(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v))return v.slice(0,10);
 return v;
}
function dto(row,showEvidence){const out={id:row.id,createdAt:isoDateTime(row.created_at),updatedAt:isoDateTime(row.updated_at),orderId:row.order_id,paymentType:row.payment_type,amount:row.amount,paymentDate:isoDateOnly(row.payment_date),method:row.method,requestedBy:row.requested_by,status:row.status,note:row.note};if(showEvidence)out.evidenceFileId=row.evidence_file_id;return out;}
function confirmation(row){return {id:row.id,createdAt:isoDateTime(row.created_at),paymentRequestId:row.payment_request_id,decision:row.decision,confirmedAmount:row.confirmed_amount,actorId:row.actor_id,reason:row.reason,evidenceNote:row.evidence_note,decidedAt:isoDateTime(row.decided_at)};}
function adjustmentDto(row){return workflowAdjustmentDto({...row,created_at:isoDateTime(row.created_at),updated_at:isoDateTime(row.updated_at),decided_at:isoDateTime(row.decided_at),settled_at:isoDateTime(row.settled_at)});}
/** idempotency.run(context, callback) must invoke callback(tx) and persist its result atomically in that same tx. */
function createPaymentService({store,authorize,authorizeOrder,verifyFile,idempotency,recordAudit,recordEvent,canViewEvidence,applyDisbursement,enableRefundWorkflow=false,beforePaymentConfirm,onPaymentConfirmed}){
 if(!store||[authorize,authorizeOrder,verifyFile,recordAudit,recordEvent,canViewEvidence].some(x=>typeof x!=='function')||typeof idempotency?.run!=='function')throw new Error('Payments require authorization, reference, audit, event and atomic idempotency dependencies');
 async function scope(actor,action){id(actor,'actor');const s=await authorize(actor,action);if(!['own','all'].includes(s))throw new ApiError(403,'FORBIDDEN','Khong du quyen.');return s;}
 async function evidence(actor,row){return await canViewEvidence(actor,row)===true;}
 async function orderCheck(tx,actor,action,orderId){if(await authorizeOrder(tx,actor,action,orderId)!==true)throw missing();}
 async function read(actor,paymentId){id(paymentId);const s=await scope(actor,'read');const row=await store.get(actor,s,paymentId);if(!row)throw missing();await orderCheck(null,actor,'read',row.order_id);return row;}
 function key(value){return id(value,'Idempotency-Key');}
 const adjustments=enableRefundWorkflow === true ? createPaymentAdjustmentWorkflow({store,authorizeOrder,idempotency,recordAudit,recordEvent}) : null;
 return {
  async list(actor,q){const s=await scope(actor,'read');const p=pagination(q,['status','orderId','paymentType']);if(q.status!==undefined)text(q.status,'status',40);if(q.paymentType!==undefined)text(q.paymentType,'paymentType',50);if(q.orderId!==undefined)id(q.orderId,'orderId');const out=await store.list(actor,s,{...p,status:q.status,orderId:q.orderId,paymentType:q.paymentType});return {data:await Promise.all(out.rows.map(async x=>dto(x,await evidence(actor,x)))),meta:{page:p.page,pageSize:p.pageSize,total:out.total,totalPages:Math.ceil(out.total/p.pageSize)}};},
  async get(actor,paymentId){const row=await read(actor,paymentId);return {data:dto(row,await evidence(actor,row)),etag:tag(row)};},
  async confirmations(actor,paymentId,q){const p=pagination(q);const row=await read(actor,paymentId);const s=await scope(actor,'read');const out=await store.confirmations(actor,s,row.id,p.pageSize,p.offset);return {data:out.rows.map(confirmation),meta:{page:p.page,pageSize:p.pageSize,total:out.total,totalPages:Math.ceil(out.total/p.pageSize)}};},
  async create(actor,orderId,body,idemKey){
   await scope(actor,'create');id(orderId,'orderId');object(body,['paymentType','amount','paymentDate','method','evidenceFileId','note']);if(!TYPES.includes(body.paymentType))throw invalid('paymentType','Loai thanh toan khong hop le.');
   const data={paymentType:body.paymentType,amount:amount(body.amount)};
   if(body.paymentDate!==undefined)data.paymentDate=body.paymentDate===null?null:dt(body.paymentDate,'paymentDate');
   for(const [name,max] of [['method',30],['note',10000]])if(body[name]!==undefined)data[name]=body[name]===null?null:text(body[name],name,max);
   if(body.evidenceFileId!==undefined)data.evidenceFileId=body.evidenceFileId===null?null:id(body.evidenceFileId,'evidenceFileId');
   const stored=await idempotency.run({actorId:actor,key:key(idemKey),operation:'payment.create',resourceId:orderId,body},async tx=>{
    await orderCheck(tx,actor,'create',orderId);if(!await store.lockOrderForPayment(tx,orderId))throw missing();await orderCheck(tx,actor,'create',orderId);if(data.evidenceFileId&&await verifyFile(tx,actor,data.evidenceFileId,orderId)!==true)throw missing();
    if(typeof store.getOrderPaymentBalance==='function'){
     const bal=await store.getOrderPaymentBalance(tx,orderId);
     if(!bal)throw missing();
     const remainingCents=toCents(bal.total_due)-toCents(bal.confirmed_paid)-toCents(bal.pending_requested);
     if(remainingCents<=0n||toCents(data.amount)>remainingCents){
      throw new ApiError(422,'PAYMENT_EXCEEDS_BALANCE','So tien yeu cau thu vuot qua cong no con lai cua don hang.',{
       totalDue:bal.total_due,
       confirmedPaid:bal.confirmed_paid,
       pendingRequested:bal.pending_requested,
       remainingRequestable:fromCents(remainingCents>0n?remainingCents:0n),
      });
     }
    }
    const row=await store.create(tx,actor,orderId,data);await recordAudit(tx,{actorId:actor,action:'payment.requested',entityId:row.id});await recordEvent(tx,{actorId:actor,event:'payment.requested',paymentId:row.id,orderId});
    return row;
   });
   await orderCheck(null,actor,'read',stored.order_id);
   return {data:dto(stored,await evidence(actor,stored)),etag:tag(stored)};
  },
  async decide(actor,paymentId,decision,body,header,idemKey){
   const s=await scope(actor,decision);id(paymentId);if(!['confirm','reject'].includes(decision))throw invalid('decision','Quyet dinh khong hop le.');
   object(body,decision==='confirm'?['confirmedAmount','evidenceNote']:['reason','evidenceNote']);
   const clean=decision==='confirm'?{confirmedAmount:amount(body.confirmedAmount,'confirmedAmount')}:{reason:text(body.reason,'reason',10000)};
   if(body.evidenceNote!==undefined)clean.evidenceNote=body.evidenceNote===null?null:text(body.evidenceNote,'evidenceNote',10000);
   const expected=version(header,paymentId);
   const stored=await idempotency.run({actorId:actor,key:key(idemKey),operation:`payment.${decision}`,resourceId:paymentId,body,expectedVersion:expected},async tx=>{
    const row=await store.lockPaymentForFinancialWrite(tx,paymentId);if(!row)throw missing();await orderCheck(tx,actor,decision,row.order_id);
    if(String(row.version)!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');
    if(row.status!=='pending')throw new ApiError(409,'INVALID_TRANSITION','Yeu cau da duoc xu ly.');
    if(decision==='confirm' && await store.hasExpiredOpenHold(tx,row.order_id))throw new ApiError(409,'HOLD_EXPIRED','Luot giu xe da het han; can xu ly het han truoc.');
    if(decision==='confirm'&&amount(row.amount)!==clean.confirmedAmount)throw new ApiError(422,'BUSINESS_RULE_UNMET','So tien xac nhan phai bang yeu cau.');
    if(decision==='confirm'&&row.payment_type==='deposit'&&await store.hasOtherConfirmedDeposit(tx,row.order_id,paymentId))throw new ApiError(409,'DEPOSIT_ALREADY_CONFIRMED','Don da co khoan coc duoc xac nhan.');
    if(decision==='confirm'&&typeof store.getOrderPaymentBalance==='function'){
     const bal=await store.getOrderPaymentBalance(tx,row.order_id,paymentId);
     if(!bal)throw missing();
     const remainingConfirmCents=toCents(bal.total_due)-toCents(bal.confirmed_paid);
     if(remainingConfirmCents<=0n||toCents(clean.confirmedAmount)>remainingConfirmCents){
      throw new ApiError(422,'PAYMENT_EXCEEDS_BALANCE','So tien xac nhan thu vuot qua tong gia tri phai thu cua don hang.',{
       totalDue:bal.total_due,
       confirmedPaid:bal.confirmed_paid,
       remainingBalance:fromCents(remainingConfirmCents>0n?remainingConfirmCents:0n),
      });
     }
    }
    if(decision==='confirm'&&row.payment_type==='bank_disbursement'){
      if(typeof applyDisbursement!=='function'||await applyDisbursement(tx,actor,row)!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh quy trinh giai ngan.');
    }
    if(decision==='confirm'&&['deposit','full'].includes(row.payment_type)&&typeof beforePaymentConfirm==='function'){
      await beforePaymentConfirm(tx,{orderId:row.order_id,paymentType:row.payment_type,confirmedAmount:clean.confirmedAmount,actor});
    }
    let result;
    try{
     result=await store.decide(tx,actor,paymentId,decision==='confirm'?'confirmed':'rejected',clean);
    }catch(error){
     if(error?.code==='23505'&&error?.constraint==='payment_requests_one_confirmed_deposit_per_order'){
      throw new ApiError(409,'DEPOSIT_ALREADY_CONFIRMED','Don da co khoan coc duoc xac nhan.');
     }
     throw error;
    }
    await recordAudit(tx,{actorId:actor,action:`payment.${decision}`,entityId:paymentId});await recordEvent(tx,{actorId:actor,event:`payment.${decision}`,paymentId,orderId:row.order_id});
    if(decision==='confirm'&&['deposit','full'].includes(row.payment_type)&&typeof onPaymentConfirmed==='function'){
     await onPaymentConfirmed(tx,{orderId:row.order_id,paymentType:row.payment_type,actor});
    }
    return result;
   });
   await orderCheck(null,actor,'read',stored.request.order_id);
   return {data:{request:dto(stored.request,await evidence(actor,stored.request)),confirmation:confirmation(stored.confirmation)},etag:tag(stored.request)};
  },
  async listAdjustments(actor,q={}){
   const s=await scope(actor,'read');
   const p=pagination(q,['paymentRequestId','orderId','status']);
   if(q.paymentRequestId!==undefined)id(q.paymentRequestId,'paymentRequestId');
   if(q.orderId!==undefined)id(q.orderId,'orderId');
   if(q.status!==undefined)text(q.status,'status',40);
   const out=await store.listAdjustments(actor,s,{...p,paymentRequestId:q.paymentRequestId,orderId:q.orderId,status:q.status});
   return {data:out.rows.map(adjustmentDto),meta:{page:p.page,pageSize:p.pageSize,total:out.total,totalPages:Math.ceil(out.total/p.pageSize)}};
  },
  async createAdjustment(actor,paymentRequestId,body,idemKey){
   await scope(actor,'adjust.create');
   id(paymentRequestId);
   if(!adjustments)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy trinh hoan tien chua duoc bat.');
   return adjustments.create({actor,paymentRequestId,body,idemKey});
  },
  async decideAdjustment(actor,adjustmentId,decision,body,header,idemKey){
   await scope(actor,'adjust.decide');
   id(adjustmentId);
   if(!['approve','reject'].includes(decision))throw invalid('decision','Quyet dinh khong hop le.');
   if(!adjustments)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy trinh hoan tien chua duoc bat.');
   return adjustments.decide({actor,adjustmentId,decision,body,header,idemKey});
  },
  async settleAdjustment(actor,adjustmentId,body,header,idemKey){
   await scope(actor,'adjust.settle');
   id(adjustmentId);
   if(!adjustments)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy trinh hoan tien chua duoc bat.');
   return adjustments.settle({actor,adjustmentId,body,header,idemKey});
  },
 };
}
module.exports={createPaymentService,amount};
