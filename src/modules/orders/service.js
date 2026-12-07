const {randomUUID}=require('node:crypto');
const {ApiError,invalid}=require('../../shared/errors');
const {normalize,amount}=require('./decimal');
const {lockQueues}=require('../../shared/vehicle-queue-lock');
const MIN_PROVISIONAL_INCOMING_PRICE_CENTS = 5000000000n;
function moneyToCents(value){
  const str=String(value??'0.00').trim();
  const match=/^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(str);
  if(!match)return 0n;
  const sign=match[1]?-1n:1n;
  return sign*(BigInt(match[2])*100n+BigInt((match[3]||'').padEnd(2,'0')));
}
function centsToMoney(cents){
  const neg=cents<0n;
  const abs=neg?-cents:cents;
  return `${neg?'-':''}${abs/100n}.${String(abs%100n).padStart(2,'0')}`;
}
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function id(x,field='id'){if(!uuid(x))throw invalid(field,'UUID khong hop le.')}
function policy(p){if(!p||!['all','sale','registration'].includes(p.scope?.kind)||(p.scope.kind==='sale'&&!uuid(p.scope.userId))||typeof p.canViewPrice!=='boolean'||typeof p.canEditPrice!=='boolean'||(p.scope.kind==='registration'&&(p.canViewPrice||p.canEditPrice)))throw new ApiError(403,'FORBIDDEN','Chinh sach khong hop le.');return p}
function object(v,allow,required=[]){if(!v||typeof v!=='object'||Array.isArray(v)||!Object.keys(v).length)throw invalid(null,'Can doi tuong JSON khong rong.');for(const k of Object.keys(v))if(!allow.includes(k))throw invalid(k,'Truong khong duoc ho tro.');for(const k of required)if(!Object.hasOwn(v,k))throw invalid(k,'Truong bat buoc.');}
function date(v,field){if(v===null)return;if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)){throw invalid(field,'Ngay khong hop le.')}const d=new Date(`${v}T00:00:00Z`);if(!Number.isFinite(d.getTime())||d.toISOString().slice(0,10)!==v)throw invalid(field,'Ngay khong hop le.')}
function text(v,field,max=32000,nullable=false){if(v===null&&nullable)return;if(typeof v!=='string'||!v.trim()||v.includes('\0')||Buffer.byteLength(v)>max)throw invalid(field,'Chuoi khong hop le.')}
function etag(row,p){return `"${row.id}:${row.version}:${p.canViewPrice?'price':'basic'}"`}
function version(idValue,header,p){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');const m=/^"([0-9a-f-]{36}):([1-9]\d*):(price|basic)"$/i.exec(header);if(!m||m[1].toLowerCase()!==idValue.toLowerCase()||m[3]!== (p.canViewPrice?'price':'basic'))throw new ApiError(412,'VERSION_CONFLICT','Phien ban khong khop.');return m[2]}
function isoDateTime(v){return v instanceof Date?v.toISOString():v}
function isoDateOnly(v){
  if(v===null||v===undefined)return v??null;
  if(v instanceof Date){
    if(v.getUTCHours()===0&&v.getUTCMinutes()===0&&v.getUTCSeconds()===0&&v.getUTCMilliseconds()===0){
      return v.toISOString().slice(0,10);
    }
    return `${v.getFullYear()}-${String(v.getMonth()+1).padStart(2,'0')}-${String(v.getDate()).padStart(2,'0')}`;
  }
  if(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}/.test(v))return v.slice(0,10);
  return v;
}
function dto(r,p){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderCode:r.order_code,customerId:r.customer_id,dealId:r.deal_id,saleId:r.sale_id,purchaseType:r.purchase_type,variantId:r.variant_id,colorId:r.color_id,...(r.customer_name!==undefined?{customerName:r.customer_name}:{}),...(r.customer_type!==undefined?{customerType:r.customer_type}:{}),...(r.variant_name!==undefined?{variantName:r.variant_name}:{}),...(r.color_name!==undefined?{colorName:r.color_name}:{}),...(r.sale_name!==undefined?{saleName:r.sale_name}:{}),...(p.canViewPrice?{salePrice:r.sale_price,approvedRetailPriceSnapshot:r.approved_retail_price_snapshot??null,salePriceAdjustedAt:isoDateTime(r.sale_price_adjusted_at??null)}:{}),status:r.status,estimatedDeliveryDate:isoDateOnly(r.estimated_delivery_date),note:r.note}}
function itemDto(r,p){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderId:r.order_id,itemType:r.item_type,description:r.description,quantity:r.quantity,...(p.canViewPrice?{unitPrice:r.unit_price,amount:r.amount}:{}),note:r.note}}
function allocationDto(r){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),requestId:r.request_id,orderId:r.order_id,vehicleId:r.vehicle_id,status:r.status,allocatedBy:r.allocated_by,allocatedAt:isoDateTime(r.allocated_at),releasedAt:isoDateTime(r.released_at),releaseReason:r.release_reason}}
function loanDto(r,p){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderId:r.order_id,bankName:r.bank_name,status:r.status,approvalNoticeFileId:r.approval_notice_file_id,approvalNoticeDate:isoDateOnly(r.approval_notice_date),...(p.canViewPrice?{expectedFinancedAmount:r.expected_financed_amount}:{}),note:r.note}}
function documentDto(r){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderId:r.order_id,documentType:r.document_type,documentNumber:r.document_number,status:r.status,createdBy:r.created_by}}
function registrationDto(r){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderId:r.order_id,assignedTo:r.assigned_to,status:r.status,estimatedCompletionDate:isoDateOnly(r.estimated_completion_date),licensePlate:r.license_plate,resultFileId:r.result_file_id,note:r.note}}
function handoverDto(r){return {id:r.id,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at),orderId:r.order_id,vehicleId:r.vehicle_id,saleId:r.sale_id,status:r.status,handoverAt:isoDateTime(r.handover_at),signedDocumentId:r.signed_document_id,note:r.note}}
function approvalStepDto(s){return {stepNo:s.step_no,status:s.status,decidedBy:s.decided_by??null,decidedAt:isoDateTime(s.decided_at??null),reason:s.reason??null}}
function activeHoldDto(h){return {id:h.id,vehicleId:h.vehicle_id,orderId:h.order_id??null,...(h.vehicle_internal_code!==undefined?{vehicleInternalCode:h.vehicle_internal_code}:{}),startedAt:isoDateTime(h.started_at),expiresAt:isoDateTime(h.expires_at),endedAt:isoDateTime(h.ended_at??null),endReason:h.end_reason??null,serverTime:isoDateTime(h.server_time??null)}}
function activeProposalDto(p){return {id:p.id,vehicleId:p.vehicle_id,orderId:p.order_id,targetOrderId:p.target_order_id??null,status:p.status,exceptionId:p.exception_id??null,exceptionStatus:p.exception_status??null,step1Status:p.step1_status??'not_submitted',vehicleInternalCode:p.vehicle_internal_code??null,vin:p.vehicle_vin??null,proposedAt:isoDateTime(p.proposed_at??null)}}
function waitingQueueDto(w){return {inQueue:Boolean(w.inQueue),hasConfirmedDeposit:Boolean(w.hasConfirmedDeposit),position:w.position===null||w.position===undefined?null:Number(w.position),totalInQueue:Number(w.totalInQueue??0),priorityAt:isoDateTime(w.priorityAt??null),step1Status:w.step1Status??'not_submitted',step2Status:w.step2Status??'not_submitted'}}
function deletionRequestDto(r){return {id:r.id,orderId:r.order_id,requestedBy:r.requested_by,status:r.status,reason:r.reason,decidedBy:r.decision_by??null,decisionReason:r.decision_reason??null,decidedAt:isoDateTime(r.decided_at??null),createdAt:isoDateTime(r.created_at),...(r.version!==undefined?{version:String(r.version)}:{})}}
function refundRequestDto(r){return {id:r.id,orderId:r.order_id,requestedBy:r.requested_by,reason:r.reason,amount:String(r.amount),status:r.status,decidedBy:r.decided_by??null,decidedAt:isoDateTime(r.decided_at??null),decisionReason:r.decision_reason??null,completedBy:r.completed_by??null,completedAt:isoDateTime(r.completed_at??null),evidenceFileId:r.evidence_file_id??null,createdAt:isoDateTime(r.created_at),updatedAt:isoDateTime(r.updated_at)}}
function resolveSummarySections(p){
  const s=p.sections&&typeof p.sections==='object'?p.sections:null;
  if(!s){
    const viewFinancial=Boolean(p.canViewPrice);
    return {
      items:viewFinancial,
      allocation:true,
      paymentSummary:viewFinancial,
      loan:viewFinancial,
      documents:viewFinancial,
      registration:viewFinancial,
      handover:viewFinancial,
      workflow:true,
    };
  }
  return {
    items:Boolean(s.items),
    allocation:Boolean(s.allocation),
    paymentSummary:Boolean(s.paymentSummary)&&p.canViewPrice===true,
    loan:Boolean(s.loan)&&p.canViewPrice===true,
    documents:Boolean(s.documents),
    registration:typeof s.registration==='object'&&s.registration!==null?s.registration:Boolean(s.registration),
    handover:Boolean(s.handover),
    workflow:s.workflow!==false,
  };
}
function item(body){object(body,['itemType','description','quantity','unitPrice','note'],['itemType','description','quantity','unitPrice']);text(body.itemType,'itemType',50);text(body.description,'description');if(Object.hasOwn(body,'note'))text(body.note,'note',32000,true);return {...body,quantity:normalize(body.quantity,'quantity',10,true),unitPrice:normalize(body.unitPrice,'unitPrice',16),amount:amount(body.quantity,body.unitPrice)}}
function orderBody(body,create){const permitted=['customerId','dealId','purchaseType','variantId','colorId','salePrice','estimatedDeliveryDate','note',...(create?['items','holdId','initialLoan']:[])];if(!create){permitted.splice(permitted.indexOf('customerId'),1);permitted.splice(permitted.indexOf('dealId'),1)}object(body,permitted,create?['customerId','purchaseType','variantId','colorId','salePrice']:[]);for(const k of ['customerId','dealId','variantId','colorId','holdId'])if(Object.hasOwn(body,k)&&body[k]!==null)id(body[k],k);if(body.dealId===null&&!create)throw invalid('dealId','Truong khong duoc sua.');for(const k of ['customerId','variantId','colorId'])if(body[k]===null)throw invalid(k,'UUID khong hop le.');if(Object.hasOwn(body,'purchaseType')&&!['cash','bank_loan'].includes(body.purchaseType))throw invalid('purchaseType','Loai mua khong hop le.');if(Object.hasOwn(body,'salePrice'))normalize(body.salePrice,'salePrice',16);if(Object.hasOwn(body,'note'))text(body.note,'note',32000,true);if(Object.hasOwn(body,'estimatedDeliveryDate'))date(body.estimatedDeliveryDate,'estimatedDeliveryDate');if(Object.hasOwn(body,'items')&&(!Array.isArray(body.items)||body.items.length>100))throw invalid('items','Can danh sach toi da 100 dong.');if(Object.hasOwn(body,'initialLoan')){if(body.purchaseType!=='bank_loan')throw invalid('initialLoan','Chi don vay moi co thong tin vay.');object(body.initialLoan,['bankName','expectedFinancedAmount']);if(body.initialLoan.bankName!==undefined)text(body.initialLoan.bankName,'bankName',200);if(body.initialLoan.expectedFinancedAmount!==undefined)normalize(body.initialLoan.expectedFinancedAmount,'expectedFinancedAmount',16,true);}return {...body,...(body.items?{items:body.items.map(item)}:{})}}
function createOrderService({store,db,assertDependencies,assertOrderChange,executeIdempotent,calculateAdjustments,attachHold,recordAudit,createInitialLoan}){
  if(!store||!db||typeof assertDependencies!=='function'||typeof assertOrderChange!=='function'||typeof executeIdempotent!=='function')throw new TypeError('Order dependencies required');
  async function resolveOrderBalance(row,{scope,orderId,throwOnUnconfigured}){
    if(!row)return null;
    if(Number(row.adjustment_count)>0){
      if(typeof calculateAdjustments!=='function'){
        if(throwOnUnconfigured)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy tac doi tru dieu chinh/hoan tien chua duoc phe duyet.');
        return null;
      }
      const adjusted=await calculateAdjustments({scope,orderId,row});
      if(!adjusted){
        if(throwOnUnconfigured)throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy tac doi tru dieu chinh/hoan tien chua duoc phe duyet.');
        return null;
      }
      return adjusted;
    }
    const pendingRequested=row.pending_requested??'0.00';
    const remReqCents=moneyToCents(row.total_due)-moneyToCents(row.confirmed_paid)-moneyToCents(pendingRequested);
    const remainingRequestable=centsToMoney(remReqCents>0n?remReqCents:0n);
    return {
      currency:'VND',
      vehicleAmount:row.vehicle_amount,
      itemsAmount:row.items_amount,
      totalDue:row.total_due,
      confirmedPaid:row.confirmed_paid,
      pendingRequested,
      remainingRequestable,
      approvedAdjustments:'0.00',
      balance:row.balance_without_adjustments,
      asOf:isoDateTime(row.as_of),
    };
  }
  return {
    async list(p,q){policy(p);const allowed=['page','pageSize','sort','q','status','saleId','variantId','purchaseType','from','to'];for(const [k,v] of Object.entries(q))if(!allowed.includes(k)||typeof v!=='string')throw invalid(k,'Bo loc khong hop le.');const num=(k,def,max)=>{const v=q[k];if(v===undefined)return def;if(!/^[1-9]\d*$/.test(v)||Number(v)>max)throw invalid(k,'Gia tri khong hop le.');return Number(v)};const page=num('page',1,1000000),pageSize=num('pageSize',20,100),sort=q.sort??'-createdAt',desc=sort.startsWith('-'),key=desc?sort.slice(1):sort;if(!['createdAt','orderCode','status'].includes(key))throw invalid('sort','Sap xep khong ho tro.');for(const k of ['saleId','variantId'])if(q[k])id(q[k],k);for(const k of ['from','to'])if(q[k])date(q[k],k);for(const k of ['q','status'])if(q[k]!==undefined)text(q[k],k,200);if(q.purchaseType!==undefined&&!['cash','bank_loan'].includes(q.purchaseType))throw invalid('purchaseType','Hinh thuc mua khong hop le.');const {rows,total,summary}=await store.list(p.scope,{...q,page,pageSize,sort:key,desc});return {data:rows.map(r=>dto(r,p)),meta:{page,pageSize,total,totalPages:Math.ceil(total/pageSize)},...(summary?{summary}:{})}},
    async get(p,orderId){policy(p);id(orderId);const row=await store.get(p.scope,orderId);if(!row)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');return {data:dto(row,p),etag:etag(row,p)}},
    async create(p,actor,key,body){policy(p);id(actor,'actor');id(key,'Idempotency-Key');if(p.scope.kind==='sale'&&p.scope.userId.toLowerCase()!==actor.toLowerCase())throw new ApiError(403,'FORBIDDEN','Pham vi khong hop le.');if(!p.canEditPrice)throw new ApiError(403,'FORBIDDEN','Khong du quyen ghi gia.');const input=orderBody(body,true);return executeIdempotent({actor,key,operation:'orders.create',payload:body,run:async client=>{if(typeof client?.query==='function'){await lockQueues(client,[{variantId:input.variantId,colorId:input.colorId}]);}const depMeta=await assertDependencies(client,{actor,customerId:input.customerId,dealId:input.dealId,variantId:input.variantId,colorId:input.colorId,allowDiscontinued:Boolean(input.holdId),isWaitingOrder:!input.holdId});const retailPrice=await store.retailPrice(client,input.variantId,input.colorId);let resolvedRetailPrice=retailPrice;let adjusted=false;if(!retailPrice?.approved_retail_price){if(depMeta?.allowProvisionalIncomingPrice){const normalizedPrice=normalize(input.salePrice,'salePrice',16,true);if(moneyToCents(normalizedPrice)<MIN_PROVISIONAL_INCOMING_PRICE_CENTS){throw invalid('salePrice','Gia don hang toi thieu cho xe dang ve chua duyet gia la 50.000.000 VND.');}resolvedRetailPrice={approved_retail_price:null,retail_price_approved_by:null,retail_price_approved_at:null};}else{throw new ApiError(409,'RETAIL_PRICE_NOT_APPROVED','Giá bán phiên bản chưa được Admin duyệt.');}}else{adjusted=normalize(input.salePrice,'salePrice',16,true)!==normalize(String(retailPrice.approved_retail_price),'salePrice',16,true);}const row=await store.insert(client,{...input,retailPrice:resolvedRetailPrice,adjusted,saleId:actor,orderCode:`SO-${randomUUID()}`});if(input.holdId){if(typeof attachHold!=='function')throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh giu xe.');await attachHold(client,{actor,order:row,holdId:input.holdId});}for(const line of input.items||[])await store.insertItem(client,row.id,line);if(input.initialLoan){if(typeof createInitialLoan!=='function')throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Chua cau hinh ho so vay.');await createInitialLoan(client,{order:row,actor,data:input.initialLoan});}if(adjusted&&recordAudit)await recordAudit(client,{actorId:actor,action:'order.sale_price.adjusted',entityType:'order',entityId:row.id,beforeData:{salePrice:String(resolvedRetailPrice.approved_retail_price)},afterData:{salePrice:input.salePrice}});return {data:dto(row,p),etag:etag(row,p)};}})},
    async update(p,actor,orderId,header,body){policy(p);id(actor,'actor');id(orderId);const expected=version(orderId,header,p);const input=orderBody(body,false);if(Object.hasOwn(input,'salePrice')&&!p.canEditPrice)throw new ApiError(403,'FORBIDDEN','Khong du quyen ghi gia.');return db.transaction(async client=>{const before=await store.get(p.scope,orderId,client,true,input);if(!before)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');if(String(before.version)!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');await assertOrderChange(client,{actor,order:before,changes:input});const changedVariant=(input.variantId&&input.variantId!==before.variant_id)||(input.colorId&&input.colorId!==before.color_id);const hasActiveHold=typeof client?.query==='function'?(await client.query('SELECT 1 FROM public.vehicle_holds WHERE order_id=$1 AND ended_at IS NULL LIMIT 1',[orderId])).rowCount>0:false;const depMeta=await assertDependencies(client,{actor,customerId:before.customer_id,dealId:before.deal_id,variantId:input.variantId??before.variant_id,colorId:input.colorId??before.color_id,allowDiscontinued:!changedVariant,isWaitingOrder:changedVariant?!hasActiveHold:false});const changedPrice=Object.hasOwn(input,'salePrice')&&normalize(input.salePrice,'salePrice',16,true)!==normalize(String(before.sale_price),'salePrice',16,true);if(changedPrice&&before.sale_price_adjusted_at&&before.approved_retail_price_snapshot!==null)throw new ApiError(409,'SALE_PRICE_ADJUSTMENT_LIMIT','Đơn đã sử dụng lần điều chỉnh giá bán.');let retailPrice;if(changedVariant){retailPrice=await store.retailPrice(client,input.variantId??before.variant_id,input.colorId??before.color_id);if(!retailPrice?.approved_retail_price){if(depMeta?.allowProvisionalIncomingPrice){if(Object.hasOwn(input,'salePrice')&&moneyToCents(normalize(input.salePrice,'salePrice',16,true))<MIN_PROVISIONAL_INCOMING_PRICE_CENTS){throw invalid('salePrice','Gia don hang toi thieu cho xe dang ve chua duyet gia la 50.000.000 VND.');}retailPrice={approved_retail_price:null,retail_price_approved_by:null,retail_price_approved_at:null};}else{throw new ApiError(409,'RETAIL_PRICE_NOT_APPROVED','Giá bán phiên bản chưa được Admin duyệt.');}}if(!Object.hasOwn(input,'salePrice'))throw invalid('salePrice','Cần xác nhận giá khi đổi phiên bản.');}else if(changedPrice&&before.approved_retail_price_snapshot===null&&moneyToCents(normalize(input.salePrice,'salePrice',16,true))<MIN_PROVISIONAL_INCOMING_PRICE_CENTS){throw invalid('salePrice','Gia don hang toi thieu cho xe dang ve chua duyet gia la 50.000.000 VND.');}const shouldMarkAdjusted=Boolean(changedPrice&&before.approved_retail_price_snapshot!==null);const row=await store.update(client,p.scope,orderId,expected,input,{adjustedBy:shouldMarkAdjusted?actor:null,retailPrice});if(!row)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');if(shouldMarkAdjusted&&recordAudit)await recordAudit(client,{actorId:actor,action:'order.sale_price.adjusted',entityType:'order',entityId:row.id,beforeData:{salePrice:String(before.sale_price)},afterData:{salePrice:input.salePrice}});return {data:dto(row,p),etag:etag(row,p)}})},
    async listItems(p,orderId){policy(p);id(orderId);if(!await store.get(p.scope,orderId))throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');return (await store.items(p.scope,orderId)).map(r=>itemDto(r,p))},
    async getItem(p,itemId){policy(p);id(itemId);const row=await store.getItem(p.scope,itemId);if(!row)throw new ApiError(404,'NOT_FOUND','Khong tim thay muc don.');return {data:itemDto(row,p),etag:etag(row,p)}},
    async addItem(p,actor,key,orderId,header,body){policy(p);id(actor,'actor');id(key,'Idempotency-Key');id(orderId);if(!p.canEditPrice)throw new ApiError(403,'FORBIDDEN','Khong du quyen ghi gia.');const expected=version(orderId,header,p),input=item(body);return executeIdempotent({actor,key,operation:`orders.${orderId}.items.create`,payload:{body,ifMatch:header},run:async client=>{const order=await store.get(p.scope,orderId,client,true);if(!order)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');if(String(order.version)!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');await assertOrderChange(client,{actor,order,changes:{addItem:input}});const row=await store.insertItem(client,orderId,input);return {data:itemDto(row,p),etag:etag(row,p)}}})},
    async updateItem(p,actor,itemId,header,body){policy(p);id(actor,'actor');id(itemId);if(!p.canEditPrice)throw new ApiError(403,'FORBIDDEN','Khong du quyen ghi gia.');object(body,['description','quantity','unitPrice','note']);for(const key of ['description','quantity','unitPrice'])if(Object.hasOwn(body,key)&&body[key]===null)throw invalid(key,'Truong khong duoc null.');const expected=version(itemId,header,p);return db.transaction(async client=>{const previous=await store.getItem(p.scope,itemId,client);if(!previous)throw new ApiError(404,'NOT_FOUND','Khong tim thay muc don.');const order=await store.get(p.scope,previous.order_id,client,true);if(!order)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');const data=item({itemType:previous.item_type,description:body.description??previous.description,quantity:body.quantity??previous.quantity,unitPrice:body.unitPrice??previous.unit_price,note:Object.hasOwn(body,'note')?body.note:previous.note});await assertOrderChange(client,{actor,order,changes:{updateItem:data}});const row=await store.updateItem(client,itemId,expected,data);if(!row)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');return {data:itemDto(row,p),etag:etag(row,p)}})},
    async paymentSummary(p,orderId){
      policy(p);id(orderId);
      if(!p.canViewPrice)throw new ApiError(403,'FORBIDDEN','Khong du quyen xem cong no.');
      const row=await store.paymentSummary(p.scope,orderId);
      if(!row)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');
      return resolveOrderBalance(row,{scope:p.scope,orderId,throwOnUnconfigured:true});
    },
    async summary(p,orderId){
      policy(p);id(orderId);
      const orderRow=await store.get(p.scope,orderId);
      if(!orderRow)throw new ApiError(404,'NOT_FOUND','Khong tim thay don.');
      const sections=resolveSummarySections(p);
      const out={order:dto(orderRow,p)};
      const loaded=typeof store.summarySections==='function'?await store.summarySections(p.scope,orderId,sections):{};
      if(sections.items)out.items=(loaded.items||[]).map(r=>itemDto(r,p));
      if(sections.allocation)out.allocation=loaded.allocation?allocationDto(loaded.allocation):null;
      if(sections.paymentSummary&&p.canViewPrice){
        const balRow=typeof store.paymentSummary==='function'?await store.paymentSummary(p.scope,orderId):null;
        out.paymentSummary=await resolveOrderBalance(balRow,{scope:p.scope,orderId,throwOnUnconfigured:false});
        if(Array.isArray(loaded.refundRequests))out.refundRequests=loaded.refundRequests.map(refundRequestDto);
        if(loaded.unverifiedPaymentCount!==undefined)out.unverifiedPaymentCount=Number(loaded.unverifiedPaymentCount);
      }
      if(sections.loan)out.loan=loaded.loan?loanDto(loaded.loan,p):null;
      if(sections.documents)out.documents=(loaded.documents||[]).map(documentDto);
      if(sections.registration)out.registration=loaded.registration?registrationDto(loaded.registration):null;
      if(sections.handover)out.handover=loaded.handover?handoverDto(loaded.handover):null;
      if(sections.workflow){
        if(Array.isArray(loaded.approvalSteps))out.approvalSteps=loaded.approvalSteps.map(approvalStepDto);
        if(Object.hasOwn(loaded,'activeHold'))out.activeHold=loaded.activeHold?activeHoldDto(loaded.activeHold):null;
        if(Array.isArray(loaded.deletionRequests))out.deletionRequests=loaded.deletionRequests.map(deletionRequestDto);
        if(Object.hasOwn(loaded,'activeProposal'))out.activeProposal=loaded.activeProposal?activeProposalDto(loaded.activeProposal):null;
        if(Object.hasOwn(loaded,'waitingQueue'))out.waitingQueue=loaded.waitingQueue?waitingQueueDto(loaded.waitingQueue):null;
      }
      return out;
    },
  };
}
module.exports={createOrderService};
