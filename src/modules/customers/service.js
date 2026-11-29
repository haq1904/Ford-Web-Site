const { createHash } = require('node:crypto');
const { ApiError, invalid } = require('../../shared/errors');
const fields = { customerType:['customer_type',20], legalName:['legal_name',255], phone:['phone',30], email:['email',255], address:['address',null], identityNumber:['identity_number',50], taxCode:['tax_code',50], representativeName:['representative_name',200], representativeTitle:['representative_title',150] };
const restricted = ['phone','email','address','identityNumber','taxCode','representativeName','representativeTitle'];
const uuid = x => typeof x === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
function requireId(value, field='id') { if (!uuid(value)) throw invalid(field,'UUID khong hop le.'); }
function checkPolicy(policy) {
  if (!policy || !['all','createdBy','assignedRegistration'].includes(policy.scope?.kind) || (['createdBy','assignedRegistration'].includes(policy.scope.kind) && !uuid(policy.scope.userId)) || !Array.isArray(policy.visibleFields) || !Array.isArray(policy.writeFields)) throw new ApiError(403,'FORBIDDEN','Chinh sach quyen khong hop le.');
  if (policy.visibleFields.some(x => !restricted.includes(x)) || policy.writeFields.some(x => !Object.hasOwn(fields,x))) throw new Error('Invalid customer policy field');
  return policy;
}
function bodyOf(body, required) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) throw invalid(null,'Can doi tuong JSON khong rong.');
  for (const [key,value] of Object.entries(body)) {
    if (!Object.hasOwn(fields,key)) throw invalid(key,'Truong khong duoc ho tro.');
    if (value === null && !['customerType','legalName'].includes(key)) continue;
    if (typeof value !== 'string' || !value.trim() || value.includes('\0') || (fields[key][1] && [...value].length > fields[key][1]) || Buffer.byteLength(value) > 32000) throw invalid(key,'Gia tri khong hop le.');
    if (key === 'customerType' && !['individual','company'].includes(value)) throw invalid(key,'Loai khach hang khong hop le.');
  }
  for (const key of required) if (!Object.hasOwn(body,key)) throw invalid(key,'Truong bat buoc.');
  return body;
}
function representation(policy) { return createHash('sha256').update([...new Set(policy.visibleFields)].sort().join(',')).digest('hex').slice(0,16); }
function tag(row, policy) { return `"${row.id}:${row.version}:${representation(policy)}"`; }
function parseTag(id, value, policy) {
  if (!value) throw new ApiError(428,'PRECONDITION_REQUIRED','Can gui If-Match.');
  const match = /^"([0-9a-f-]{36}):([1-9]\d*):([0-9a-f]{16})"$/i.exec(value);
  if (!match || match[1].toLowerCase() !== id.toLowerCase() || match[3] !== representation(policy)) throw new ApiError(412,'VERSION_CONFLICT','Phien ban khong khop.');
  return match[2];
}
function dto(row, policy) {
  const result = { id:row.id, createdAt:row.created_at, updatedAt:row.updated_at, customerType:row.customer_type, legalName:row.legal_name, createdBy:row.created_by };
  for (const key of restricted) if (policy.visibleFields.includes(key)) result[key] = row[fields[key][0]];
  return result;
}
function createCustomerService({store}) {
  return {
    async list(policy,query) {
      checkPolicy(policy); const keys = ['page','pageSize','sort','q','customerType'];
      for (const [key,value] of Object.entries(query)) if (!keys.includes(key) || typeof value !== 'string') throw invalid(key,'Bo loc khong hop le.');
      const num=(key,defaultValue,max)=>{const v=query[key];if(v===undefined)return defaultValue;if(!/^[1-9]\d*$/.test(v)||Number(v)>max)throw invalid(key,'Gia tri khong hop le.');return Number(v)};
      const page=num('page',1,1000000),pageSize=num('pageSize',20,100); const sort=query.sort ?? '-createdAt'; const desc=sort.startsWith('-'),key=desc?sort.slice(1):sort;
      if (!['createdAt','legalName','customerType'].includes(key)) throw invalid('sort','Sap xep khong ho tro.');
      if (query.q!==undefined && (!query.q.trim() || [...query.q].length>200 || query.q.includes('\0'))) throw invalid('q','Tu khoa khong hop le.');
      if (query.customerType!==undefined && !['individual','company'].includes(query.customerType)) throw invalid('customerType','Loai khach hang khong hop le.');
      const {rows,total}=await store.list(policy.scope,{page,pageSize,sort:key,desc,q:query.q,customerType:query.customerType});
      return {data:rows.map(row=>dto(row,policy)),meta:{page,pageSize,total,totalPages:Math.ceil(total/pageSize)}};
    },
    async get(policy,id) { checkPolicy(policy); requireId(id); const row=await store.get(policy.scope,id); if(!row) throw new ApiError(404,'NOT_FOUND','Khong tim thay khach hang.'); return {data:dto(row,policy),etag:tag(row,policy)}; },
    async create(policy,actor,body) { checkPolicy(policy); requireId(actor,'actor'); if(policy.scope.kind==='createdBy' && policy.scope.userId.toLowerCase()!==actor.toLowerCase()) throw new ApiError(403,'FORBIDDEN','Pham vi khong hop le.'); bodyOf(body,['customerType','legalName']); for(const key of Object.keys(body)) if(!policy.writeFields.includes(key)) throw new ApiError(403,'FORBIDDEN','Khong du quyen sua truong.'); const row=await store.create(actor,body); return {data:dto(row,policy),etag:tag(row,policy)}; },
    async update(policy,id,body,header) { checkPolicy(policy); requireId(id); bodyOf(body,[]); for(const key of Object.keys(body)) if(!policy.writeFields.includes(key)) throw new ApiError(403,'FORBIDDEN','Khong du quyen sua truong.'); const version=parseTag(id,header,policy); const row=await store.update(policy.scope,id,version,body); if(!row) { if(!await store.get(policy.scope,id)) throw new ApiError(404,'NOT_FOUND','Khong tim thay khach hang.'); throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.'); } return {data:dto(row,policy),etag:tag(row,policy)}; },
    async duplicate(policy,query) { checkPolicy(policy); const allowed=['phone','identityNumber','taxCode']; for(const key of Object.keys(query)) if(!allowed.includes(key)) throw invalid(key,'Truong khong duoc ho tro.'); if(!Object.keys(query).length) throw invalid(null,'Can it nhat mot tieu chi.'); bodyOf(query,[]); const row=await store.duplicates(policy.scope,query); const matchTypes=allowed.filter(key=>row[key] === true); return {hasPossibleDuplicate:matchTypes.length>0,matchTypes,canOpenCustomer:Boolean(row.visible_id),...(row.visible_id?{customerId:row.visible_id}:{})}; },
  };
}
module.exports={createCustomerService};
