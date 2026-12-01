const {ApiError,invalid}=require('../../shared/errors');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau phe duyet.');
function id(v,k='id'){if(typeof v!=='string'||!UUID.test(v))throw invalid(k,'UUID khong hop le.');return v;}
function text(v,k,max){if(typeof v!=='string'||!v.trim()||v.length>max)throw invalid(k,'Gia tri khong hop le.');return v;}
function object(v,keys){if(!v||typeof v!=='object'||Array.isArray(v))throw invalid(null,'Can doi tuong JSON.');for(const k of Object.keys(v))if(!keys.includes(k))throw invalid(k,'Truong khong duoc ho tro.');}
function page(q){object(q,['page','pageSize','status','requestType','orderId','dealId']);const num=(k,d,max)=>{const v=q[k];if(v===undefined)return d;if(typeof v!=='string'||!/^[1-9]\d*$/.test(v)||!Number.isSafeInteger(+v)||+v>max)throw invalid(k,'Phan trang khong hop le.');return +v;};const page=num('page',1,1000000),pageSize=num('pageSize',20,100);return {page,pageSize,offset:(page-1)*pageSize};}
function dto(r){return {id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,requestType:r.request_type,orderId:r.order_id,dealId:r.deal_id,requestedBy:r.requested_by,status:r.status,reason:r.reason,decisionBy:r.decision_by,decisionReason:r.decision_reason,decidedAt:r.decided_at};}
function tag(row){return `"${row.id}:${row.version}"`;}
function version(header,row){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');if(header!==tag(row))throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');}
/** Atomic idempotency, record authorization, audit and event services are supplied by the integrator. */
function createApprovalService({store,authorize,authorizeReferences,approveType,approveDecision,states,idempotency,recordAudit,recordEvent}){
 if(!store||[authorize,authorizeReferences,recordAudit,recordEvent].some(f=>typeof f!=='function')||typeof idempotency?.run!=='function')throw new Error('Approvals require authorization, audit, event and atomic idempotency');
 async function scope(actor,action){id(actor,'actor');const value=await authorize(actor,action);if(!['own','all'].includes(value))throw new ApiError(403,'FORBIDDEN','Khong du quyen.');return value;}
 async function references(tx,actor,action,row){if(await authorizeReferences(tx,actor,action,row)!==true)throw missing();}
 async function checkRead(actor,row){const sc=await scope(actor,'read');const current=await store.get(actor,sc,row.id);if(!current)throw missing();await references(null,actor,'read',current);}
 function state(){if(!states||['pending','approved','rejected'].some(k=>typeof states[k]!=='string'||!states[k].trim()||states[k].length>40)||new Set([states.pending,states.approved,states.rejected]).size!==3)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh trang thai phe duyet.');return states;}
 async function events(tx,actor,action,row,reason){await recordAudit(tx,{actorId:actor,action,entityId:row.id,reason:reason??null});await recordEvent(tx,{actorId:actor,event:action,approvalId:row.id});}
 return {
  async list(actor,q){const sc=await scope(actor,'read');const p=page(q);if(q.status!==undefined)text(q.status,'status',40);if(q.requestType!==undefined)text(q.requestType,'requestType',50);for(const k of ['orderId','dealId'])if(q[k]!==undefined)id(q[k],k);const result=await store.list(actor,sc,{...p,status:q.status,requestType:q.requestType,orderId:q.orderId,dealId:q.dealId});return {data:result.rows.map(dto),meta:{page:p.page,pageSize:p.pageSize,total:result.total,totalPages:Math.ceil(result.total/p.pageSize)}};},
  async get(actor,approvalId){const sc=await scope(actor,'read');id(approvalId);const row=await store.get(actor,sc,approvalId);if(!row)throw missing();await references(null,actor,'read',row);return {data:dto(row),etag:tag(row)};},
  async create(actor,body,key){
   await scope(actor,'create');id(key,'Idempotency-Key');object(body,['requestType','orderId','dealId','reason']);const data={requestType:text(body.requestType,'requestType',50),reason:text(body.reason,'reason',10000)};
   if(['order_deletion','ford_procurement'].includes(data.requestType))throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Su dung quy trinh phe duyet rieng.');
   for(const k of ['orderId','dealId'])if(body[k]!==undefined)data[k]=body[k]===null?null:id(body[k],k);
   if(!data.orderId&&!data.dealId)throw invalid(null,'Can don hang hoac giao dich lien quan.');
   const st=state();if(typeof approveType!=='function')throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh loai phe duyet.');
   const row=await idempotency.run({actorId:actor,key,operation:'approval.create',body},async tx=>{await references(tx,actor,'create',data);if(await approveType(tx,actor,data)!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh loai phe duyet.');const result=await store.create(tx,actor,data,st.pending);await events(tx,actor,'approval.requested',result,data.reason);return result;});
   await checkRead(actor,row);return {data:dto(row),etag:tag(row)};
  },
  async decide(actor,approvalId,action,body,key,ifMatch){
   const sc=await scope(actor,action);id(approvalId);id(key,'Idempotency-Key');if(!['approve','reject'].includes(action))throw invalid('action','Khong hop le.');object(body,['reason']);const reason=text(body.reason,'reason',10000);if(!ifMatch)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');const st=state();
   const row=await idempotency.run({actorId:actor,key,operation:`approval.${action}`,resourceId:approvalId,body,ifMatch},async tx=>{
    const old=await store.get(actor,sc,approvalId,tx,true);if(!old)throw missing();await references(tx,actor,action,old);version(ifMatch,old);
    if(['order_deletion','ford_procurement'].includes(old.request_type))throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Su dung quy trinh phe duyet rieng.');
    if(old.status!==st.pending)throw new ApiError(409,'INVALID_TRANSITION','Yeu cau da duoc xu ly.');
    if(typeof approveDecision!=='function'||await approveDecision(tx,actor,old,action)!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh quyen phe duyet ngoai le.');
    const result=await store.decide(tx,actor,approvalId,action==='approve'?st.approved:st.rejected,reason);await events(tx,actor,`approval.${action}`,result,reason);return result;
   });
   await checkRead(actor,row);return {data:dto(row),etag:tag(row)};
  },
 };
}
module.exports={createApprovalService};
