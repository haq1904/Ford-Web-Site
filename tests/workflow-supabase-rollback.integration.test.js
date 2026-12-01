'use strict';
// Only enable on an explicitly selected test project. Every fixture is created
// in one transaction and rolled back; it does not prove concurrent behavior.
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { createHoldStore } = require('../src/modules/order-workflow/hold-store');
const { createHoldService } = require('../src/modules/order-workflow/hold-service');
const { createApprovalHooks } = require('../src/modules/order-workflow/approval-hooks');

test('PostgreSQL hold attach and expiration cancel order atomically, then rollback', { skip: process.env.RUN_WORKFLOW_ROLLBACK_TEST !== '1' }, async () => {
  assert.ok(process.env.WORKFLOW_ROLLBACK_DATABASE_URL, 'Select a test database explicitly');
  const client = new Client({ connectionString: process.env.WORKFLOW_ROLLBACK_DATABASE_URL, connectionTimeoutMillis: 5000 });
  const ids = Object.fromEntries(['user','model','variant','color','customer','order','vehicle'].map(k => [k, randomUUID()]));
  const suffix = randomUUID();
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query("INSERT INTO public.users(id,username,password_hash,full_name,is_active) VALUES($1,$2,'unused-test-hash','Rollback Test',true)",[ids.user,`test-${suffix}`]);
    await client.query("INSERT INTO public.vehicle_models(id,code,name,is_active) VALUES($1,$2,'Rollback',true)",[ids.model,`M-${suffix}`]);
    await client.query("INSERT INTO public.vehicle_variants(id,model_id,model_code,name,is_active) VALUES($1,$2,$3,'Rollback',true)",[ids.variant,ids.model,`V-${suffix}`]);
    await client.query("INSERT INTO public.colors(id,code,name,is_active) VALUES($1,$2,'Rollback',true)",[ids.color,`C-${suffix}`]);
    await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[ids.variant,ids.color]);
    await client.query("INSERT INTO public.customers(id,customer_type,legal_name,created_by) VALUES($1,'individual','Rollback Test',$2)",[ids.customer,ids.user]);
    await client.query("INSERT INTO public.sales_orders(id,order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,$4,'cash',$5,$6,'1.00','new')",[ids.order,`O-${suffix}`,ids.customer,ids.user,ids.variant,ids.color]);
    await client.query("INSERT INTO public.vehicles(id,variant_id,color_id,internal_code,vin,source_status,availability_status) VALUES($1,$2,$3,$4,$5,'Sẵn','available')",[ids.vehicle,ids.variant,ids.color,`I-${suffix}`,`T-${suffix}`]);
    const db={query:(...args)=>client.query(...args),transaction:async fn=>fn(client)};
    const store=createHoldStore(db);
    const events=[];
    const service=createHoldService({db,store,authorize:async()=>true,executeIdempotent:async({run})=>run(client),recordEvent:async(_tx,event)=>events.push(event.type)});
    const started=await service.start(ids.user,randomUUID(),ids.vehicle);
    assert.equal(started.data.orderId,null);
    const order=await store.lockOrder(client,ids.order);
    await service.attachToLockedOrder(client,{actor:ids.user,order,holdId:started.data.id});
    const payment=(await client.query("INSERT INTO public.payment_requests(order_id,payment_type,amount,requested_by,status) VALUES($1,'deposit',1.00,$2,'confirmed') RETURNING id",[ids.order,ids.user])).rows[0];
    await client.query("INSERT INTO public.payment_confirmations(payment_request_id,decision,confirmed_amount,actor_id,decided_at) VALUES($1,'confirmed',1.00,$2,clock_timestamp())",[payment.id,ids.user]);
    await client.query('SAVEPOINT valid_approval');
    assert.equal(await createApprovalHooks().beforeApprove(client,{actor:ids.user,order,stepNo:1}),true);
    const allocation=await client.query('SELECT vehicle_id FROM public.vehicle_allocations WHERE order_id=$1 AND released_at IS NULL',[ids.order]);
    assert.equal(allocation.rows[0].vehicle_id,ids.vehicle);
    const ended=await client.query('SELECT end_reason FROM public.vehicle_holds WHERE id=$1',[started.data.id]);
    assert.equal(ended.rows[0].end_reason,'approved');
    await client.query('ROLLBACK TO SAVEPOINT valid_approval');
    await client.query("UPDATE public.vehicle_holds SET started_at=clock_timestamp()-interval '31 minutes',expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",[started.data.id]);
    await assert.rejects(createApprovalHooks().beforeApprove(client,{actor:ids.user,order,stepNo:1}),e=>e.status===409);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM public.vehicle_allocations WHERE order_id=$1',[ids.order])).rows[0].n,0);
    assert.equal(await service.expireOne(started.data.id),true);
    const result=await client.query('SELECT o.status,h.end_reason FROM public.sales_orders o JOIN public.vehicle_holds h ON h.order_id=o.id WHERE o.id=$1',[ids.order]);
    assert.deepEqual(result.rows[0],{status:'cancelled',end_reason:'expired'});
    assert.ok(events.includes('vehicle_hold.expired'));
  } finally {
    await client.query('ROLLBACK').catch(()=>{});
    const remaining=await client.query('SELECT count(*)::int AS count FROM public.users WHERE id=$1',[ids.user]);
    await client.end();
    assert.equal(remaining.rows[0].count,0,'fixture must not persist');
  }
});
