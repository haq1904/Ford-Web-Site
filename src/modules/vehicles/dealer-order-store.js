const { randomUUID }=require('node:crypto');
const { lockQueues }=require('../../shared/vehicle-queue-lock');
function createDealerOrderStore(db){
 return {
  async catalog(c,vins){
   const models=(await c.query('SELECT id,code,name,is_active,catalog_status FROM public.vehicle_models')).rows;
   const variants=(await c.query('SELECT id,model_id,model_code,name,is_active,catalog_status FROM public.vehicle_variants')).rows;
   const colors=(await c.query('SELECT id,code,name,is_active FROM public.colors')).rows;
   const pairs=(await c.query('SELECT id,variant_id,color_id,is_active,catalog_status,ws_price,approved_retail_price FROM public.variant_colors')).rows;
   const fordOrderItems=(await c.query(`SELECT i.variant_id,i.color_id,i.model_code_snapshot,i.color_code_snapshot,i.ws_price,i.quantity,r.id AS request_id,r.request_number,r.status FROM public.ford_order_request_items i JOIN public.ford_order_requests r ON r.id=i.request_id WHERE r.status <> 'rejected'`)).rows;
   const existingVins=vins.length?(await c.query('SELECT upper(vin) AS vin FROM public.vehicles WHERE upper(vin)=ANY($1::text[])',[vins])).rows.map(r=>r.vin):[];
   return {models,variants,colors,pairs,fordOrderItems,existingVins};
  },
  async create(c,actor,source,sheet,metadata,rows){
   const imp=(await c.query('INSERT INTO public.dealer_vehicle_imports(uploaded_by,source_name,sheet_name,source_metadata) VALUES($1,$2,$3,$4::jsonb) RETURNING *',[actor,source,sheet,JSON.stringify(metadata||{})])).rows[0];
   await this.insertRows(c,imp.id,rows);return imp;
  },
  async insertRows(c,id,rows){
   await c.query(`INSERT INTO public.dealer_vehicle_import_rows(import_id,row_number,parsed_data,validation_errors)
     SELECT $1,x.row_number,x.data,x.errors FROM unnest($2::int[],$3::jsonb[],$4::jsonb[]) x(row_number,data,errors)`,[id,rows.map(r=>r.rowNumber),rows.map(r=>JSON.stringify(r.data)),rows.map(r=>JSON.stringify(r.errors))]);
  },
  async get(c,id,lock=false){return (await c.query(`SELECT * FROM public.dealer_vehicle_imports WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0];},
  async rows(c,id){return (await c.query('SELECT * FROM public.dealer_vehicle_import_rows WHERE import_id=$1 ORDER BY row_number',[id])).rows;},
  async replaceRows(c,id,rows){await c.query('DELETE FROM public.dealer_vehicle_import_rows WHERE import_id=$1',[id]);await this.insertRows(c,id,rows);return (await c.query('UPDATE public.dealer_vehicle_imports SET revision=revision+1,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',[id])).rows[0];},
  async lockCatalog(c){await c.query("SELECT pg_advisory_xact_lock(hashtextextended('pmf-dealer-catalog-import',0))");},
  async createCatalog(c,row){
   const statusOf=(rec)=>rec.catalog_status||(rec.is_active===false?'discontinued':'active');
   let model=(await c.query('SELECT * FROM public.vehicle_models WHERE upper(code)=upper($1) FOR UPDATE',[row.familyCode])).rows[0];
   if(!model)model=(await c.query("INSERT INTO public.vehicle_models(code,name,is_active,catalog_status) VALUES($1,$2,true,'active') RETURNING *",[row.familyCode,row.familyName])).rows[0];
   else {
    const ms=statusOf(model);
    if(ms==='discontinued')throw Object.assign(new Error('Model discontinued'),{code:'CATALOG_CHANGED'});
    if(ms==='procurement_only')model=(await c.query("UPDATE public.vehicle_models SET is_active=true,catalog_status='active',updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[model.id])).rows[0];
   }
   let variant=(await c.query('SELECT * FROM public.vehicle_variants WHERE upper(model_code)=upper($1) FOR UPDATE',[row.variantCode])).rows[0];
   if(!variant)variant=(await c.query("INSERT INTO public.vehicle_variants(model_id,model_code,name,description,is_active,catalog_status) VALUES($1,$2,$3,$4,true,'active') RETURNING *",[model.id,row.variantCode,row.variantName,row.variantName])).rows[0];
   else {
    const vs=statusOf(variant);
    if(variant.model_id!==model.id||vs==='discontinued')throw Object.assign(new Error('Variant discontinued or model mismatch'),{code:'CATALOG_CHANGED'});
    if(vs==='procurement_only')variant=(await c.query("UPDATE public.vehicle_variants SET is_active=true,catalog_status='active',updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[variant.id])).rows[0];
   }
   let color=(await c.query('SELECT * FROM public.colors WHERE upper(code)=upper($1) FOR UPDATE',[row.colorCode])).rows[0];
   if(!color)color=(await c.query('INSERT INTO public.colors(code,name,is_active) VALUES($1,$2,true) RETURNING *',[row.colorCode,row.colorName])).rows[0];
   if(!color.is_active)throw Object.assign(new Error('Color inactive'),{code:'CATALOG_CHANGED'});
   let pair=(await c.query('SELECT * FROM public.variant_colors WHERE variant_id=$1 AND color_id=$2 FOR UPDATE',[variant.id,color.id])).rows[0];
   if(!pair)pair=(await c.query("INSERT INTO public.variant_colors(variant_id,color_id,is_active,catalog_status) VALUES($1,$2,true,'active') RETURNING *",[variant.id,color.id])).rows[0];
   else {
    const ps=statusOf(pair);
    if(ps==='discontinued')throw Object.assign(new Error('Pair discontinued'),{code:'CATALOG_CHANGED'});
    if(ps==='procurement_only')pair=(await c.query("UPDATE public.variant_colors SET is_active=true,catalog_status='active',updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[pair.id])).rows[0];
   }
   return {model,variant,color,pair};
  },
  async approvePrice(c,pair,variant,price,salePrice,actor){
   const updated=(await c.query('UPDATE public.variant_colors SET ws_price=$2,approved_retail_price=$3,retail_price_approved_by=$4,retail_price_approved_at=clock_timestamp() WHERE id=$1 RETURNING *',[pair.id,price,salePrice,actor])).rows[0];
   await c.query('INSERT INTO public.vehicle_retail_price_approvals(variant_id,variant_color_id,suggested_price,approved_price,wholesale_price,markup_percent,approved_by,approved_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[variant.id,pair.id,updated.suggested_retail_price,salePrice,price,updated.retail_markup_percent,actor,updated.retail_price_approved_at]);return updated;
  },
  async lockQueues(c,pairs){await lockQueues(c,pairs.map(x=>({variantId:x.variant.id,colorId:x.color.id})));},
  async lockPair(c,id){return (await c.query('SELECT * FROM public.variant_colors WHERE id=$1 FOR UPDATE',[id])).rows[0];},
  async createVehicle(c,variant,color,row,actor){
   const code='PMF-'+randomUUID().replace(/-/g,'').slice(0,20).toUpperCase();
   const vehicle=(await c.query(`INSERT INTO public.vehicles(variant_id,color_id,vin,internal_code,source_status,availability_status)
      VALUES($1,$2,$3,$4,'Sẵn','available') RETURNING *`,[variant.id,color.id,row.vin,code])).rows[0];
   await c.query("INSERT INTO public.vehicle_status_history(vehicle_id,old_status,new_status,changed_by,reason,changed_at) VALUES($1,NULL,'available',$2,'Nhập file đại lý',clock_timestamp())",[vehicle.id,actor]);return vehicle;
  },
  async link(c,rowId,vehicleId){await c.query('UPDATE public.dealer_vehicle_import_rows SET vehicle_id=$2 WHERE id=$1',[rowId,vehicleId]);},
  async confirm(c,id,actor){await c.query("UPDATE public.dealer_vehicle_imports SET status='confirmed',confirmed_by=$2,confirmed_at=clock_timestamp(),updated_at=clock_timestamp(),revision=revision+1 WHERE id=$1",[id,actor]);},
 };
}
module.exports={createDealerOrderStore};
