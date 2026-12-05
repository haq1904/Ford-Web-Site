const {ApiError}=require('../../shared/errors');
const {escapeLike,foldSearchText,foldVietnameseSql}=require('../../shared/search-helpers');
function createRegistrationStore(db){
 if(!db||typeof db.query!=='function'||typeof db.transaction!=='function')throw new TypeError('Database required');
 return {
  transaction: fn=>db.transaction(fn),
  async order(client,id){return (await client.query('SELECT * FROM public.sales_orders WHERE id=$1 FOR UPDATE',[id])).rows[0]||null;},
  async get(client,id,lock=false){return (await client.query(`SELECT * FROM public.registration_cases WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
  async list(query,scope){
   const args=[],where=[];
   const bind=(sql,val)=>{args.push(val);where.push(sql.replace('?',`$${args.length}`));};
   if(scope.kind==='assigned')bind('rc.assigned_to=?',scope.userId);
   if(scope.kind==='sale')bind('o.sale_id=?',scope.userId);
   for(const [k,col] of [['status','rc.status'],['assignedTo','rc.assigned_to'],['orderId','rc.order_id']])if(query[k]!==undefined)bind(`${col}=?`,query[k]);
   if(typeof query.q==='string'&&query.q.trim()){
    const cleanQ=query.q.trim();
    const escapedPat=`%${escapeLike(cleanQ)}%`;
    args.push(escapedPat);
    const rawIdx=args.length;
    const foldedQ=foldSearchText(cleanQ);
    const foldedPat=`%${escapeLike(foldedQ)}%`;
    let foldedIdx=rawIdx;
    if(foldedPat!==escapedPat){
     args.push(foldedPat);
     foldedIdx=args.length;
    }
    where.push(`(
     rc.id::text ILIKE $${rawIdx} ESCAPE '\\'
     OR o.order_code ILIKE $${rawIdx} ESCAPE '\\'
     OR ${foldVietnameseSql('c.legal_name')} LIKE $${foldedIdx} ESCAPE '\\'
     OR alloc.vin ILIKE $${rawIdx} ESCAPE '\\'
     OR alloc.internal_code ILIKE $${rawIdx} ESCAPE '\\'
     OR rc.license_plate ILIKE $${rawIdx} ESCAPE '\\'
     OR ${foldVietnameseSql('rc.note')} LIKE $${foldedIdx} ESCAPE '\\'
    )`);
   }
   const filter=where.length?`WHERE ${where.join(' AND ')}`:'';
   const from=`FROM public.registration_cases rc
    JOIN public.sales_orders o ON o.id=rc.order_id
    LEFT JOIN public.customers c ON c.id=o.customer_id
    LEFT JOIN LATERAL (
     SELECT va.vehicle_id, v.vin, v.internal_code
     FROM public.vehicle_allocations va
     JOIN public.vehicles v ON v.id=va.vehicle_id
     WHERE va.order_id=o.id AND va.released_at IS NULL
     ORDER BY va.allocated_at DESC NULLS LAST, va.id DESC
     LIMIT 1
    ) alloc ON true ${filter}`;
   const total=(await db.query(`SELECT count(*)::integer AS total ${from}`,args)).rows[0].total;
   const rows=(await db.query(`SELECT rc.*, o.order_code, c.legal_name AS customer_name, c.phone AS customer_phone, alloc.vin AS vehicle_vin, alloc.internal_code AS vehicle_internal_code ${from} ORDER BY rc.created_at ${query.sort.startsWith('-')?'DESC':'ASC'},rc.id LIMIT $${args.length+1} OFFSET $${args.length+2}`,[...args,query.pageSize,query.offset])).rows;
   return {total,rows};
  },
  async listAssignees(client=db){
   return (await client.query(
    `SELECT DISTINCT u.id, u.username, u.full_name
     FROM public.users u
     JOIN public.user_roles ur ON ur.user_id = u.id
     JOIN public.roles r ON r.id = ur.role_id
     WHERE u.is_active = true AND LOWER(r.code) IN ('dangky', 'registration')
     ORDER BY u.full_name ASC, u.username ASC`
   )).rows;
  },
  async create(client,orderId,note){try{return (await client.query('INSERT INTO public.registration_cases(order_id,status,note) VALUES ($1,$2,$3) RETURNING *',[orderId,'pending',note])).rows[0];}catch(e){if(e.code==='23505'&&e.constraint==='registration_cases_order_id_key')throw new ApiError(409,'CONFLICT','Don da co ho so dang ky.');throw e;}},
  async update(client,id,fields){const mapping={assignedTo:'assigned_to',status:'status',estimatedCompletionDate:'estimated_completion_date',licensePlate:'license_plate',resultFileId:'result_file_id',note:'note'};const keys=Object.keys(fields);return (await client.query(`UPDATE public.registration_cases SET ${keys.map((k,i)=>`${mapping[k]}=$${i+2}`).join(', ')} WHERE id=$1 RETURNING *`,[id,...keys.map(k=>fields[k])])).rows[0];},
  async getItem(client,id,lock=false){return (await client.query(`SELECT * FROM public.registration_checklist_items WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0]||null;},
  async listItems(client,caseId,query){const total=(await client.query('SELECT count(*)::integer AS total FROM public.registration_checklist_items WHERE case_id=$1',[caseId])).rows[0].total;const rows=(await client.query(`SELECT * FROM public.registration_checklist_items WHERE case_id=$1 ORDER BY created_at ${query.sort.startsWith('-')?'DESC':'ASC'},id LIMIT $2 OFFSET $3`,[caseId,query.pageSize,query.offset])).rows;return {total,rows};},
  async createItem(client,caseId,input){return (await client.query('INSERT INTO public.registration_checklist_items(case_id,document_type,status,note) VALUES($1,$2,$3,$4) RETURNING *',[caseId,input.documentType,input.status,input.note??null])).rows[0];},
  async updateItem(client,id,input){const mapping={status:'status',fileId:'file_id',note:'note',reviewedBy:'reviewed_by'};const keys=Object.keys(input);return (await client.query(`UPDATE public.registration_checklist_items SET ${keys.map((k,i)=>`${mapping[k]}=$${i+2}`).join(', ')} WHERE id=$1 RETURNING *`,[id,...keys.map(k=>input[k])])).rows[0];},
  client:db,
 };
}
module.exports={createRegistrationStore};
