'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHoldService}=require('../src/modules/order-workflow/hold-service');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', vehicle='cccccccc-cccc-4ccc-8ccc-cccccccccccc', holdId='dddddddd-dddd-4ddd-8ddd-dddddddddddd', orderId='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', key='ffffffff-ffff-4fff-8fff-ffffffffffff';
function fixture(options={}) {
 let hold={id:holdId,vehicle_id:vehicle,sale_id:sale,order_id:options.attached?orderId:null,ended_at:null,expired:!!options.expired,started_at:'2026-01-01T00:00:00Z',expires_at:'2026-01-01T00:30:00Z'};
 let enabled=true;const calls=[],events=[],cache=new Map(),db={transaction:async fn=>fn({})};
 const store={readOwned:async(_db,id,actor)=>id===holdId&&actor===sale?{...hold}:null,reference:async()=>({id:holdId,vehicle_id:vehicle,order_id:hold.order_id}),lockVehicle:async()=>{calls.push('vehicle');return {id:vehicle}},lockHold:async()=>{calls.push('hold');if(options.attachDuringLock)hold.order_id=orderId;return {...hold}},endCancelled:async()=>{calls.push('end');hold={...hold,ended_at:'2026-01-01T00:10:00Z',end_reason:'cancelled'};return {...hold}}};
 const service=createHoldService({db,store,authorize:async()=>enabled,executeIdempotent:async({actor,key,run})=>{const k=actor+key;if(cache.has(k))return cache.get(k);const result=await run({});cache.set(k,result);return result},recordEvent:async(_tx,e)=>{events.push(e);if(options.failAudit)throw Error('audit failed')}});
 return {service,calls,events,setEnabled:v=>enabled=v};
}
test('cancel is owner-only, locks vehicle before hold, records event and replays with the same key',async()=>{const f=fixture();const result=await f.service.cancel(sale,key,holdId);assert.equal(result.data.endReason,'cancelled');assert.deepEqual(f.calls,['vehicle','hold','end']);assert.equal(f.events[0].type,'vehicle_hold.cancelled');assert.deepEqual(await f.service.cancel(sale,key,holdId),result);assert.equal(f.events.length,1);await assert.rejects(f.service.cancel(other,key,holdId),e=>e.status===404);f.setEnabled(false);await assert.rejects(f.service.cancel(sale,key,holdId),e=>e.status===403)});
test('cancel never ends an attached or expired hold including attachment racing with cancel',async()=>{for(const [options,code] of [[{attached:true},'HOLD_ALREADY_ATTACHED'],[{attachDuringLock:true},'HOLD_ALREADY_ATTACHED'],[{expired:true},'HOLD_EXPIRED']]){const f=fixture(options);await assert.rejects(f.service.cancel(sale,key,holdId),e=>e.code===code);assert.ok(!f.calls.includes('end'));assert.equal(f.events.length,0)}});
