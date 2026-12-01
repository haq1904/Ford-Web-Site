'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createOrderDeletionService}=require('../src/modules/order-deletions/service');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', manager='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', other='cccccccc-cccc-4ccc-8ccc-cccccccccccc', orderId='dddddddd-dddd-4ddd-8ddd-dddddddddddd', requestId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', key='ffffffff-ffff-4fff-8fff-ffffffffffff';
function setup({approved=true}={}){
 let order={id:orderId,sale_id:sale,status:'new',variant_id:orderId,color_id:orderId,version:'1'},row=null;const calls=[],events=[];
 const store={async order(){return {...order}},async get(){return row&&{...row}},async list(){return row?[{...row}]:[]},async hasApprovedStep(){return approved},async hasPending(){return row?.status==='pending'},async create(_tx,_id,actor,why){return row={id:requestId,order_id:orderId,requested_by:actor,status:'pending',reason:why,version:'1'}},async softDelete(){calls.push('delete');order={...order,status:'cancelled',deleted_at:'now'};return {...order}},async decide(_tx,_id,actor,status,why){calls.push('decide');return row={...row,status,decision_by:actor,decision_reason:why,version:'2'}}};
 const service=createOrderDeletionService({store,authorize:async(actor,action,o)=>action==='create'?actor===sale&&o.sale_id===actor:action==='decide'?actor===manager:(actor===manager||actor===sale&&o.sale_id===actor),assertOrderVersion:async(_tx,{header})=>{if(header!=='order-etag')throw new Error('bad ETag')},releaseClaims:async()=>{calls.push('release');return true},executeIdempotent:async({run})=>run({query:async()=>({rows:[]})}),recordEvents:async(_tx,e)=>events.push(e)});
 return {service,calls,events,getOrder:()=>order};
}
test('sale requests deletion only after an approval and only once',async()=>{
 const f=setup();await assert.rejects(f.service.create(other,key,orderId,'order-etag',{reason:'Doi xe'}),{status:404});
 const created=await f.service.create(sale,key,orderId,'order-etag',{reason:'Doi xe'});assert.equal(created.data.status,'pending');assert.equal(created.etag,`"${requestId}:1"`);
 await assert.rejects(f.service.create(sale,key,orderId,'order-etag',{reason:'Doi xe'}),{status:409,code:'DELETION_REQUEST_OPEN'});
 await assert.rejects(setup({approved:false}).service.create(sale,key,orderId,'order-etag',{reason:'Doi xe'}),{status:422});
});
test('manager approval calls release and soft-delete inside transaction; no payment or refund is written',async()=>{
 const f=setup();const created=await f.service.create(sale,key,orderId,'order-etag',{reason:'Doi xe'});
 await assert.rejects(f.service.decide(sale,key,requestId,created.etag,'approve',{}),{status:404});
 await assert.rejects(f.service.decide(manager,key,requestId,'"stale"','approve',{}),{status:412});
 const result=await f.service.decide(manager,key,requestId,created.etag,'approve',{});
 assert.equal(result.data.status,'approved');assert.equal(f.getOrder().status,'cancelled');assert.ok(f.getOrder().deleted_at);
 assert.deepEqual(f.calls,['release','delete','decide']);assert.equal(f.events.at(-1).type,'order_deletion.approved');
});
test('rejection needs a reason and does not release vehicle or delete order',async()=>{
 const f=setup();const created=await f.service.create(sale,key,orderId,'order-etag',{reason:'Doi xe'});
 await assert.rejects(f.service.decide(manager,key,requestId,created.etag,'reject',{}),{status:422});
 const out=await f.service.decide(manager,key,requestId,created.etag,'reject',{reason:'Chua du dieu kien'});
 assert.equal(out.data.status,'rejected');assert.equal(f.getOrder().status,'new');assert.deepEqual(f.calls,['decide']);
});
