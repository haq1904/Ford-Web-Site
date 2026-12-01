const test = require('node:test');
const assert = require('node:assert/strict');
const { createApprovalHooks } = require('../src/modules/order-workflow/approval-hooks');

const order = {id:'order',variant_id:'variant',color_id:'color'};
test('approval requires confirmed funds before it can allocate the held car',async()=>{
  const hooks=createApprovalHooks(); let calls=0;
  const tx={async query(){calls++;return {rowCount:0,rows:[]};}};
  await assert.rejects(hooks.beforeApprove(tx,{actor:'accountant',order,stepNo:1}), e=>e.code==='BUSINESS_RULE_UNMET');
  assert.equal(calls,1);
});
test('expired holds never turn into allocations',async()=>{
  const hooks=createApprovalHooks(), queries=[];
  const tx={async query(sql){queries.push(sql);if(sql.includes('payment_requests'))return {rowCount:1,rows:[{}]};if(sql.includes('UNION SELECT'))return {rows:[{vehicle_id:'vehicle'}]};if(sql.includes('FROM public.vehicle_holds h'))return {rows:[{id:'hold',vehicle_id:'vehicle',expired:true}]};return {rows:[{}],rowCount:1};}};
  await assert.rejects(hooks.beforeApprove(tx,{actor:'accountant',order,stepNo:1}), e=>e.status===409);
  assert.ok(!queries.some(q=>q.includes('INSERT INTO public.vehicle_allocations')));
  assert.ok(queries.findIndex(q=>q.includes('vehicles WHERE id=$1 FOR UPDATE'))<queries.findIndex(q=>q.includes('FROM public.vehicle_holds h')));
});
test('valid confirmed payment transfers the open hold to an allocation',async()=>{
  const hooks=createApprovalHooks(), queries=[];
  const tx={async query(sql){queries.push(sql);
    if(sql.includes('JOIN public.payment_confirmations'))return {rowCount:1,rows:[{}]};
    if(sql.includes('UNION SELECT'))return {rows:[{vehicle_id:'vehicle'}]};
    if(sql.includes('FROM public.vehicle_holds h'))return {rows:[{id:'hold',vehicle_id:'vehicle',expired:false}]};
    if(sql.includes('SELECT 1 FROM public.vehicle_allocations'))return {rowCount:0,rows:[]};
    if(sql==='SELECT * FROM public.vehicles WHERE id=$1')return {rows:[{variant_id:'variant',color_id:'color',availability_status:'available'}]};
    return {rows:[{}],rowCount:1};
  }};
  assert.equal(await hooks.beforeApprove(tx,{actor:'accountant',order,stepNo:1}),true);
  assert.ok(queries.findIndex(q=>q.includes('UPDATE public.vehicle_holds SET ended_at'))<queries.findIndex(q=>q.includes('INSERT INTO public.vehicle_allocations')));
  assert.ok(queries.some(q=>q.includes('INSERT INTO public.vehicle_status_history')));
});
test('admin approval without an allocation requires processing the vehicle proposal',async()=>{
  const hooks=createApprovalHooks();
  await assert.rejects(hooks.beforeApprove({query:async()=>({rowCount:0})},{actor:'admin',order,stepNo:2}), e=>e.code==='BUSINESS_RULE_UNMET');
});
test('rejection cannot silently bypass a pending allocation exception',async()=>{
  const hooks=createApprovalHooks();const queries=[];
  const tx={async query(sql){queries.push(sql);return sql.includes('vehicle_proposal_exceptions')?{rowCount:1,rows:[{}]}:{rows:[],rowCount:0};}};
  await assert.rejects(hooks.beforeReject(tx,{actor:'manager',order,reason:'reason'}),e=>e.status===409);
  assert.ok(!queries.some(q=>q.startsWith('UPDATE')));
});
test('director approval (step 3) blocks bank_loan orders without reviewing or approved bank loan',async()=>{
  const hooks=createApprovalHooks();
  const loanOrder={...order,purchase_type:'bank_loan'};
  const queries=[];
  const missingTx={async query(sql,args){queries.push({sql,args});return {rowCount:0,rows:[]};}};
  await assert.rejects(hooks.beforeApprove(missingTx,{actor:'manager',order:loanOrder,stepNo:3}),e=>e.status===422&&e.code==='BUSINESS_RULE_UNMET');
  assert.equal(queries.length,1);
  assert.match(queries[0].sql,/FROM public\.bank_loans WHERE order_id=\$1 AND status IN \('reviewing','approved'\)/);
  assert.deepEqual(queries[0].args,[loanOrder.id]);
});
test('director approval (step 3) allows bank_loan with reviewing/approved loan and allows cash orders without querying bank_loans',async()=>{
  const hooks=createApprovalHooks();
  const loanOrder={...order,purchase_type:'bank_loan'};
  const cashOrder={...order,purchase_type:'cash'};
  const loanTx={async query(){return {rowCount:1,rows:[{}]};}};
  assert.equal(await hooks.beforeApprove(loanTx,{actor:'manager',order:loanOrder,stepNo:3}),true);
  let cashQueries=0;
  const cashTx={async query(){cashQueries++;return {rowCount:0,rows:[]};}};
  assert.equal(await hooks.beforeApprove(cashTx,{actor:'manager',order:cashOrder,stepNo:3}),true);
  assert.equal(cashQueries,0);
});
