'use strict';
const test=require('node:test');const assert=require('node:assert/strict');
const {createFordProcurementService}=require('../src/modules/ford-procurement/service');
const {buildEtag}=require('../src/modules/ford-orders/validation');
const admin='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',manager='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',sale='cccccccc-cccc-4ccc-8ccc-cccccccccccc',request='dddddddd-dddd-4ddd-8ddd-dddddddddddd',approval='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',key='ffffffff-ffff-4fff-8fff-ffffffffffff';
const tag=row=>buildEtag(row,{canViewBankDetails:true,canViewWsPrice:true});
function setup({items=true}={}){
 let row={id:request,request_number:'FORD-TEST',status:'draft',version:'1',created_by:admin,approval_request_id:null},decision=null;const events=[];const cache=new Map();
 const store={async get(){return {...row}},async hasItems(){return items},async newApproval(){return {id:approval,status:'pending',requested_by:admin}},async submit(_c,_id,a){row={...row,status:'submitted',approval_request_id:a,version:'2'};return {...row}},async approval(){return {id:approval,status:decision||'pending',requested_by:admin}},async decideApproval(_c,_id,_a,s){decision=s;return {id:approval}},async decideRequest(_c,_id,_a,status){row={...row,status,version:'3'};return {...row}}};
 const service=createFordProcurementService({store,authorize:async(a,action)=>action==='submit'?a===admin:action==='decide'?a===manager:a===admin||a===manager,executeIdempotent:async({actor,key:idem,operation,run})=>{const k=`${actor}:${idem}:${operation}`;if(!cache.has(k))cache.set(k,await run({}));return cache.get(k)},recordEvents:async(_c,event)=>events.push(event)});
 return {service,get:()=>row,events};
}
test('admin submits a nonempty draft and manager approves it independently from sales orders',async()=>{
 const f=setup();await assert.rejects(f.service.submit(sale,key,request,tag(f.get()),{}),{status:403});
 const submitted=await f.service.submit(admin,key,request,tag(f.get()),{});assert.equal(submitted.data.status,'submitted');assert.equal(submitted.data.approvalRequestId,approval);
 await assert.rejects(f.service.decide(admin,key,request,submitted.etag,'approve',{}),{status:403});
 const done=await f.service.decide(manager,key,request,submitted.etag,'approve',{});assert.equal(done.data.status,'approved');assert.equal(f.events.length,2);assert.equal(f.events[1].type,'ford_procurement.approved');
});
test('missing items, stale revision and rejection without a reason are rejected',async()=>{
 const noItems=setup({items:false});await assert.rejects(noItems.service.submit(admin,key,request,tag(noItems.get()),{}),{status:422});
 const f=setup();await assert.rejects(f.service.submit(admin,key,request,'"stale"',{}),{status:412});
 const submitted=await f.service.submit(admin,key,request,tag(f.get()),{});
 await assert.rejects(f.service.decide(manager,key,request,submitted.etag,'reject',{}),{status:422});
 const rejected=await f.service.decide(manager,key,request,submitted.etag,'reject',{reason:'Can cap nhat'});assert.equal(rejected.data.status,'rejected');
});
