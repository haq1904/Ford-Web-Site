const test=require('node:test');const assert=require('node:assert/strict');
const {createRegistrationService}=require('../src/modules/registration/service');
const {createRegistrationRouter}=require('../src/modules/registration/router');
const {createRegistrationWriter}=require('../src/modules/registration/writer');
const {createPolicies}=require('../src/api/policies');
const {Duplex}=require('node:stream');const http=require('node:http');const express=require('express');
const id='6fc0fbdd-f57e-43ad-b3e5-d4249022030f', orderId='6fc0fbdd-f57e-43ad-b3e5-d4249022030d', fileId='6fc0fbdd-f57e-43ad-b3e5-d4249022030c';
const actor={id:'6fc0fbdd-f57e-43ad-b3e5-d4249022030e'};
function setup(){
 const state={allow:true,transition:false,reason:false,file:false,viewFile:false,audits:0,scope:{kind:'assigned',userId:actor.id},locks:[],orderLocked:false,linkCalls:[]};
 let row={id,version:'1',order_id:orderId,assigned_to:actor.id,status:'pending',estimated_completion_date:null,license_plate:null,result_file_id:fileId,note:null,created_at:'now',updated_at:'now'};
 let item={id:fileId,version:'1',case_id:id,document_type:'id-card',status:'missing',file_id:null,reviewed_by:null,note:null,created_at:'now',updated_at:'now'};
 const policy={canRead:async()=>state.allow,listScope:async()=>state.scope,canCreate:async()=>state.allow,canAssign:async()=>state.allow,canUpdate:async()=>state.allow,canCreateItem:async()=>state.allow,canUpdateItem:async()=>state.allow,canSubmitItem:async()=>state.allow,canViewFileRef:async()=>state.viewFile,canViewSensitiveField:async()=>true,allowInitial:async()=>state.allow,caseTransition:async()=>({allowed:state.transition,requiresReason:state.reason}),itemTransition:async()=>({allowed:state.transition,requiresReason:state.reason})};
 const store={client:{},get:async(_c,i,lock)=>{if(lock)state.locks.push('case');return i===id?row:null},order:async(_c,i)=>{state.locks.push('order');return i===orderId?{id:i,sale_id:actor.id,locked_at:state.orderLocked?'locked':null}:null},list:async()=>({rows:[row],total:1}),create:async()=>row,update:async(_c,_id,input)=>{row={...row,status:input.status??row.status,version:'2'};return row;},getItem:async(_c,i,lock)=>{if(lock)state.locks.push('item');return i===fileId?item:null},listItems:async()=>({rows:[item],total:1}),createItem:async()=>item,updateItem:async(_c,_id,input)=>{item={...item,status:input.status??item.status,file_id:input.fileId??item.file_id,version:'2'};return item;}};
 const client={transaction:true};const audit=async(c)=>{assert.equal(c,client);state.audits++};const files={canLink:async(_actor,_id,_row,_client,context)=>{state.linkCalls.push(context);return state.file}};
 const write=async(d,fn)=>{if(d.requiresKey&&!d.key)throw new Error('KEY_REQUIRED');return fn(client)};
 return {state,policy,service:createRegistrationService({store,policy,files,audit,write})};
}
test('registration responses expose record-specific actions without granting writes',async()=>{
 const {policy,service}=setup();
 policy.canAssign=async()=>false;policy.canUpdate=async()=>true;policy.canCreateItem=async()=>false;
 policy.canUpdateItem=async()=>false;policy.canSubmitItem=async()=>true;
 const record=await service.get(actor,id);
 assert.deepEqual(record.data.actionCapabilities,{assign:false,update:true,updateResult:false,createItem:false});
 const list=await service.items(actor,id,{});
 assert.deepEqual(list.data[0].actionCapabilities,{review:false,submit:true});
 policy.canUpdate=async()=>false;
 const changed=await service.get(actor,id);
 assert.notEqual(changed.etag,record.etag);
 await assert.rejects(service.change(actor,id,{note:'test'},record.etag,id),e=>e.status===412);
});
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
test('registration writes lock the order before case and reject completed orders',async()=>{
 const {state,service}=setup();state.transition=true;
 const {etag}=await service.get(actor,id);
 await service.change(actor,id,{status:'accepted'},etag);
 assert.deepEqual(state.locks,['order','case']);
 const another=setup();another.state.orderLocked=true;
 const version=(await another.service.get(actor,id)).etag;
 await assert.rejects(another.service.change(actor,id,{status:'accepted'},version),e=>e.code==='ORDER_LOCKED');
 assert.deepEqual(another.state.locks,['order']);
});
test('registration completion validates the proposed plate and file in one transaction',async()=>{
 const {state,policy,service}=setup();state.file=true;
 policy.caseTransition=async(_actor,candidate,status)=>({allowed:status==='completed'&&candidate.license_plate==='51A'&&candidate.result_file_id===fileId});
 const {etag}=await service.get(actor,id);
 const result=await service.change(actor,id,{status:'completed',licensePlate:'51A',resultFileId:fileId},etag);
 assert.equal(result.body.data.status,'completed');
 assert.deepEqual(state.locks,['order','case']);
 assert.deepEqual(state.linkCalls,[{kind:'case'}]);
});
test('file linking is checked and submitting does not mark checklist valid',async()=>{
 const {state,service}=setup();state.transition=true;const {etag}=await service.item(actor,fileId);
 await assert.rejects(service.changeItem(actor,fileId,{fileId},etag,id,'submit-document'),e=>e.status===403);
 state.file=true;const result=await service.changeItem(actor,fileId,{fileId},etag,id,'submit-document');
 assert.equal(result.body.data.status,'submitted');assert.equal(result.body.data.fileId,undefined);
 assert.deepEqual(state.linkCalls,[{kind:'item',itemId:fileId},{kind:'item',itemId:fileId}]);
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
test('registration assignees fails closed and routes before :id',async()=>{
 const {policy,service}=setup();
 await assert.rejects(service.assignees(actor),e=>e.status===403);
 policy.canListAssignees=async()=>false;
 await assert.rejects(service.assignees(actor),e=>e.status===403);
 policy.canListAssignees=async()=>true;
 const emptyRes=await service.assignees(actor);
 assert.deepEqual(emptyRes,{data:[]});

 const regUserId='6fc0fbdd-f57e-43ad-b3e5-d42490220311';
 const app=express();app.use(express.json());
 const authenticate=(req,_res,next)=>{req.auth={user:actor};next();};
 const csrf=(_req,_res,next)=>next();
 const store={client:{},get:async()=>null,order:async()=>null,list:async()=>({rows:[],total:0}),listAssignees:async()=>[{id:regUserId,username:'dangky',full_name:'Đăng ký thử nghiệm'}],create:async()=>null,update:async()=>null,getItem:async()=>null,listItems:async()=>({rows:[],total:0}),createItem:async()=>null,updateItem:async()=>null};
 const svc=createRegistrationService({store,policy,files:{canLink:async()=>false},audit:async()=>{},write:async(_d,fn)=>fn({})});
 app.use(createRegistrationRouter({service:svc,authenticate,verifyCsrf:csrf}));
 app.use((err,_req,res,_next)=>res.status(err.status||500).json({code:err.code}));
 const res=await request(app,'GET','/registration-cases/assignees');
 assert.equal(res.status,200);
 const jsonBody=res.raw.split('\r\n\r\n').slice(1).join('\r\n\r\n');
 assert.deepEqual(JSON.parse(jsonBody),{data:[{id:regUserId,username:'dangky',fullName:'Đăng ký thử nghiệm'}]});
});
test('policies.registration.canAssign enforces active dangky role and canListAssignees restricts to admin/manager',async()=>{
 const ADMIN_ID='11111111-1111-4111-8111-111111111111';
 const MANAGER_ID='22222222-2222-4222-8222-222222222222';
 const SALE_ID='33333333-3333-4333-8333-333333333333';
 const KETOAN_ID='44444444-4444-4444-8444-444444444444';
 const DANGKY_ID='55555555-5555-4555-8555-555555555555';
 const INACTIVE_DANGKY_ID='66666666-6666-4666-8666-666666666666';
 const users=new Map([
  [ADMIN_ID,{isActive:true,roles:['admin']}],
  [MANAGER_ID,{isActive:true,roles:['quanly']}],
  [SALE_ID,{isActive:true,roles:['sale']}],
  [KETOAN_ID,{isActive:true,roles:['ketoan']}],
  [DANGKY_ID,{isActive:true,roles:['dangky']}],
  [INACTIVE_DANGKY_ID,{isActive:false,roles:['dangky']}],
 ]);
 const db={
  async query(_sql,params){
   const u=users.get(params?.[0]);
   if(!u)return {rows:[],rowCount:0};
   return {rows:u.roles.map(r=>({is_active:u.isActive,role_code:r})),rowCount:u.roles.length};
  },
 };
 const authStore={async getRolesAndPermissions(uid){return {roles:users.get(uid)?.roles||[],permissions:[]};}};
 const policies=createPolicies({db,authStore});

 assert.equal(await policies.registration.canListAssignees({id:ADMIN_ID}),true);
 assert.equal(await policies.registration.canListAssignees({id:MANAGER_ID}),true);
 assert.equal(await policies.registration.canListAssignees({id:SALE_ID}),false);
 assert.equal(await policies.registration.canListAssignees({id:KETOAN_ID}),false);
 assert.equal(await policies.registration.canListAssignees({id:DANGKY_ID}),false);

 const openCase={id,status:'pending'};
 assert.equal(await policies.registration.canAssign({id:ADMIN_ID},openCase),true);
 assert.equal(await policies.registration.canAssign({id:ADMIN_ID},openCase,DANGKY_ID),true);
 await assert.rejects(policies.registration.canAssign({id:ADMIN_ID},openCase,SALE_ID),e=>e.status===422&&e.code==='VALIDATION_ERROR');
 await assert.rejects(policies.registration.canAssign({id:ADMIN_ID},openCase,INACTIVE_DANGKY_ID),e=>e.status===422&&e.code==='VALIDATION_ERROR');
 await assert.rejects(policies.registration.canAssign({id:ADMIN_ID},openCase,'77777777-7777-4777-8777-777777777777'),e=>e.status===422&&e.code==='VALIDATION_ERROR');
});
