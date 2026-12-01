const test=require('node:test');const assert=require('node:assert/strict');
const {createFinanceService,decimal}=require('../src/modules/finance/service');const {createFinanceRouter}=require('../src/modules/finance/router');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', accountant='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', order='cccccccc-cccc-4ccc-8ccc-cccccccccccc', request='dddddddd-dddd-4ddd-8ddd-dddddddddddd', key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
function setup(options={}){
 const loan={id:request,created_at:'2026',updated_at:'2026',order_id:order,bank_name:null,status:'reviewing',approval_notice_file_id:null,approval_notice_date:null,expected_financed_amount:'100.00',note:null,version:'1'};
 let row={id:request,created_at:'2026',updated_at:'2026',order_id:order,requested_by:sale,status:'pending',requested_at:'2026',processed_by:null,note:null,version:'1'};let wrote=0;let loanState=options.noLoan?null:loan;const cache=new Map();
 const store={async lockOrder(){return {id:order,status:'new'};},async getLoan(){return loanState;},async createLoan(_tx,_id,data){if(loanState)return null;wrote++;loanState={...loan,status:data.status};return loanState;},async updateLoan(_tx,_id,data){wrote++;return {...loan,status:data.status,version:'2'};},async getRequest(){return {...row};},async invoiceForRequest(){return false;},async createRequest(_tx,_actor,_order,_note,status){return {...row,status};},async transition(_tx,_actor,_row,status,data,invoiceStatus){wrote++;row={...row,status,version:'2'};return {request:{...row},invoice:invoiceStatus?{id:request,order_id:order,request_id:request,invoice_number:data.invoiceNumber,issued_date:data.issuedDate,status:invoiceStatus,file_id:null}:null};}};
 const deps={store,authorize:async(actor,action)=>actor===sale&&['invoice.create','invoice.read','loan.read'].includes(action)?'own':actor===accountant?'all':null,authorizeOrder:options.authorizeOrder|| (async()=>true),verifyFile:options.verifyFile|| (async()=>true),canViewField:async()=>false,recordAudit:async()=>{},recordEvent:async()=>{},idempotency:{async run(ctx,fn){const cacheKey=ctx.key+ctx.operation;if(!cache.has(cacheKey))cache.set(cacheKey,await fn({}));return cache.get(cacheKey);}},invoiceInitialStatus:'pending',...options};
 return {service:createFinanceService(deps),wrote:()=>wrote};
}
test('money is exact and invalid numeric input is rejected',()=>{assert.equal(decimal('9999999999999999.9','x'),'9999999999999999.90');for(const value of ['1e3','-1','1.001','10000000000000000',1])assert.throws(()=>decimal(value,'x'),{status:422});});
test('loan never allows marking disbursed directly and sensitive fields are omitted',async()=>{
 const {service,wrote}=setup();const item=await service.getLoan(accountant,order);assert.equal(Object.hasOwn(item.data,'expectedFinancedAmount'),false);assert.equal(Object.hasOwn(item.data,'approvalNoticeFileId'),false);
 await assert.rejects(()=>service.putLoan(accountant,order,{status:'disbursed'},item.etag,key),{status:422});assert.equal(wrote(),0);
 await assert.rejects(()=>service.putLoan(accountant,order,{status:'reviewing'},item.etag,key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
});
test('missing loan has an ETag and stale concurrent creation is rejected',async()=>{
 const {service,wrote}=setup({noLoan:true,loanTransition:async()=>true});const initial=await service.getLoan(accountant,order);assert.equal(initial.data,null);assert.ok(initial.etag);
 const results=await Promise.allSettled([service.putLoan(accountant,order,{status:'reviewing'},initial.etag,key),service.putLoan(accountant,order,{status:'reviewing'},initial.etag,'ffffffff-ffff-4fff-8fff-ffffffffffff')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);assert.equal(results.find(x=>x.status==='rejected').reason.code,'VERSION_CONFLICT');assert.equal(wrote(),1);
});
test('invoice decisions require accountant permission, version and approved policy',async()=>{
 const {service,wrote}=setup();const header=`"${request}:1"`;
 await assert.rejects(()=>service.decide(sale,request,'complete',{invoiceNumber:'X',issuedDate:'2026-01-01'},key,header),{status:403});
 await assert.rejects(()=>service.decide(accountant,request,'complete',{invoiceNumber:'X',issuedDate:'2026-01-01'},key),{status:428});
 await assert.rejects(()=>service.decide(accountant,request,'complete',{invoiceNumber:'X',issuedDate:'2026-01-01'},key,header),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});assert.equal(wrote(),0);
});
test('approved invoice action is idempotent and never returns storage file identifier without permission',async()=>{
 const {service,wrote}=setup({invoiceTransition:async()=>({status:'completed',invoiceStatus:'issued'})});const header=`"${request}:1"`;const body={invoiceNumber:'123',issuedDate:'2026-01-01'};
 const first=await service.decide(accountant,request,'complete',body,key,header);const replay=await service.decide(accountant,request,'complete',body,key,header);
 assert.equal(wrote(),1);assert.deepEqual(first,replay);assert.equal(first.data.invoice.invoiceNumber,'123');assert.equal(Object.hasOwn(first.data.invoice,'fileId'),false);
});
test('missing security or audit integration fails closed',()=>{assert.throws(()=>createFinanceService({}),/requires/);assert.throws(()=>createFinanceRouter({}),/requires/);});
test('bank rejection releases claims and cancels order before recording refusal and event',async()=>{
 const actions=[],loan={id:request,order_id:order,status:'reviewing',version:'1'};
 const store={async lockOrder(){return {id:order,status:'new'}},async getLoan(){return loan},async cancelOrderForRejectedLoan(_tx,id,reason){actions.push(['cancel',id,reason]);return {id}},async updateLoan(_tx,_id,data){actions.push(['loan',data.status]);return {...loan,status:data.status,version:'2'}}};
 const service=createFinanceService({store,authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewField:async()=>false,idempotency:{async run(_ctx,fn){return fn({})}},recordAudit:async(_tx,e)=>actions.push(['audit',e.action]),recordEvent:async(_tx,e)=>actions.push(['event',e.event,e.reason]),loanTransition:async()=>true,beforeLoanRejected:async(_tx,ctx)=>{actions.push(['release',ctx.order.id,ctx.reason]);return true}});
 const result=await service.putLoan(accountant,order,{status:'rejected',note:'Ngan hang tu choi'},`"${request}:1"`,key);
 assert.equal(result.data.status,'rejected');
 assert.deepEqual(actions,[['release',order,'Ngan hang tu choi'],['cancel',order,'Ngan hang tu choi'],['loan','rejected'],['audit','loan.rejected'],['event','loan.rejected','Ngan hang tu choi']]);
});
test('bank rejection remains disabled if release transaction hook is missing',async()=>{
 let cancelled=false;const loan={id:request,order_id:order,status:'reviewing',version:'1'};
 const service=createFinanceService({store:{async lockOrder(){return {id:order,status:'new'}},async getLoan(){return loan},async cancelOrderForRejectedLoan(){cancelled=true}},authorize:async()=> 'all',authorizeOrder:async()=>true,verifyFile:async()=>true,canViewField:async()=>false,idempotency:{async run(_ctx,fn){return fn({})}},recordAudit:async()=>{},recordEvent:async()=>{},loanTransition:async()=>true});
 await assert.rejects(service.putLoan(accountant,order,{status:'rejected',note:'Tu choi'},`"${request}:1"`,key),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
 assert.equal(cancelled,false);
});
