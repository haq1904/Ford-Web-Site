const test = require('node:test');
const assert = require('node:assert/strict');
const { createOrderStore } = require('../src/modules/orders/store');

test('order configuration changes lock old and new queues before the order in stable order', async () => {
  const queries=[];
  const tx={query:async(sql,args)=>{
    queries.push({sql,args});
    if(sql.includes('pg_advisory'))return {rows:[{}]};
    return {rows:[{id:'order',variant_id:'z',color_id:'one'}]};
  }};
  const store=createOrderStore(tx);
  await store.get({kind:'all'},'order',tx,true,{variantId:'a'});
  assert.equal(queries.length,4);
  assert.doesNotMatch(queries[0].sql,/FOR UPDATE/);
  assert.deepEqual(queries.slice(1,3).map(q=>q.args),[['a','one'],['z','one']]);
  assert.match(queries[3].sql,/FOR UPDATE/);
});

test('order change fails when configuration changes during lock acquisition', async () => {
  let reads=0;
  const tx={query:async(sql)=>sql.includes('pg_advisory')?{rows:[]}:{rows:[{id:'order',variant_id:++reads===1?'a':'b',color_id:'one'}]}};
  await assert.rejects(createOrderStore(tx).get({kind:'all'},'order',tx,true,{}),{status:409,code:'QUEUE_CHANGED'});
});
