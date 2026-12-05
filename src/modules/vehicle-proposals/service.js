const {ApiError,invalid}=require('../../shared/errors');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(v,name='id'){if(typeof v!=='string'||!uuid.test(v))throw invalid(name,'UUID khong hop le.');return v}
function reason(v){if(typeof v!=='string'||!v.trim()||v.includes('\0')||Buffer.byteLength(v)>32000)throw invalid('reason','Can ly do hop le.');return v}
function tag(row){return `"${row.id}:${new Date(row.updated_at).toISOString()}"`}
function check(row,header){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');if(header!==tag(row))throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.')}
const missing=()=>new ApiError(404,'NOT_FOUND','Khong tim thay de xuat.');
const conflict=()=>new ApiError(409,'INVALID_TRANSITION','Trang thai hoac dieu kien da thay doi.');
function parsePage(value,fallback,max){
  if(value===undefined)return fallback;
  const str=typeof value==='number'&&Number.isInteger(value)?String(value):value;
  if(typeof str!=='string'||!/^[1-9]\d*$/.test(str)||Number(str)<1||!Number.isSafeInteger(Number(str))||Number(str)>max)throw invalid('page','Phan trang khong hop le.');
  return Number(str);
}
function listDto(r){
  return {
    id:r.id,
    vehicleId:r.vehicle_id,
    orderId:r.order_id,
    orderCode:r.order_code??null,
    vehicleInternalCode:r.vehicle_internal_code??r.internal_code??null,
    internalCode:r.vehicle_internal_code??r.internal_code??null,
    vin:r.vehicle_vin??r.vin??null,
    variantId:r.vehicle_variant_id??r.variant_id??null,
    colorId:r.vehicle_color_id??r.color_id??null,
    status:r.status,
    proposedAt:r.proposed_at??null,
    processedBy:r.processed_by??null,
    processedAt:r.processed_at??null,
    reason:r.reason??null,
    createdAt:r.created_at??null,
    updatedAt:r.updated_at??null,
    etag:r.updated_at?tag(r):null,
    exceptionId:r.exception_id??null,
    targetOrderId:r.exception_target_order_id??r.target_order_id??null,
    targetOrderCode:r.exception_target_order_code??r.target_order_code??null,
    effectiveOrderId:r.effective_order_id??(r.exception_status==='approved'?(r.exception_target_order_id??r.target_order_id??null):r.order_id),
    effectiveOrderCode:r.effective_order_code??(r.exception_status==='approved'?(r.exception_target_order_code??r.target_order_code??null):(r.order_code??null)),
    exceptionStatus:r.exception_status??null,
    exceptionReason:r.exception_reason??null,
    step1Status:r.step1_status??null,
    step2Status:r.step2_status??null,
    readyForAllocation:r.ready_for_allocation===undefined?null:Boolean(r.ready_for_allocation),
    priorityAt:r.priority_at??null,
    blockerCode:r.status==='pending'&&r.ready_for_allocation===false?'STEP1_APPROVAL_REQUIRED':null,
  };
}
function createProposalService({db,store,authorize,executeIdempotent,recordEvents}){
  if(!db||!store||[authorize,executeIdempotent,recordEvents].some(x=>typeof x!=='function'))throw new TypeError('Proposal dependencies required');
  async function allowed(actor,action){id(actor,'actor');if(await authorize(actor,action)!==true)throw new ApiError(403,'FORBIDDEN','Khong du quyen.')}
  async function lockOrders(client,ids){for(const orderId of [...new Set(ids)].sort())if(!await store.order(client,orderId,true))throw conflict()}
  async function locked(client,proposalId,extra=[]){const initial=await store.proposal(client,proposalId);if(!initial)throw missing();const snapshot=await store.vehicle(client,initial.vehicle_id);if(!snapshot)throw conflict();await store.lockQueue(client,snapshot.variant_id,snapshot.color_id);await lockOrders(client,[initial.order_id,...extra]);const vehicle=await store.vehicle(client,initial.vehicle_id,true);const proposal=await store.proposal(client,proposalId,true);if(!vehicle||!proposal||vehicle.variant_id!==snapshot.variant_id||vehicle.color_id!==snapshot.color_id||proposal.vehicle_id!==initial.vehicle_id||proposal.order_id!==initial.order_id)throw conflict();return {vehicle,proposal}}
  const idem=async(actor,key,operation,payload,run)=>{try{return await executeIdempotent({actor,key:id(key,'Idempotency-Key'),operation,payload,run})}catch(error){if(error.code==='23505'&&['vehicle_proposals_one_open_vehicle','vehicle_proposals_one_open_order','vehicle_proposal_exceptions_one_pending','vehicle_allocations_one_unreleased_vehicle','vehicle_allocations_one_unreleased_order'].includes(error.constraint))throw conflict();throw error}};
  async function autoProposeOnClient(client,{vehicleId,actor}){
    const before=await store.vehicle(client,vehicleId);
    if(!before)return null;
    await store.lockQueue(client,before.variant_id,before.color_id);
    const vehicle=await store.vehicle(client,vehicleId,true);
    const validSource=vehicle&&(vehicle.source_status===undefined||vehicle.source_status==='Sẵn');
    const validVin=vehicle&&(vehicle.vin===undefined||(typeof vehicle.vin==='string'&&vehicle.vin.trim()!==''));
    if(!vehicle||vehicle.variant_id!==before.variant_id||vehicle.color_id!==before.color_id||vehicle.availability_status!=='available'||!validSource||!validVin)return null;
    if(await store.vehicleClaim(client,vehicleId))return null;
    const candidate=await store.candidate(client,vehicle.variant_id,vehicle.color_id);
    if(!candidate)return null;
    await lockOrders(client,[candidate.id]);
    const first=await store.candidate(client,vehicle.variant_id,vehicle.color_id);
    if(!first||first.id!==candidate.id)return null;
    const row=await store.create(client,vehicleId,candidate.id);
    await recordEvents(client,{type:'vehicle_proposal.created',actor:actor??null,proposal:row,orderId:row.order_id});
    return {data:row,etag:tag(row)};
  }
  async function reconcileOnClient(client,{variantId,colorId,actor}){
    await store.lockQueue(client,variantId,colorId);
    if(typeof store.findAvailableVehicles!=='function')return [];
    const vehicles=await store.findAvailableVehicles(client,variantId,colorId);
    const created=[];
    for(const v of vehicles){
      const res=await autoProposeOnClient(client,{vehicleId:v.id,actor:actor??null});
      if(!res)break;
      created.push(res.data);
    }
    return created;
  }
  return {
    async list(actor,query={}){
      await allowed(actor,'queue');
      if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(k=>!['status','page','pageSize','q'].includes(k)))throw invalid(null,'Bo loc khong hop le.');
      if(query.status!==undefined&&!['pending','exception_pending','approved','rejected','cancelled'].includes(query.status))throw invalid('status','Trang thai de xuat khong hop le.');
      let cleanQ=null;
      if(query.q!==undefined){
        if(typeof query.q!=='string'||query.q.includes('\0'))throw invalid('q','Tu khoa khong hop le.');
        cleanQ=query.q.trim();
        if(!cleanQ||[...cleanQ].length>200)throw invalid('q','Tu khoa khong hop le.');
      }
      const page=parsePage(query.page,1,1000000);
      const pageSize=parsePage(query.pageSize,20,100);
      const result=await store.list({status:query.status??null,...(cleanQ!==null?{q:cleanQ}:{}),limit:pageSize,offset:(page-1)*pageSize});
      return {data:result.rows.map(listDto),meta:{page,pageSize,total:result.total,totalPages:Math.ceil(result.total/pageSize)}};
    },
    async proposeForLockedVehicle(client,{vehicleId,actor=null}){
      id(vehicleId,'vehicleId');
      if(actor!==null&&actor!==undefined)id(actor,'actor');
      if(client)return autoProposeOnClient(client,{vehicleId,actor});
      if(typeof db.transaction!=='function')throw new TypeError('Proposal database transaction required');
      return db.transaction(tx=>autoProposeOnClient(tx,{vehicleId,actor}));
    },
    async reconcileForConfig(client,{variantId,colorId,actor=null}){
      id(variantId,'variantId');id(colorId,'colorId');
      if(actor!==null&&actor!==undefined)id(actor,'actor');
      if(client)return reconcileOnClient(client,{variantId,colorId,actor});
      if(typeof db.transaction!=='function')throw new TypeError('Proposal database transaction required');
      return db.transaction(tx=>reconcileOnClient(tx,{variantId,colorId,actor}));
    },
    async queue(actor,variantId,colorId,page=1,pageSize=20){await allowed(actor,'queue');id(variantId,'variantId');id(colorId,'colorId');if(!Number.isInteger(page)||page<1||page>1000000||!Number.isInteger(pageSize)||pageSize<1||pageSize>100)throw invalid('page','Phan trang khong hop le.');return store.queue(variantId,colorId,pageSize,(page-1)*pageSize)},
    async get(actor,proposalId){await allowed(actor,'read');id(proposalId);const row=await store.proposal(db,proposalId);if(!row)throw missing();return {data:row,etag:tag(row)}},
    async create(actor,key,vehicleId){await allowed(actor,'create');id(vehicleId,'vehicleId');return idem(actor,key,`vehicle-proposals.create.${vehicleId}`,{},async client=>{
      const before=await store.vehicle(client,vehicleId);if(!before)throw missing();await store.lockQueue(client,before.variant_id,before.color_id);const candidate=await store.candidate(client,before.variant_id,before.color_id);if(!candidate)throw new ApiError(409,'NO_ELIGIBLE_ORDER','Khong co don cho phu hop.');
      await lockOrders(client,[candidate.id]);const vehicle=await store.vehicle(client,vehicleId,true);if(!vehicle||vehicle.variant_id!==before.variant_id||vehicle.color_id!==before.color_id||vehicle.availability_status!=='available'||await store.vehicleClaim(client,vehicleId))throw conflict();
      const first=await store.candidate(client,vehicle.variant_id,vehicle.color_id);if(!first||first.id!==candidate.id)throw conflict();
      const row=await store.create(client,vehicleId,candidate.id);await recordEvents(client,{type:'vehicle_proposal.created',actor,proposal:row,orderId:row.order_id});return {data:row,etag:tag(row)};
    })},
    async reject(actor,key,proposalId,header,why){await allowed(actor,'reject');id(proposalId);reason(why);return idem(actor,key,`vehicle-proposals.reject.${proposalId}`,{header,reason:why},async client=>{const {proposal}=await locked(client,proposalId);check(proposal,header);if(proposal.status!=='pending')throw conflict();const ex=await store.latestException(client,proposalId);if(ex?.status==='approved'||ex?.status==='pending')throw conflict();const row=await store.status(client,proposalId,'rejected',actor,why);await recordEvents(client,{type:'vehicle_proposal.rejected',actor,proposal:row,orderId:row.order_id,reason:why});return {data:row,etag:tag(row)}})},
    async requestException(actor,key,proposalId,header,targetId,why){await allowed(actor,'requestException');id(proposalId);id(targetId,'targetOrderId');reason(why);return idem(actor,key,`vehicle-proposals.exception.${proposalId}`,{header,targetId,reason:why},async client=>{const {vehicle,proposal}=await locked(client,proposalId,[targetId]);check(proposal,header);if(proposal.status!=='pending'||targetId===proposal.order_id)throw conflict();const ex=await store.latestException(client,proposalId);if(ex?.status==='approved'||ex?.status==='pending')throw conflict();if(!await store.eligible(client,vehicle.variant_id,vehicle.color_id,proposalId,targetId))throw conflict();const row=await store.createException(client,proposalId,targetId,actor,why);const updated=await store.status(client,proposalId,'exception_pending',actor);await recordEvents(client,{type:'vehicle_proposal.exception_requested',actor,proposal:updated,exception:row,orderId:proposal.order_id,reason:why});return {data:{proposal:updated,exception:row},etag:tag(updated)}})},
    async decideException(actor,key,proposalId,exceptionId,header,decision,why){await allowed(actor,'decideException');id(proposalId);id(exceptionId,'exceptionId');if(!['approved','rejected'].includes(decision))throw invalid('decision','Quyet dinh khong hop le.');if(decision==='rejected')reason(why);else if(why!==null&&why!==undefined)reason(why);return idem(actor,key,`vehicle-proposals.exception.${exceptionId}.${decision}`,{header,decision,reason:why??null},async client=>{const ex0=await store.exception(client,exceptionId);if(!ex0||ex0.proposal_id!==proposalId)throw missing();const {vehicle,proposal}=await locked(client,proposalId,[ex0.target_order_id]);check(proposal,header);const ex=await store.exception(client,exceptionId,true);if(!ex||ex.status!=='pending'||proposal.status!=='exception_pending')throw conflict();const validId=decision==='approved'?ex.target_order_id:proposal.order_id;const isEligible=await store.eligible(client,vehicle.variant_id,vehicle.color_id,proposalId,validId);if(!isEligible){if(decision==='approved')throw new ApiError(409,'ORDER_NO_LONGER_ELIGIBLE','Don khong con hop le; xe van bi khoa.');const row=await store.decideException(client,exceptionId,actor,'rejected',why??null);const cancelled=await store.status(client,proposalId,'cancelled',actor,'Don goc khong con hop le sau khi tu choi ngoai le.');await recordEvents(client,{type:'vehicle_proposal.exception_rejected',actor,proposal:cancelled,exception:row,orderId:proposal.order_id,reason:why??null});await reconcileOnClient(client,{variantId:vehicle.variant_id,colorId:vehicle.color_id,actor});return {data:{proposal:cancelled,exception:row},etag:tag(cancelled)};}const row=await store.decideException(client,exceptionId,actor,decision,why??null);const updated=await store.status(client,proposalId,'pending',actor);await recordEvents(client,{type:`vehicle_proposal.exception_${decision}`,actor,proposal:updated,exception:row,orderId:proposal.order_id,reason:why??null});return {data:{proposal:updated,exception:row},etag:tag(updated)}})},
    async approve(actor,key,proposalId,header){await allowed(actor,'approve');id(proposalId);return idem(actor,key,`vehicle-proposals.approve.${proposalId}`,{header},async client=>{const initial=await store.proposal(client,proposalId);if(!initial)throw missing();const ex0=await store.latestException(client,proposalId);const target=ex0?.status==='approved'?ex0.target_order_id:initial.order_id;const {vehicle,proposal}=await locked(client,proposalId,[target]);check(proposal,header);const ex=await store.latestException(client,proposalId);const actual=ex?.status==='approved'?ex.target_order_id:proposal.order_id;if(proposal.status!=='pending'||actual!==target||vehicle.availability_status!=='available'||await store.otherVehicleClaim(client,vehicle.id,proposalId))throw conflict();const eligible=await store.eligible(client,vehicle.variant_id,vehicle.color_id,proposalId,target);if(!eligible)throw conflict();if(ex?.status!=='approved'){const head=await store.candidate(client,vehicle.variant_id,vehicle.color_id,proposalId);if(!head||head.id!==target)throw new ApiError(409,'FIFO_ORDER_CHANGED','Thu tu FIFO da thay doi; can doi soat lai de xuat.');}if(eligible.ready_for_allocation===false||(eligible.step1_status!==undefined&&eligible.step1_status!=='approved'))throw new ApiError(422,'STEP1_APPROVAL_REQUIRED','Don hang chua duoc Ke toan duyet Buoc 1; xe van duoc giu khoa theo thu tu FIFO.');const step=await store.approveAdmin(client,target,actor);if(!step)throw conflict();const row=await store.status(client,proposalId,'approved',actor);const allocation=await store.allocate(client,target,vehicle.id,actor);await store.markVehicle(client,vehicle.id,actor,vehicle.availability_status);await recordEvents(client,{type:'vehicle_proposal.approved',actor,proposal:row,allocation,orderId:target});return {data:{proposal:row,allocation},etag:tag(row)}})},
  };
}
module.exports={createProposalService};
