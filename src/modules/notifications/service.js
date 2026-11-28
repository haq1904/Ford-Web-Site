const {ApiError,invalid}=require('../../shared/errors');
const v=require('./validation');
function dto(row){return{id:row.id,createdAt:row.created_at,updatedAt:row.updated_at,eventType:row.event_type,title:row.title,body:row.body,targetType:row.target_type,targetId:row.target_id,readAt:row.read_at};}
/** Event templates and recipient policy are mandatory; publisher must be called with the caller's transaction client. */
function createNotificationService({store,buildEvent,canReceive}){
 if(!store||typeof buildEvent!=='function'||typeof canReceive!=='function')throw new TypeError('Notification dependencies required');
 return {
  async publish(client,input){
   if(!client||typeof client.query!=='function')throw new TypeError('Transaction client required');
   const event=await buildEvent(input);
   if(!event||typeof event!=='object'||Array.isArray(event)||Object.keys(event).some(k=>!['eventType','eventKey','recipients','title','body','targetType','targetId'].includes(k)))throw new TypeError('Invalid notification template');
   v.str(event.eventType,'eventType',100);v.str(event.eventKey,'eventKey',150);v.str(event.title,'title',255);
   const body=event.body??null,targetType=event.targetType??null,targetId=event.targetId??null;
   if(body!==null)v.str(body,'body',1000);if(targetType!==null)v.str(targetType,'targetType',50);if(targetId!==null)v.id(targetId,'targetId');
   if((targetType===null)!==(targetId===null))throw invalid('targetId','Can du loai va ma ho so.');
   if(!Array.isArray(event.recipients)||!event.recipients.length||event.recipients.length>1000)throw invalid('recipients','Danh sach khong hop le.');
   const unique=[...new Set(event.recipients.map(x=>v.id(x,'recipientId')))];let inserted=0;
   for(const recipientId of unique){if(await canReceive(client,recipientId,event)!==true)throw new ApiError(403,'FORBIDDEN','Nguoi nhan khong duoc phep.');if(await store.insert(client,{recipientId,eventType:event.eventType,eventKey:event.eventKey,title:event.title,body,targetType,targetId}))inserted++;}
   return {inserted};
  },
  async list(actor,query){v.id(actor?.id,'actor');const q=v.page(query,['unreadOnly']);if(q.unreadOnly!==undefined&&!['true','false'].includes(q.unreadOnly))throw invalid('unreadOnly','Can true hoac false.');const {rows,total}=await store.list(actor.id,q);return{data:rows.map(dto),meta:{page:q.page,pageSize:q.pageSize,total,totalPages:Math.ceil(total/q.pageSize)}};},
  async count(actor){v.id(actor?.id,'actor');return {count:await store.unreadCount(actor.id)};},
  async read(actor,id){v.id(actor?.id,'actor');v.id(id);const row=await store.read(actor.id,id);if(!row)throw new ApiError(404,'NOT_FOUND','Khong tim thay thong bao.');return dto(row);},
  async readAll(actor){v.id(actor?.id,'actor');return {updatedCount:await store.readAll(actor.id)};},
 };
}
module.exports={createNotificationService};
