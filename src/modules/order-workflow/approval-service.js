'use strict';
const {ApiError,invalid}=require('../../shared/errors');
const {lockQueue}=require('../vehicle-proposals/queue-lock');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function id(v,name='id'){if(!uuid(v))throw invalid(name,'UUID khong hop le.');}
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay don hang.');
const conflict=()=>new ApiError(409,'INVALID_TRANSITION','Trang thai duyet khong hop le.');
const unconfigured=()=>new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Dieu kien duyet chua duoc cau hinh.');
function emptyBody(body){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length)throw invalid(null,'Can doi tuong rong.');}
function decisionBody(body,decision){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>k!=='reason'))throw invalid(null,'Du lieu khong hop le.');
 if(decision==='reject'&&(typeof body.reason!=='string'||!body.reason.trim()))throw invalid('reason','Can ly do tu choi.');
 if(body.reason!==undefined&&(typeof body.reason!=='string'||body.reason.includes('\0')||Buffer.byteLength(body.reason)>10000||!body.reason.trim()))throw invalid('reason','Ly do khong hop le.');
 return body.reason??null;
}
function stepsValid(steps){return steps.length===3&&steps.every((s,i)=>s.step_no===i+1&&['pending','approved','rejected'].includes(s.status));}
function dto(order,steps){return {orderId:order.id,submittedAt:order.submitted_at instanceof Date?order.submitted_at.toISOString():order.submitted_at,status:order.status,steps:steps.map(s=>({stepNo:s.step_no,status:s.status,decidedBy:s.decided_by,decidedAt:s.decided_at instanceof Date?s.decided_at.toISOString():s.decided_at,reason:s.reason}))};}
function queueDto(r,fallbackStep){return {orderId:r.id,orderCode:r.order_code,customerName:r.customer_name??null,variantName:r.variant_name??null,colorName:r.color_name??null,saleName:r.sale_name??null,purchaseType:r.purchase_type,status:r.status,submittedAt:r.submitted_at instanceof Date?r.submitted_at.toISOString():r.submitted_at,version:r.version!==undefined&&r.version!==null?String(r.version):null,stepNo:Number(r.step_no??fallbackStep)};}
function parsePageValue(value,fallback,max,field){
 if(value===undefined)return fallback;
 const str=typeof value==='number'&&Number.isInteger(value)?String(value):value;
 if(typeof str!=='string'||!/^[1-9]\d*$/.test(str)||Number(str)>max||!Number.isSafeInteger(Number(str)))throw invalid(field,'Phan trang khong hop le.');
 return Number(str);
}

/** authorizeAction(actor,action,step) is checked before writes and replay;
 * authorizeOrder(client,actor,action,order) checks record scope (including replay).
 * beforeSubmit/beforeApprove/beforeReject MUST validate and perform required
 * cross-module actions transactionally, returning true or failing closed.
 * Hooks and events receive the same client as the idempotency transaction.
 */
function createOrderApprovalWorkflow({store,authorizeAction,authorizeOrder,authorizeRead,authorizeQueue,assertOrderVersion,executeIdempotent,beforeSubmit,beforeApprove,beforeReject,onAfterSubmit,onAfterDecision,recordEvent}){
 if(!store||[authorizeAction,authorizeOrder,assertOrderVersion,executeIdempotent,beforeSubmit,beforeApprove,beforeReject,recordEvent].some(f=>typeof f!=='function'))throw new TypeError('Order approval dependencies required');
 async function action(actor,name,step){id(actor,'actor');if(await authorizeAction(actor,name,step)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');}
 async function access(client,actor,name,order){if(!order||await authorizeOrder(client,actor,name,order)!==true)throw missing();}
 async function replay(actor,name,step,orderId){await action(actor,name,step);const order=await store.getOrder(orderId);await access(null,actor,name,order);}
 function ensureOpen(order){if(order.deleted_at||order.locked_at||order.completed_at||order.cancelled_at||['cancelled','closed','completed','delivered'].includes(order.status))throw conflict();}
 async function lockOrderInQueue(client,orderId){const snapshot=await store.order(client,orderId,false);if(!snapshot)throw missing();await lockQueue(client,snapshot.variant_id,snapshot.color_id);const order=await store.order(client,orderId,true);if(!order||order.variant_id!==snapshot.variant_id||order.color_id!==snapshot.color_id)throw conflict();return order;}
 return {
  async getSteps(actor,orderId){
   id(actor,'actor');id(orderId,'orderId');
   let order;
   if(typeof authorizeRead==='function'){
    order=await store.getOrder(orderId);
    if(await authorizeRead(actor,order)!==true){
     if(!order)throw missing();
     throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    }
    if(!order)throw missing();
   }else{
    const [isSale,isAccountant,isAdmin,isManager]=await Promise.all([
     authorizeAction(actor,'submit',null),
     authorizeAction(actor,'approve',1),
     authorizeAction(actor,'approve',2),
     authorizeAction(actor,'approve',3),
    ]).then(results=>results.map(v=>v===true));
    if(!isSale&&!isAccountant&&!isAdmin&&!isManager)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    order=await store.getOrder(orderId);
    if(!order)throw missing();
    if(!isAccountant&&!isAdmin&&!isManager){
     if(await authorizeOrder(null,actor,'submit',order)!==true)throw missing();
    }else if(await authorizeOrder(null,actor,'read',order)!==true){
     throw missing();
    }
   }
   const steps=await store.steps(null,orderId);
   return {data:dto(order,steps)};
  },
  async listQueue(actor,query={}){
   id(actor,'actor');
   if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['step','page','pageSize','q'].includes(k)))throw invalid(null,'Bo loc khong hop le.');
   const page=parsePageValue(query.page,1,1000000,'page');
   const pageSize=parsePageValue(query.pageSize,20,100,'pageSize');
   let cleanQ=null;
   if(query.q!==undefined){
    if(typeof query.q!=='string'||query.q.includes('\0'))throw invalid('q','Tu khoa khong hop le.');
    cleanQ=query.q.trim();
    if(!cleanQ||[...cleanQ].length>200)throw invalid('q','Tu khoa khong hop le.');
   }
   let requestedStep=null;
   if(query.step!==undefined){
    const rawStep=typeof query.step==='number'&&Number.isInteger(query.step)?String(query.step):query.step;
    if(typeof rawStep!=='string'||!/^[123]$/.test(rawStep))throw invalid('step','Buoc duyet khong hop le.');
    requestedStep=Number(rawStep);
   }
   let stepNo=requestedStep;
   if(typeof authorizeQueue==='function'){
    if(stepNo!==null){
     if(await authorizeQueue(actor,stepNo)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    }else{
     const [s1,s2,s3]=await Promise.all([authorizeQueue(actor,1),authorizeQueue(actor,2),authorizeQueue(actor,3)]).then(r=>r.map(v=>v===true));
     if(s1&&s2&&s3)stepNo=3;
     else if(s1)stepNo=1;
     else if(s2)stepNo=2;
     else if(s3)stepNo=3;
     else throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    }
   }else{
    const [can1,can2,can3]=await Promise.all([
     authorizeAction(actor,'approve',1),
     authorizeAction(actor,'approve',2),
     authorizeAction(actor,'approve',3),
    ]).then(r=>r.map(v=>v===true));
    if(stepNo!==null){
     const ok=stepNo===1?(can1||can3):stepNo===2?(can2||can3):can3;
     if(!ok)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    }else{
     if(can1)stepNo=1;
     else if(can2)stepNo=2;
     else if(can3)stepNo=3;
     else throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
    }
   }
   const result=cleanQ!==null
    ?await store.queue(stepNo,pageSize,(page-1)*pageSize,cleanQ)
    :await store.queue(stepNo,pageSize,(page-1)*pageSize);
   return {data:result.rows.map(r=>queueDto(r,stepNo)),meta:{page,pageSize,total:result.total,totalPages:Math.ceil(result.total/pageSize)}};
  },
  async submit(actor,key,orderId,header,body){
   await action(actor,'submit',null);id(key,'Idempotency-Key');id(orderId,'orderId');emptyBody(body);
   const result=await executeIdempotent({actor,key,operation:`orders.${orderId}.submit`,payload:{body,ifMatch:header??null},run:async client=>{
    const order=await lockOrderInQueue(client,orderId);await access(client,actor,'submit',order);await assertOrderVersion(client,{actor,order,header});ensureOpen(order);
    if(order.sale_id!==actor||order.submitted_at||(await store.steps(client,orderId)).length)throw conflict();
    if(await beforeSubmit(client,{actor,order})!==true)throw unconfigured();
    const steps=await store.createSteps(client,orderId), updated=await store.submitOrder(client,orderId);if(!updated||!stepsValid(steps))throw conflict();
    if(typeof onAfterSubmit==='function') await onAfterSubmit(client,{actor,order:updated});
    await recordEvent(client,{type:'order.submitted',actor,entityType:'sales_order',entityId:orderId,orderId,order:updated});
    return {data:dto(updated,steps),etag:`"${updated.id}:${updated.version}:price"`};
   }});
   await replay(actor,'submit',null,orderId);return result;
  },
  async decide(actor,key,orderId,stepNo,decision,header,body){
   if(![1,2,3].includes(stepNo)||!['approve','reject'].includes(decision))throw invalid('step','Buoc duyet khong hop le.');
   await action(actor,decision,stepNo);id(key,'Idempotency-Key');id(orderId,'orderId');const reason=decisionBody(body,decision);
   const result=await executeIdempotent({actor,key,operation:`orders.${orderId}.approval.${stepNo}.${decision}`,payload:{body,ifMatch:header??null},run:async client=>{
    const order=await lockOrderInQueue(client,orderId);await access(client,actor,decision,order);await assertOrderVersion(client,{actor,order,header});ensureOpen(order);
    if(!order.submitted_at)throw conflict();const steps=await store.steps(client,orderId);
    if(!stepsValid(steps)||steps[stepNo-1].status!=='pending'||steps.some((s,i)=>i<stepNo-1&&s.status!=='approved')||steps.some((s,i)=>i>=stepNo&&s.status!=='pending'))throw conflict();
    const context={actor,order,stepNo,reason};const ok=decision==='approve'?await beforeApprove(client,context):await beforeReject(client,context);if(ok!==true)throw unconfigured();
    const step=await store.decideStep(client,orderId,stepNo,actor,decision==='approve'?'approved':'rejected',reason);if(!step)throw conflict();
    const updated=decision==='reject'?await store.cancelOrder(client,orderId,reason):await store.touchOrder(client,orderId);if(!updated)throw conflict();
    if(typeof onAfterDecision==='function') await onAfterDecision(client,{actor,order:updated,stepNo,decision,reason});
    const after=await store.steps(client,orderId);
    await recordEvent(client,{type:`order.approval.${decision}`,actor,entityType:'sales_order',entityId:orderId,orderId,order:updated,stepNo,reason});
    return {data:dto(updated,after),etag:`"${updated.id}:${updated.version}:price"`};
   }});
   await replay(actor,decision,stepNo,orderId);return result;
  },
 };
}
module.exports={createOrderApprovalWorkflow};
