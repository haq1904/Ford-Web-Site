const test=require('node:test');const assert=require('node:assert/strict');
const {Client}=require('pg');const {randomUUID}=require('node:crypto');
const {createFinanceStore}=require('../src/modules/finance/store');
const {createFinanceService}=require('../src/modules/finance/service');
test('external invoice request and completion are transactional in PostgreSQL',{skip:process.env.RUN_FINANCE_DB_TEST!=='1'},async()=>{
 assert.ok(process.env.FINANCE_TEST_DATABASE_URL,'Requires isolated database with finance revision migration');
 const client=new Client({connectionString:process.env.FINANCE_TEST_DATABASE_URL,connectionTimeoutMillis:10000});await client.connect();await client.query('BEGIN');
 try{
  if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='bank_loans' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128056000_finance_revisions.sql'),'utf8'));
  const code=randomUUID();
  const actor=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`f_${code}`,'hash','Test'])).rows[0].id;
  const model=(await client.query('INSERT INTO public.vehicle_models(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`m_${code}`,'Model'])).rows[0].id;
  const variant=(await client.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model,`v_${code}`,'Variant'])).rows[0].id;
  const color=(await client.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`c_${code}`,'Color'])).rows[0].id;
  await client.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant,color]);
  const customer=(await client.query("INSERT INTO public.customers(customer_type,legal_name,created_by) VALUES('individual',$1,$2) RETURNING id",['Customer',actor])).rows[0].id;
  const order=(await client.query("INSERT INTO public.sales_orders(order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,'cash',$4,$5,100,'new') RETURNING id",[`o_${code}`,customer,actor,variant,color])).rows[0].id;
  const store=createFinanceStore({query:(...args)=>client.query(...args)});
  const service=createFinanceService({store,authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewField:async()=>false,idempotency:{async run(_ctx,fn){return fn(client);}},recordAudit:async()=>{},recordEvent:async()=>{},invoiceInitialStatus:'pending',invoiceTransition:async()=>({status:'completed',invoiceStatus:'issued'})});
  const req=await service.createRequest(actor,order,{},randomUUID());assert.equal(req.data.status,'pending');
  const completed=await service.decide(actor,req.data.id,'complete',{invoiceNumber:'INV-TEST',issuedDate:'2026-01-01'},randomUUID(),req.etag);
  assert.equal(completed.data.invoice.invoiceNumber,'INV-TEST');assert.equal(completed.data.request.status,'completed');
  const invoices=await service.listInvoices(actor,order,{});assert.equal(invoices.meta.total,1);
 }finally{await client.query('ROLLBACK');await client.end();}
});
