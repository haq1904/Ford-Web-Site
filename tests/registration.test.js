const test=require('node:test');const assert=require('node:assert/strict');
const {createRegistrationService}=require('../src/modules/registration/service');
const {createRegistrationRouter}=require('../src/modules/registration/router');
const {createRegistrationWriter}=require('../src/modules/registration/writer');
const {Duplex}=require('node:stream');const http=require('node:http');const express=require('express');
const id='6fc0fbdd-f57e-43ad-b3e5-d4249022030f', orderId='6fc0fbdd-f57e-43ad-b3e5-d4249022030d', fileId='6fc0fbdd-f57e-43ad-b3e5-d4249022030c';
const actor={id:'6fc0fbdd-f57e-43ad-b3e5-d4249022030e'};
function setup(){
 const state={allow:true,transition:false,reason:false,file:false,viewFile:false,audits:0,scope:{kind:'assigned',userId:actor.id}};
 let row={id,version:'1',order_id:orderId,assigned_to:actor.id,status:'pending',estimated_completion_date:null,license_plate:null,result_file_id:fileId,note:null,created_at:'now',updated_at:'now'};
 let item={id:fileId,version:'1',case_id:id,document_type:'id-card',status:'missing',file_id:null,reviewed_by:null,note:null,created_at:'now',updated_at:'now'};
 const policy={canRead:async()=>state.allow,listScope:async()=>state.scope,canCreate:async()=>state.allow,canAssign:async()=>state.allow,canUpdate:async()=>state.allow,canCreateItem:async()=>state.allow,canUpdateItem:async()=>state.allow,canSubmitItem:async()=>state.allow,canViewFileRef:async()=>state.viewFile,canViewSensitiveField:async()=>true,allowInitial:async()=>state.allow,caseTransition:async()=>({allowed:state.transition,requiresReason:state.reason}),itemTransition:async()=>({allowed:state.transition,requiresReason:state.reason})};
 const store={client:{},get:async(_c,i)=>i===id?row:null,order:async(_c,i)=>i===orderId?{id:i,sale_id:actor.id}:null,list:async()=>({rows:[row],total:1}),create:async()=>row,update:async(_c,_id,input)=>{row={...row,status:input.status??row.status,version:'2'};return row;},getItem:async(_c,i)=>i===fileId?item:null,listItems:async()=>({rows:[item],total:1}),createItem:async()=>item,updateItem:async(_c,_id,input)=>{item={...item,status:input.status??item.status,file_id:input.fileId??item.file_id,version:'2'};return item;}};
 const client={transaction:true};const audit=async(c)=>{assert.equal(c,client);state.audits++};const files={canLink:async()=>state.file};
 const write=async(d,fn)=>{if(d.requiresKey&&!d.key)throw new Error('KEY_REQUIRED');return fn(client)};
 return {state,service:createRegistrationService({store,policy,files,audit,write})};
}
test('service requires fail-closed dependencies and valid scoped reads',async()=>{
 assert.throws(()=>createRegistrationService({}),/dependencies/);assert.throws(()=>createRegistrationRouter({}),/security/);
 const {state,service}=setup();const result=await service.list(actor,{});assert.equal(result.data.length,1);assert.equal(result.data[0].resultFileId,undefined);
 state.scope={kind:'assigned',userId:orderId};await assert.rejects(service.list(actor,{}),e=>e.status===403);
 state.allow=false;await assert.rejects(service.get(actor,id),e=>e.status===404);
});
test('creation requires idempotency and records audit within supplied transaction',async()=>{
 const {state,service}=setup();await assert.rejects(service.create(actor,orderId,{}),/KEY_REQUIRED/);
 const result=await service.create(actor,orderId,{},id);assert.equal(result.status,201);assert.equal(state.audits,1);assert.ok(result.headers.location);
});
test('status changes require matching ETag and approved transition',async()=>{
 const {state,service}=setup();const {etag}=await service.get(actor,id);
 await assert.rejects(service.change(actor,id,{status:'accepted'}),e=>e.status===428);
 await assert.rejects(service.change(actor,id,{status:'accepted'},'"stale"'),e=>e.status===412);
 await assert.rejects(service.change(actor,id,{status:'accepted'},etag),e=>e.code==='BUSINESS_RULE_UNCONFIGURED');
 state.transition=true;state.reason=true;await assert.rejects(service.change(actor,id,{status:'accepted'},etag),e=>e.status===422);
 const r=await service.change(actor,id,{status:'accepted',reason:'Da duyet'},etag);assert.equal(r.body.data.status,'accepted');assert.equal(state.audits,1);
});
test('file linking is checked and submitting does not mark checklist valid',async()=>{
 const {state,service}=setup();state.transition=true;const {etag}=await service.item(actor,fileId);
 await assert.rejects(service.changeItem(actor,fileId,{fileId},etag,id,'submit-document'),e=>e.status===403);
 state.file=true;const result=await service.changeItem(actor,fileId,{fileId},etag,id,'submit-document');
 assert.equal(result.body.data.status,'submitted');assert.equal(result.body.data.fileId,undefined);
});
test('idempotent replay is denied unless current record and fields remain authorized',async()=>{
 let checked=0;const db={transaction:async fn=>fn({})};
 const idempotent=async req=>{assert.equal(req.body.ifMatch,'"old"');return {status:200,body:{data:{id}},headers:{},replayed:true}};
 const writer=createRegistrationWriter({db,idempotent,verifyReplay:async()=>{checked++;return false}});
 await assert.rejects(writer({actorId:actor.id,key:id,operation:'PATCH',path:`/registration-cases/${id}`,body:{},ifMatch:'"old"'},async()=>{}),e=>e.status===403);
 assert.equal(checked,1);
 await assert.rejects(writer({actorId:actor.id,requiresKey:true},async()=>{}),e=>e.status===422);
});
function request(app,method,url,body,headers={}){return new Promise((resolve,reject)=>{const chunks=[];const socket=new Duplex({read(){},write(c,_e,cb){chunks.push(Buffer.from(c));cb()}});const req=new http.IncomingMessage(socket);req.method=method;req.url=url;req.headers=headers;if(body!==undefined){body=JSON.stringify(body);req.headers['content-type']='application/json';req.headers['content-length']=String(Buffer.byteLength(body));}const res=new http.ServerResponse(req);res.assignSocket(socket);res.on('error',reject);res.on('finish',()=>{const raw=Buffer.concat(chunks).toString();socket.destroy();resolve({status:res.statusCode,raw});});app(req,res);if(body)req.push(body);req.complete=true;req.push(null);});}
test('router requires authentication and CSRF before creating a registration case',async()=>{
 const {service,state}=setup();const app=express();app.use(express.json());
 const authenticate=(req,res,next)=>{if(!req.headers.authorization)return res.sendStatus(401);req.auth={user:actor};next()};
 const csrf=(req,res,next)=>req.headers['x-csrf-token']==='ok'?next():res.sendStatus(403);
 app.use(createRegistrationRouter({service,authenticate,verifyCsrf:csrf}));app.use((err,_req,res,_next)=>res.status(err.status||500).json({code:err.code}));
 const url=`/orders/${orderId}/registration-case`;
 assert.equal((await request(app,'POST',url,{})).status,401);
 assert.equal((await request(app,'POST',url,{}, {authorization:'yes'})).status,403);
 assert.equal(state.audits,0);
 const result=await request(app,'POST',url,{}, {authorization:'yes','x-csrf-token':'ok','idempotency-key':id});
 assert.equal(result.status,201);assert.match(result.raw,/Location: \/api\/v1\/registration-cases\//i);assert.equal(state.audits,1);
});
