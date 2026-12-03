'use strict';
// Dedicated isolated PostgreSQL only. Fixture rows must be committed so two
// independent connections can see them. They are deleted by ID in finally;
// an interrupted process may leave rows. Never point this test at production.
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const {createHoldStore}=require('../src/modules/order-workflow/hold-store');
const {createHoldService}=require('../src/modules/order-workflow/hold-service');
const defer=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
test('concurrent cancel and attach serialize without an attached cancelled hold', {skip:process.env.RUN_HOLD_CONCURRENCY_TEST!=='1',timeout:30000},async()=>{
 const url=process.env.HOLD_CONCURRENCY_TEST_DATABASE_URL;
 assert.ok(url,'Select a dedicated test database explicitly');
 assert.match(new URL(url).pathname,/test/i,'Database name must contain test');
 const vins=JSON.parse(process.env.HOLD_CONCURRENCY_TEST_VINS || '[]');
 assert.ok(Array.isArray(vins) && vins.length===2 && vins.every(v=>typeof v==='string' && v.length===17) && vins[0]!==vins[1], 'Provide two distinct authorized test VINs in HOLD_CONCURRENCY_TEST_VINS');
 const pool=new Pool({connectionString:url,max:5,connectionTimeoutMillis:5000});
 const ids=Object.fromEntries(['user','model','variant','color','customer','order','vehicle1','vehicle2','hold1','hold2'].map(k=>[k,randomUUID()]));const suffix=randomUUID();
 const db={query:(...a)=>pool.query(...a),transaction:async fn=>{const c=await pool.connect();try{await c.query('BEGIN');await c.query("SET LOCAL lock_timeout = '5s'");const out=await fn(c);await c.query('COMMIT');return out}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}}};
 const store=createHoldStore(db);const make=(s=store,event=async()=>{})=>createHoldService({db,store:s,authorize:async()=>true,executeIdempotent:({run})=>db.transaction(run),recordEvent:event});
 let a;
 try {
  await db.transaction(async c=>{
   await c.query("INSERT INTO public.users(id,username,password_hash,full_name,is_active) VALUES($1,$2,'test','Test',true)",[ids.user,`hold-test-${suffix}`]);
   await c.query("INSERT INTO public.vehicle_models(id,code,name,is_active) VALUES($1,$2,'Test',true)",[ids.model,`HT-${suffix}`]);
   await c.query("INSERT INTO public.vehicle_variants(id,model_id,model_code,name,is_active) VALUES($1,$2,$3,'Test',true)",[ids.variant,ids.model,`HT-${suffix}`]);
   await c.query("INSERT INTO public.colors(id,code,name,is_active) VALUES($1,$2,'Test',true)",[ids.color,`HT-${suffix}`]);
   await c.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[ids.variant,ids.color]);
   await c.query("INSERT INTO public.customers(id,customer_type,legal_name,created_by) VALUES($1,'individual','Test',$2)",[ids.customer,ids.user]);
   await c.query("INSERT INTO public.sales_orders(id,order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,$4,'cash',$5,$6,'1.00','new')",[ids.order,`HT-${suffix}`,ids.customer,ids.user,ids.variant,ids.color]);
   for(const [i,v,h] of [[1,ids.vehicle1,ids.hold1],[2,ids.vehicle2,ids.hold2]]){
    await c.query("INSERT INTO public.vehicles(id,variant_id,color_id,internal_code,vin,source_status,availability_status) VALUES($1,$2,$3,$4,$5,'Sẵn','available')",[v,ids.variant,ids.color,`HT-${i}-${suffix}`,vins[i-1]]);
    await c.query("INSERT INTO public.vehicle_holds(id,vehicle_id,sale_id,started_at,expires_at) VALUES($1,$2,$3,clock_timestamp(),clock_timestamp()+interval '30 minutes')",[h,v,ids.user]);
   }
  });
  // An audit failure rolls back cancellation and leaves the claim open.
  await assert.rejects(make(store,async()=>{throw new Error('audit failed')}).cancel(ids.user,randomUUID(),ids.hold1),/audit failed/);
  assert.equal((await pool.query('SELECT ended_at FROM public.vehicle_holds WHERE id=$1',[ids.hold1])).rows[0].ended_at,null);
  // Attachment locks vehicle first. Cancel waits, then must reject the attached hold.
  a=await pool.connect();await a.query('BEGIN');await a.query("SET LOCAL lock_timeout = '5s'");const order=await store.lockOrder(a,ids.order);await store.lockVehicle(a,ids.vehicle1);
  const waitingCancel=make().cancel(ids.user,randomUUID(),ids.hold1).then(v=>({v}),e=>({e}));
  await make().attachToLockedOrder(a,{actor:ids.user,order,holdId:ids.hold1});await a.query('COMMIT');a.release();a=null;
  assert.equal((await waitingCancel).e?.code,'HOLD_ALREADY_ATTACHED');
  let result=(await pool.query('SELECT order_id,ended_at FROM public.vehicle_holds WHERE id=$1',[ids.hold1])).rows[0];assert.equal(result.order_id,ids.order);assert.equal(result.ended_at,null);
  // Cancellation locks vehicle first. Attachment waits and must see the ended hold.
  const locked=defer(),release=defer();const controlled={...store,lockVehicle:async(c,id)=>{const v=await store.lockVehicle(c,id);locked.resolve();await release.promise;return v}};
  const cancelling=make(controlled).cancel(ids.user,randomUUID(),ids.hold2);await locked.promise;
  a=await pool.connect();await a.query('BEGIN');await a.query("SET LOCAL lock_timeout = '5s'");const order2=await store.lockOrder(a,ids.order);
  const attaching=make().attachToLockedOrder(a,{actor:ids.user,order:order2,holdId:ids.hold2}).then(v=>({v}),e=>({e}));release.resolve();assert.equal((await cancelling).data.endReason,'cancelled');assert.equal((await attaching).e?.code,'HOLD_EXPIRED');await a.query('ROLLBACK');a.release();a=null;
  result=(await pool.query('SELECT order_id,end_reason FROM public.vehicle_holds WHERE id=$1',[ids.hold2])).rows[0];assert.equal(result.order_id,null);assert.equal(result.end_reason,'cancelled');
 } finally {
  if(a){await a.query('ROLLBACK').catch(()=>{});a.release()}
  await db.transaction(async c=>{await c.query('DELETE FROM public.vehicle_holds WHERE id=ANY($1::uuid[])',[[ids.hold1,ids.hold2]]);await c.query('DELETE FROM public.sales_orders WHERE id=$1',[ids.order]);await c.query('DELETE FROM public.customers WHERE id=$1',[ids.customer]);await c.query('DELETE FROM public.vehicles WHERE id=ANY($1::uuid[])',[[ids.vehicle1,ids.vehicle2]]);await c.query('DELETE FROM public.variant_colors WHERE variant_id=$1',[ids.variant]);await c.query('DELETE FROM public.vehicle_variants WHERE id=$1',[ids.variant]);await c.query('DELETE FROM public.vehicle_models WHERE id=$1',[ids.model]);await c.query('DELETE FROM public.colors WHERE id=$1',[ids.color]);await c.query('DELETE FROM public.users WHERE id=$1',[ids.user]);}).finally(()=>pool.end());
 }
});
