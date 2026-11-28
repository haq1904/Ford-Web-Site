// Dedicated test database and an existing test order without a registration case.
const test=require('node:test');const assert=require('node:assert/strict');const {Client}=require('pg');
const {createRegistrationStore}=require('../src/modules/registration/store');
test('PostgreSQL unique case and revision triggers', {skip:process.env.RUN_REGISTRATION_DB_TEST!=='1'},async()=>{
 const url=process.env.REGISTRATION_TEST_DATABASE_URL; let orderId;
 assert.ok(url,'Test database required');
 const client=new Client({connectionString:url,connectionTimeoutMillis:10000});await client.connect();await client.query('BEGIN');
 const db={query:(...a)=>client.query(...a),async transaction(fn){await client.query('SAVEPOINT rtest');try{const x=await fn(client);await client.query('RELEASE SAVEPOINT rtest');return x;}catch(e){await client.query('ROLLBACK TO SAVEPOINT rtest');throw e;}}};
 try{
  if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='registration_cases' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname,'../supabase/migrations/20261128058000_registration_revision.sql'),'utf8'));
  const code=require('node:crypto').randomUUID();
  const user=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`reg_${code}`,'hash','Test'])).rows[0].id;
  const model=(await client.query('INSERT INTO public.vehicle_models(code,name,is_active) VALUES($1,$2,true) RETURNING id',[code,'Test'])).rows[0].id;
  const variant=(await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model,code,'Test'])).rows[0].id;
  const color=(await client.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING id',[code,'Test'])).rows[0].id;
  await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant,color]);
  const customer=(await client.query("INSERT INTO public.customers(customer_type,legal_name,created_by) VALUES('individual',$1,$2) RETURNING id",['Test',user])).rows[0].id;
  orderId=(await client.query("INSERT INTO public.sales_orders(order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,'cash',$4,$5,100,'new') RETURNING id",[code,customer,user,variant,color])).rows[0].id;

  const store=createRegistrationStore(db);
  const first=await db.transaction(c=>store.create(c,orderId,null));
  await assert.rejects(db.transaction(c=>store.create(c,orderId,null)),e=>e.code==='CONFLICT');
  const second=await db.transaction(c=>store.update(c,first.id,{note:'test'}));
  assert.notEqual(String(first.version),String(second.version));
  const item=await db.transaction(c=>store.createItem(c,first.id,{documentType:'test',status:'missing'}));
  const changed=await db.transaction(c=>store.updateItem(c,item.id,{status:'submitted'}));
  assert.notEqual(String(item.version),String(changed.version));
 }finally{await client.query('ROLLBACK');await client.end();}
});
