function createAuditStore(db){
 if(!db||typeof db.query!=='function')throw new TypeError('Database required');
 return {
  async insert(client,event){const result=await client.query(`INSERT INTO public.audit_logs(actor_id,action,entity_type,entity_id,before_data,after_data,reason,occurred_at)
   VALUES($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,now()) RETURNING id`,[event.actorId,event.action,event.entityType,event.entityId,event.beforeData===null?null:JSON.stringify(event.beforeData),event.afterData===null?null:JSON.stringify(event.afterData),event.reason]);return result.rows[0].id;},
  async list(actor,q,scope){
   const args=[],where=[];const bind=(sql,val)=>{args.push(val);where.push(sql.replace('?',`$${args.length}`));};
   if(scope.kind==='actor')bind('actor_id=?',actor.id);
   for(const [key,col] of [['entityType','entity_type'],['entityId','entity_id'],['actorId','actor_id']])if(q[key]!==undefined)bind(`${col}=?`,q[key]);
   if(q.from!==undefined)bind("occurred_at >= (?::date::timestamp AT TIME ZONE 'UTC')",q.from);
   if(q.to!==undefined)bind("occurred_at < ((?::date + 1)::timestamp AT TIME ZONE 'UTC')",q.to);
   const filter=where.length?`WHERE ${where.join(' AND ')}`:'';
   const total=(await db.query(`SELECT count(*)::integer AS total FROM public.audit_logs ${filter}`,args)).rows[0].total;
   const rows=(await db.query(`SELECT id,created_at,actor_id,action,entity_type,entity_id,reason,occurred_at FROM public.audit_logs ${filter} ORDER BY created_at ${q.sort.startsWith('-')?'DESC':'ASC'},id LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,q.pageSize,q.offset])).rows;
   return {rows,total};
  },
 };
}
module.exports={createAuditStore};
