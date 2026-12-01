const test=require('node:test');
const assert=require('node:assert/strict');
const {createHoldService}=require('../src/modules/order-workflow/hold-service');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', vehicle='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', holdId='cccccccc-cccc-4ccc-8ccc-cccccccccccc', orderId='dddddddd-dddd-4ddd-8ddd-dddddddddddd', key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
function fixture({claim=false,expired=false,orderLinked=false,approved=false}={}) {
 const calls=[],events=[];
 let hold={id:holdId,vehicle_id:vehicle,sale_id:sale,order_id:orderLinked?orderId:null,started_at:'2026-01-01T00:00:00Z',expires_at:'2026-01-01T00:30:00Z',ended_at:null,expired};
 const veh={id:vehicle,availability_status:'available',source_status:'Sẵn',internal_code:'PMF-1',variant_id:'v',color_id:'c'};
 const order={id:orderId,sale_id:sale,variant_id:'v',color_id:'c'};
 const store={
  async openForVehicle(){return expired?{id:holdId}:null},async reference(){return {id:holdId,vehicle_id:vehicle,order_id:hold.order_id}},
  async lockOrder(){calls.push('order');return order},async lockVehicle(){calls.push('vehicle');return veh},async lockHold(){calls.push('hold');return hold},
  async claims(){return claim},async insert(){calls.push('insert');return hold},async readOwned(_db,_id,actor){return actor===sale?{...hold,checked_at:expired?'2026-01-01T00:30:00Z':'2026-01-01T00:10:00Z'}:null},
  async hasApprovedStep(){return approved},async cancelExpiredOrder(){calls.push('cancel');return order},async endExpired(){calls.push('end');hold={...hold,ended_at:'end'};return hold},
  async attach(_c,_id,oid){calls.push('attach');hold={...hold,order_id:oid};return hold},async expiredCandidates(){return [holdId]},
 };
 const service=createHoldService({db:{transaction:async f=>f({})},store,authorize:async()=>true,executeIdempotent:async({run})=>run({}),recordEvent:async(_c,event)=>events.push(event)});
 return {service,calls,events};
}
test('hold acquisition checks vehicle and other claims before insertion',async()=>{
 const f=fixture();const result=await f.service.start(sale,key,vehicle);assert.equal(result.data.id,holdId);assert.deepEqual(f.calls,['vehicle','insert']);
 await assert.rejects(fixture({claim:true}).service.start(sale,key,vehicle),e=>e.code==='VEHICLE_CLAIMED');
});
test('expiration locks parent order before vehicle and cancels before releasing hold',async()=>{
 const f=fixture({expired:true,orderLinked:true});assert.equal(await f.service.expireOne(holdId),true);assert.deepEqual(f.calls,['order','vehicle','hold','cancel','end']);assert.equal(f.events[0].type,'vehicle_hold.expired');
 const approved=fixture({expired:true,orderLinked:true,approved:true});assert.equal(await approved.service.expireOne(holdId),false);assert.ok(!approved.calls.includes('end'));
});
test('draft attachment checks ownership, deadline and configuration after locking vehicle',async()=>{
 const f=fixture();const order={id:orderId,sale_id:sale,variant_id:'v',color_id:'c'};
 assert.equal((await f.service.attachToLockedOrder({}, {actor:sale,order,holdId})).order_id,orderId);
 assert.deepEqual(f.calls,['vehicle','hold','attach']);
 await assert.rejects(fixture({expired:true}).service.attachToLockedOrder({}, {actor:sale,order,holdId}),e=>e.code==='HOLD_EXPIRED');
});
test('reading an expired owned hold processes expiry before returning it',async()=>{
 const f=fixture({expired:true,orderLinked:true});
 const result=await f.service.get(sale,holdId);
 assert.equal(result.data.endedAt,'end');
 assert.deepEqual(f.calls,['order','vehicle','hold','cancel','end']);
});
