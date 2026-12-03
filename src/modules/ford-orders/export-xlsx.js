'use strict';
const {buildXlsxFromRows}=require('../vehicles/import-xlsx');

// Standalone editable template; values are snapshots of the approved request.
function buildFordOrderXlsx(order){
  const rows=[
    ['PHIẾU ĐỀ NGHỊ ĐẶT XE NHÀ MÁY'],
    ['Mã phiếu',order.requestNumber,'Ngày lập',order.requestDate],
    ['Nơi giao xe',order.shipTo || '', 'Nơi gửi chứng từ',order.documentSendTo || ''],
    ['STT','Mã phiên bản','Phiên bản','Mã màu','Màu','Số lượng','Giá sỉ (VND)','Thành tiền (VND)'],
    ...order.items.map((item,index)=>[index+1,item.modelCodeSnapshot,item.modelDescriptionSnapshot,item.colorCodeSnapshot,item.colorDescriptionSnapshot,item.quantity,item.wsPrice,item.lineTotal]),
    ['','','','','','','Tổng cộng',order.total],
    ['Ghi chú',order.note || ''],
  ];
  return {buffer:buildXlsxFromRows(rows,'Dat xe nha may'),filename:`${order.requestNumber}.xlsx`};
}
module.exports={buildFordOrderXlsx};
