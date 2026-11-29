const UUID_RE=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_COLUMNS='id,created_at,updated_at,event_type,title,body,target_type,target_id,read_at';

function createNotificationStore(db){
 if(!db||typeof db.query!=='function'||typeof db.transaction!=='function')throw new TypeError('Database required');
 return {
  async insertRow(client,event){const result=await client.query(`INSERT INTO public.notifications(recipient_id,event_type,event_key,title,body,target_type,target_id)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(recipient_id,event_type,event_key) DO NOTHING RETURNING ${SAFE_COLUMNS},recipient_id`,[event.recipientId,event.eventType,event.eventKey,event.title,event.body,event.targetType,event.targetId]);return result.rows[0]||null;},
  async insert(client,event){const result=await client.query(`INSERT INTO public.notifications(recipient_id,event_type,event_key,title,body,target_type,target_id)
    VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(recipient_id,event_type,event_key) DO NOTHING RETURNING id`,[event.recipientId,event.eventType,event.eventKey,event.title,event.body,event.targetType,event.targetId]);return result.rowCount===1;},
  async list(actorId,q){const args=[actorId];const where=q.unreadOnly==='true'?' AND read_at IS NULL':'';const total=(await db.query(`SELECT count(*)::integer AS total FROM public.notifications WHERE recipient_id=$1${where}`,args)).rows[0].total;const rows=(await db.query(`SELECT ${SAFE_COLUMNS} FROM public.notifications WHERE recipient_id=$1${where} ORDER BY created_at ${q.sort.startsWith('-')?'DESC':'ASC'},id LIMIT $2 OFFSET $3`,[...args,q.pageSize,q.offset])).rows;return {rows,total};},
  async listSince(actorId,{sinceId,sinceTimestamp,limit=100}={}){
   const safeLimit=Math.min(Math.max(Number.isInteger(limit)?limit:100,1),200);
   if(typeof sinceId==='string'&&UUID_RE.test(sinceId)){
    const anchor=await db.query('SELECT created_at,id FROM public.notifications WHERE id=$1 AND recipient_id=$2',[sinceId,actorId]);
    if(anchor.rows[0]){
     const result=await db.query(`SELECT ${SAFE_COLUMNS} FROM public.notifications WHERE recipient_id=$1 AND (created_at,id) > ($2::timestamptz,$3::uuid) ORDER BY created_at ASC,id ASC LIMIT $4`,[actorId,anchor.rows[0].created_at,anchor.rows[0].id,safeLimit]);
     return result.rows;
    }
   }
   if(typeof sinceTimestamp==='string'&&sinceTimestamp.trim()&&Number.isFinite(Date.parse(sinceTimestamp))){
    const result=await db.query(`SELECT ${SAFE_COLUMNS} FROM public.notifications WHERE recipient_id=$1 AND created_at > $2::timestamptz ORDER BY created_at ASC,id ASC LIMIT $3`,[actorId,sinceTimestamp.trim(),safeLimit]);
    return result.rows;
   }
   return [];
  },
  async unreadCount(actorId){return (await db.query('SELECT count(*)::integer AS count FROM public.notifications WHERE recipient_id=$1 AND read_at IS NULL',[actorId])).rows[0].count;},
  async read(actorId,id){return db.transaction(async client=>{const result=await client.query(`UPDATE public.notifications SET read_at=now() WHERE id=$1 AND recipient_id=$2 AND read_at IS NULL RETURNING ${SAFE_COLUMNS}`,[id,actorId]);if(result.rows[0])return result.rows[0];return (await client.query(`SELECT ${SAFE_COLUMNS} FROM public.notifications WHERE id=$1 AND recipient_id=$2`,[id,actorId])).rows[0]||null;});},
  async readAll(actorId){return (await db.query('UPDATE public.notifications SET read_at=now() WHERE recipient_id=$1 AND read_at IS NULL',[actorId])).rowCount;},
 };
}
module.exports={createNotificationStore};
