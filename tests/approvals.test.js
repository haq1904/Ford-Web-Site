const test=require('node:test');const assert=require('node:assert/strict');
const {createApprovalService}=require('../src/modules/approvals/service');const {createApprovalRouter}=require('../src/modules/approvals/router');
const sale='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', manager='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', order='cccccccc-cccc-4ccc-8ccc-cccccccccccc', approval='dddddddd-dddd-4ddd-8ddd-dddddddddddd', key='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
function setup(options={}){
 let row={id:approval,created_at:'2026',updated_at:'2026',request_type:'transfer',order_id:order,deal_id:null,requested_by:sale,status:'pending',reason:'test',decision_by:null,decision_reason:null,decided_at:null,version:'1'};let writes=0;const cache=new Map();
 const store={async get(actor,scope){return scope==='all'||actor===sale?{...row}:null;},async create(){writes++;return {...row};},async decide(_tx,actor,_id,status,reason){writes++;row={...row,status,decision_by:actor,decision_reason:reason,version:'2'};return {...row};}};
 const deps={store,authorize:async(actor,action)=>actor===sale&&['create','read'].includes(action)?'own':actor===manager?'all':null,authorizeReferences:async()=>true,approveType:async()=>true,approveDecision:async()=>true,states:{pending:'pending',approved:'approved',rejected:'rejected'},recordAudit:async()=>{},recordEvent:async()=>{},idempotency:{async run(ctx,fn){const k=ctx.key+ctx.operation;if(!cache.has(k))cache.set(k,await fn({}));return cache.get(k);}},...options};
 return {service:createApprovalService(deps),writes:()=>writes};
}
test('only explicitly authorized manager decides and reason/reference are required',async()=>{
 const f=setup();const h=`"${approval}:1"`;
 await assert.rejects(()=>f.service.decide(sale,approval,'approve',{reason:'x'},key,h),{status:403});
 await assert.rejects(()=>f.service.create(sale,{requestType:'transfer',reason:'x'},key),{status:422});
 await assert.rejects(()=>f.service.decide(manager,approval,'reject',{reason:''},key,h),{status:422});assert.equal(f.writes(),0);
});
test('unconfigured policies fail closed; no exception is executed',async()=>{
 const f=setup({approveDecision:undefined});await assert.rejects(()=>f.service.decide(manager,approval,'approve',{reason:'ok'},key,`"${approval}:1"`),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});assert.equal(f.writes(),0);
 const noType=setup({approveType:undefined});await assert.rejects(()=>noType.service.create(sale,{requestType:'transfer',orderId:order,reason:'x'},key),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
});
test('version conflicts and idempotent retries do not write twice',async()=>{
 const f=setup();await assert.rejects(()=>f.service.decide(manager,approval,'approve',{reason:'ok'},key,`"${approval}:2"`),{status:412,code:'VERSION_CONFLICT'});
 const result=await f.service.decide(manager,approval,'approve',{reason:'ok'},key,`"${approval}:1"`);const replay=await f.service.decide(manager,approval,'approve',{reason:'ok'},key,`"${approval}:1"`);
 assert.equal(result.data.status,'approved');assert.deepEqual(result,replay);assert.equal(f.writes(),1);
});
test('access to linked records is required and mandatory integrations fail closed',async()=>{
 const f=setup({authorizeReferences:async()=>false});await assert.rejects(()=>f.service.get(sale,approval),{status:404});
 assert.throws(()=>createApprovalService({}),/require/);assert.throws(()=>createApprovalRouter({}),/requires/);
});
