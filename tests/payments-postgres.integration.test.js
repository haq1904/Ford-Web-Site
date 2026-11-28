const test=require('node:test');const assert=require('node:assert/strict');
const {Client}=require('pg');const {randomUUID}=require('node:crypto');const {createPaymentStore}=require('../src/modules/payments/store');
test('payment insert, lock, confirmation and visibility in PostgreSQL',{skip:process.env.RUN_PAYMENTS_DB_TEST!=='1'},async()=>{
 assert.ok(process.env.PAYMENTS_TEST_DATABASE_URL,'Requires isolated test database with payment revision migration');
 const client=new Client({connectionString:process.env.PAYMENTS_TEST_DATABASE_URL,connectionTimeoutMillis:10000});await client.connect();await client.query('BEGIN');
 try{
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='payment_requests' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128053000_payment_revision.sql'), 'utf8'));
  const code=randomUUID();
  const actor=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`pay_${code}`,'hash','Test'])).rows[0].id;
  const other=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`other_${code}`,'hash','Other'])).rows[0].id;
  const model=(await client.query('INSERT INTO public.vehicle_models(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`m_${code}`,'Model'])).rows[0].id;
  const variant=(await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model,`v_${code}`,'Variant'])).rows[0].id;
  const color=(await client.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`c_${code}`,'Color'])).rows[0].id;
  await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant,color]);
  const customer=(await client.query("INSERT INTO public.customers(customer_type,legal_name,created_by) VALUES('individual',$1,$2) RETURNING id",['Customer',actor])).rows[0].id;
  const order=(await client.query("INSERT INTO public.sales_orders(order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,'cash',$4,$5,100,'new') RETURNING id",[`o_${code}`,customer,actor,variant,color])).rows[0].id;
  const db={query:(...args)=>client.query(...args)};const store=createPaymentStore(db);
  const row=await store.create(client,actor,order,{paymentType:'deposit',amount:'99.99'});
  assert.equal(row.amount,'99.99');assert.equal(row.status,'pending');
  assert.equal(await store.get(other,'own',row.id),null);
  const locked=await store.get(actor,'all',row.id,client,true);assert.equal(locked.id,row.id);
  const result=await store.decide(client,actor,row.id,'confirmed',{confirmedAmount:'99.99'});
  assert.equal(result.request.status,'confirmed');assert.equal(result.confirmation.confirmed_amount,'99.99');assert.notEqual(String(result.request.version),String(row.version));
  const history=await store.confirmations(actor,'own',row.id,20,0);assert.equal(history.total,1);
 }finally{await client.query('ROLLBACK');await client.end();}
});
