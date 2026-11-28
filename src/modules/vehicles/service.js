const { ApiError, invalid } = require('../../shared/errors');
const v = require('./validation');
const fields={ vehicles: { variantId:'variant_id',colorId:'color_id',vin:'vin',engineNumber:'engine_number',modelYear:'model_year',sourceStatus:'source_status',availabilityStatus:'availability_status',estimatedArrivalDate:'estimated_arrival_date',actualArrivalDate:'actual_arrival_date',location:'location',note:'note' }, batches: { variantId:'variant_id',colorId:'color_id',quantityRemaining:'quantity_remaining',sourceStatus:'source_status',estimatedArrivalDate:'estimated_arrival_date',note:'note' } };
const isoDate = value => value instanceof Date ? value.toISOString().slice(0,10) : value;
function dto(resource,row) {
  const output={id:row.id,createdAt:row.created_at,updatedAt:row.updated_at};
  for (const [key,col] of Object.entries(fields[resource])) output[key] = key.endsWith('Date') ? isoDate(row[col]) : row[col];
  return output;
}
const denied = () => new ApiError(403,'FORBIDDEN','Khong du quyen.');
function createVehicleService({store,policy}) {
  const callbacks=['canRead','canListAll','canCreate','canUpdate','allowTransition','allowBatchQuantity','canReadHistory','canViewStock'];
  if (!store || !policy || callbacks.some(k=>typeof policy[k] !== 'function')) throw new TypeError('Explicit vehicle policy is required');
  async function read(actor,resource,id) {
    v.id(id); const row=await store.get(resource,id);
    if (!row || await policy.canRead(actor,resource,row)!==true) throw new ApiError(404,'NOT_FOUND','Khong tim thay.');
    return row;
  }
  const configured = () => new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy tac chua duoc duyet.');
  return {
    async list(actor,resource,query) {
      const params=v.list(query,resource==='vehicles'?['variantId','colorId','vin','availabilityStatus','sourceStatus','from','to']:['variantId','colorId','sourceStatus']);
      // Only global-scope lists are implemented. Restricted users must fail closed until a scoped query is supplied.
      if (await policy.canListAll(actor,resource)!==true) throw denied();
      const {rows,total}=await store.list(resource,params);
      return {data:rows.map(row=>dto(resource,row)),meta:{page:params.page,pageSize:params.pageSize,total,totalPages:Math.ceil(total/params.pageSize)}};
    },
    async get(actor,resource,id) { const row=await read(actor,resource,id); return {data:dto(resource,row),etag:v.tag(row)}; },
    async create(actor,resource,input) {
      v.id(actor?.id,'actor'); v.payload(resource,input);
      if (await policy.canCreate(actor,resource,input)!==true) throw denied();
      if (resource==='vehicles' && await policy.allowTransition(actor,null,input)!==true) throw configured();
      const row=await store.create(resource,input,actor); return {data:dto(resource,row),etag:v.tag(row)};
    },
    async update(actor,resource,id,input,header,reason=null) {
      v.id(actor?.id,'actor'); v.id(id); v.payload(resource,input,true); const version=v.match(header,id);
      const authorize=async row=>{
        if(await policy.canUpdate(actor,resource,row,input)!==true) throw denied();
        if(resource==='vehicles' && (Object.hasOwn(input,'availabilityStatus')||Object.hasOwn(input,'sourceStatus')) && await policy.allowTransition(actor,row,input)!==true) throw configured();
        if(resource==='batches' && Object.hasOwn(input,'quantityRemaining') && await policy.allowBatchQuantity(actor,row,input)!==true) throw configured();
      };
      const row=await store.update(resource,id,version,input,actor,authorize,reason); return {data:dto(resource,row),etag:v.tag(row)};
    },
    async history(actor,id,query) {
      const row=await read(actor,'vehicles',id); if(await policy.canReadHistory(actor,row)!==true) throw denied();
      const params=v.list(query,[]), {rows,total}=await store.history(id,params);
      return { data:rows.map(r=>({id:r.id,createdAt:r.created_at,vehicleId:r.vehicle_id,oldStatus:r.old_status,newStatus:r.new_status,changedBy:r.changed_by,reason:r.reason,changedAt:r.changed_at})), meta:{page:params.page,pageSize:params.pageSize,total,totalPages:Math.ceil(total/params.pageSize)} };
    },
    async stock(actor,query) {
      const allowed=['modelId','variantId','colorId'];
      for(const key of Object.keys(query)) { if (!allowed.includes(key)) throw invalid(key,'Bo loc khong duoc ho tro.'); v.id(query[key],key); }
      if(await policy.canViewStock(actor,query)!==true) throw denied();
      const rows=await store.stock(query);
      return { asOf:new Date().toISOString(), items:rows.map(row=>({modelId:row.model_id,variantId:row.variant_id,colorId:row.color_id,available:null,incoming:null,held:null})) };
    },
    async materialize(actor,id) { v.id(actor?.id,'actor'); const row=await read(actor,'batches',id); if(await policy.canUpdate(actor,'batches',row,{})!==true) throw denied(); throw configured(); },
  };
}
module.exports = {createVehicleService};
