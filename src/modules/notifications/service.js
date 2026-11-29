const {ApiError,invalid}=require('../../shared/errors');
const v=require('./validation');
const ISO_TIMESTAMP_RE=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
function dto(row){return{id:row.id,createdAt:row.created_at,updatedAt:row.updated_at,eventType:row.event_type,title:row.title,body:row.body,targetType:row.target_type,targetId:row.target_id,readAt:row.read_at};}
/** Event templates and recipient policy are mandatory; publisher must be called with the caller's transaction client. */
function createNotificationService({store,buildEvent,canReceive,onInserted}){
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
   for(const recipientId of unique){
    if(await canReceive(client,recipientId,event)!==true)throw new ApiError(403,'FORBIDDEN','Nguoi nhan khong duoc phep.');
    const payload={recipientId,eventType:event.eventType,eventKey:event.eventKey,title:event.title,body,targetType,targetId};
    let row=null;let ok=false;
    if(typeof store.insertRow==='function'){row=await store.insertRow(client,payload);ok=Boolean(row);}
    else{ok=await store.insert(client,payload);}
    if(ok){
     inserted++;
     if(typeof onInserted==='function'){
      const now=new Date().toISOString();
      const notification=row?dto(row):{id:null,createdAt:now,updatedAt:now,eventType:event.eventType,title:event.title,body,targetType,targetId,readAt:null};
      await onInserted(client,{recipientId:row?.recipient_id??recipientId,notification});
     }
    }
   }
   return {inserted};
  },
  async list(actor,query){v.id(actor?.id,'actor');const q=v.page(query,['unreadOnly']);if(q.unreadOnly!==undefined&&!['true','false'].includes(q.unreadOnly))throw invalid('unreadOnly','Can true hoac false.');const {rows,total}=await store.list(actor.id,q);return{data:rows.map(dto),meta:{page:q.page,pageSize:q.pageSize,total,totalPages:Math.ceil(total/q.pageSize)}};},
  async listSince(actor,opts={}){
   v.id(actor?.id,'actor');
   if(!opts||typeof opts!=='object'||Array.isArray(opts))throw invalid(null,'Tham so khong hop le.');
   const sinceId=opts.sinceId!==undefined&&opts.sinceId!==null&&opts.sinceId!==''?v.id(opts.sinceId,'sinceId'):undefined;
   let sinceTimestamp;
   if(opts.sinceTimestamp!==undefined&&opts.sinceTimestamp!==null&&opts.sinceTimestamp!==''){
    if(typeof opts.sinceTimestamp!=='string'||!ISO_TIMESTAMP_RE.test(opts.sinceTimestamp.trim())||!Number.isFinite(Date.parse(opts.sinceTimestamp)))throw invalid('sinceTimestamp','Thoi gian khong hop le.');
    sinceTimestamp=opts.sinceTimestamp.trim();
   }
   let limit;
   if(opts.limit!==undefined){
    if(!Number.isInteger(opts.limit)||opts.limit<1||opts.limit>200)throw invalid('limit','Gioi han khong hop le.');
    limit=opts.limit;
   }
   if(typeof store.listSince!=='function')return [];
   const rows=await store.listSince(actor.id,{sinceId,sinceTimestamp,limit});
   return rows.map(dto);
  },
  async count(actor){v.id(actor?.id,'actor');return {count:await store.unreadCount(actor.id)};},
  async read(actor,id){v.id(actor?.id,'actor');v.id(id);const row=await store.read(actor.id,id);if(!row)throw new ApiError(404,'NOT_FOUND','Khong tim thay thong bao.');return dto(row);},
  async readAll(actor){v.id(actor?.id,'actor');return {updatedCount:await store.readAll(actor.id)};},
 };
}
module.exports={createNotificationService,dto};
