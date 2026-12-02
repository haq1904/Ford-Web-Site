const test = require('node:test');
const assert = require('node:assert/strict');
const { checkHandoverConditions } = require('../src/modules/handovers/readiness');

function setup(result) {
  const calls=[];
  return { calls, client:{ async query(sql,params) {
    calls.push({sql,params});
    return sql.includes('WITH payment AS') ? {rows:[result]} : {rows:[]};
  } } };
}
const order={id:'order'};
const handover={id:'handover',vehicle_id:'vehicle',sale_id:'sale',inspection_confirmed_by:'sale',inspection_confirmed_at:'2026-01-01',inspection_photo_file_id:'photo'};
const passing={approved:true,payment:true,documents:true,vehicle:true,signed_document:true};

test('handover readiness locks evidence and requires approved order and inspection', async () => {
  const f=setup(passing);
  const out=await checkHandoverConditions(f.client,{order,handover,checklist:[],signedDocumentId:'signed',lock:true});
  assert.ok(Object.values(out.conditions).every(x=>x.configured && x.passed));
  assert.ok(f.calls.length>1);
  assert.match(f.calls[0].sql,/payment_requests.*FOR UPDATE/);
  const query=f.calls.at(-1);
  assert.deepEqual(query.params,['order','signed','vehicle']);
  assert.match(query.sql,/bank_disbursement/);
  assert.match(query.sql,/refund_requests/);
  assert.match(query.sql,/confirmed_amount/);
  assert.match(query.sql,/license_plate/);
  assert.match(query.sql,/document_type='handover'/);
});

test('readiness denies wrong inspector, incomplete items, unsigned document and unpaid amount', async () => {
  const f=setup({...passing,payment:false,signed_document:false});
  const out=await checkHandoverConditions(f.client,{order,handover:{...handover,inspection_confirmed_by:'other'},checklist:[{result:'fail'}],signedDocumentId:'signed',lock:false});
  assert.equal(out.conditions.payment.passed,false);
  assert.equal(out.conditions.signedDocument.passed,false);
  assert.equal(out.conditions.checklist.passed,false);
  assert.equal(f.calls.length,1);
});

test('readiness denies missing or incomplete approval steps', async () => {
  const f=setup({...passing,approved:false});
  const out=await checkHandoverConditions(f.client,{order,handover,checklist:[],signedDocumentId:'signed',lock:false});
  assert.equal(out.conditions.checklist.passed,false);
});

test('readiness matches any signed handover document when lock is false and signedDocumentId is null, and requires exact document id when lock is true', async () => {
  const unlocked=setup(passing);
  const outUnlocked=await checkHandoverConditions(unlocked.client,{order,handover,checklist:[],signedDocumentId:null,lock:false});
  assert.equal(outUnlocked.conditions.signedDocument.passed,true);
  assert.equal(unlocked.calls.length,1);
  assert.deepEqual(unlocked.calls[0].params,['order',null,'vehicle']);
  assert.ok(unlocked.calls[0].sql.includes('($2::uuid IS NULL OR d.id=$2)'));

  const locked=setup(passing);
  await checkHandoverConditions(locked.client,{order,handover,checklist:[],signedDocumentId:'signed',lock:true});
  const lockQuery=locked.calls.at(-1);
  assert.ok(!lockQuery.sql.includes('$2::uuid IS NULL'));
  assert.match(lockQuery.sql,/WHERE d\.id=\$2 AND d\.order_id=\$1/);
});
