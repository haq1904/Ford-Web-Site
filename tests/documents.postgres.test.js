// Run only on a dedicated database already migrated through document revisions; fixtures roll back.
const test=require('node:test');const assert=require('node:assert/strict');const {randomUUID}=require('node:crypto');const {Client}=require('pg');const {createDocumentService}=require('../src/modules/documents/service');const {createDocumentStore}=require('../src/modules/documents/store');
test('PostgreSQL versions, snapshots and signed immutability', {skip:process.env.RUN_DOCUMENTS_DB_TEST!=='1'}, async()=>{
  assert.ok(process.env.DOCUMENTS_TEST_DATABASE_URL,'Dedicated DOCUMENTS_TEST_DATABASE_URL required');const client=new Client({connectionString:process.env.DOCUMENTS_TEST_DATABASE_URL,connectionTimeoutMillis:5000});await client.connect();await client.query('BEGIN');
  try{
 if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='documents' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128057000_documents_draft_revision.sql'),'utf8'));
    const actor=randomUUID(),customer=randomUUID(),model=randomUUID(),variant=randomUUID(),color=randomUUID(),order=randomUUID(),code=randomUUID();
    await client.query('INSERT INTO public.users (id,username,password_hash,full_name,is_active) VALUES ($1,$2,$3,$4,true)',[actor,`test_${code}`,'test-hash','Test']);
    await client.query('INSERT INTO public.customers (id,customer_type,legal_name,created_by) VALUES ($1,$2,$3,$4)',[customer,'individual','Test',actor]);
    await client.query('INSERT INTO public.vehicle_models (id,code,name,is_active) VALUES ($1,$2,$3,true)',[model,code,'Test']);
    await client.query('INSERT INTO public.vehicle_variants (id,model_id,model_code,name,is_active) VALUES ($1,$2,$3,$4,true)',[variant,model,code,'Test']);
    await client.query('INSERT INTO public.colors (id,code,name,is_active) VALUES ($1,$2,$3,true)',[color,code,'Test']);
    await client.query('INSERT INTO public.variant_colors (variant_id,color_id,is_active) VALUES ($1,$2,true)',[variant,color]);
    await client.query('INSERT INTO public.sales_orders (id,order_code,customer_id,sale_id,purchase_type,variant_id,color_id,sale_price,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',[order,code,customer,actor,'cash',variant,color,'1.00','new']);
    const db={query:(...args)=>client.query(...args),transaction:fn=>fn(client)},store=createDocumentStore(db);
    const service=createDocumentService({db,store,executeIdempotent:async({run})=>run(client),assertOrderVersion:async()=>{},assertDocumentEditable:async()=>{},assertFileAccess:async()=>{},buildSnapshot:async()=>({customer:'snapshot'}),assertDraftClauses:async()=>{},recordEvents:async()=>{}});
    const p={scope:{kind:'sale',userId:actor}};
    const doc=await service.createDocument(p,actor,randomUUID(),order,'"test"',{documentType:'contract'});
    const ver=await service.createVersion(p,actor,randomUUID(),doc.data.id,doc.etag,{});
    assert.equal(Object.hasOwn(ver.data,'dataSnapshot'),false);
    const draft=await service.updateDraft(p,actor,ver.data.id,ver.etag,{note:'draft'});assert.equal(draft.data.note,'draft');
    await assert.rejects(service.updateDraft(p,actor,ver.data.id,ver.etag,{note:'stale'}),{status:412});
    const signed=await client.query("INSERT INTO public.document_versions (document_id,version_number,is_signed,created_by) VALUES ($1,2,true,$2) RETURNING id",[doc.data.id,actor]);
    await client.query('SAVEPOINT before_signed');await assert.rejects(client.query('UPDATE public.document_versions SET draft_note=$2 WHERE id=$1',[signed.rows[0].id,'overwrite']));await client.query('ROLLBACK TO SAVEPOINT before_signed');
    const rows=await client.query('SELECT data_snapshot FROM public.document_versions WHERE id=$1',[ver.data.id]);assert.deepEqual(rows.rows[0].data_snapshot,{customer:'snapshot'});
  } finally {await client.query('ROLLBACK');await client.end()}
});
