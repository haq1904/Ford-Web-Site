const {ApiError,invalid}=require('../../shared/errors');
const {normalize}=require('../orders/decimal');
const {readDealerOrderXlsx}=require('./dealer-order-xlsx');
const {MAX_IMPORT_ROWS}=require('./import-xlsx');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const upper=x=>String(x??'').trim().toUpperCase();
function money(value,field){const raw=String(value??'').trim();const clean=/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(raw)?raw.replace(/,/g,''):raw;return normalize(clean,field,16,true)}
function suggested(value){const cents=BigInt(value.replace('.',''));const sum=(cents*11n+5n)/10n;if(sum>=1000000000000000000n)throw invalid('wsPrice','Giá đề xuất vượt giới hạn.');return `${sum/100n}.${String(sum%100n).padStart(2,'0')}`}
function familyHint(s){const m=/(?:^|[^A-Z])(EVEREST|RANGER|TERRITORY|EXPLORER|TRANSIT)(?:[^A-Z]|$)/i.exec(s||'');return m?upper(m[1]):''}
const catalogStatusOf = rec => rec?.catalog_status ?? (rec?.is_active === false ? 'discontinued' : 'active');
const compactCode = x => upper(x).replace(/[^A-Z0-9]/g, '');
const normText = x => String(x ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toUpperCase();
function findNearVariantMatches(d, catalog) {
 const cc = compactCode(d.variantCode);
 const nn = normText(d.variantName);
 const out = [];
 for (const v of catalog.variants || []) {
  if (catalogStatusOf(v) === 'discontinued') continue;
  const vc = upper(v.model_code);
  if (vc === upper(d.variantCode)) continue;
  if (cc && compactCode(vc) === cc) {
   out.push({ id: v.id, modelCode: v.model_code, name: v.name, modelId: v.model_id, catalogStatus: catalogStatusOf(v), reason: 'code_spacing' });
   continue;
  }
  if (nn && nn.length >= 6 && normText(v.name) === nn) {
   out.push({ id: v.id, modelCode: v.model_code, name: v.name, modelId: v.model_id, catalogStatus: catalogStatusOf(v), reason: 'exact_name' });
  }
 }
 return out;
}
function findNearColorMatches(d, catalog) {
 const cc = compactCode(d.colorCode);
 const nn = normText(d.colorName);
 const out = [];
 for (const c of catalog.colors || []) {
  if (!c.is_active) continue;
  const existingCode = upper(c.code);
  if (existingCode === upper(d.colorCode)) continue;
  if (cc && compactCode(existingCode) === cc) {
   out.push({ id: c.id, code: c.code, name: c.name, reason: 'code_spacing' });
   continue;
  }
  if (nn && nn.length >= 3 && normText(c.name) === nn) {
   out.push({ id: c.id, code: c.code, name: c.name, reason: 'exact_name' });
  }
 }
 return out;
}
function validateRows(raw,catalog){
 const byCode=(array,key,code)=>array.filter(r=>upper(r[key])===upper(code));
 const vins=new Set(catalog.existingVins.map(upper)),seenVins=new Set(),groups=new Map(),variantGroups=new Map(),colorGroups=new Map();
 const fordItems=Array.isArray(catalog.fordOrderItems)?catalog.fordOrderItems:[];
 const out=raw.map((item,i)=>{
  const d={rowNumber:Number(item.rowNumber),variantCode:String(item.variantCode??'').trim(),variantName:String(item.variantName??'').trim(),vin:upper(item.vin),colorCode:String(item.colorCode??'').trim(),colorName:String(item.colorName??'').trim(),quantity:String(item.quantity??'').trim(),wsPrice:String(item.wsPrice??'').trim(),approvedPrice:String(item.approvedPrice??'').trim(),familyCode:String(item.familyCode??'').trim(),familyName:String(item.familyName??'').trim()};
  const errors=Array.isArray(item.cellErrors)?item.cellErrors.map(x=>({field:String(x.field),code:'UNSAFE_CELL',message:'Ô có công thức hoặc lỗi; hãy nhập giá trị trực tiếp.'})):[];
  const err=(field,message,code='INVALID')=>errors.push({field,code,message});
  for(const k of ['lineTotal','shipTo','documentSendTo','offsetAmount','deductAmount','actualPaid','fromBank','toBank','note']){d[k]=String(item[k]??'').trim();if(d[k].length>1000||d[k].includes('\0'))err(k,'Nội dung tối đa 1000 ký tự.');}
  if(!Number.isSafeInteger(d.rowNumber)||d.rowNumber<=0)err('rowNumber','Số dòng không hợp lệ.');
  for(const [field,max] of [['variantCode',80],['variantName',200],['colorCode',50],['colorName',100]])if(!d[field]||d[field].length>max||d[field].includes('\0'))err(field,'Bắt buộc và phải đúng độ dài.');
  if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(d.vin))err('vin','VIN phải có 17 ký tự hợp lệ, không chứa I, O hoặc Q.');
  else if(vins.has(d.vin))err('vin','VIN đã tồn tại trong hệ thống.');
  else if(seenVins.has(d.vin))err('vin','VIN bị trùng trong file.');
  if(d.vin)seenVins.add(d.vin);
  if(d.quantity!=='1')err('quantity','Mỗi xe phải là một dòng với một VIN và số lượng bằng 1.');
  let ws=null,approved=null,proposed=null;
  try{ws=money(d.wsPrice,'wsPrice');proposed=suggested(ws);d.wsPrice=ws}catch{err('wsPrice','Giá sỉ phải là số dương hợp lệ và không vượt giới hạn.')}
  try{approved=d.approvedPrice?money(d.approvedPrice,'approvedPrice'):proposed;if(!approved)throw Error();d.approvedPrice=approved}catch{err('approvedPrice','Giá bán duyệt phải là số dương hợp lệ.')}
  const variants=byCode(catalog.variants,'model_code',d.variantCode),colors=byCode(catalog.colors,'code',d.colorCode);
  if(variants.length>1)err('variantCode','Mã phiên bản không phân biệt hoa thường bị trùng trong danh mục.');
  if(colors.length>1)err('colorCode','Mã màu không phân biệt hoa thường bị trùng trong danh mục.');
  const variant=variants[0],color=colors[0];
  let modelObj=null;
  let discontinuedBlocked=false;
  let hasProcurementOnly=false;
  if(variant){
   modelObj=catalog.models.find(x=>x.id===variant.model_id)||null;
   const vStatus=catalogStatusOf(variant),mStatus=catalogStatusOf(modelObj);
   if(vStatus==='discontinued'||mStatus==='discontinued'){discontinuedBlocked=true;err('variantCode','Phiên bản hoặc dòng xe đã ngừng kinh doanh (discontinued).','DISCONTINUED_BLOCKED');}
   if(vStatus==='procurement_only'||mStatus==='procurement_only')hasProcurementOnly=true;
   if(modelObj){d.familyCode=modelObj.code;d.familyName=modelObj.name;}
  }else{
   if(!d.familyCode)d.familyCode=familyHint(d.variantName);
   const ms=byCode(catalog.models,'code',d.familyCode);
   if(ms.length>1)err('familyCode','Mã dòng xe bị trùng.');
   if(ms[0]){
    modelObj=ms[0];
    d.familyCode=ms[0].code;d.familyName=ms[0].name;
    const mStatus=catalogStatusOf(ms[0]);
    if(mStatus==='discontinued'){discontinuedBlocked=true;err('familyCode','Dòng xe đã ngừng kinh doanh (discontinued).','DISCONTINUED_BLOCKED');}
    if(mStatus==='procurement_only')hasProcurementOnly=true;
   }
   if(!d.familyCode||!d.familyName||d.familyCode.length>50||d.familyName.length>150)err('familyCode','Chọn hoặc nhập mã và tên dòng xe cho phiên bản mới.');
  }
  if(color&&!color.is_active){discontinuedBlocked=true;err('colorCode','Màu xe đã ngừng hoạt động.','DISCONTINUED_BLOCKED');}
  const pair=variant&&color?catalog.pairs.find(p=>p.variant_id===variant.id&&p.color_id===color.id):null;
  if(pair){
   const pStatus=catalogStatusOf(pair);
   if(pStatus==='discontinued'){discontinuedBlocked=true;err('colorCode','Cấu hình phiên bản và màu đã ngừng kinh doanh (discontinued).','DISCONTINUED_BLOCKED');}
   if(pStatus==='procurement_only')hasProcurementOnly=true;
  }
  const nearVariants=!variant?findNearVariantMatches(d,catalog):[];
  const nearColors=!color?findNearColorMatches(d,catalog):[];
  if(nearVariants.length){
   err('variantCode',`Phát hiện mã phiên bản gần giống sẵn có: ${nearVariants.map(x=>x.modelCode).join(', ')}. Hãy chọn cấu hình sẵn có hoặc kiểm tra lại mã.`,'AMBIGUOUS_MATCH');
  }
  if(nearColors.length){
   err('colorCode',`Phát hiện mã/tên màu gần giống sẵn có: ${nearColors.map(x=>`${x.code} (${x.name})`).join(', ')}. Hãy chọn màu sẵn có hoặc kiểm tra lại mã.`,'AMBIGUOUS_MATCH');
  }
  const codeKey=upper(d.variantCode),colorKey=upper(d.colorCode),key=codeKey+'|'+colorKey;
  const seen=groups.get(key);if(seen&&ws&&approved&&(seen.ws!==ws||seen.approved!==approved))err('wsPrice','Các xe cùng phiên bản và màu phải có cùng giá sỉ và giá duyệt trong một lần nhập.');else if(ws&&approved)groups.set(key,{ws,approved});
  if(variantGroups.has(codeKey)&&variantGroups.get(codeKey)!==upper(d.familyCode))err('familyCode','Cùng mã phiên bản phải thuộc cùng dòng xe.');else variantGroups.set(codeKey,upper(d.familyCode));
  if(!color&&colorGroups.has(colorKey)&&colorGroups.get(colorKey)!==upper(d.colorName))err('colorName','Cùng mã màu phải có cùng tên màu.');else colorGroups.set(colorKey,upper(d.colorName));
  const matchedFordOrders=fordItems.filter(fi=>(pair&&fi.variant_id===pair.variant_id&&fi.color_id===pair.color_id)||(upper(fi.model_code_snapshot)===codeKey&&upper(fi.color_code_snapshot)===colorKey)).map(fi=>({requestId:fi.request_id,requestNumber:fi.request_number,status:fi.status,quantity:fi.quantity,wsPrice:fi.ws_price}));
  let matchStatus='new_config';
  if(discontinuedBlocked)matchStatus='discontinued_blocked';
  else if(nearVariants.length||nearColors.length)matchStatus='ambiguous_match';
  else if(hasProcurementOnly)matchStatus='procurement_config';
  else if(pair)matchStatus='existing_active';
  return {rowNumber:d.rowNumber||i+1,data:{...d,suggestedPrice:proposed,matchStatus,ambiguousVariantMatches:nearVariants,ambiguousColorMatches:nearColors,matchedFordOrders,matchedVariantId:variant?.id??null,matchedVariantName:variant?.name??null,matchedVariantStatus:variant?catalogStatusOf(variant):null,matchedColorId:color?.id??null,matchedColorName:color?.name??null,matchedPairId:pair?.id??null,matchedPairStatus:pair?catalogStatusOf(pair):null,currentWholesale:pair?.ws_price??null,currentApprovedPrice:pair?.approved_retail_price??null},errors};
 });
 const numbers=new Set();for(const row of out){if(numbers.has(row.rowNumber))row.errors.push({field:'rowNumber',code:'DUPLICATE',message:'Số dòng bị trùng.'});numbers.add(row.rowNumber)}
 return out;
}
function publicPreview(imp,rows){const formatted=rows.map(r=>({rowNumber:r.row_number,parsedData:r.parsed_data,validationErrors:r.validation_errors}));return {importId:imp.id,status:imp.status,revision:String(imp.revision),sourceName:imp.source_name,sheetName:imp.sheet_name,metadata:imp.source_metadata||{},rows:formatted,totalRows:formatted.length,errorRows:formatted.filter(r=>r.validationErrors.length).length,canCommit:imp.status==='preview'&&formatted.length>0&&formatted.every(r=>!r.validationErrors.length)}}
function checkId(value,field){if(!UUID.test(value||''))throw invalid(field,'UUID không hợp lệ.')}
function createDealerOrderService({db,store,executeIdempotent,recordAudit,onVehicleCreated,onInventoryChanged}){
 if(!db?.transaction||!store||typeof executeIdempotent!=='function'||typeof recordAudit!=='function'||typeof onVehicleCreated!=='function')throw new TypeError('Dealer import needs transaction, idempotency, audit and proposal service');
 async function validated(c,raw){return validateRows(raw,await store.catalog(c,[...new Set(raw.map(r=>upper(r.vin)).filter(Boolean))]))}
 async function owned(c,id,actor,lock=false){const imp=await store.get(c,id,lock);if(!imp)throw new ApiError(404,'NOT_FOUND','Không tìm thấy phiên nhập.');if(imp.uploaded_by!==actor.id)throw new ApiError(403,'FORBIDDEN','Chỉ người tạo phiên nhập được thao tác.');return imp}
 function checkRevision(imp,header){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Cần phiên bản xem trước.');if(header!==`"${imp.id}:${imp.revision}"`)throw new ApiError(412,'VERSION_CONFLICT','Bảng xem trước đã thay đổi.');if(imp.status!=='preview')throw new ApiError(409,'INVALID_TRANSITION','Phiên nhập đã được xác nhận.')}
 return {
  async preview(actor,upload){checkId(actor?.id,'actor');if(!upload?.buffer||!String(upload.originalName||'').toLowerCase().endsWith('.xlsx'))throw invalid('file','Cần file Excel .xlsx.');const parsed=readDealerOrderXlsx(upload.buffer);return db.transaction(async c=>{const rows=await validated(c,parsed.rows);const imp=await store.create(c,actor.id,String(upload.originalName).replace(/[\x00-\x1f]/g,'').slice(0,255)||'file.xlsx',parsed.sheetName,parsed.metadata,rows);await recordAudit(c,{actorId:actor.id,action:'dealer_import.preview',entityType:'dealer_import',entityId:imp.id,afterData:{rowCount:rows.length}});return publicPreview(imp,await store.rows(c,imp.id))})},
  async get(actor,id){checkId(actor?.id,'actor');checkId(id,'id');const imp=await owned(db,id,actor);return publicPreview(imp,await store.rows(db,id))},
  async edit(actor,id,header,body){checkId(actor?.id,'actor');checkId(id,'id');if(!body||typeof body!=='object'||Object.keys(body).some(x=>x!=='rows')||!Array.isArray(body.rows)||body.rows.length<1||body.rows.length>MAX_IMPORT_ROWS)throw invalid('rows','Danh sách dòng không hợp lệ.');return db.transaction(async c=>{const imp=await owned(c,id,actor,true);checkRevision(imp,header);const previous=await store.rows(c,id);if(previous.length!==body.rows.length||previous.some((r,i)=>Number(r.row_number)!==Number(body.rows[i]?.rowNumber)))throw invalid('rows','Không được thêm hoặc xóa dòng khi sửa.');const allow=['rowNumber','variantCode','variantName','vin','colorCode','colorName','quantity','wsPrice','approvedPrice','familyCode','familyName','lineTotal','shipTo','documentSendTo','offsetAmount','deductAmount','actualPaid','fromBank','toBank','note'];if(body.rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)||Object.keys(row).some(k=>!allow.includes(k))))throw invalid('rows','Có trường không được hỗ trợ.');const rows=await validated(c,body.rows);const updated=await store.replaceRows(c,id,rows);return publicPreview(updated,await store.rows(c,id))})},
  async commit(actor,id,key,header){checkId(actor?.id,'actor');checkId(id,'id');checkId(key,'Idempotency-Key');return executeIdempotent({actor:actor.id,key,operation:`dealer-vehicle-imports.commit.${id}`,payload:{ifMatch:header},run:async c=>{
   const imp=await owned(c,id,actor,true);checkRevision(imp,header);await store.lockCatalog(c);const saved=await store.rows(c,id);if(saved.some(r=>Array.isArray(r.validation_errors)&&r.validation_errors.length))throw new ApiError(409,'IMPORT_CHANGED','Bảng xem trước còn lỗi; hãy sửa và kiểm tra lại.');const checked=await validated(c,saved.map(r=>r.parsed_data));if(!checked.length||checked.some(x=>x.errors.length))throw new ApiError(409,'IMPORT_CHANGED','Dữ liệu đã thay đổi hoặc còn lỗi; hãy kiểm tra lại bảng xem trước.');
   for(let i=0;i<checked.length;i++){const old=saved[i].parsed_data,current=checked[i].data;if((old.matchedPairId??null)!==(current.matchedPairId??null)||String(old.currentWholesale??'')!==String(current.currentWholesale??'')||String(old.currentApprovedPrice??'')!==String(current.currentApprovedPrice??''))throw new ApiError(409,'IMPORT_CHANGED','Giá hoặc cấu hình đã thay đổi; hãy mở lại bảng xem trước.')}
   const catalog=new Map();for(const r of checked){const key=upper(r.data.variantCode)+'|'+upper(r.data.colorCode);if(!catalog.has(key))catalog.set(key,{...await store.createCatalog(c,r.data),data:r.data})}
   const pairs=[...catalog.values()];await store.lockQueues(c,pairs);
   for(const item of pairs){const before=await store.lockPair(c,item.pair.id);if(!before||String(before.ws_price??'')!==String(item.pair.ws_price??'')||String(before.approved_retail_price??'')!==String(item.pair.approved_retail_price??''))throw new ApiError(409,'IMPORT_CHANGED','Giá đã thay đổi trong khi duyệt; vui lòng thử lại.');const after=await store.approvePrice(c,before,item.variant,item.data.wsPrice,item.data.approvedPrice,actor.id);await recordAudit(c,{actorId:actor.id,action:'dealer_import.price_approved',entityType:'variant_color',entityId:before.id,beforeData:{wsPrice:before.ws_price,approvedRetailPrice:before.approved_retail_price},afterData:{wsPrice:after.ws_price,approvedRetailPrice:after.approved_retail_price}})}
   const created=[];for(let i=0;i<checked.length;i++){const d=checked[i].data,item=catalog.get(upper(d.variantCode)+'|'+upper(d.colorCode));const vehicle=await store.createVehicle(c,item.variant,item.color,d,actor.id);await store.link(c,saved[i].id,vehicle.id);created.push(vehicle)}
   for(const vehicle of created)await onVehicleCreated(c,vehicle,actor);
   await store.confirm(c,id,actor.id);await recordAudit(c,{actorId:actor.id,action:'dealer_import.confirmed',entityType:'dealer_import',entityId:id,afterData:{createdCount:created.length}});if(typeof onInventoryChanged==='function')await onInventoryChanged(c,{eventType:'dealer_import.confirmed',resourceType:'vehicle',resourceId:id,roles:['sale','admin','manager'],actorId:actor.id});return {importId:id,status:'confirmed',createdCount:created.length};
  }}).catch(e=>{if(e?.code==='23505'||e?.code==='CATALOG_CHANGED')throw new ApiError(409,'IMPORT_CONFLICT','Danh mục hoặc VIN đã thay đổi; vui lòng kiểm tra lại.');throw e})},
 };
}
module.exports={createDealerOrderService,validateRows,suggested};
