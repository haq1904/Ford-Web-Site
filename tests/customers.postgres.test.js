// Dedicated already-migrated test database only; all fixture changes are rolled back.
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Client}=require('pg');
const {createCustomerStore}=require('../src/modules/customers/store');
const {createCustomerService}=require('../src/modules/customers/service');

test('PostgreSQL customer scope, duplicate warning and version conflict', {skip:process.env.RUN_CUSTOMERS_DB_TEST!=='1'}, async()=>{
  assert.ok(process.env.CUSTOMERS_TEST_DATABASE_URL,'CUSTOMERS_TEST_DATABASE_URL is required');
  const client=new Client({connectionString:process.env.CUSTOMERS_TEST_DATABASE_URL,connectionTimeoutMillis:5000});
  await client.connect(); await client.query('BEGIN');
  try {
    if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='customers' AND column_name='version'")).rowCount) await client.query(require('node:fs').readFileSync(require('node:path').join(__dirname, '../supabase/migrations/20261128050000_customer_version.sql'), 'utf8'));
    const user1=randomUUID(), user2=randomUUID(), suffix=randomUUID();
    await client.query('INSERT INTO public.users (id, username, password_hash, full_name, is_active) VALUES ($1,$2,$3,$4,true),($5,$6,$3,$4,true)',[user1,`test_${suffix}`, 'test-hash','Integration',user2,`other_${suffix}`]);
    const service=createCustomerService({store:createCustomerStore(client)});
    const makePolicy=userId=>({scope:{kind:'createdBy',userId},visibleFields:['phone'],writeFields:['customerType','legalName','phone']});
    const phone=suffix.slice(0,16);
    const first=await service.create(makePolicy(user1),user1,{customerType:'individual',legalName:'Khach test',phone});
    const duplicate=await service.duplicate(makePolicy(user2),{phone});
    assert.deepEqual(duplicate,{hasPossibleDuplicate:true,matchTypes:['phone'],canOpenCustomer:false});
    await assert.rejects(service.get(makePolicy(user2),first.data.id),{status:404});
    const updated=await service.update(makePolicy(user1),first.data.id,{legalName:'New'},first.etag);
    assert.notEqual(updated.etag,first.etag);
    await assert.rejects(service.update(makePolicy(user1),first.data.id,{legalName:'Old'},first.etag),{status:412});
    const list=await service.list(makePolicy(user1),{q:'New'});
    assert.equal(list.data.some(row=>row.id===first.data.id),true);
    const partialPhone=phone.slice(0,8);
    const byPhone=await service.list(makePolicy(user1),{q:partialPhone});
    assert.equal(byPhone.data.some(row=>row.id===first.data.id),true);
    const hiddenPhone={...makePolicy(user1),visibleFields:[]};
    const hiddenSearch=await service.list(hiddenPhone,{q:partialPhone});
    assert.equal(hiddenSearch.data.some(row=>row.id===first.data.id),false);
    const otherSearch=await service.list(makePolicy(user2),{q:partialPhone});
    assert.equal(otherSearch.data.some(row=>row.id===first.data.id),false);
  } finally { await client.query('ROLLBACK'); await client.end(); }
});
