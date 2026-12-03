const {invalid}=require('../../shared/errors');
const {readZip,resolveFirstWorksheet,parseSharedStrings,parseWorksheetRows,excelSerialToIsoDate,MAX_IMPORT_ROWS}=require('./import-xlsx');

const aliases=new Map(Object.entries({
  'model code':'variantCode','mã phiên bản':'variantCode','ma phien ban':'variantCode',
  'description':'variantName','tên phiên bản':'variantName','ten phien ban':'variantName',
  'số vin':'vin','so vin':'vin','vin':'vin','số khung':'vin','so khung':'vin',
  'color code':'colorCode','colour code':'colorCode','mã màu':'colorCode','ma mau':'colorCode',
  'color description':'colorName','colour description':'colorName','tên màu':'colorName','ten mau':'colorName',
  'quantity':'quantity','số lượng':'quantity','so luong':'quantity',
  'ws price':'wsPrice','giá sỉ':'wsPrice','gia si':'wsPrice',
  'total amount':'lineTotal','thành tiền':'lineTotal','thanh tien':'lineTotal',
  'ship to':'shipTo','document send to':'documentSendTo','off-set':'offsetAmount','offset':'offsetAmount',
  'deduct on ws invoice':'deductAmount','actual paid':'actualPaid','from bank':'fromBank','to bank':'toBank','note':'note',
}));
const required=['variantCode','variantName','vin','colorCode','colorName','quantity','wsPrice'];
function normalized(s){return String(s??'').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase()}
function readDealerOrderXlsx(buffer){
  const files=readZip(buffer),shared=files.has('xl/sharedStrings.xml')?parseSharedStrings(files.get('xl/sharedStrings.xml').toString('utf8')):[];
  const sheet=resolveFirstWorksheet(files),rows=parseWorksheetRows(sheet.buffer.toString('utf8'),shared);
  let header=null,map;
  for(const row of rows){const cols=new Map();let duplicate=false;for(const [index,cell] of row.cells){const name=aliases.get(normalized(cell.value));if(!name)continue;if([...cols.values()].includes(name))duplicate=true;cols.set(index,name)}if(required.every(k=>[...cols.values()].includes(k))){if(duplicate)throw invalid('file','Có cột tiêu đề trùng lặp.');if(header)throw invalid('file','Tìm thấy nhiều bảng dữ liệu; vui lòng chỉ để một bảng trên sheet đầu.');header=row;map=cols}}
  if(!header)throw invalid('file','Không tìm thấy bảng gồm Model code, Description, Số VIN, Color code, Color Description, Quantity và WS price.');
  const parsed=[];
  for(const row of rows){if(row.rowNumber<=header.rowNumber)continue;const values={};let relevant=false;const cellErrors=[];
    for(const [index,name] of map){const cell=row.cells.get(index);if(!cell)continue;const value=String(cell.value??'').trim();values[name]=value||null;if(required.includes(name)&&value)relevant=true;if(required.includes(name)&&(cell.hasFormula||cell.hasError))cellErrors.push({field:name,code:'UNSAFE_CELL',message:'Ô dữ liệu có công thức hoặc lỗi; hãy nhập giá trị trực tiếp.'})}
    const summary=[...row.cells.values()].some(cell=>['total','tổng','tổng cộng','tong cong'].includes(normalized(cell.value)));
    if(summary&&!values.variantCode&&!values.colorCode&&!values.variantName&&!values.colorName)continue;
    if(!relevant)continue;
    if(parsed.length>=MAX_IMPORT_ROWS)throw invalid('file',`Tối đa ${MAX_IMPORT_ROWS} dòng dữ liệu.`);
    parsed.push({rowNumber:row.rowNumber,...Object.fromEntries(required.map(k=>[k,values[k]??null])),...Object.fromEntries(['lineTotal','shipTo','documentSendTo','offsetAmount','deductAmount','actualPaid','fromBank','toBank','note'].map(k=>[k,values[k]??null])),cellErrors});
  }
  if(!parsed.length)throw invalid('file','Bảng không có dòng xe.');
  let paymentDate=null;
  for(const row of rows.filter(r=>r.rowNumber<header.rowNumber)){for(const [index,cell] of row.cells){if(normalized(cell.value)!=='date of payment')continue;const next=[...row.cells.entries()].filter(([col,x])=>col>index&&String(x.value).trim()).sort((a,b)=>a[0]-b[0])[0]?.[1];if(next)paymentDate=next.isNumeric?excelSerialToIsoDate(next.numValue):String(next.value).trim()}}
  return {sheetName:sheet.sheetName||'Sheet1',headerRow:header.rowNumber,metadata:{paymentDate},rows:parsed};
}
module.exports={readDealerOrderXlsx};
