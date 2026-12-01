const {ApiError,invalid}=require('../../shared/errors');
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function id(x,field='id'){if(!uuid(x))throw invalid(field,'UUID khong hop le.')}
function policy(p){if(!p||!['all','sale'].includes(p.scope?.kind)||(p.scope.kind==='sale'&&!uuid(p.scope.userId)))throw new ApiError(403,'FORBIDDEN','Chinh sach khong hop le.');return p}
function body(value,fields,required=[]){if(!value||typeof value!=='object'||Array.isArray(value))throw invalid(null,'Can doi tuong JSON.');for(const k of Object.keys(value))if(!fields.includes(k))throw invalid(k,'Truong khong duoc ho tro.');for(const k of required)if(!Object.hasOwn(value,k))throw invalid(k,'Truong bat buoc.');}
function reason(value){if(typeof value!=='string'||!value.trim()||value.includes('\0')||Buffer.byteLength(value)>32000)throw invalid('reason','Can ly do hop le.');}
function requestDto(r){return {id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,orderId:r.order_id,requestedBy:r.requested_by,status:r.status,requestedAt:r.requested_at,reviewedBy:r.reviewed_by,reviewedAt:r.reviewed_at,reason:r.reason}}
function allocationDto(r){return {id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,requestId:r.request_id,orderId:r.order_id,vehicleId:r.vehicle_id,status:r.status,allocatedBy:r.allocated_by,allocatedAt:r.allocated_at,releasedAt:r.released_at,releaseReason:r.release_reason}}
function vehicleDto(r){return {id:r.id,createdAt:r.created_at,updatedAt:r.updated_at,variantId:r.variant_id,colorId:r.color_id,vin:r.vin,engineNumber:r.engine_number,modelYear:r.model_year,sourceStatus:r.source_status,availabilityStatus:r.availability_status,estimatedArrivalDate:r.estimated_arrival_date,actualArrivalDate:r.actual_arrival_date,location:r.location,note:r.note}}
function tag(r){return `"${r.id}:${r.version}"`}
function requiredVersion(requestId,header){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');const m=/^"([0-9a-f-]{36}):([1-9]\d*)"$/i.exec(header);if(!m||m[1].toLowerCase()!==requestId.toLowerCase())throw new ApiError(412,'VERSION_CONFLICT','Phien ban khong khop.');return m[2]}
function createAllocationService({db,store,executeIdempotent,assertOrderEligible,assertOrderVersion,assertVehicleAvailable,markVehicleAllocated,recordEvents}) {
  if(!db||!store||[executeIdempotent,assertOrderEligible,assertOrderVersion,assertVehicleAvailable,markVehicleAllocated,recordEvents].some(x=>typeof x!=='function'))throw new TypeError('Allocation dependencies required');
  const scopeUser=(p,actor)=>{policy(p);id(actor,'actor');if(p.scope.kind==='sale'&&p.scope.userId.toLowerCase()!==actor.toLowerCase())throw new ApiError(403,'FORBIDDEN','Pham vi khong hop le.')};
  async function transition(p,actor,key,requestId,header,input,status) {
    scopeUser(p,actor);id(key,'Idempotency-Key');id(requestId);body(input,['reason'],['reason']);reason(input.reason);
    const expected=requiredVersion(requestId,header);
    return executeIdempotent({actor,key,operation:`allocations.request.${requestId}.${status}`,payload:{body:input,ifMatch:header},run:async client=>{
      const req=await store.request(client,p.scope,requestId,true);if(!req)throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau.');
      if(String(req.version)!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');
      if(status==='cancelled'&&req.requested_by.toLowerCase()!==actor.toLowerCase())throw new ApiError(403,'FORBIDDEN','Khong du quyen huy.');
      if(req.status!=='pending')throw new ApiError(409,'INVALID_TRANSITION','Trang thai khong hop le.');
      const updated=await store.markRequest(client,requestId,status,actor,input.reason);if(!updated)throw new ApiError(409,'INVALID_TRANSITION','Trang thai khong hop le.');
      await recordEvents(client,{type:`allocation_request.${status}`,actor,request:updated});return {data:requestDto(updated),etag:tag(updated)};
    }});
  }
  return {
    async list(p,query){policy(p);const allowed=['page','pageSize','sort','status','orderId'];for(const [k,v] of Object.entries(query))if(!allowed.includes(k)||typeof v!=='string')throw invalid(k,'Bo loc khong hop le.');const number=(key,def,max)=>{const v=query[key];if(v===undefined)return def;if(!/^[1-9]\d*$/.test(v)||Number(v)>max)throw invalid(key,'Phan trang khong hop le.');return Number(v)};const page=number('page',1,1000000),pageSize=number('pageSize',20,100),sort=query.sort??'-createdAt';if(!['createdAt','-createdAt'].includes(sort))throw invalid('sort','Sap xep khong ho tro.');if(query.orderId!==undefined)id(query.orderId,'orderId');if(query.status!==undefined&&!['pending','approved','rejected','cancelled'].includes(query.status))throw invalid('status','Trang thai khong hop le.');const {rows,total}=await store.list(p.scope,{page,pageSize,desc:sort[0]==='-',status:query.status,orderId:query.orderId});return {data:rows.map(requestDto),meta:{page,pageSize,total,totalPages:Math.ceil(total/pageSize)}}},
    async allocations(p,orderId){policy(p);id(orderId);if(!await store.order(db,p.scope,orderId))throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');return (await store.listOrder(p.scope,orderId)).map(allocationDto)},
    async get(p,requestId){policy(p);id(requestId);const req=await store.request(db,p.scope,requestId);if(!req)throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau.');return {data:requestDto(req),etag:tag(req)}},
    async create(p,actor,key,orderId,header,input){scopeUser(p,actor);id(key,'Idempotency-Key');id(orderId);body(input,[]);return executeIdempotent({actor,key,operation:`orders.${orderId}.allocations.request`,payload:{body:input,ifMatch:header??null},run:async client=>{const order=await store.order(client,p.scope,orderId,true);if(!order)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');await assertOrderVersion(client,{actor,order,header});await assertOrderEligible(client,{actor,order,action:'request'});const req=await store.newRequest(client,orderId,actor);await recordEvents(client,{type:'allocation_request.created',actor,order,request:req});return {data:requestDto(req),etag:tag(req)}}})},
    cancel:(p,actor,key,requestId,header,input)=>transition(p,actor,key,requestId,header,input,'cancelled'),
    reject:(p,actor,key,requestId,header,input)=>transition(p,actor,key,requestId,header,input,'rejected'),
    async approve(p,actor,key,requestId,header,input){scopeUser(p,actor);id(key,'Idempotency-Key');id(requestId);body(input,['vehicleId'],['vehicleId']);id(input.vehicleId,'vehicleId');const expected=requiredVersion(requestId,header);
      try{return await executeIdempotent({actor,key,operation:`allocations.request.${requestId}.approve`,payload:{body:input,ifMatch:header},run:async client=>{
        const queue=await store.lockQueueForRequest(client,p.scope,requestId);if(!queue)throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau.');
        const req=await store.request(client,p.scope,requestId,true);if(!req)throw new ApiError(404,'NOT_FOUND','Khong tim thay yeu cau.');if(String(req.version)!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');if(req.status!=='pending')throw new ApiError(409,'INVALID_TRANSITION','Trang thai khong hop le.');
        const order=await store.order(client,p.scope,req.order_id,true);if(!order)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');await assertOrderEligible(client,{actor,order,action:'approve'});
        if(order.id!==queue.order_id||order.variant_id!==queue.variant_id||order.color_id!==queue.color_id)throw new ApiError(409,'QUEUE_CHANGED','Cau hinh don da thay doi, vui long thu lai.');
        const vehicle=await store.vehicle(client,input.vehicleId);if(!vehicle)throw new ApiError(404,'NOT_FOUND','Khong tim thay xe.');
        if(!vehicle.vin||!vehicle.vin.trim())throw new ApiError(422,'BUSINESS_RULE_UNMET','Xe chua co VIN.');
        if(vehicle.variant_id!==order.variant_id||vehicle.color_id!==order.color_id)throw new ApiError(422,'BUSINESS_RULE_UNMET','Cau hinh xe khong khop don.');
        await assertVehicleAvailable(client,{actor,vehicle,order});
        const allocation=await store.insertAllocation(client,req.id,order.id,vehicle.id,actor);
        const newVehicle=await markVehicleAllocated(client,{actor,vehicle,order,allocation});
        if(!newVehicle||newVehicle.id!==vehicle.id)throw new Error('Vehicle transition must return updated vehicle');
        const updated=await store.markRequest(client,req.id,'approved',actor,null);if(!updated)throw new ApiError(409,'INVALID_TRANSITION','Trang thai khong hop le.');
        await recordEvents(client,{type:'allocation_request.approved',actor,order,request:updated,allocation,vehicle:newVehicle});return {data:{request:requestDto(updated),allocation:allocationDto(allocation),vehicle:vehicleDto(newVehicle)},etag:tag(updated)};
      }});}catch(e){if(e.code==='23505'&&e.constraint==='vehicle_allocations_one_unreleased_vehicle')throw new ApiError(409,'VIN_ALREADY_ALLOCATED','Xe da duoc phan bo.');if(e.code==='23505'&&e.constraint==='vehicle_allocations_one_unreleased_order')throw new ApiError(409,'ORDER_ALREADY_ALLOCATED','Don da co xe phan bo.');throw e;}
    },
  };
}
module.exports={createAllocationService};
