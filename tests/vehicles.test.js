const test = require('node:test');
const assert = require('node:assert/strict');
const { createVehicleService } = require('../src/modules/vehicles/service');
const { createVehicleStore } = require('../src/modules/vehicles/store');
const { createVehiclesRouter } = require('../src/modules/vehicles/router');
const {Duplex}=require('node:stream');
const http=require('node:http');
const express=require('express');
const id='6fc0fbdd-f57e-43ad-b3e5-d4249022030f';
const actor={id:'6fc0fbdd-f57e-43ad-b3e5-d4249022030e'};
const row={id,variant_id:id,color_id:id,vin:'VIN01',engine_number:null,model_year:null,source_status:'Sẵn',availability_status:'available',estimated_arrival_date:null,actual_arrival_date:null,location:null,note:null,version:'1',created_at:'2026-01-01T00:00:00Z',updated_at:'2026-01-01T00:00:00Z'};
function fixture() {
  const state={read:true,all:true,transition:false,quantity:false,records:0};
  const policy={ canRead:async()=>state.read,canListAll:async()=>state.all,canCreate:async()=>true,canUpdate:async()=>true,allowTransition:async()=>state.transition,allowBatchQuantity:async()=>state.quantity,canReadHistory:async()=>true,canViewStock:async()=>true };
  const store={ async get(){return row}, async list(){return {rows:[row],total:1}}, async create(_r,input){state.records++;return {...row,availability_status:input.availabilityStatus}}, async update(_r,_id,_v,input,_actor,authorize){await authorize(row);state.records++;return {...row,availability_status:input.availabilityStatus || row.availability_status,version:'2'}},async history(){return {rows:[],total:0}},async stock(){return [{model_id:id,variant_id:id,color_id:id,available:2,incoming:1,held:3,unknown:0}]} };
  return {state,service:createVehicleService({store,policy}),policy};
}
test('read policies fail closed; list is bounded and rejects unapproved filters',async()=>{
  const {state,service}=fixture(); state.read=false;
  await assert.rejects(service.get(actor,'vehicles',id),e=>e.status===404);
  state.all=false; await assert.rejects(service.list(actor,'vehicles',{}),e=>e.status===403);
  state.all=true; await assert.rejects(service.list(actor,'vehicles',{pageSize:'101'}),e=>e.status===422);
  await assert.rejects(service.list(actor,'vehicles',{sort:'vin; DROP TABLE x'}),e=>e.status===422);
});
test('vehicle creation requires a real VIN and approved Stock source; batches remain blocked',async()=>{
  const {state,service}=fixture(); const input={variantId:id,colorId:id,vin:'VIN02',sourceStatus:'Sẵn',availabilityStatus:'free'};
  await assert.rejects(service.create(actor,'vehicles',input),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
  assert.equal(state.records,0);
  await assert.rejects(service.update(actor,'vehicles',id,{availabilityStatus:'free'},`"${id}:1"`),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
  await assert.rejects(service.materialize(actor,id),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
  state.transition=true; const result=await service.create(actor,'vehicles',input); assert.equal(result.data.availabilityStatus,'free');
  await assert.rejects(service.create(actor,'vehicles',{variantId:id,colorId:id,sourceStatus:'Sẵn',availabilityStatus:'free'}),e=>e.status===422);
  await assert.rejects(service.create(actor,'vehicles',{...input,vin:'VIN03',sourceStatus:'OK XE'}),e=>e.status===422);
  await assert.rejects(service.create(actor,'batches',{variantId:id,colorId:id,quantityRemaining:1}),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
  await assert.rejects(service.update(actor,'vehicles',id,{vin:'VIN-REPLACEMENT'},`"${id}:1"`),e=>e.code==='IMMUTABLE_VIN');
});
test('ETag, input, and batch rules reject unsafe writes',async()=>{
  const {service}=fixture();
  await assert.rejects(service.update(actor,'vehicles',id,{note:'x'}),e=>e.status===428);
  await assert.rejects(service.update(actor,'vehicles',id,{note:'x'},'W/"1"'),e=>e.status===412);
  await assert.rejects(service.update(actor,'vehicles',id,{version:2},`"${id}:1"`),e=>e.status===422);
  await assert.rejects(service.update(actor,'batches',id,{quantityRemaining:5},`"${id}:1"`),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
});
test('Stock maps Sẵn and OK2S, while unknown never becomes zero',async()=>{
  const {service}=fixture(); const result=await service.stock(actor,{});
  assert.deepEqual(result.items,[{modelId:id,variantId:id,colorId:id,available:2,incoming:1,held:3,unknown:0}]);
  const unknownStore={async stock(){return [{model_id:id,variant_id:id,color_id:id,available:null,incoming:null,held:1,unknown:2}]}};
  // Use a complete store fixture; only its Stock response is substituted.
  const f=fixture(); f.service=createVehicleService({store:{async get(){return row},async list(){return {rows:[],total:0}},async create(){return row},async update(){return row},async history(){return {rows:[],total:0}},...unknownStore},policy:f.policy});
  assert.deepEqual((await f.service.stock(actor,{})).items,[{modelId:id,variantId:id,colorId:id,available:null,incoming:null,held:1,unknown:2}]);
});
test('Stock query uses only confirmed source labels and never lets terminal status count as held',async()=>{
  let seen;
  const store=createVehicleStore({
    async query(sql,params){
      seen={sql,params};
      return {rows:[{model_id:id,variant_id:id,color_id:id,available_count:'1',incoming_count:'2',held:'0',unknown:'0'}]};
    },
    async transaction(fn){return fn(this);},
  },async()=>{});
  const rows=await store.stock({});
  assert.deepEqual(rows,[{model_id:id,variant_id:id,color_id:id,available_count:'1',incoming_count:'2',held:'0',unknown:'0',available:'1',incoming:'2'}]);
  assert.match(seen.sql,/vehicle\.source_status=\$1/);
  assert.match(seen.sql,/vehicle\.source_status=\$2/);
  assert.match(seen.sql,/allocation\.vehicle_id IS NOT NULL/);
  assert.match(seen.sql,/hold\.vehicle_id IS NULL AND proposal\.vehicle_id IS NULL/);
  assert.match(seen.sql,/hold\.ended_at IS NULL/);
  assert.match(seen.sql,/proposal\.status IN \('pending','exception_pending'\)/);
  assert.deepEqual(seen.params,['Sẵn','OK2S',['held','allocated','sold','delivered','locked','unavailable'],['sold','delivered','locked','unavailable']]);
});
test('store and router refuse missing security dependencies',()=>{
  assert.throws(()=>createVehicleStore({transaction(){}},null),/audit/);
  assert.throws(()=>createVehiclesRouter({service:{}}),/security/);
  assert.throws(()=>createVehicleService({store:{},policy:{}}),/policy/);
});

function request(app,method,url,body,headers={}) {
  return new Promise((resolve,reject)=>{
    const chunks=[];const socket=new Duplex({read(){},write(c,_e,cb){chunks.push(Buffer.from(c));cb()}});
    const req=new http.IncomingMessage(socket);req.method=method;req.url=url;req.headers=headers;
    if(body!==undefined){body=JSON.stringify(body);req.headers['content-type']='application/json';req.headers['content-length']=String(Buffer.byteLength(body));}
    const res=new http.ServerResponse(req);res.assignSocket(socket);res.on('error',reject);
    res.on('finish',()=>{const raw=Buffer.concat(chunks).toString();socket.destroy();resolve({status:res.statusCode,raw});});
    app(req,res);if(body)req.push(body);req.complete=true;req.push(null);
  });
}
test('router checks authentication and CSRF before vehicle writes',async()=>{
  const {service,state}=fixture();state.transition=true;const app=express();app.use(express.json());
  const authenticate=(req,res,next)=>{if(!req.headers.authorization)return res.sendStatus(401);req.auth={user:actor};next();};
  const csrf=(req,res,next)=>req.headers['x-csrf-token']==='good'?next():res.sendStatus(403);
  app.use(createVehiclesRouter({service,authenticate,verifyCsrf:csrf}));
  app.use((err,_req,res,_next)=>res.status(err.status||500).json({code:err.code}));
  const body={variantId:id,colorId:id,vin:'VIN02',sourceStatus:'Sẵn',availabilityStatus:'free'};
  assert.equal((await request(app,'POST','/vehicles',body)).status,401);
  assert.equal((await request(app,'POST','/vehicles',body,{authorization:'yes'})).status,403);
  assert.equal(state.records,0);
  const result=await request(app,'POST','/vehicles',body,{authorization:'yes','x-csrf-token':'good'});
  assert.equal(result.status,201); assert.match(result.raw,/Location: \/api\/v1\/vehicles\//i);
});
