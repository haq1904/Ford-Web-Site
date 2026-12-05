'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createOrderStore} = require('../src/modules/orders/store');
const {createOrderService} = require('../src/modules/orders/service');

test('order purchase filter is applied before count and pagination and is validated', async () => {
  const queries = [];
  const db = {query: async (sql, values) => {queries.push({sql, values}); return sql.includes('count(*)') ? {rows:[{total:11}]} : {rows:[]};}, transaction: async fn => fn({})};
  const service = createOrderService({store:createOrderStore(db),db,assertDependencies:async()=>{},assertOrderChange:async()=>{},executeIdempotent:async({run})=>run({})});
  const policy={scope:{kind:'all'},canViewPrice:true,canEditPrice:true};
  const result=await service.list(policy,{page:'2',pageSize:'10',purchaseType:'bank_loan'});
  assert.deepEqual(result.meta,{page:2,pageSize:10,total:11,totalPages:2});
  for(const query of queries) assert.match(query.sql,/o\.purchase_type = \$1/);
  assert.deepEqual(queries[1].values,['bank_loan',10,10]);
  await assert.rejects(service.list(policy,{purchaseType:'other'}),{status:422});
});
