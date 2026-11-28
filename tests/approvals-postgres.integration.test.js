const test=require('node:test');const assert=require('node:assert/strict');
const {Client}=require('pg');const {randomUUID}=require('node:crypto');const {createApprovalStore}=require('../src/modules/approvals/store');const {createApprovalService}=require('../src/modules/approvals/service');
test('approval create and decide using PostgreSQL transaction',{skip:process.env.RUN_APPROVALS_DB_TEST!=='1'},async()=>{
 assert.ok(process.env.APPROVALS_TEST_DATABASE_URL,'Requires isolated database with approval migration');const client=new Client({connectionString:process.env.APPROVALS_TEST_DATABASE_URL,connectionTimeoutMillis:10000});await client.connect();await client.query('BEGIN');
 try{
 if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='approval_requests' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128059000_approval_revision.sql'),'utf8'));
  const actor=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`ap_${randomUUID()}`,'hash','Test'])).rows[0].id;
  const deal=(await client.query("INSERT INTO public.deals(contact_phone,assigned_sale_id,status,created_by) VALUES('0900000000',$1,'new',$1) RETURNING id",[actor])).rows[0].id;
  const store=createApprovalStore({query:(...args)=>client.query(...args)});
  const service=createApprovalService({store,authorize:async()=> 'all',authorizeReferences:async()=>true,approveType:async()=>true,approveDecision:async()=>true,states:{pending:'pending',approved:'approved',rejected:'rejected'},idempotency:{async run(_ctx,fn){return fn(client);}},recordAudit:async()=>{},recordEvent:async()=>{}});
  const created=await service.create(actor,{requestType:'transfer',dealId:deal,reason:'test'},randomUUID());assert.equal(created.data.status,'pending');
  const decided=await service.decide(actor,created.data.id,'approve',{reason:'ok'},randomUUID(),created.etag);assert.equal(decided.data.status,'approved');assert.equal(decided.data.decisionBy,actor);
  const list=await service.list(actor,{dealId:deal});assert.equal(list.meta.total,1);
 }finally{await client.query('ROLLBACK');await client.end();}
});
