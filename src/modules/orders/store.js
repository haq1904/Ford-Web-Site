function whereScope(scope,values,alias='o') {
  if(scope.kind==='all') return 'TRUE';
  if(scope.kind!=='sale' || typeof scope.userId!=='string') throw new Error('Invalid order scope');
  values.push(scope.userId); return `${alias}.sale_id = $${values.length}::uuid`;
}
function createOrderStore(db) {
  return {
    async list(scope,opt) { const v=[]; const where=[whereScope(scope,v)];
      for(const [key,column] of [['status','status'],['saleId','sale_id'],['variantId','variant_id']]) if(opt[key]) {v.push(opt[key]);where.push(`o.${column} = $${v.length}`);}
      if(opt.q){v.push(opt.q);where.push(`position(lower($${v.length}) in lower(o.order_code)) > 0`)}
      for(const [key,op] of [['from','>='],['to','<=']]) if(opt[key]) {v.push(opt[key]);where.push(`o.created_at ${op} $${v.length}::date${key==='to'?" + interval '1 day' - interval '1 microsecond'":''}`);}
      const clause=where.join(' AND ');const sort={createdAt:'o.created_at',orderCode:'o.order_code',status:'o.status'}[opt.sort]; if(!sort)throw new Error('Invalid sort');
      const count=await db.query(`SELECT count(*)::int AS total FROM public.sales_orders o WHERE ${clause}`,v);
      const result=await db.query(`SELECT o.* FROM public.sales_orders o WHERE ${clause} ORDER BY ${sort} ${opt.desc?'DESC':'ASC'}, o.id LIMIT $${v.length+1} OFFSET $${v.length+2}`,[...v,opt.pageSize,(opt.page-1)*opt.pageSize]);
      return {rows:result.rows,total:count.rows[0].total}; },
    async get(scope,id,client=db,lock=false) {const v=[id],scopeSql=whereScope(scope,v);return (await client.query(`SELECT o.* FROM public.sales_orders o WHERE o.id=$1 AND ${scopeSql}${lock?' FOR UPDATE':''}`,v)).rows[0];},
    async insert(client,data) {return (await client.query(`INSERT INTO public.sales_orders (order_code,customer_id,deal_id,sale_id,purchase_type,variant_id,color_id,sale_price,status,estimated_delivery_date,note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'new',$9,$10) RETURNING *`,[data.orderCode,data.customerId,data.dealId??null,data.saleId,data.purchaseType,data.variantId,data.colorId,data.salePrice,data.estimatedDeliveryDate??null,data.note??null])).rows[0];},
    async insertItem(client,orderId,item) {return (await client.query('INSERT INTO public.order_items (order_id,item_type,description,quantity,unit_price,amount,note) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *',[orderId,item.itemType,item.description,item.quantity,item.unitPrice,item.amount,item.note??null])).rows[0];},
    async update(client,scope,id,version,data) {const fields={purchaseType:'purchase_type',variantId:'variant_id',colorId:'color_id',salePrice:'sale_price',estimatedDeliveryDate:'estimated_delivery_date',note:'note'};const v=[id,version],clause=whereScope(scope,v); const sets=Object.keys(data).map(k=>{v.push(data[k]);return `${fields[k]} = $${v.length}`});return (await client.query(`UPDATE public.sales_orders o SET ${sets.join(', ')} WHERE o.id=$1 AND o.version=$2 AND ${clause} RETURNING o.*`,v)).rows[0];},
    async items(scope,id) {const v=[id],clause=whereScope(scope,v);return (await db.query(`SELECT i.* FROM public.order_items i JOIN public.sales_orders o ON o.id=i.order_id WHERE o.id=$1 AND ${clause} ORDER BY i.created_at,i.id`,v)).rows;},
    async getItem(scope,itemId,client=db) {const v=[itemId],clause=whereScope(scope,v);return (await client.query(`SELECT i.* FROM public.order_items i JOIN public.sales_orders o ON o.id=i.order_id WHERE i.id=$1 AND ${clause}`,v)).rows[0];},
    async updateItem(client,itemId,version,item) {return (await client.query('UPDATE public.order_items SET description=$3,quantity=$4,unit_price=$5,amount=$6,note=$7 WHERE id=$1 AND version=$2 RETURNING *',[itemId,version,item.description,item.quantity,item.unitPrice,item.amount,item.note])).rows[0];},
  };
}
module.exports={createOrderStore};
