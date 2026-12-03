'use strict';

// Production-only, opt-in. Each mutable case uses a dedicated tagged fixture.
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {Session,validateBase} = require('./client');

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const live=process.env.PMF_RUN_API==='1';
const writes=process.env.PMF_ALLOW_WRITES==='1';
function tag(){const s=process.env.PMF_RUN_ID;if(!/^TEST-[A-Za-z0-9_-]{4,40}$/.test(s||''))throw new Error('RUN_ID must be TEST- followed by 4–40 valid characters');return s;}
function validId(v,name){if(!UUID.test(v||''))throw new Error(`${name} must be a UUID`);return v;}
async function sale(t){
 const session=new Session(validateBase(process.env.PMF_BASE_URL));
 await session.login(process.env.PMF_SALE_USERNAME,process.env.PMF_SALE_PASSWORD);
 t.after(()=>session.logout());
 assert.ok(session.roles.some(r=>String(r).toLowerCase()==='sale'),'SALE must have sale role');return session;
}
async function taggedOrder(session,id){
 const response=await session.call('GET',`/api/v1/orders/${validId(id,'orderId')}`);
 assert.equal(response.status,200,'sale must read its dedicated test order');
 assert.equal(response.data.saleId,session.userId,'fixture must belong to the authenticated Sale');
 assert.ok(typeof response.data.note==='string'&&response.data.note.includes(tag()),'order note must contain exact RUN_ID');
 return response;
}

test('A05/E08: submitted order can be edited before approval; stale ETag cannot overwrite', {skip:!live||!writes}, async t=>{
 const orderId=process.env.PMF_API_EDIT_SUBMITTED_ORDER_ID;
 if(!orderId)return t.skip('BLOCKED: PMF_API_EDIT_SUBMITTED_ORDER_ID must identify a separate submitted TEST order');
 const s=await sale(t), before=await taggedOrder(s,orderId);
 const summary=await s.call('GET',`/api/v1/orders/${orderId}/summary`);
 assert.equal(summary.status,200);
 assert.ok(Array.isArray(summary.data.approvalSteps)&&summary.data.approvalSteps.length===3&&summary.data.approvalSteps.every(step=>step.status==='pending'),'fixture needs three pending approvals and no accepted step');
 assert.ok(before.etag,'order must have an ETag');
 const note=`${tag()} A05 edited before first approval`;
 const changed=await s.call('PATCH',`/api/v1/orders/${orderId}`,{body:{note},ifMatch:before.etag});
 assert.equal(changed.status,200,'sale can edit a submitted order before any approval');
 assert.ok(changed.etag&&changed.etag!==before.etag,'edit must change ETag');
 const stale=await s.call('PATCH',`/api/v1/orders/${orderId}`,{body:{note:`${tag()} stale overwrite`},ifMatch:before.etag});
 assert.equal(stale.status,412,'stale ETag must not overwrite the newer version');
 const after=await taggedOrder(s,orderId);assert.equal(after.data.note,note,'readback must retain the successful edit');
});

const gateCases=[
 ['unpaid','HANDOVER_PAYMENT_UNMET'],['surcharge','HANDOVER_PAYMENT_UNMET'],
 ['inspection','HANDOVER_CHECKLIST_UNMET'],['plate','HANDOVER_DOCUMENTS_UNMET'],
 ['registrationFile','HANDOVER_DOCUMENTS_UNMET'],['signedDocument','HANDOVER_SIGNED_DOCUMENT_UNMET'],
];
for(const [name,blocker] of gateCases){
 test(`D05: missing ${name} blocks handover on API`,{skip:!live||!writes},async t=>{
  const path=process.env.PMF_API_HANDOVER_GATES_PATH;
  if(!path)return t.skip('BLOCKED: PMF_API_HANDOVER_GATES_PATH must identify the test fixture JSON');
  const matrix=JSON.parse(readFileSync(path,'utf8'));
  assert.equal(matrix.runId,tag(),'fixture runId must equal PMF_RUN_ID');
  const entry=matrix[name];if(!entry)return t.skip(`BLOCKED: handover gate fixture ${name} is missing`);
  const orderId=validId(entry.orderId,`${name}.orderId`), handoverId=validId(entry.handoverId,`${name}.handoverId`);
  const otherIds=gateCases.filter(([other])=>other!==name).map(([other])=>matrix[other]?.orderId).filter(Boolean);
  assert.ok(!otherIds.includes(orderId),`${name} must use an order isolated from other gate cases`);
  const s=await sale(t);const order=await taggedOrder(s,orderId);
  const h=await s.call('GET',`/api/v1/handovers/${handoverId}`);
  assert.equal(h.status,200);assert.equal(h.data.orderId,orderId);assert.equal(h.data.saleId,s.userId);
  assert.ok(h.etag,'handover must have an ETag');assert.ok(!['delivered','completed'].includes(h.data.status),'handover must not already be completed');
  const ready=await s.call('GET',`/api/v1/handovers/${handoverId}/readiness`);
  assert.equal(ready.status,200);assert.equal(ready.data.ready,false,'fixture must already be blocked');
  assert.ok(ready.data.blockers?.some(b=>b.code===blocker),`readiness must expose ${blocker}`);
  const signedDocumentId=name==='signedDocument'?randomUUID():validId(entry.signedDocumentId,`${name}.signedDocumentId`);
  if(name!=='signedDocument'){
    const doc=await s.call('GET',`/api/v1/documents/${signedDocumentId}`);
    assert.equal(doc.status,200);assert.equal(doc.data.orderId,orderId);assert.equal(doc.data.documentType,'handover');
    const versions=await s.call('GET',`/api/v1/documents/${signedDocumentId}/versions`);
    assert.equal(versions.status,200);assert.ok(versions.data?.some(v=>v.isSigned===true),'fixture needs its own signed test handover document');
  }
  const result=await s.call('POST',`/api/v1/handovers/${handoverId}/complete`,{body:{handoverAt:new Date().toISOString(),signedDocumentId},ifMatch:h.etag});
  assert.equal(result.status,422,`missing ${name} must block completion`);
  const after=await taggedOrder(s,orderId);assert.equal(after.data.status,order.data.status,'blocked attempt must not complete the order');
 });
}
