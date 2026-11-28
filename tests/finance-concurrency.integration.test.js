// Only run against a disposable, migrated test database. This test commits uniquely
// named synthetic fixtures so two connections can see them, then deletes those fixtures.
const test=require('node:test');const assert=require('node:assert/strict');const {Client}=require('pg');const {randomUUID}=require('node:crypto');
const {createFinanceStore}=require('../src/modules/finance/store');const {createFinanceService}=require('../src/modules/finance/service');
test('two concurrent PUTs cannot create two loans',{skip:process.env.RUN_FINANCE_CONCURRENCY_TEST!=='1'},async()=>{
 assert.ok(process.env.FINANCE_TEST_DATABASE_URL,'Requires a disposable migrated test database');
 const conn=process.env.FINANCE_TEST_DATABASE_URL;const setup=new Client({connectionString:conn});const a=new Client({connectionString:conn});const b=new Client({connectionString:conn});
 await Promise.all([setup.connect(),a.connect(),b.connect()]);let fixture,committed=false;
 try{
  await setup.query('BEGIN');const code=randomUUID();
  const actor=(await setup.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`fc_${code}`,'hash','Test'])).rows[0].id;
  const model=(await setup.query('INSERT INTO public.vehicle_models(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`m_${code}`,'Model'])).rows[0].id;
  const variant=(await setup.query('INSERT INTO public.vehicle_variants(model_id,model_code,name,is_active) VALUES($1,$2,$3,true) RETURNING id',[model,`v_${code}`,'Variant'])).rows[0].id;
  const color=(await setup.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING id',[`c_${code}`,'Color'])).rows[0].id;
  await setup.query('INSERT INTO public.variant_colors(variant_id,color_id,is_active) VALUES($1,$2,true)',[variant,color]);
  const customer=(await setup.query("INSERT INTO public.customers(customer_type,legal_name,created_by) VALUES('individual',$1,$2) RETURNING id",['Test',actor])).rows[0].id;
  const order=(await setup.query("INSERT INTO public.sales_orders(order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES($1,$2,$3,'bank_loan',$4,$5,100,'new') RETURNING id",[`o_${code}`,customer,actor,variant,color])).rows[0].id;
  fixture={actor,model,variant,color,customer,order};await setup.query('COMMIT');committed=true;
  function service(client){const store=createFinanceStore({query:(...args)=>client.query(...args)});return createFinanceService({store,authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewField:async()=>false,recordAudit:async()=>{},recordEvent:async()=>{},loanTransition:async()=>true,idempotency:{async run(_ctx,fn){await client.query('BEGIN');try{const result=await fn(client);await client.query('COMMIT');return result;}catch(error){await client.query('ROLLBACK');throw error;}}}});}
  const first=service(a),second=service(b);const initial=await first.getLoan(actor,order);assert.equal(initial.data,null);
  const outcomes=await Promise.allSettled([first.putLoan(actor,order,{status:'reviewing'},initial.etag,randomUUID()),second.putLoan(actor,order,{status:'reviewing'},initial.etag,randomUUID())]);
  assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,1);assert.equal(outcomes.find(x=>x.status==='rejected').reason.code,'VERSION_CONFLICT');
  assert.equal(Number((await setup.query('SELECT count(*) AS count FROM public.bank_loans WHERE order_id=$1',[order])).rows[0].count),1);
 }finally{
  if(!committed)await setup.query('ROLLBACK').catch(()=>{});
  if(committed){await setup.query('BEGIN');try{await setup.query('DELETE FROM public.bank_loans WHERE order_id=$1',[fixture.order]);await setup.query('DELETE FROM public.sales_orders WHERE id=$1',[fixture.order]);await setup.query('DELETE FROM public.customers WHERE id=$1',[fixture.customer]);await setup.query('DELETE FROM public.variant_colors WHERE variant_id=$1 AND color_id=$2',[fixture.variant,fixture.color]);await setup.query('DELETE FROM public.vehicle_variants WHERE id=$1',[fixture.variant]);await setup.query('DELETE FROM public.colors WHERE id=$1',[fixture.color]);await setup.query('DELETE FROM public.vehicle_models WHERE id=$1',[fixture.model]);await setup.query('DELETE FROM public.users WHERE id=$1',[fixture.actor]);await setup.query('COMMIT');}catch(error){await setup.query('ROLLBACK');throw error;}}
  await Promise.all([setup.end(),a.end(),b.end()]);
 }
});
