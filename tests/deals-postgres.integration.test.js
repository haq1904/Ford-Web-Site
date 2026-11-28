const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const {createDealStore}=require('../src/modules/deals/store');

test('deal store creates history and prevents stale changes in PostgreSQL',{skip:process.env.RUN_DEALS_DB_TEST!=='1'},async()=>{
 assert.ok(process.env.DEALS_TEST_DATABASE_URL,'Use a dedicated database with the proposed migration already applied');
 const client=new Client({connectionString:process.env.DEALS_TEST_DATABASE_URL,connectionTimeoutMillis:10000});await client.connect();await client.query('BEGIN');
 const db={query:(...args)=>client.query(...args),async transaction(fn){await client.query('SAVEPOINT deal_test');try{const value=await fn(client);await client.query('RELEASE SAVEPOINT deal_test');return value;}catch(e){await client.query('ROLLBACK TO SAVEPOINT deal_test');throw e;}}};
 try{
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='deals' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128051000_deals_revision.sql'), 'utf8'));
  const actor=(await client.query('INSERT INTO public.users(username,password_hash,full_name,is_active) VALUES($1,$2,$3,true) RETURNING id',[`deal_test_${randomUUID()}`,'hash','Test'])).rows[0].id;
  const store=createDealStore(db);
  const row=await store.create(actor,{contactPhone:'0900000999'},async()=>true);
  assert.equal(row.assigned_sale_id,actor);assert.equal(row.status,'new');
  const h=await store.history(row.id,actor,'own',20,0);assert.equal(h.total,1);assert.equal(h.rows[0].action,'created');
  const list=await store.list({actorId:actor,scope:'own',pageSize:20,offset:0});assert.ok(list.rows.some(x=>x.id===row.id));
  const first=await store.change({id:row.id,actorId:actor,scope:'own',expected:String(row.version),body:{contactPhone:'0900000998'},verifyCustomer:async()=>true});assert.equal(first.kind,'ok');
  const stale=await store.change({id:row.id,actorId:actor,scope:'own',expected:String(row.version),body:{contactPhone:'0900000997'},verifyCustomer:async()=>true});assert.equal(stale.kind,'conflict');
 }finally{await client.query('ROLLBACK');await client.end();}
});
