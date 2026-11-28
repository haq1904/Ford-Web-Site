const {ApiError,invalid}=require('../../shared/errors');const v=require('./validation');
const forbiddenKey=/password|passwd|secret|token|authorization|cookie|credential/i;
function safeSnapshot(value,depth=0){
 if(value===null)return null;
 if(depth>10 || typeof value!=='object' || Array.isArray(value) || Object.getPrototypeOf(value)!==Object.prototype)throw new TypeError('Audit snapshot must be a sanitized object');
 const inspect=(obj,n)=>{if(n>10)throw new TypeError('Audit snapshot too deep');for(const [key,val] of Object.entries(obj)){if(forbiddenKey.test(key))throw new TypeError('Sensitive audit key');if(val&&typeof val==='object'){if(Array.isArray(val)){for(const x of val)if(x&&typeof x==='object')inspect(x,n+1);}else inspect(val,n+1);}else if(!['string','number','boolean','undefined'].includes(typeof val)&&val!==null)throw new TypeError('Invalid audit value');}};
 inspect(value,depth);const raw=JSON.stringify(value);if(Buffer.byteLength(raw)>16384)throw new TypeError('Audit snapshot too large');return JSON.parse(raw);
}
function createAuditService({store,policy,sanitizeAudit}){
 if(!store||!policy||['scope','canRead','canViewReason'].some(k=>typeof policy[k]!=='function')||typeof sanitizeAudit!=='function')throw new TypeError('Audit policy and sanitizer required');
 return {
  async record(client,input){
   if(!client||typeof client.query!=='function')throw new TypeError('Transaction client required');
   if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['actorId','action','entityType','entityId','reason','beforeData','afterData'].includes(k)))throw new TypeError('Invalid audit event');
   const actorId=input.actorId??null;if(actorId!==null)v.id(actorId,'actorId');v.id(input.entityId,'entityId');
   const action=v.str(input.action,'action',100),entityType=v.str(input.entityType,'entityType',100),reason=input.reason??null;if(reason!==null)v.str(reason,'reason',10000);
   const sanitized=await sanitizeAudit(input);if(!sanitized||typeof sanitized!=='object'||Array.isArray(sanitized)||Object.keys(sanitized).some(k=>!['beforeData','afterData','reason'].includes(k)))throw new TypeError('Invalid audit sanitizer result');
   const safeReason=sanitized.reason??null;if(safeReason!==null)v.str(safeReason,'reason',10000);
   return store.insert(client,{actorId,action,entityType,entityId:input.entityId,reason:safeReason,beforeData:safeSnapshot(sanitized.beforeData??null),afterData:safeSnapshot(sanitized.afterData??null)});
  },
  async list(actor,query){
   v.id(actor?.id,'actor');const q=v.page(query,['entityType','entityId','actorId','from','to']);
   for(const k of ['entityId','actorId'])if(q[k]!==undefined)v.id(q[k],k);if(q.entityType!==undefined)v.str(q.entityType,'entityType',100);for(const k of ['from','to'])if(q[k]!==undefined)v.date(q[k],k);if(q.from&&q.to&&q.from>q.to)throw invalid('to','Ngay ket thuc khong hop le.');
   const scope=await policy.scope(actor);if(!scope||!['all','actor'].includes(scope.kind))throw new ApiError(403,'FORBIDDEN','Khong du quyen.');
   const {rows,total}=await store.list(actor,q,scope),data=[];
   for(const row of rows){if(await policy.canRead(actor,row)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.');const out={id:row.id,createdAt:row.created_at,actorId:row.actor_id,action:row.action,entityType:row.entity_type,entityId:row.entity_id,occurredAt:row.occurred_at};if(await policy.canViewReason(actor,row)===true)out.reason=row.reason;data.push(out);}
   return {data,meta:{page:q.page,pageSize:q.pageSize,total,totalPages:Math.ceil(total/q.pageSize)}};
  },
 };
}
module.exports={createAuditService};
