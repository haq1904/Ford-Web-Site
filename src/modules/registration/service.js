const {createHash}=require('node:crypto');
const {ApiError,invalid}=require('../../shared/errors');
const v=require('./validation');
const deny=()=>new ApiError(403,'FORBIDDEN','Khong du quyen.');
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay ho so.');
const unconfigured=()=>new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy tac chua duoc duyet.');
const asDate=x=>x instanceof Date?x.toISOString().slice(0,10):x;
const tag=(row,dto)=>`"${createHash('sha256').update(JSON.stringify([row.id,String(row.version),dto])).digest('base64url')}"`;
function createRegistrationService({store,policy,files,audit,write}){
 const required=['canRead','listScope','canCreate','canAssign','canUpdate','canCreateItem','canUpdateItem','canSubmitItem','canViewFileRef','canViewSensitiveField','allowInitial','caseTransition','itemTransition'];
 if(!store||!policy||required.some(k=>typeof policy[k]!=='function')||!files||typeof files.canLink!=='function'||typeof audit!=='function'||typeof write!=='function')throw new TypeError('Registration dependencies are required');
 async function presentCase(actor,row){const out={id:row.id,createdAt:row.created_at,updatedAt:row.updated_at,orderId:row.order_id,assignedTo:row.assigned_to,status:row.status,estimatedCompletionDate:asDate(row.estimated_completion_date)};if(Object.hasOwn(row,'order_code'))out.orderCode=row.order_code??null;if(Object.hasOwn(row,'customer_name'))out.customerName=row.customer_name??null;if(Object.hasOwn(row,'vehicle_vin'))out.vin=row.vehicle_vin??null;if(Object.hasOwn(row,'vehicle_internal_code'))out.vehicleInternalCode=row.vehicle_internal_code??null;for(const [field,col] of [['licensePlate','license_plate'],['note','note']])if(await policy.canViewSensitiveField(actor,row,field)===true)out[field]=row[col];if(Object.hasOwn(row,'customer_phone')&&await policy.canViewSensitiveField(actor,row,'customerPhone')===true)out.customerPhone=row.customer_phone??null;if(await policy.canViewFileRef(actor,row,row.result_file_id,'case')===true)out.resultFileId=row.result_file_id;const [assign,update,createItem]=await Promise.all([policy.canAssign(actor,row),policy.canUpdate(actor,row),policy.canCreateItem(actor,row)]);const updateResult=typeof policy.canUpdateResult==='function' && await policy.canUpdateResult(actor,row)===true;out.actionCapabilities={assign:assign===true,update:update===true,updateResult,createItem:createItem===true};return out;}
 async function presentItem(actor,caseRow,row){const out={id:row.id,createdAt:row.created_at,updatedAt:row.updated_at,caseId:row.case_id,documentType:row.document_type,status:row.status,reviewedBy:row.reviewed_by};if(await policy.canViewSensitiveField(actor,caseRow,'item.note')===true)out.note=row.note;if(await policy.canViewFileRef(actor,caseRow,row.file_id,'item',row.id)===true)out.fileId=row.file_id;const [update,submit]=await Promise.all([policy.canUpdateItem(actor,caseRow,row),policy.canSubmitItem(actor,caseRow,row)]);out.actionCapabilities={review:update===true&&row.status==='submitted',submit:submit===true&&['missing','invalid'].includes(row.status)};return out;}
 async function caseAccess(client,actor,id,lock=false){v.id(id);const row=await store.get(client,id,lock);if(!row||await policy.canRead(actor,row,client)!==true)throw missing();return row;}
 async function lockedCase(client,actor,id){const initial=await caseAccess(client,actor,id);const order=await store.order(client,initial.order_id);if(!order)throw missing();if(order.cancelled_at||order.deleted_at||order.completed_at||order.locked_at||['cancelled','closed','completed','delivered'].includes(order.status))throw new ApiError(409,'ORDER_LOCKED','Don hang da ket thuc hoac bi khoa.');const row=await caseAccess(client,actor,id,true);if(row.order_id!==order.id)throw missing();return row;}
 async function link(actor,id,caseRow,client,context){if(id===null)return;v.id(id,'fileId');if(await files.canLink(actor,id,caseRow,client,context)!==true)throw deny();}
 async function requireTransition(fn,actor,row,newStatus,reason,client){const result=await fn(actor,row,newStatus,client);if(!result||result.allowed!==true)throw unconfigured();if(result.requiresReason && (typeof reason!=='string'||!reason.trim()))throw invalid('reason','Can ly do thay doi trang thai.');}
 function descriptor(actor,operation,path,body,key,requiresKey,ifMatch=null){v.id(actor?.id,'actor');return {actorId:actor.id,operation,path,body,key,requiresKey,ifMatch};}
 async function emit(client,actor,action,id,reason=null){await audit(client,{actorId:actor.id,action,entityType:'registration',entityId:id,reason});}
 return {
  async list(actor,query){v.id(actor?.id,'actor');const q=v.page(query,['status','assignedTo','orderId','q']);for(const k of ['assignedTo','orderId'])if(q[k]!==undefined)v.id(q[k],k);if(q.status!==undefined)v.str(q.status,'status',50);if(q.q!==undefined){if(q.q.includes('\0')||[...q.q.trim()].length>200)throw invalid('q','Tu khoa khong hop le.');v.str(q.q,'q',200);q.q=q.q.trim();}const scope=await policy.listScope(actor);if(!scope||!['all','assigned','sale'].includes(scope.kind)||(scope.kind!=='all'&&scope.userId!==actor.id))throw deny();const {rows,total}=await store.list(q,scope);const data=[];for(const row of rows){if(await policy.canRead(actor,row,store.client)!==true)throw deny();data.push(await presentCase(actor,row));}return {data,meta:{page:q.page,pageSize:q.pageSize,total,totalPages:Math.ceil(total/q.pageSize)}};},
  async assignees(actor){v.id(actor?.id,'actor');if(typeof policy.canListAssignees!=='function'||await policy.canListAssignees(actor)!==true)throw deny();if(typeof store.listAssignees!=='function')return {data:[]};const rows=await store.listAssignees();return {data:rows.map(u=>({id:u.id,username:u.username,fullName:u.full_name}))};},
  async get(actor,id){v.id(actor?.id,'actor');const row=await caseAccess(store.client,actor,id);const data=await presentCase(actor,row);return {data,etag:tag(row,data)};},
  async create(actor,orderId,body,key){v.id(orderId,'orderId');v.object(body,['note']);if(Object.hasOwn(body,'note'))v.str(body.note,'note',10000,true);return write(descriptor(actor,'POST',`/orders/${orderId}/registration-case`,body,key,true),async client=>{const order=await store.order(client,orderId);if(!order)throw missing();if(await policy.canCreate(actor,order,client)!==true)throw deny();if(await policy.allowInitial(actor,order,client)!==true)throw unconfigured();const row=await store.create(client,orderId,body.note??null);await emit(client,actor,'registration.create',row.id);const data=await presentCase(actor,row);return {status:201,body:{data},headers:{location:`/api/v1/registration-cases/${row.id}`,etag:tag(row,data)}};});},
  async change(actor,id,input,header,key,action='update'){
   v.id(id);const allowed=action==='assign'?['assignedTo']:action==='accept'?[]:['status','estimatedCompletionDate','licensePlate','resultFileId','note','reason'];v.object(input,allowed,action==='assign'?['assignedTo']:[]);
   if(action==='update'&&!Object.keys(input).length)throw invalid(null,'Can it nhat mot truong.');
   for(const f of ['status','licensePlate','note','reason'])if(Object.hasOwn(input,f))v.str(input[f],f,f==='status'?50:f==='licensePlate'?30:10000,['licensePlate','note'].includes(f));
   if(Object.hasOwn(input,'assignedTo'))v.id(input.assignedTo,'assignedTo');if(Object.hasOwn(input,'estimatedCompletionDate'))v.date(input.estimatedCompletionDate,'estimatedCompletionDate');if(Object.hasOwn(input,'resultFileId')&&input.resultFileId!==null)v.id(input.resultFileId,'resultFileId');
   const path=`/registration-cases/${id}${action==='update'?'':`/${action}`}`;
   return write(descriptor(actor,action==='update'?'PATCH':'POST',path,input,key,false,header||null),async client=>{
    const row=await lockedCase(client,actor,id);const before=await presentCase(actor,row);v.precondition(header,tag(row,before));
    if(action==='assign'){if(await policy.canAssign(actor,row,input.assignedTo,client)!==true)throw deny();}
    else if(await policy.canUpdate(actor,row,action,input,client)!==true)throw deny();
    const {reason,...fields}=input;if(action==='accept')fields.status='accepted';
    if(Object.hasOwn(fields,'status')){
      const candidate={...row,...(Object.hasOwn(fields,'licensePlate')?{license_plate:fields.licensePlate}:{}),...(Object.hasOwn(fields,'resultFileId')?{result_file_id:fields.resultFileId}:{})};
      await requireTransition(policy.caseTransition,actor,candidate,fields.status,reason,client);
    }
    if(Object.hasOwn(fields,'resultFileId'))await link(actor,fields.resultFileId,row,client,{kind:'case'});
    if(!Object.keys(fields).length)throw invalid(null,'Can it nhat mot truong cap nhat.');
    const result=await store.update(client,id,fields);await emit(client,actor,`registration.${action}`,id,reason??null);const data=await presentCase(actor,result);return {status:200,body:{data},headers:{etag:tag(result,data)}};
   });
  },
  async items(actor,caseId,query){v.id(actor?.id,'actor');const row=await caseAccess(store.client,actor,caseId);const q=v.page(query);const {rows,total}=await store.listItems(store.client,caseId,q);const data=[];for(const item of rows)data.push(await presentItem(actor,row,item));return {data,meta:{page:q.page,pageSize:q.pageSize,total,totalPages:Math.ceil(total/q.pageSize)}};},
  async item(actor,id){v.id(actor?.id,'actor');v.id(id);const item=await store.getItem(store.client,id);if(!item)throw missing();const row=await caseAccess(store.client,actor,item.case_id);const data=await presentItem(actor,row,item);return {data,etag:tag(item,data)};},
  async createItem(actor,caseId,body,key){v.id(caseId);v.object(body,['documentType','status','note'],['documentType','status']);v.str(body.documentType,'documentType',100);v.str(body.status,'status',40);if(Object.hasOwn(body,'note'))v.str(body.note,'note',10000,true);return write(descriptor(actor,'POST',`/registration-cases/${caseId}/checklist`,body,key,true),async client=>{const row=await lockedCase(client,actor,caseId);if(await policy.canCreateItem(actor,row,body,client)!==true)throw deny();await requireTransition(policy.itemTransition,actor,null,body.status,null,client);const item=await store.createItem(client,caseId,body);await emit(client,actor,'registration.checklist.create',item.id);const data=await presentItem(actor,row,item);return {status:201,body:{data},headers:{location:`/api/v1/registration-checklist-items/${item.id}`,etag:tag(item,data)}};});},
  async changeItem(actor,id,body,header,key,action='update'){
   v.id(id);v.object(body,action==='submit-document'?['fileId','note']:['status','fileId','note'],action==='submit-document'?['fileId']:[]);if(!Object.keys(body).length)throw invalid(null,'Can it nhat mot truong.');
   if(Object.hasOwn(body,'status'))v.str(body.status,'status',40);if(Object.hasOwn(body,'fileId')&&body.fileId!==null)v.id(body.fileId,'fileId');if(action==='submit-document'&&body.fileId===null)throw invalid('fileId','Can tep.');if(Object.hasOwn(body,'note'))v.str(body.note,'note',10000,true);
   return write(descriptor(actor,action==='update'?'PATCH':'POST',`/registration-checklist-items/${id}${action==='update'?'':`/${action}`}`,body,key,false,header||null),async client=>{
    const initial=await store.getItem(client,id);if(!initial)throw missing();const caseRow=await lockedCase(client,actor,initial.case_id);const row=await store.getItem(client,id,true);if(!row||row.case_id!==caseRow.id)throw missing();
    const before=await presentItem(actor,caseRow,row);v.precondition(header,tag(row,before));
    const permit=action==='submit-document'?policy.canSubmitItem:policy.canUpdateItem;if(await permit(actor,caseRow,row,body,client)!==true)throw deny();
    const fields={...body};if(action==='submit-document'){fields.status='submitted';fields.reviewedBy=null;}
    if(Object.hasOwn(fields,'status')){if(fields.status==='submitted' && !(Object.hasOwn(fields,'fileId')?fields.fileId:row.file_id))throw invalid('fileId','Can tep khi nop chung tu.');await requireTransition(policy.itemTransition,actor,row,fields.status,null,client);if(action==='update')fields.reviewedBy=actor.id;}
    if(Object.hasOwn(fields,'fileId'))await link(actor,fields.fileId,caseRow,client,{kind:'item',itemId:row.id});
    const updated=await store.updateItem(client,id,fields);await emit(client,actor,`registration.checklist.${action}`,id);const data=await presentItem(actor,caseRow,updated);return {status:200,body:{data},headers:{etag:tag(updated,data)}};
   });
  },
 };
}
module.exports={createRegistrationService};
