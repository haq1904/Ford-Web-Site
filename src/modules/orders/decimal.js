const { invalid, ApiError } = require('../../shared/errors');
function scaled(value,field,integerDigits,positive=false) {
  if(typeof value!=='string'||!new RegExp(`^\\d{1,${integerDigits}}(?:\\.\\d{1,2})?$`).test(value)) throw invalid(field,'Can chuoi thap phan khong am hop le.');
  const [whole,fraction='']=value.split('.'); const result=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  if(positive && result===0n) throw invalid(field,'Gia tri phai lon hon 0.');
  return result;
}
function normalize(value,field,integerDigits,positive=false) { const n=scaled(value,field,integerDigits,positive);return `${n/100n}.${String(n%100n).padStart(2,'0')}`; }
function amount(quantity,unitPrice) {
  const product=scaled(quantity,'quantity',10,true)*scaled(unitPrice,'unitPrice',16);
  if(product%100n!==0n) throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy tac lam tron chua duoc phe duyet.');
  const cents=product/100n;
  if(cents>=1000000000000000000n) throw invalid('unitPrice','Thanh tien vuot gioi han.');
  return `${cents/100n}.${String(cents%100n).padStart(2,'0')}`;
}
module.exports={normalize,amount};
