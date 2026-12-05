'use strict';
const {ApiError,invalid}=require('../../shared/errors');
const {lockQueue}=require('../../shared/vehicle-queue-lock');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function id(v,field='id'){if(!uuid(v))throw invalid(field,'UUID khong hop le.');}
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay don hoac yeu cau.');
const conflict=()=>new ApiError(409,'INVALID_TRANSITION','Don hoac yeu cau da thay doi.');
function body(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw invalid(null,'Du lieu khong hop le.');}
function reason(v){if(typeof v!=='string'||!v.trim()||v.includes('\0')||Buffer.byteLength(v)>10000)throw invalid('reason','Can ly do hop le.');return v;}
const tag=r=>`"${r.id}:${r.version}"`;
function dto(r){return {id:r.id,orderId:r.order_id,requestedBy:r.requested_by,status:r.status,reason:r.reason,decidedBy:r.decision_by,decisionReason:r.decision_reason,decidedAt:r.decided_at,createdAt:r.created_at};}
function queueDto(r){return {...dto(r),orderCode:r.order_code??null,saleName:r.sale_name??null,version:r.version!==undefined&&r.version!==null?String(r.version):null};}
function parsePage(value,fallback,max,field){
 if(value===undefined)return fallback;
 const str=typeof value==='number'&&Number.isInteger(value)?String(value):value;
 if(typeof str!=='string'||!/^[1-9]\d*$/.test(str)||Number(str)>max||!Number.isSafeInteger(Number(str)))throw invalid(field,'Phan trang khong hop le.');
 return Number(str);
}
function checkOpen(o){if(!o||o.deleted_at||o.cancelled_at||o.completed_at||o.locked_at||['cancelled','closed','completed','delivered'].includes(o.status))throw conflict();}
/** All callbacks are mandatory. releaseClaims runs under order lock and must
 * release holds/proposals/allocations in the same transaction, or throw. */
function createOrderDeletionService({store,authorize,assertOrderVersion,releaseClaims,executeIdempotent,recordEvents,onOrderDeleted}) {
 if(!store||[authorize,assertOrderVersion,releaseClaims,executeIdempotent,recordEvents].some(f=>typeof f!=='function'))throw new TypeError('Deletion dependencies required');
 async function allowed(actor,action,order){if(!order||await authorize(actor,action,order)!==true)throw missing();}
 async function resolveQueueScope(actor){
  let verdict;
  try{
   verdict=await authorize(actor,'listQueue',null);
  }catch(err){
   if(!(err instanceof TypeError))throw err;
   const canOwn=(await authorize(actor,'read',{sale_id:actor}))===true;
   if(!canOwn)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
   const canAll=(await authorize(actor,'read',{sale_id:'00000000-0000-0000-0000-000000000000'}))===true;
   return canAll?'all':'own';
  }
  if(verdict==='all'||verdict==='own')return verdict;
  if(verdict!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
  const canAll=(await authorize(actor,'read',{sale_id:'00000000-0000-0000-0000-000000000000'}))===true;
  return canAll?'all':'own';
 }
 async function lockOrder(tx,orderId){const snapshot=await store.order(tx,orderId);if(!snapshot)throw missing();await lockQueue(tx,snapshot.variant_id,snapshot.color_id);const order=await store.order(tx,orderId,true);if(!order||order.variant_id!==snapshot.variant_id||order.color_id!==snapshot.color_id)throw conflict();return order;}
 async function loaded(actor,action,requestId){const row=await store.get(null,requestId);if(!row)throw missing();const order=await store.order(null,row.order_id);await allowed(actor,action,order);return {row,order};}
 return {
  async listQueue(actor,query={}){
   id(actor,'actor');
   body(query,['status','page','pageSize','q']);
   if(query.status!==undefined&&!['pending','approved','rejected'].includes(query.status))throw invalid('status','Trang thai yeu cau khong hop le.');
   let cleanQ=null;
   if(query.q!==undefined){
    if(typeof query.q!=='string'||query.q.includes('\0'))throw invalid('q','Tu khoa khong hop le.');
    cleanQ=query.q.trim();
    if(!cleanQ||[...cleanQ].length>200)throw invalid('q','Tu khoa khong hop le.');
   }
   const page=parsePage(query.page,1,1000000,'page');
   const pageSize=parsePage(query.pageSize,20,100,'pageSize');
   const scope=await resolveQueueScope(actor);
   const result=await store.listQueue({saleId:scope==='own'?actor:null,status:query.status??null,...(cleanQ!==null?{q:cleanQ}:{}),limit:pageSize,offset:(page-1)*pageSize});
   return {data:result.rows.map(queueDto),meta:{page,pageSize,total:result.total,totalPages:Math.ceil(result.total/pageSize)}};
  },
  async list(actor,orderId){id(actor,'actor');id(orderId,'orderId');await allowed(actor,'read',await store.order(null,orderId));return {data:(await store.list(null,orderId)).map(dto)};},
  async get(actor,requestId){id(actor,'actor');id(requestId);const {row}=await loaded(actor,'read',requestId);return {data:dto(row),etag:tag(row)};},
  async create(actor,key,orderId,header,input){id(actor,'actor');id(key,'Idempotency-Key');id(orderId,'orderId');body(input,['reason']);reason(input.reason);await allowed(actor,'create',await store.order(null,orderId));
   const result=await executeIdempotent({actor,key,operation:`orders.${orderId}.deletion.create`,payload:{body:input,ifMatch:header??null},run:async tx=>{const order=await lockOrder(tx,orderId);await allowed(actor,'create',order);await assertOrderVersion(tx,{actor,order,header});checkOpen(order);if(order.sale_id!==actor)throw missing();if(!await store.hasApprovedStep(tx,orderId))throw new ApiError(422,'BUSINESS_RULE_UNMET','Don chua co buoc duyet; quy trinh huy chua duoc cau hinh.');if(await store.hasPending(tx,orderId))throw new ApiError(409,'DELETION_REQUEST_OPEN','Don da co yeu cau xoa dang cho.');const row=await store.create(tx,orderId,actor,input.reason);await recordEvents(tx,{type:'order_deletion.requested',actor,entityType:'approval_request',entityId:row.id,orderId,reason:input.reason});return {data:dto(row),etag:tag(row)};}});await allowed(actor,'read',await store.order(null,orderId));return result;},
  async decide(actor,key,requestId,header,decision,input){id(actor,'actor');id(key,'Idempotency-Key');id(requestId);if(!['approve','reject'].includes(decision))throw invalid('decision','Quyet dinh khong hop le.');body(input,decision==='reject'?['reason']:[]);const why=decision==='reject'?reason(input.reason):null;const initial=await loaded(actor,'decide',requestId);
   const result=await executeIdempotent({actor,key,operation:`order-deletions.${requestId}.${decision}`,payload:{body:input,ifMatch:header??null},run:async tx=>{const order=await lockOrder(tx,initial.order.id);await allowed(actor,'decide',order);const row=await store.get(tx,requestId,true);if(!row||row.order_id!==order.id)throw missing();if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');if(header!==tag(row))throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');if(row.status!=='pending')throw conflict();checkOpen(order);if(decision==='approve'){if(await releaseClaims(tx,{actor,order,reason:row.reason})!==true)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh giai phong xe.');if(!await store.softDelete(tx,order.id,actor,row.reason))throw conflict();}const changed=await store.decide(tx,row.id,actor,decision==='approve'?'approved':'rejected',why);if(!changed)throw conflict();await recordEvents(tx,{type:`order_deletion.${decision==='approve'?'approved':'rejected'}`,actor,entityType:'approval_request',entityId:row.id,orderId:order.id,requestedBy:row.requested_by,reason:why});if(decision==='approve'&&typeof onOrderDeleted==='function'){await onOrderDeleted(tx,{actor,order});}return {data:dto(changed),etag:tag(changed)};}});await allowed(actor,'read',await store.order(null,initial.order.id));return result;},
 };
}
module.exports={createOrderDeletionService};
