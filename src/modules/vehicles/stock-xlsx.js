'use strict';

const {buildXlsxFromRows}=require('./import-xlsx');

// Report real aggregate stock only. Unknown is kept separate; it must never be
// represented as a saleable zero or combined with showroom examples.
function buildStockXlsx({stock}) {
  if (!stock || !Array.isArray(stock.items)) throw new TypeError('Stock report is required');
  const rows=[
    ['BÁO CÁO TỒN KHO BÁN HÀNG'],
    ['Thời điểm (UTC)', stock.asOf || ''],
    ['Dòng xe','Phiên bản','Màu sắc','Sẵn bán','Đang về','Đang giữ / đề xuất','Chưa xác định'],
    ...stock.items.map(item=>[
      item.modelName || item.modelId || '',
      item.variantName || item.variantId || '',
      item.colorName || item.colorId || '',
      item.available == null ? 'Chưa xác định' : item.available,
      item.incoming == null ? 'Chưa xác định' : item.incoming,
      item.held ?? 0,
      item.unknown ?? 0,
    ]),
  ];
  return {buffer:buildXlsxFromRows(rows,'Ton kho'),filename:'ton-kho-ban-hang.xlsx'};
}

module.exports={buildStockXlsx};
