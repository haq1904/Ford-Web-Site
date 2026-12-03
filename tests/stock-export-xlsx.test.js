'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {buildStockXlsx}=require('../src/modules/vehicles/stock-xlsx');
const {readZip,resolveFirstWorksheet,parseWorksheetRows}=require('../src/modules/vehicles/import-xlsx');

test('stock workbook displays configuration names and preserves unknown quantities',()=>{
  const result=buildStockXlsx({stock:{asOf:'2026-12-03T00:00:00.000Z',items:[
    {modelName:'Ranger',variantName:'Wildtrak',colorName:'Trắng',available:3,incoming:0,held:1,unknown:0},
    {modelName:'Everest',variantName:'Titanium',colorName:'Đen',available:null,incoming:null,held:0,unknown:2},
  ]}});
  assert.equal(result.filename,'ton-kho-ban-hang.xlsx');
  const xml=resolveFirstWorksheet(readZip(result.buffer)).buffer.toString('utf8');
  const rows=parseWorksheetRows(xml,[]).map(r=>[...r.cells.values()].map(c=>c.value));
  assert.deepEqual(rows[3],['Ranger','Wildtrak','Trắng','3','0','1','0']);
  assert.deepEqual(rows[4],['Everest','Titanium','Đen','Chưa xác định','Chưa xác định','0','2']);
  assert.ok(!xml.includes('Showroom mẫu'));
});
