'use strict';
const {ApiError,invalid}=require('../../shared/errors');
const {buildEtag,assertRowEtag}=require('../ford-orders/validation');
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
function id(v,k='id'){if(!uuid(v))throw invalid(k,'UUID khong hop le.');}
function body(v,keys){if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw invalid(null,'Du lieu khong hop le.');}
function reason(v){if(typeof v!=='string'||!v.trim()||v.includes('\0')||Buffer.byteLength(v)>10000)throw invalid('reason','Can ly do hop le.');return v;}
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay phieu dat xe.');
const conflict=()=>new ApiError(409,'INVALID_TRANSITION','Trang thai phieu dat xe da thay doi.');
const visibility={canViewBankDetails:true,canViewWsPrice:true};
const tag=row=>buildEtag(row,visibility);
const dto=row=>({id:row.id,requestNumber:row.request_number,status:row.status,createdBy:row.created_by,approvalRequestId:row.approval_request_id});
/** authorize(actor,action,row) checks active role and record scope for each action and replay.
 * Idempotency, events and all state transitions share the supplied transaction. */
function createFordProcurementService({store,authorize,executeIdempotent,recordEvents,onRequestApproved}){
 if(!store||[authorize,executeIdempotent,recordEvents].some(f=>typeof f!=='function'))throw new TypeError('Procurement dependencies required');
 async function access(actor,action,row){if(!row)throw missing();if(await authorize(actor,action,row)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');}
 async function checkCurrent(actor,action,idValue){const row=await store.get(null,idValue);await access(actor,action,row);return row;}
 return {
  async submit(actor,key,requestId,header,input){id(actor,'actor');id(key,'Idempotency-Key');id(requestId);body(input,[]);await checkCurrent(actor,'submit',requestId);
   const out=await executeIdempotent({actor,key,operation:`ford-procurement.${requestId}.submit`,payload:{body:input,ifMatch:header??null},run:async tx=>{const row=await store.get(tx,requestId,true);await access(actor,'submit',row);assertRowEtag(header,row,visibility);if(!['draft','rejected','legacy_review'].includes(row.status))throw conflict();if(!await store.hasItems(tx,requestId))throw new ApiError(422,'BUSINESS_RULE_UNMET','Phieu dat xe phai co dong xe.');const approval=await store.newApproval(tx,actor);await store.addStep(tx,requestId,approval.id,'manager');const updated=await store.submit(tx,requestId,approval.id);if(!updated)throw conflict();await recordEvents(tx,{type:'ford_procurement.submitted',actor,entityType:'ford_order_request',entityId:requestId,approvalId:approval.id,requestId});return {data:dto(updated),etag:tag(updated)};}});await checkCurrent(actor,'read',requestId);return out;},
  async decide(actor,key,requestId,header,decision,input){id(actor,'actor');id(key,'Idempotency-Key');id(requestId);if(!['approve','reject'].includes(decision))throw invalid('decision','Quyet dinh khong hop le.');body(input,decision==='reject'?['reason']:[]);const why=decision==='reject'?reason(input.reason):null;await checkCurrent(actor,'decide',requestId);
   const out=await executeIdempotent({actor,key,operation:`ford-procurement.${requestId}.${decision}`,payload:{body:input,ifMatch:header??null},run:async tx=>{const row=await store.get(tx,requestId,true);await access(actor,'decide',row);assertRowEtag(header,row,visibility);if(!['submitted','submitted_accounting'].includes(row.status)||!row.approval_request_id)throw conflict();const stage=row.status==='submitted'?'manager':'accountant';await access(actor,`decide_${stage}`,row);const approval=await store.approval(tx,row.approval_request_id,true);if(!approval||approval.status!=='pending')throw conflict();const approvalStatus=decision==='approve'?'approved':'rejected';if(!await store.decideApproval(tx,approval.id,actor,approvalStatus,why))throw conflict();let status=decision==='reject'?'rejected':stage==='manager'?'submitted_accounting':'approved';let next=null;if(status==='submitted_accounting'){next=await store.newApproval(tx,approval.requested_by);await store.addStep(tx,row.id,next.id,'accountant')}const updated=await store.decideRequest(tx,row.id,approval.id,status,row.status,next?.id);if(!updated)throw conflict();const type=status==='submitted_accounting'?'ford_procurement.accounting_pending':`ford_procurement.${status}`;await recordEvents(tx,{type,actor,entityType:'ford_order_request',entityId:row.id,approvalId:approval.id,requestId:row.id,requestedBy:approval.requested_by,reason:why});if(status==='approved'&&typeof onRequestApproved==='function'){await onRequestApproved(tx,updated,actor);}return {data:dto(updated),etag:tag(updated)};}});await checkCurrent(actor,'read',requestId);return out;},
 };
}
module.exports={createFordProcurementService};
