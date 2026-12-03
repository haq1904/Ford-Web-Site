const test=require('node:test');const assert=require('node:assert/strict');
const {buildXlsxFromRows}=require('../src/modules/vehicles/import-xlsx');const {readDealerOrderXlsx}=require('../src/modules/vehicles/dealer-order-xlsx');
const header=['No','Model code','Description','Số VIN','Color code','Color Description','Quantity','Ship to','Document send to','WS price','Total amount','Off-set'];
test('finds dealer table after title rows, keeps VIN and color-specific prices, ignores totals',()=>{
 const xlsx=buildXlsxFromRows([['DEALER PAYMENT FORM REQUEST'],[],['PMF','VD3007'],header,[1,'TEKfb041716','FORD EVEREST 2.3L','MNCRXMAWRTM46602','PNZAT','ABSOLUTE BLACK',1,'','','1563840000','1563840000'],[2,'TEKfb041716','FORD EVEREST 2.3L','MNCRFXME6RTM80247','PMYE9','SNOW FLAKE WHITE',1,'','','1571520000','1571520000'],['Total','','','','','',2,'','','','3135360000']]);
 const out=readDealerOrderXlsx(xlsx);assert.equal(out.headerRow,4);assert.equal(out.rows.length,2);assert.equal(out.rows[0].vin,'MNCRXMAWRTM46602');assert.equal(out.rows[1].colorCode,'PMYE9');assert.equal(out.rows[1].wsPrice,'1571520000');assert.equal(out.rows[1].rowNumber,6);
});
test('rejects missing required columns and duplicate headers',()=>{
 assert.throws(()=>readDealerOrderXlsx(buildXlsxFromRows([['Model code','Description','Quantity'],['a','b',1]])),{status:422});
 assert.throws(()=>readDealerOrderXlsx(buildXlsxFromRows([[...header,'VIN'],[1,'x','name','MNCRXMAWRTM46602','PNZAT','Black',1,'','','1'] ])),{status:422});
});
