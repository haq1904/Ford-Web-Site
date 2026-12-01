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

/** authorizeAction(actor,action,step) is checked before writes and replay;
 * authorizeOrder(client,actor,action,order) checks record scope (including replay).
 * beforeSubmit/beforeApprove/beforeReject MUST validate and perform required
 * cross-module actions transactionally, returning true or failing closed.
 * Hooks and events receive the same client as the idempotency transaction.
 */
function createOrderApprovalWorkflow({store,authorizeAction,authorizeOrder,assertOrderVersion,executeIdempotent,beforeSubmit,beforeApprove,beforeReject,recordEvent}){
 if(!store||[authorizeAction,authorizeOrder,assertOrderVersion,executeIdempotent,beforeSubmit,beforeApprove,beforeReject,recordEvent].some(f=>typeof f!=='function'))throw new TypeError('Order approval dependencies required');
 async function action(actor,name,step){id(actor,'actor');if(await authorizeAction(actor,name,step)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');}
 async function access(client,actor,name,order){if(!order||await authorizeOrder(client,actor,name,order)!==true)throw missing();}
 async function replay(actor,name,step,orderId){await action(actor,name,step);const order=await store.getOrder(orderId);await access(null,actor,name,order);}
 function ensureOpen(order){if(order.deleted_at||order.locked_at||order.completed_at||order.cancelled_at||['cancelled','closed','completed','delivered'].includes(order.status))throw conflict();}
 async function lockOrderInQueue(client,orderId){const snapshot=await store.order(client,orderId,false);if(!snapshot)throw missing();await lockQueue(client,snapshot.variant_id,snapshot.color_id);const order=await store.order(client,orderId,true);if(!order||order.variant_id!==snapshot.variant_id||order.color_id!==snapshot.color_id)throw conflict();return order;}
 return {
  async submit(actor,key,orderId,header,body){
   await action(actor,'submit',null);id(key,'Idempotency-Key');id(orderId,'orderId');emptyBody(body);
   const result=await executeIdempotent({actor,key,operation:`orders.${orderId}.submit`,payload:{body,ifMatch:header??null},run:async client=>{
    const order=await lockOrderInQueue(client,orderId);await access(client,actor,'submit',order);await assertOrderVersion(client,{actor,order,header});ensureOpen(order);
    if(order.sale_id!==actor||order.submitted_at||(await store.steps(client,orderId)).length)throw conflict();
    if(await beforeSubmit(client,{actor,order})!==true)throw unconfigured();
    const steps=await store.createSteps(client,orderId), updated=await store.submitOrder(client,orderId);if(!updated||!stepsValid(steps))throw conflict();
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
    const after=await store.steps(client,orderId);
    await recordEvent(client,{type:`order.approval.${decision}`,actor,entityType:'sales_order',entityId:orderId,orderId,order:updated,stepNo,reason});
    return {data:dto(updated,after),etag:`"${updated.id}:${updated.version}:price"`};
   }});
   await replay(actor,decision,stepNo,orderId);return result;
  },
 };
}
module.exports={createOrderApprovalWorkflow};
