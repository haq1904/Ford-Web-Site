const test=require('node:test');const assert=require('node:assert/strict');
const {createPaymentService,amount}=require('../src/modules/payments/service');
const {createPaymentRouter}=require('../src/modules/payments/router');
const {createPaymentStore}=require('../src/modules/payments/store');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', accountant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', order='cccccccc-cccc-4ccc-8ccc-cccccccccccc', payment='dddddddd-dddd-4ddd-8ddd-dddddddddddd', key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
function setup({type='deposit',mayReadEvidence=false,authorizeOrder=async()=>true,verifyFile=async()=>true,alreadyConfirmed=false}={}){
 let row={id:payment,created_at:'2026-01-01',updated_at:'2026-01-01',order_id:order,payment_type:type,amount:'50000000.00',payment_date:null,method:null,evidence_file_id:null,requested_by:sale,status:'pending',note:null,version:'1'};let decisions=0;const cache=new Map();
 const store={async get(){return {...row};},async lockOrderForPayment(){return true;},async lockPaymentForFinancialWrite(){return {...row};},async hasExpiredOpenHold(){return false;},async hasOtherConfirmedDeposit(){return alreadyConfirmed;},async create(_tx,actor,_order,data){row={...row,requested_by:actor,payment_type:data.paymentType,amount:data.amount,evidence_file_id:data.evidenceFileId??null};return {...row};},async decide(_tx,actor,_id,status,body){decisions++;row={...row,status,version:'2'};return {request:{...row},confirmation:{id:payment,created_at:'2026',payment_request_id:payment,decision:status,confirmed_amount:body.confirmedAmount??null,actor_id:actor,reason:body.reason??null,evidence_note:null,decided_at:'2026'}};}};
 const deps={store,authorize:async(actor,action)=>actor===sale&&['create','read'].includes(action)?'own':actor===accountant?'all':null,authorizeOrder,verifyFile,canViewEvidence:async()=>mayReadEvidence,recordAudit:async()=>{},recordEvent:async()=>{},idempotency:{async run(ctx,fn){const k=ctx.actorId+ctx.key;if(!cache.has(k))cache.set(k,await fn({}));return cache.get(k);}}};
 return {service:createPaymentService(deps),count:()=>decisions};
}
test('money uses exact decimal strings and enforces numeric(18,2)',()=>{
 assert.equal(amount('9999999999999999.99'),'9999999999999999.99');assert.equal(amount('1.1'),'1.10');
 for(const bad of ['0','-1','1e6','1.001','10000000000000000',3.5])assert.throws(()=>amount(bad),{status:422});
});
test('sale cannot confirm; repeated confirm returns one result and mismatches are rejected',async()=>{
 const {service,count}=setup();const header=`"${payment}:1"`;
 await assert.rejects(()=>service.decide(sale,payment,'confirm',{confirmedAmount:'50000000.00'},header,key),{status:403});
 await assert.rejects(()=>service.decide(accountant,payment,'confirm',{confirmedAmount:'1.00'},header,key),{status:422,code:'BUSINESS_RULE_UNMET'});
 const a=await service.decide(accountant,payment,'confirm',{confirmedAmount:'50000000.00'},header,key);
 const b=await service.decide(accountant,payment,'confirm',{confirmedAmount:'50000000.00'},header,key);
 assert.deepEqual(a,b);assert.equal(count(),1);assert.equal(a.data.request.status,'confirmed');
});
test('accountant cannot confirm a second deposit but can reject a new request',async()=>{
 const a=setup({alreadyConfirmed:true});
 await assert.rejects(()=>a.service.decide(accountant,payment,'confirm',{confirmedAmount:'50000000'},`"${payment}:1"`,key),{status:409,code:'DEPOSIT_ALREADY_CONFIRMED'});
 assert.equal(a.count(),0);
 const b=setup({alreadyConfirmed:true});
 assert.equal((await b.service.decide(accountant,payment,'reject',{reason:'Sai chung tu'},`"${payment}:1"`,key)).data.request.status,'rejected');
});
test('reference checks deny unauthorized order and file; evidence is hidden',async()=>{
 const denied=setup({authorizeOrder:async()=>false});
 await assert.rejects(()=>denied.service.create(sale,order,{paymentType:'deposit',amount:'1.00'},key),{status:404});
 const blocked=setup({verifyFile:async()=>false});
 await assert.rejects(()=>blocked.service.create(sale,order,{paymentType:'deposit',amount:'1.00',evidenceFileId:payment},key),{status:404});
 const ok=setup();const created=await ok.service.create(sale,order,{paymentType:'deposit',amount:'1.00'},key);
 assert.equal(Object.hasOwn(created.data,'evidenceFileId'),false);
});
test('bank disbursement is blocked until approved loan workflow is provided',async()=>{
 const {service,count}=setup({type:'bank_disbursement'});
 await assert.rejects(()=>service.decide(accountant,payment,'confirm',{confirmedAmount:'50000000'},`"${payment}:1"`,key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});assert.equal(count(),0);
});
test('full payment may be submitted and is only recorded as received after accountant confirmation',async()=>{
 const {service}=setup({type:'full'});
 const requested=await service.create(sale,order,{paymentType:'full',amount:'50000000'},key);
 assert.equal(requested.data.paymentType,'full');
 assert.equal(requested.data.status,'pending');
 const confirmed=await service.decide(accountant,payment,'confirm',{confirmedAmount:'50000000'},requested.etag,'11111111-1111-4111-8111-111111111111');
 assert.equal(confirmed.data.request.status,'confirmed');
});
test('deny missing mandatory integrations and missing version',async()=>{
 assert.throws(()=>createPaymentService({}),/require/);assert.throws(()=>createPaymentRouter({}),/requires/);
 const {service}=setup();await assert.rejects(()=>service.decide(accountant,payment,'reject',{reason:'missing receipt'},undefined,key),{status:428});
});
test('refund mutations are unavailable by default until the workflow is explicitly enabled',async()=>{
 const {service}=setup();
 await assert.rejects(()=>service.createAdjustment(accountant,payment,{},key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
 await assert.rejects(()=>service.decideAdjustment(accountant,payment,'approve',{},undefined,key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
 await assert.rejects(()=>service.settleAdjustment(accountant,payment,{},undefined,key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
});
test('approved adjustment workflow requires manager approval before accountant settlement and preserves ETag sequencing',async()=>{
 const manager='ffffffff-ffff-4fff-8fff-ffffffffffff', adjustment='11111111-1111-4111-8111-111111111111';
 let row={id:payment,order_id:order,status:'confirmed',amount:'50000000.00'};let adj=null;const locks=[];const cache=new Map();
 const store={
  async get(){return {...row,created_at:'2026',updated_at:'2026',payment_type:'deposit',payment_date:null,method:null,evidence_file_id:null,requested_by:sale,note:null,version:'1'};},
  async lockPaymentForFinancialWrite(){locks.push('order,payment');return {...row};},
  async hasValidConfirmation(){return true;},
  async wouldExceedAdjustmentAmount(){return false;},
  async createAdjustment(_tx,paymentRequestId,data){adj={id:adjustment,created_at:'2026',updated_at:'2026',payment_request_id:paymentRequestId,order_id:order,amount:data.amount,adjustment_type:data.adjustmentType,reason:data.reason,decision_reason:null,approved_by:null,accountant_id:null,status:'pending',decided_at:null,settled_at:null,version:'1'};return {...adj};},
  async lockAdjustmentForWrite(){locks.push('adjustment');return adj&&{...adj};},
  async decideAdjustment(_tx,old,status,actor,reason){adj={...old,status,approved_by:actor,decision_reason:reason,decided_at:'2026-01-02',version:String(Number(old.version)+1)};return {...adj};},
  async settleAdjustment(_tx,old,actor){adj={...old,status:'settled',accountant_id:actor,settled_at:'2026-01-03',version:String(Number(old.version)+1)};return {...adj};},
 };
 const service=createPaymentService({store,enableRefundWorkflow:true,authorize:async(actor,action)=>actor===sale&&['read','adjust.create'].includes(action)?'own':actor===manager&&['read','adjust.decide'].includes(action)?'all':actor===accountant&&['read','adjust.settle'].includes(action)?'all':null,authorizeOrder:async()=>true,verifyFile:async()=>true,canViewEvidence:async()=>false,recordAudit:async()=>{},recordEvent:async()=>{},idempotency:{async run(ctx,fn){const k=`${ctx.actorId}:${ctx.key}`;if(!cache.has(k))cache.set(k,await fn({}));return cache.get(k);}}});
 const created=await service.createAdjustment(sale,payment,{adjustmentType:'refund',amount:'1.00',reason:'Khach huy'},'22222222-2222-4222-8222-222222222222');
 await assert.rejects(()=>service.settleAdjustment(accountant,adjustment,{},created.etag,'33333333-3333-4333-8333-333333333333'),{status:409,code:'INVALID_TRANSITION'});
 const approved=await service.decideAdjustment(manager,adjustment,'approve',{},created.etag,'44444444-4444-4444-8444-444444444444');
 const settled=await service.settleAdjustment(accountant,adjustment,{},approved.etag,'55555555-5555-4555-8555-555555555555');
 assert.equal(settled.data.status,'settled');assert.equal(settled.data.settledAt,'2026-01-03');assert.equal(settled.data.adjustmentType,'refund');assert.ok(locks.includes('order,payment'));assert.ok(locks.filter(x=>x==='adjustment').length>=2);
});
test('financial writers lock queue before sales order and payment request',async()=>{
 const queries=[];const tx={query:async sql=>{queries.push(sql);return {rows:[{id:payment,order_id:order,variant_id:'variant',color_id:'color',status:'confirmed',version:'1'}]};}};
 const store=createPaymentStore({query:async()=>({rows:[]})});await store.lockPaymentForFinancialWrite(tx,payment);
 assert.equal(queries.length,4);assert.doesNotMatch(queries[0],/FOR UPDATE/);assert.match(queries[1],/pg_advisory_xact_lock/);assert.match(queries[2],/FOR UPDATE OF o/i);assert.match(queries[3],/FROM public\.payment_requests p WHERE p\.id=\$1 FOR UPDATE OF p/i);
});
test('payment write fails if order configuration changes while waiting for queue lock',async()=>{
 let call=0;
 const tx={query:async()=>{call++;return {rows:[{order_id:order,variant_id:call===3?'changed':'variant',color_id:'color'}]};}};
 const store=createPaymentStore({query:async()=>({rows:[]})});
 await assert.rejects(()=>store.lockPaymentForFinancialWrite(tx,payment),{status:409,code:'QUEUE_CHANGED'});
 assert.equal(call,3);
});
test('rejected refund records the correct event and cannot be settled',async()=>{
 const events=[];const adjustment='11111111-1111-4111-8111-111111111111';
 let row={id:adjustment,payment_request_id:payment,order_id:order,status:'pending',version:'1'};
 const store={async lockAdjustmentForWrite(){return {...row};},async decideAdjustment(_tx,_old,status,actor,reason){row={...row,status,approved_by:actor,decision_reason:reason,version:'2'};return {...row};}};
 const service=createPaymentService({store,enableRefundWorkflow:true,authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewEvidence:async()=>false,recordAudit:async(_tx,event)=>events.push(event.action),recordEvent:async()=>{},idempotency:{async run(_ctx,fn){return fn({});}}});
 const result=await service.decideAdjustment(accountant,adjustment,'reject',{reason:'Sai thong tin'},`"${adjustment}:1"`,key);
 assert.equal(result.data.status,'rejected');assert.deepEqual(events,['payment.adjustment.rejected']);
 await assert.rejects(()=>service.settleAdjustment(accountant,adjustment,{},result.etag,key),{status:409,code:'INVALID_TRANSITION'});
});
test('refund creation blocks an ambiguous or mismatched historic confirmation',async()=>{
 let writes=0;const store={async lockPaymentForFinancialWrite(){return {id:payment,order_id:order,status:'confirmed'};},async hasValidConfirmation(){return false;},async createAdjustment(){writes++;}};
 const service=createPaymentService({store,enableRefundWorkflow:true,authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewEvidence:async()=>false,recordAudit:async()=>{},recordEvent:async()=>{},idempotency:{async run(_ctx,fn){return fn({});}}});
 await assert.rejects(()=>service.createAdjustment(sale,payment,{adjustmentType:'refund',amount:'1.00',reason:'Khach huy'},key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
 assert.equal(writes,0);
});
test('historic confirmation check requires exactly one positive matching confirmation',async()=>{
 let query;const store=createPaymentStore({query:async()=>({rows:[]})});
 const valid=await store.hasValidConfirmation({async query(sql,args){query={sql,args};return {rows:[{valid:true}]};}},payment);
 assert.equal(valid,true);assert.deepEqual(query.args,[payment]);
 assert.match(query.sql,/COUNT\(pc\.id\)=1/);assert.match(query.sql,/pc\.confirmed_amount=p\.amount AND pc\.confirmed_amount>0/);
});
