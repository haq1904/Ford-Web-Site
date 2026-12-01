const {lockQueue}=require('../../shared/vehicle-queue-lock');
function scopeClause(scope,values,alias='o') {
  if(scope.kind==='all')return 'TRUE';
  if(scope.kind!=='sale'||typeof scope.userId!=='string')throw new Error('Invalid allocation scope');
  values.push(scope.userId);return `${alias}.sale_id = $${values.length}::uuid`;
}
function createAllocationStore(db) {
  return {
    async lockQueueForRequest(client,scope,id) {const v=[id],s=scopeClause(scope,v);const row=(await client.query(`SELECT o.id AS order_id,o.variant_id,o.color_id FROM public.allocation_requests r JOIN public.sales_orders o ON o.id=r.order_id WHERE r.id=$1 AND ${s}`,v)).rows[0];if(!row)return null;await lockQueue(client,row.variant_id,row.color_id);return row;},
    async order(client,scope,id,lock=false) {const v=[id],s=scopeClause(scope,v);return (await client.query(`SELECT o.* FROM public.sales_orders o WHERE o.id=$1 AND ${s}${lock?' FOR UPDATE':''}`,v)).rows[0];},
    async request(client,scope,id,lock=false) {const v=[id],s=scopeClause(scope,v);return (await client.query(`SELECT r.* FROM public.allocation_requests r JOIN public.sales_orders o ON o.id=r.order_id WHERE r.id=$1 AND ${s}${lock?' FOR UPDATE OF r':''}`,v)).rows[0];},
    async vehicle(client,id) {return (await client.query('SELECT * FROM public.vehicles WHERE id=$1 FOR UPDATE',[id])).rows[0];},
    async list(scope,opt) {const v=[],where=[scopeClause(scope,v)];for(const [key,col] of [['status','r.status'],['orderId','r.order_id']])if(opt[key]!==undefined){v.push(opt[key]);where.push(`${col}=$${v.length}`)}const clause=where.join(' AND ');const count=await db.query(`SELECT count(*)::int AS total FROM public.allocation_requests r JOIN public.sales_orders o ON o.id=r.order_id WHERE ${clause}`,v);const data=await db.query(`SELECT r.* FROM public.allocation_requests r JOIN public.sales_orders o ON o.id=r.order_id WHERE ${clause} ORDER BY r.created_at ${opt.desc?'DESC':'ASC'}, r.id LIMIT $${v.length+1} OFFSET $${v.length+2}`,[...v,opt.pageSize,(opt.page-1)*opt.pageSize]);return {rows:data.rows,total:count.rows[0].total};},
    async listOrder(scope,id) {const v=[id],s=scopeClause(scope,v);return (await db.query(`SELECT a.* FROM public.vehicle_allocations a JOIN public.sales_orders o ON o.id=a.order_id WHERE o.id=$1 AND ${s} ORDER BY a.created_at,a.id`,v)).rows;},
    async newRequest(client,orderId,actor) {return (await client.query(`INSERT INTO public.allocation_requests (order_id,requested_by,status,requested_at) VALUES ($1,$2,'pending',now()) RETURNING *`,[orderId,actor])).rows[0];},
    async markRequest(client,id,status,actor,reason) {return (await client.query(`UPDATE public.allocation_requests SET status=$2::text, reviewed_by=CASE WHEN $2::text='cancelled' THEN NULL ELSE $3::uuid END, reviewed_at=CASE WHEN $2::text='cancelled' THEN NULL ELSE now() END, reason=$4 WHERE id=$1 AND status='pending' RETURNING *`,[id,status,actor,reason])).rows[0];},
    async insertAllocation(client,requestId,orderId,vehicleId,actor) {return (await client.query(`INSERT INTO public.vehicle_allocations (request_id,order_id,vehicle_id,status,allocated_by,allocated_at) VALUES ($1,$2,$3,'held',$4,now()) RETURNING *`,[requestId,orderId,vehicleId,actor])).rows[0];},
  };
}
module.exports={createAllocationStore};
