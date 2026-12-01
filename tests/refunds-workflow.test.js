const test=require('node:test');
const assert=require('node:assert/strict');
const {createRefundService,snapshot}=require('../src/modules/refunds/service');
const ids={order:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',sale:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',manager:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',accountant:'dddddddd-dddd-4ddd-8ddd-dddddddddddd',refund:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',payment:'11111111-1111-4111-8111-111111111111',file:'22222222-2222-4222-8222-222222222222',key:'33333333-3333-4333-8333-333333333333'};
const payment={id:ids.payment,status:'confirmed',amount:'500.00',confirmations:1,confirmed_amount:'500.00',refunded:'0.00',has_adjustments:false};
function fixture() {
  let refund=null, payments=[{...payment}], items=[], calls=[];
  const order={id:ids.order,sale_id:ids.sale,status:'cancelled'};
  const store={order:async()=>order,get:async()=>refund, payments:async()=>payments,items:async()=>items,
    create:async(_tx,orderId,actor,reason,amount,details)=>{items=details.map(x=>({payment_request_id:x.paymentRequestId,amount:x.amount})); refund={id:ids.refund,order_id:orderId,requested_by:actor,reason,amount,status:'pending'};return refund;},
    decide:async(_tx,_id,actor,status,reason)=>{refund={...refund,status,decided_by:actor,decision_reason:reason};return refund;},
    complete:async(_tx,_id,actor,file)=>{refund={...refund,status:'completed',completed_by:actor,evidence_file_id:file};return refund;}};
  const service=createRefundService({store,authorize:async(actor,action)=>action==='read'||(action==='create'&&actor===ids.sale)||(action==='decide'&&actor===ids.manager)||(action==='complete'&&actor===ids.accountant),verifyEvidence:async(_tx,_actor,file)=>file===ids.file,assertEligible:async()=>{},executeIdempotent:async({run})=>run({}),recordEvents:async(_tx,e)=>calls.push(e.type)});
  return {service,calls,setPayments:v=>{payments=v;}};
}
test('refund snapshots all confirmed funds and requires manager then accountant evidence',async()=>{
 const f=fixture(),s=f.service;
 const created=await s.create(ids.sale,ids.order,{reason:'Khach huy'},ids.key);
 assert.equal(created.data.amount,'500.00'); assert.equal(created.data.status,'pending');
 await assert.rejects(s.decide(ids.sale,ids.refund,'approve',{},created.etag,ids.key),{status:404});
 const approved=await s.decide(ids.manager,ids.refund,'approve',{},created.etag,ids.key);
 await assert.rejects(s.complete(ids.accountant,ids.refund,{},approved.etag,ids.key),{status:422});
 const done=await s.complete(ids.accountant,ids.refund,{evidenceFileId:ids.file},approved.etag,ids.key);
 assert.equal(done.data.status,'completed'); assert.deepEqual(f.calls,['refund.requested','refund.approved','refund.completed']);
});
test('changed or unverified receipts and old adjustments block settlement',async()=>{
 const f=fixture(),s=f.service;
 const a=await s.create(ids.sale,ids.order,{reason:'Khach huy'},ids.key);
 const b=await s.decide(ids.manager,ids.refund,'approve',{},a.etag,ids.key);
 f.setPayments([{...payment,amount:'700.00',confirmed_amount:'700.00'}]);
 await assert.rejects(s.complete(ids.accountant,ids.refund,{evidenceFileId:ids.file},b.etag,ids.key),{status:409,code:'REFUND_RECONCILIATION_REQUIRED'});
 for(const row of [{...payment,status:'pending'},{...payment,has_adjustments:true},{...payment,confirmations:2}]) assert.throws(()=>snapshot([row]),{status:422,code:'PAYMENT_RECONCILIATION_REQUIRED'});
});
test('rejected or already refunded payments are not double counted',()=>{
 const result=snapshot([{...payment,refunded:'200.00'},{...payment,id:'rejected',status:'rejected',confirmations:0,confirmed_amount:null,refunded:'0'}]);
 assert.equal(result.total,'300.00');assert.deepEqual(result.items,[{paymentRequestId:ids.payment,amount:'300.00'}]);
});
