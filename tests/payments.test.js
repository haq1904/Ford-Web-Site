const test=require('node:test');const assert=require('node:assert/strict');
const {createPaymentService,amount}=require('../src/modules/payments/service');
const {createPaymentRouter}=require('../src/modules/payments/router');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', accountant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', order='cccccccc-cccc-4ccc-8ccc-cccccccccccc', payment='dddddddd-dddd-4ddd-8ddd-dddddddddddd', key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
function setup({type='deposit',mayReadEvidence=false,authorizeOrder=async()=>true,verifyFile=async()=>true}={}){
 let row={id:payment,created_at:'2026-01-01',updated_at:'2026-01-01',order_id:order,payment_type:type,amount:'50000000.00',payment_date:null,method:null,evidence_file_id:null,requested_by:sale,status:'pending',note:null,version:'1'};let decisions=0;const cache=new Map();
 const store={async get(){return {...row};},async create(_tx,actor,_order,data){row={...row,requested_by:actor,payment_type:data.paymentType,amount:data.amount,evidence_file_id:data.evidenceFileId??null};return {...row};},async decide(_tx,actor,_id,status,body){decisions++;row={...row,status,version:'2'};return {request:{...row},confirmation:{id:payment,created_at:'2026',payment_request_id:payment,decision:status,confirmed_amount:body.confirmedAmount??null,actor_id:actor,reason:body.reason??null,evidence_note:null,decided_at:'2026'}};}};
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
test('deny missing mandatory integrations and missing version',async()=>{
 assert.throws(()=>createPaymentService({}),/require/);assert.throws(()=>createPaymentRouter({}),/requires/);
 const {service}=setup();await assert.rejects(()=>service.decide(accountant,payment,'reject',{reason:'missing receipt'},undefined,key),{status:428});
});
