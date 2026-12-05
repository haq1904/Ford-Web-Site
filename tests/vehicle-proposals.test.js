const test=require('node:test');
const assert=require('node:assert/strict');
const {createProposalService}=require('../src/modules/vehicle-proposals/service');
const {createProposalStore}=require('../src/modules/vehicle-proposals/store');
const actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', key='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', vehicleId='cccccccc-cccc-4ccc-8ccc-cccccccccccc', orderId='dddddddd-dddd-4ddd-8ddd-dddddddddddd', target='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', proposalId='ffffffff-ffff-4fff-8fff-ffffffffffff', exceptionId='11111111-1111-4111-8111-111111111111';
function setup(){
 let proposal=null,exception=null,allocation=null,events=[];const vehicle={id:vehicleId,variant_id:'variant',color_id:'color',availability_status:'available'};
 const timestamp=n=>`2026-12-01T00:00:0${n}.000Z`;
 let clock=0;
 const store={
  async lockQueue(){},async vehicle(){return vehicle},async order(_c,id){return {id}},async candidate(){return {id:orderId}},async eligible(_c,_v,_color,_p,id){return [orderId,target].includes(id)?{id}:null},async vehicleClaim(){return false},async otherVehicleClaim(){return false},
  async proposal(){return proposal},async exception(){return exception},async latestException(){return exception},
  async create(){proposal={id:proposalId,vehicle_id:vehicleId,order_id:orderId,status:'pending',updated_at:timestamp(++clock)};return proposal},
  async status(_c,_id,status){proposal={...proposal,status,updated_at:timestamp(++clock)};return proposal},
  async createException(_c,_p,targetOrderId){exception={id:exceptionId,proposal_id:proposalId,target_order_id:targetOrderId,status:'pending'};return exception},
  async decideException(_c,_id,_actor,status){exception={...exception,status};return exception},
  async approveAdmin(_c,id){return {order_id:id}},async allocate(_c,id){allocation={order_id:id};return allocation},async markVehicle(){},async queue(){return []},
 };
 const service=createProposalService({db:{},store,authorize:async()=>true,executeIdempotent:async({run})=>run({}),recordEvents:async(_c,event)=>events.push(event.type)});
 return {service,store,get allocation(){return allocation},get events(){return events}};
}
test('exception approval waits for separate admin allocation',async()=>{
 const f=setup();const initial=await f.service.create(actor,key,vehicleId);
 const requested=await f.service.requestException(actor,key,proposalId,initial.etag,target,'Ly do');
 assert.equal(requested.data.proposal.status,'exception_pending');
 const decided=await f.service.decideException(actor,key,proposalId,exceptionId,requested.etag,'approved',null);
 assert.equal(decided.data.proposal.status,'pending');assert.equal(f.allocation,null);
 const result=await f.service.approve(actor,key,proposalId,decided.etag);
 assert.equal(result.data.allocation.order_id,target);
 assert.deepEqual(f.events,['vehicle_proposal.created','vehicle_proposal.exception_requested','vehicle_proposal.exception_approved','vehicle_proposal.approved']);
});
test('proposal updates reject stale ETag and require rejection reason',async()=>{
 const f=setup();const row=await f.service.create(actor,key,vehicleId);
 await assert.rejects(f.service.reject(actor,key,proposalId,'"old"','reason'),{status:412});
 await assert.rejects(f.service.reject(actor,key,proposalId,row.etag,' '),{status:422});
 assert.equal((await f.service.reject(actor,key,proposalId,row.etag,'Ly do')).data.status,'rejected');
});
test('queue query includes confirmed-payment orders before Step 1 and sorts by min(decided_at)',async()=>{
 let query;const store=createProposalStore({query:async(sql,args)=>{query={sql,args};return {rows:[]}}});
 await store.queue('variant','color',20,0);
 assert.match(query.sql,/min\(c\.decided_at\)/);assert.match(query.sql,/ORDER BY priority_at,o\.id/);assert.match(query.sql,/LEFT JOIN public\.order_approval_steps accounting/);assert.match(query.sql,/ready_for_allocation/);assert.deepEqual(query.args,['variant','color',null,20,0]);
});
test('approve blocks allocation with 422 STEP1_APPROVAL_REQUIRED when Step 1 pending and 409 FIFO_ORDER_CHANGED on jump attempt',async()=>{
 const f=setup();
 const initial=await f.service.create(actor,key,vehicleId);
 f.store.eligible=async()=>({id:orderId,step1_status:'pending',ready_for_allocation:false});
 await assert.rejects(f.service.approve(actor,key,proposalId,initial.etag),e=>e.status===422&&e.code==='STEP1_APPROVAL_REQUIRED');
 assert.equal(f.allocation,null);
 f.store.candidate=async()=>({id:target});
 f.store.eligible=async()=>({id:orderId,step1_status:'approved',ready_for_allocation:true});
 await assert.rejects(f.service.approve(actor,key,proposalId,initial.etag),e=>e.status===409&&e.code==='FIFO_ORDER_CHANGED');
});
test('rejected exception cancels stale proposal and reconciles config when original FIFO order is no longer eligible',async()=>{
 const f=setup();
 const initial=await f.service.create(actor,key,vehicleId);
 const req=await f.service.requestException(actor,key,proposalId,initial.etag,target,'Ly do');
 let reconciled=false;
 f.store.findAvailableVehicles=async()=>{reconciled=true;return []};
 f.store.eligible=async()=>null;
 const res=await f.service.decideException(actor,key,proposalId,exceptionId,req.etag,'rejected','Khong dong y');
 assert.equal(res.data.proposal.status,'cancelled');
 assert.equal(reconciled,true);
});
test('proposal creation takes queue lock before selecting candidate and locking rows',async()=>{
 const f=setup(), calls=[];
 for(const name of ['lockQueue','candidate','order','vehicle']){const original=f.store[name];f.store[name]=async(...args)=>{calls.push([name,args.at(-1)]);return original(...args)}}
 await f.service.create(actor,key,vehicleId);
 const lock=calls.findIndex(x=>x[0]==='lockQueue'),select=calls.findIndex(x=>x[0]==='candidate'),order=calls.findIndex(x=>x[0]==='order'),vehicle=calls.findIndex(x=>x[0]==='vehicle'&&x[1]===true);
 assert.ok(lock<select&&select<order&&order<vehicle);
});
test('queue advisory lock is transaction-scoped and parameterized',async()=>{
 let seen;const store=createProposalStore({});await store.lockQueue({query:async(sql,args)=>{seen={sql,args}}},'variant','color');
 assert.match(seen.sql,/pg_advisory_xact_lock/);assert.deepEqual(seen.args,['variant','color']);
});
