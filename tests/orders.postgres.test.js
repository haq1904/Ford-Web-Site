// Run only with a dedicated database already migrated through order revisions; rollback fixtures.
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {Client}=require('pg');
const {createOrderStore}=require('../src/modules/orders/store');const {createOrderService}=require('../src/modules/orders/service');
test('PostgreSQL order creation and stale revision', {skip:process.env.RUN_ORDERS_DB_TEST!=='1'}, async()=>{
  assert.ok(process.env.ORDERS_TEST_DATABASE_URL,'ORDERS_TEST_DATABASE_URL required');const client=new Client({connectionString:process.env.ORDERS_TEST_DATABASE_URL,connectionTimeoutMillis:5000});await client.connect();await client.query('BEGIN');
  try{
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='sales_orders' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128052000_order_versions.sql'), 'utf8'));
    const u=randomUUID(),customer=randomUUID(),model=randomUUID(),variant=randomUUID(),color=randomUUID(),code=randomUUID();
    await client.query('INSERT INTO public.users (id,username,password_hash,full_name,is_active) VALUES ($1,$2,$3,$4,true)',[u,`test_${code}`,'test-hash','Test']);
    await client.query('INSERT INTO public.customers (id,customer_type,legal_name,created_by) VALUES ($1,$2,$3,$4)',[customer,'individual','Test',u]);
    await client.query('INSERT INTO public.vehicle_models (id,code,name,is_active) VALUES ($1,$2,$3,true)',[model,code,'Test']);
    await client.query('INSERT INTO public.vehicle_variants (id,model_id,model_code,name,is_active) VALUES ($1,$2,$3,$4,true)',[variant,model,code,'Test']);
    await client.query('INSERT INTO public.colors (id,code,name,is_active) VALUES ($1,$2,$3,true)',[color,code,'Test']);
    await client.query('INSERT INTO public.variant_colors (variant_id,color_id,is_active) VALUES ($1,$2,true)',[variant,color]);
    const db={query:(...args)=>client.query(...args),transaction:fn=>fn(client)},store=createOrderStore(db);
    const service=createOrderService({store,db,assertDependencies:async()=>{},assertOrderChange:async()=>{},executeIdempotent:async({run})=>run(client)});
    const policy={scope:{kind:'sale',userId:u},canViewPrice:true,canEditPrice:true};
    const created=await service.create(policy,u,randomUUID(),{customerId:customer,purchaseType:'cash',variantId:variant,colorId:color,salePrice:'900000000.00',items:[{itemType:'accessory',description:'Test',quantity:'2',unitPrice:'10.25'}]});
    assert.equal(created.data.status,'new');assert.equal((await service.listItems(policy,created.data.id))[0].amount,'20.50');
    await service.update(policy,u,created.data.id,created.etag,{note:'Test'});
    await assert.rejects(service.update(policy,u,created.data.id,created.etag,{note:'Stale'}),{status:412});
    const allocations=await client.query('SELECT count(*)::int AS total FROM public.vehicle_allocations WHERE order_id=$1',[created.data.id]);assert.equal(allocations.rows[0].total,0);
  }finally{await client.query('ROLLBACK');await client.end()}
});
