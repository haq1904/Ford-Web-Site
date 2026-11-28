const { invalid, ApiError } = require('../../shared/errors');
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(value, field='id') {if(typeof value!=='string'||!uuid.test(value))throw invalid(field,'UUID khong hop le.');return value;}
function object(value,allowed,required=[]) {
 if (!value || typeof value!=='object' || Array.isArray(value)) throw invalid(null,'Can doi tuong JSON.');
 for(const key of Object.keys(value)) if(!allowed.includes(key)) throw invalid(key,'Truong khong duoc ho tro.');
 for(const key of required) if(!Object.hasOwn(value,key)) throw invalid(key,'Truong bat buoc.');
 return value;
}
function str(value,field,max,nullable=false){if(value===null&&nullable)return null;if(typeof value!=='string'||!value.trim()||value.length>max)throw invalid(field,'Chuoi khong hop le.');return value;}
function date(value,field){if(value===null)return null;if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))throw invalid(field,'Ngay khong hop le.');const d=new Date(`${value}T00:00:00Z`);if(!Number.isFinite(d.valueOf())||d.toISOString().slice(0,10)!==value)throw invalid(field,'Ngay khong hop le.');return value;}
function precondition(header,expected){if(!header)throw new ApiError(428,'PRECONDITION_REQUIRED','Can If-Match.');if(header!==expected)throw new ApiError(412,'VERSION_CONFLICT','Du lieu da thay doi.');}
function page(query,filters=[]){object(query,['page','pageSize','sort',...filters]);const num=(key,def,max)=>{const x=query[key];if(x===undefined)return def;if(typeof x!=='string'||!/^[1-9]\d*$/.test(x)||!Number.isSafeInteger(+x)||+x>max)throw invalid(key,'Gia tri khong hop le.');return +x};const p=num('page',1,2147483647),size=num('pageSize',20,100),offset=(p-1)*size;if(offset>2147483647)throw invalid('page','Trang qua lon.');const sort=query.sort||'-createdAt';if(!['createdAt','-createdAt'].includes(sort))throw invalid('sort','Sap xep khong ho tro.');for(const key of filters)if(query[key]!==undefined&&typeof query[key]!=='string')throw invalid(key,'Gia tri khong hop le.');return {...query,page:p,pageSize:size,offset,sort};}
module.exports={id,object,str,date,precondition,page};
