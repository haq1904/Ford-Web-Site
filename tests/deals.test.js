const test=require('node:test');
const assert=require('node:assert/strict');
const {createDealService}=require('../src/modules/deals/service');
const {createDealRouter}=require('../src/modules/deals/router');
const {createDealStore}=require('../src/modules/deals/store');
const actor='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const other='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const deal='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const customer='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const row={id:deal,created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z',customer_id:null,contact_phone:'0123456789',assigned_sale_id:actor,status:'new',interested_variant_id:null,closed_reason:null,created_by:actor,version:'1'};
function fixture(options={}){
 let seen;
 const store={
  async get(id,who,scope){return id===deal&&(scope==='all'||who===actor)?row:null;},
  async list(input){seen=input;return {rows:[row],total:1};},
  async duplicate(phone,who,statuses){seen={phone,who,statuses};return {count:2,own:false};},
  async create(who,body,verify){if(body.customerId)await verify({},who,body.customerId);return {...row,customer_id:body.customerId ?? null};},
  async change(input){seen=input;return input.expected==='1'?{kind:'ok',row}:{kind:'conflict'};},
  async history(_id,_actor,_scope,limit,offset){seen={limit,offset};return {rows:[],total:0};},
 };
 const service=createDealService({store,authorize:options.authorize|| (async()=> 'own'),verifyCustomer:options.verifyCustomer || (async()=>true),activeDealStatuses:options.statuses,canClose:options.canClose || (async()=>true)});
 return {service,seen:()=>seen};
}
test('deal actions fail closed and enforce ownership and safe whitelists',async()=>{
 const f=fixture();
 await assert.rejects(()=>f.service.get(other,deal),{status:404});
 await assert.rejects(()=>f.service.create(actor,{contactPhone:'0123',assignedSaleId:other}),{status:422});
 await assert.rejects(()=>f.service.update(actor,deal,{status:'closed'},`"${deal}:1"`),{status:422});
 const denied=fixture({authorize:async()=>undefined});
 await assert.rejects(()=>denied.service.list(actor,{}),{status:403});
 const blocked=fixture({verifyCustomer:async()=>false});
 await assert.rejects(()=>blocked.service.create(actor,{contactPhone:'0123',customerId:customer}),{status:404});
});
test('duplicate checks preserve active/new/won defaults and do not return other records',async()=>{
 const unconfigured=fixture({statuses:[]});await assert.rejects(()=>unconfigured.service.duplicate(actor,{contactPhone:'0123'}),{status:422,code:'BUSINESS_RULE_UNCONFIGURED'});
 const defaults=fixture();await defaults.service.duplicate(actor,{contactPhone:'0123'});assert.deepEqual(defaults.seen().statuses,['active','new','won']);
 const f=fixture({statuses:['new','working']});const result=await f.service.duplicate(actor,{contactPhone:'0123'});
 assert.deepEqual(result,{hasPossibleDuplicate:true,matchCount:2,canOpenExisting:false});assert.deepEqual(f.seen().statuses,['new','working']);
});
test('ETag, close reason, list limits and history pagination follow contract',async()=>{
 const f=fixture();const item=await f.service.get(actor,deal);assert.equal(item.etag,`"${deal}:1"`);
 await assert.rejects(()=>f.service.update(actor,deal,{contactPhone:'0123'}),{status:428});
 await assert.rejects(()=>f.service.update(actor,deal,{contactPhone:'0123'},`"${deal}:2"`),{status:412});
 await assert.rejects(()=>f.service.close(actor,deal,{reason:''},item.etag),{status:422});
 await f.service.close(actor,deal,{reason:'done'},item.etag);assert.equal(f.seen().reason,'done');
 await assert.rejects(()=>f.service.list(actor,{pageSize:'101'}),{status:422});
 const history=await f.service.history(actor,deal,{page:'2',pageSize:'10'});assert.equal(history.meta.page,2);assert.deepEqual(f.seen(),{limit:10,offset:10});
});
test('router cannot be mounted without security middleware',()=>{
 assert.throws(()=>createDealRouter({service:{}}),/require/);
});
test('close checks configured policy after locking and before any write',async()=>{
 const statements=[];
 const db={async transaction(fn){return fn({async query(sql){statements.push(sql);return {rows:[row]};}});}};
 const store=createDealStore(db);
 const result=await store.change({id:deal,actorId:actor,scope:'own',expected:'1',body:{},reason:'test',close:true,canClose:async()=>false});
 assert.equal(result.kind,'unconfigured');assert.equal(statements.length,1);assert.match(statements[0],/FOR UPDATE/);
});
test('deal transfer is disallowed even for a caller otherwise allowed to manage deals',async()=>{
 const f=fixture({authorize:async()=> 'all'});
 await assert.rejects(()=>f.service.transfer(actor,deal,{assignedSaleId:other},`"${deal}:1"`),{status:403,code:'FORBIDDEN'});
});
test('duplicate store retains deals with another active order after a delivery',async()=>{
 let seen;
 const store=createDealStore({async query(sql,params){seen={sql,params};return {rows:[{count:0,own:false}]};}});
 await store.duplicate('0123',actor,['active','new','won']);
 assert.match(seen.sql,/sales_orders o/);
 assert.match(seen.sql,/o\.status IN \('completed','delivered'\)/);
 assert.match(seen.sql,/OR EXISTS[\s\S]*o\.status NOT IN \('completed','delivered','cancelled','closed'\)/);
 assert.deepEqual(seen.params,['0123',actor,['active','new','won']]);
});
