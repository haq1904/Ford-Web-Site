// Dedicated test database only; schema plus proposed vehicle revision migration must exist.
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const {createVehicleStore}=require('../src/modules/vehicles/store');

test('PostgreSQL guards VIN, revisions and status history', {skip:process.env.RUN_VEHICLE_DB_TEST!=='1'},async()=>{
  assert.ok(process.env.VEHICLE_TEST_DATABASE_URL,'Dedicated database URL required');
  const client=new Client({connectionString:process.env.VEHICLE_TEST_DATABASE_URL,connectionTimeoutMillis:10000});
  await client.connect(); await client.query('BEGIN');
  const db={query:(...args)=>client.query(...args),async transaction(fn){await client.query('SAVEPOINT vehicle_test');try{const x=await fn(client);await client.query('RELEASE SAVEPOINT vehicle_test');return x;}catch(e){await client.query('ROLLBACK TO SAVEPOINT vehicle_test');throw e;}}};
  try {
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='vehicles' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128054000_vehicles_revision.sql'), 'utf8'));
    const code=randomUUID(), store=createVehicleStore(db,async()=>{});
    const user=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[code,'test-hash','Test'])).rows[0];
    const model=(await client.query('INSERT INTO public.vehicle_models(code,name,is_active) VALUES($1,$2,true) RETURNING id',[code,'Model'])).rows[0];
    const variant=(await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model.id,code,'Variant'])).rows[0];
    const color=(await client.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING id',[code,'Color'])).rows[0];
    await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant.id,color.id]);
    const input={variantId:variant.id,colorId:color.id,vin:code,availabilityStatus:'test'};
    const vehicle=await store.create('vehicles',input,user);
    const variant2=(await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model.id,randomUUID(),'Second variant'])).rows[0];
    await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant2.id,color.id]);
    const vehicle2=await store.create('vehicles',{...input,variantId:variant2.id,vin:randomUUID()},user);
    const listParams={modelId:model.id,sort:'createdAt',pageSize:1,offset:0};
    const firstPage=await store.list('vehicles',listParams);
    const secondPage=await store.list('vehicles',{...listParams,offset:1});
    assert.equal(firstPage.total,2);
    assert.equal(secondPage.total,2);
    assert.deepEqual(new Set([...firstPage.rows,...secondPage.rows].map(row=>row.id)),new Set([vehicle.id,vehicle2.id]));
    const noModels=await store.list('vehicles',{...listParams,modelId:randomUUID()});
    assert.equal(noModels.total,0);
    await assert.rejects(store.create('vehicles',input,user),e=>e.code==='DUPLICATE_VIN');
    const updated=await store.update('vehicles',vehicle.id,String(vehicle.version),{availabilityStatus:'another'},user,async()=>{});
    assert.notEqual(String(vehicle.version),String(updated.version));
    await assert.rejects(store.update('vehicles',vehicle.id,String(vehicle.version),{note:'stale'},user,async()=>{}),e=>e.code==='VERSION_CONFLICT');
    const history=await store.history(vehicle.id,{pageSize:20,offset:0,sort:'-createdAt'});
    assert.equal(history.total,2);
    // Sales availability uses the same Sẵn / active-configuration / claim rules as stock.
    await client.query("UPDATE public.vehicles SET availability_status='available', source_status='Sẵn' WHERE id=ANY($1::uuid[])", [[vehicle.id, vehicle2.id]]);
    const salesParams={modelId:model.id,sort:'createdAt',pageSize:20,offset:0};
    const salesList=()=>store.list('vehicles',salesParams,{kind:'saleAvailable'});
    assert.deepEqual(new Set((await salesList()).rows.map(row=>row.id)),new Set([vehicle.id,vehicle2.id]));
    await client.query('INSERT INTO public.vehicle_holds(vehicle_id,sale_id,started_at,expires_at) VALUES($1,$2,now(),now()+interval \'30 minutes\')',[vehicle.id,user.id]);
    assert.deepEqual((await salesList()).rows.map(row=>row.id),[vehicle2.id]);
    await client.query("UPDATE public.vehicles SET availability_status='sold' WHERE id=$1",[vehicle2.id]);
    assert.equal((await salesList()).total,0);

    // K04/K05 oracle (Section 4 A2): A free Sẵn, B held Sẵn, C proposal Sẵn, D OK2S incoming, E delivered + unknown VIN-less car
    const oracleVariant = (await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id', [model.id, randomUUID(), 'Oracle Variant'])).rows[0];
    await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)', [oracleVariant.id, color.id]);
    const cust = (await client.query("INSERT INTO public.customers(customer_type,legal_name,phone,identity_number,address,created_by) VALUES('individual','Oracle Cust','0909000111',$1,'HCM',$2) RETURNING id", [randomUUID().slice(0, 12), user.id])).rows[0];
    const ordC = (await client.query("INSERT INTO public.sales_orders(order_code,customer_id,sale_id,variant_id,color_id,purchase_type,sale_price,status) VALUES($1,$2,$3,$4,$5,'cash',900000000,'waiting_vehicle') RETURNING id", [`PMF-ORC-${randomUUID().slice(0, 8)}`, cust.id, user.id, oracleVariant.id, color.id])).rows[0];

    const vehA = (await client.query("INSERT INTO public.vehicles(variant_id,color_id,vin,source_status,availability_status) VALUES($1,$2,$3,'Sẵn','available') RETURNING id", [oracleVariant.id, color.id, randomUUID()])).rows[0];
    const vehB = (await client.query("INSERT INTO public.vehicles(variant_id,color_id,vin,source_status,availability_status) VALUES($1,$2,$3,'Sẵn','available') RETURNING id", [oracleVariant.id, color.id, randomUUID()])).rows[0];
    const vehC = (await client.query("INSERT INTO public.vehicles(variant_id,color_id,vin,source_status,availability_status) VALUES($1,$2,$3,'Sẵn','available') RETURNING id", [oracleVariant.id, color.id, randomUUID()])).rows[0];
    await client.query("INSERT INTO public.vehicles(variant_id,color_id,vin,source_status,availability_status) VALUES($1,$2,$3,'OK2S','incoming')", [oracleVariant.id, color.id, randomUUID()]);
    await client.query("INSERT INTO public.vehicles(variant_id,color_id,vin,source_status,availability_status) VALUES($1,$2,$3,'Sẵn','delivered')", [oracleVariant.id, color.id, randomUUID()]);
    const holdB = (await client.query("INSERT INTO public.vehicle_holds(vehicle_id,sale_id,started_at,expires_at) VALUES($1,$2,now(),now()+interval '30 minutes') RETURNING id", [vehB.id, user.id])).rows[0];
    await client.query("INSERT INTO public.vehicle_proposals(vehicle_id,order_id,status) VALUES($1,$2,'pending')", [vehC.id, ordC.id]);

    const sumBefore = await store.stockSummary({ variantId: oracleVariant.id });
    assert.deepEqual(
      { available: sumBefore.available, sourceReady: sumBefore.sourceReady, held: sumBefore.held, onHand: sumBefore.onHand, incoming: sumBefore.incoming, unknown: sumBefore.unknown },
      { available: 1, sourceReady: 3, held: 2, onHand: 3, incoming: 1, unknown: 0 }
    );

    await client.query("UPDATE public.vehicle_holds SET ended_at=now(), end_reason='cancelled' WHERE id=$1", [holdB.id]);
    const sumAfterRelease = await store.stockSummary({ variantId: oracleVariant.id });
    assert.deepEqual(
      { available: sumAfterRelease.available, sourceReady: sumAfterRelease.sourceReady, held: sumAfterRelease.held, onHand: sumAfterRelease.onHand, incoming: sumAfterRelease.incoming, unknown: sumAfterRelease.unknown },
      { available: 2, sourceReady: 3, held: 1, onHand: 3, incoming: 1, unknown: 0 }
    );
    void vehA;
  } finally { await client.query('ROLLBACK'); await client.end(); }
});
