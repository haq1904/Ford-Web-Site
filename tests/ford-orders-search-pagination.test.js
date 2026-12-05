'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createFordOrderStore} = require('../src/modules/ford-orders/store');
const {validateListQuery} = require('../src/modules/ford-orders/validation');

test('ford order search and date filter apply before count and pagination', async () => {
  const queries=[];
  const db={query:async(sql,values)=>{queries.push({sql,values});return sql.includes('count(*)')?{rows:[{total:11}]}:{rows:[]};}};
  const query=validateListQuery({q:'ranger',from:'2026-03-01',to:'2026-03-31',page:'2',pageSize:'10'});
  const result=await createFordOrderStore(db).list(null,query);
  assert.equal(result.total,11);
  for(const {sql} of queries){assert.match(sql,/request_date >= \$1::date/);assert.match(sql,/request_date <= \$2::date/);assert.match(sql,/position\(lower\(\$3\)/);assert.match(sql,/ford_order_request_items/);}
  assert.deepEqual(queries[1].values,['2026-03-01','2026-03-31','ranger',10,10]);
  assert.throws(()=>validateListQuery({q:'x'.repeat(201)}),{status:422});
});
