// WARNING: Dedicated disposable test DB only. This test commits fixtures to allow two-session locking; it deletes only its own IDs afterwards.
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {Client}=require('pg');const {createAllocationService}=require('../src/modules/allocations/service');const {createAllocationStore}=require('../src/modules/allocations/store');
test('two concurrent approvals cannot reserve the same VIN', {skip:process.env.RUN_ALLOCATIONS_DB_TEST!=='1'}, async()=>{
  assert.ok(process.env.ALLOCATIONS_TEST_DATABASE_URL,'Dedicated ALLOCATIONS_TEST_DATABASE_URL required');
  const connect=()=>new Client({connectionString:process.env.ALLOCATIONS_TEST_DATABASE_URL,connectionTimeoutMillis:10000});
  const setup=connect(),a=connect(),b=connect();await Promise.all([setup.connect(),a.connect(),b.connect()]);
  const user=randomUUID(),customer=randomUUID(),model=randomUUID(),variant=randomUUID(),color=randomUUID(),vehicle=randomUUID(),orders=[randomUUID(),randomUUID()],requests=[randomUUID(),randomUUID()],code=randomUUID();
  try{
    await setup.query('BEGIN');
    await setup.query('INSERT INTO public.users (id,username,password_hash,full_name,is_active) VALUES ($1,$2,$3,$4,true)',[user,`alloc_${code}`,'test-hash','Test']);
    await setup.query('INSERT INTO public.customers (id,customer_type,legal_name,created_by) VALUES ($1,$2,$3,$4)',[customer,'individual','Test',user]);
    await setup.query('INSERT INTO public.vehicle_models (id,code,name,is_active) VALUES ($1,$2,$3,true)',[model,code,'Test']);
    await setup.query('INSERT INTO public.vehicle_variants (id,model_id,model_code,name,is_active) VALUES ($1,$2,$3,$4,true)',[variant,model,code,'Test']);
    await setup.query('INSERT INTO public.colors (id,code,name,is_active) VALUES ($1,$2,$3,true)',[color,code,'Test']);
    await setup.query('INSERT INTO public.variant_colors (variant_id,color_id,is_active) VALUES ($1,$2,true)',[variant,color]);
    await setup.query('INSERT INTO public.vehicles (id,variant_id,color_id,vin,availability_status) VALUES ($1,$2,$3,$4,$5)',[vehicle,variant,color,code,'available']);
    for(let i=0;i<2;i++){
      await setup.query('INSERT INTO public.sales_orders (id,order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[orders[i],`${code}-${i}`,customer,user,'cash',variant,color,'1.00','new']);
      await setup.query('INSERT INTO public.allocation_requests (id,order_id,requested_by,status,requested_at) VALUES ($1,$2,$3,$4,now())',[requests[i],orders[i],user,'pending']);
    }
    await setup.query('COMMIT');
    const service=client=>{const db={query:(...args)=>client.query(...args)},store=createAllocationStore(db);return createAllocationService({db,store,assertOrderVersion:async()=>{},assertOrderEligible:async()=>{},assertVehicleAvailable:async()=>{},markVehicleAllocated:async(c,{vehicle})=>(await c.query('UPDATE public.vehicles SET availability_status=$2 WHERE id=$1 RETURNING *',[vehicle.id,'held'])).rows[0],recordEvents:async()=>{},executeIdempotent:async({run})=>{await client.query('BEGIN');try{const result=await run(client);await client.query('COMMIT');return result}catch(e){await client.query('ROLLBACK');throw e}}})};
    const p={scope:{kind:'all'}};
    const result=await Promise.allSettled([service(a).approve(p,user,randomUUID(),requests[0],`"${requests[0]}:1"`,{vehicleId:vehicle}),service(b).approve(p,user,randomUUID(),requests[1],`"${requests[1]}:1"`,{vehicleId:vehicle})]);
    assert.equal(result.filter(x=>x.status==='fulfilled').length,1);
    const failure=result.find(x=>x.status==='rejected');assert.equal(failure.reason.code,'VIN_ALREADY_ALLOCATED');
    const count=await setup.query('SELECT count(*)::int AS n FROM public.vehicle_allocations WHERE vehicle_id=$1 AND released_at IS NULL',[vehicle]);assert.equal(count.rows[0].n,1);
  }finally{
    try{await setup.query('ROLLBACK');await setup.query('BEGIN');await setup.query('DELETE FROM public.vehicle_allocations WHERE vehicle_id=$1',[vehicle]);await setup.query('DELETE FROM public.allocation_requests WHERE id=ANY($1::uuid[])',[requests]);await setup.query('DELETE FROM public.sales_orders WHERE id=ANY($1::uuid[])',[orders]);await setup.query('DELETE FROM public.vehicles WHERE id=$1',[vehicle]);await setup.query('DELETE FROM public.variant_colors WHERE variant_id=$1 AND color_id=$2',[variant,color]);await setup.query('DELETE FROM public.vehicle_variants WHERE id=$1',[variant]);await setup.query('DELETE FROM public.vehicle_models WHERE id=$1',[model]);await setup.query('DELETE FROM public.colors WHERE id=$1',[color]);await setup.query('DELETE FROM public.customers WHERE id=$1',[customer]);await setup.query('DELETE FROM public.users WHERE id=$1',[user]);await setup.query('COMMIT')}catch(e){await setup.query('ROLLBACK').catch(()=>{});throw e}finally{await Promise.all([setup.end(),a.end(),b.end()])}
  }
});
