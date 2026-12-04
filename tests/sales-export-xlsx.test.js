'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSalesReportXlsx } = require('../src/modules/reporting/sales-export-xlsx');
const { readZip, resolveFirstWorksheet, parseWorksheetRows } = require('../src/modules/vehicles/import-xlsx');

function readWorkbook(buffer) {
  const files = readZip(buffer);
  const xml = resolveFirstWorksheet(files).buffer.toString('utf8');
  const rows = parseWorksheetRows(xml, []);
  return { files, xml, rows };
}
function rowContaining(rows, value) {
  const row = rows.find(item => [...item.cells.values()].some(cell => cell.value === value));
  assert.ok(row, `Missing row containing ${value}`);
  return row;
}
const sample = {
  period: { from: '2026-12-01', to: '2026-12-31', timeZone: 'Asia/Ho_Chi_Minh' },
  summary: { deliveredVehicles: 3, deliveredSalesAmount: '10000001500000000.00', missingCompletedAtCount: 1 },
  rows: [
    { saleId: 'sale-1', saleName: 'Nguyễn An', completedVehicles: 2, salesAmount: '1500000000.00' },
    { saleId: 'sale-2', saleName: '=2+2', completedVehicles: 1, salesAmount: '9999999999999999.99' },
  ],
  byModel: [{ modelCode: 'RANGER', modelName: 'Ranger', deliveredCount: 3, salesAmount: '10000001500000000.00' }],
  byVariant: [{ modelName: 'Ranger', variantCode: 'WT', variantName: 'Wildtrak', colorCode: 'BLK', colorName: 'Đen', deliveredCount: 3, salesAmount: '10000001500000000.00' }],
  generatedAt: '2026-12-03T10:00:00.000Z',
};

test('sales export preserves filters, exact amounts and all report dimensions', () => {
  const result = buildSalesReportXlsx({ type: 'sales', data: sample });
  assert.equal(result.filename, 'gia-ban-xe-da-ban-giao.xlsx');
  assert.equal(result.contentType, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const { xml, rows } = readWorkbook(result.buffer);
  const period = rowContaining(rows, 'Từ ngày');
  assert.equal(period.cells.get(1).value, '2026-12-01');
  assert.equal(period.cells.get(3).value, '2026-12-31');
  assert.equal(rowContaining(rows, 'Múi giờ').cells.get(1).value, 'Asia/Ho_Chi_Minh');
  assert.match(rowContaining(rows, 'Múi giờ').cells.get(3).value, /17:00:00/);
  assert.equal(rowContaining(rows, 'Số xe đã giao').cells.get(1).value, '3');
  const total = rowContaining(rows, 'Tổng giá bán xe (VND)').cells.get(1);
  assert.equal(total.value, '10000001500000000.00');
  assert.equal(total.isNumeric, false, 'Large amounts must not be rounded in Excel');
  assert.equal(rowContaining(rows, 'Đơn đã giao thiếu thời điểm xác nhận').cells.get(1).value, '1');
  const sale = rowContaining(rows, 'Nguyễn An');
  assert.equal(sale.cells.get(2).value, '2');
  assert.equal(sale.cells.get(3).value, '1500000000');
  assert.equal(sale.cells.get(3).isNumeric, true, 'Typical amounts should remain usable as spreadsheet numbers');
  assert.equal(rowContaining(rows, 'RANGER').cells.get(3).value, '3');
  const variant = rowContaining(rows, 'Wildtrak');
  assert.equal(variant.cells.get(5).value, 'Đen');
  assert.equal(variant.cells.get(7).value, '10000001500000000.00');
  assert.equal(rowContaining(rows, '=2+2').cells.get(1).isNumeric, false);
  assert.doesNotMatch(xml, /<f(?:\s|>)/, 'Untrusted names must never become Excel formulas');
  assert.ok(rows.some(row => [...row.cells.values()].some(cell => cell.value.includes('không phải tiền thực thu'))));
});

test('empty report remains valid and carries zero totals and empty-state sections', () => {
  const data = { period: { from: null, to: null }, summary: { deliveredVehicles: 0, deliveredSalesAmount: '0.00', missingCompletedAtCount: 0 }, rows: [], byModel: [], byVariant: [], generatedAt: null };
  const { rows } = readWorkbook(buildSalesReportXlsx({ type: 'sales', data }).buffer);
  assert.equal(rowContaining(rows, 'Từ ngày').cells.get(1).value, 'Tất cả');
  assert.equal(rowContaining(rows, 'Tổng giá bán xe (VND)').cells.get(1).value, '0');
  assert.equal(rows.filter(row => [...row.cells.values()].some(cell => cell.value === 'Không có dữ liệu')).length, 3);
});

test('formats numeric money in each section without formatting large text as numbers', () => {
  const data = {
    ...sample,
    summary: { ...sample.summary, deliveredSalesAmount: '1500000000.00' },
    byModel: [
      { modelCode: 'RANGER', modelName: 'Ranger', deliveredCount: 2, salesAmount: '1500000000.00' },
      { modelCode: 'EVEREST', modelName: 'Everest', deliveredCount: 1, salesAmount: '9999999999999999.99' },
    ],
    byVariant: [
      { modelName: 'Ranger', variantCode: 'WT', variantName: 'Wildtrak', colorCode: 'BLK', colorName: 'Đen', deliveredCount: 2, salesAmount: '1500000000.00' },
      { modelName: 'Everest', variantCode: 'PLT', variantName: 'Platinum', colorCode: 'WHT', colorName: 'Trắng', deliveredCount: 1, salesAmount: '9999999999999999.99' },
    ],
  };
  const { files, xml, rows } = readWorkbook(buildSalesReportXlsx({ type: 'sales', data }).buffer);
  const cell = (column, row) => new RegExp(`<c r="${column}${row.rowNumber}" t="n" s="3"><v>1500000000</v></c>`);
  assert.match(xml, cell('B', rowContaining(rows, 'Tổng giá bán xe (VND)')));
  assert.match(xml, cell('D', rowContaining(rows, 'Nguyễn An')));
  assert.match(xml, cell('E', rowContaining(rows, 'RANGER')));
  assert.match(xml, cell('H', rowContaining(rows, 'Wildtrak')));
  const largeSale = rowContaining(rows, '=2+2');
  assert.match(xml, new RegExp(`<c r="D${largeSale.rowNumber}" t="inlineStr"><is>`));
  const largeModel = rowContaining(rows, 'EVEREST');
  assert.match(xml, new RegExp(`<c r="E${largeModel.rowNumber}" t="inlineStr"><is>`));
  const largeVariant = rowContaining(rows, 'Platinum');
  assert.match(xml, new RegExp(`<c r="H${largeVariant.rowNumber}" t="inlineStr"><is>`));
  assert.match(files.get('xl/styles.xml').toString('utf8'), /numFmtId="4"/);
});

test('operations export stays unconfigured and invalid sales data fails closed', () => {
  assert.throws(() => buildSalesReportXlsx({ type: 'operations', data: {} }), { status: 422, code: 'BUSINESS_RULE_UNCONFIGURED' });
  assert.throws(() => buildSalesReportXlsx({ type: 'sales', data: { ...sample, summary: { ...sample.summary, deliveredSalesAmount: 'NaN' } } }), /Invalid sales report amount/);
  assert.throws(() => buildSalesReportXlsx({ type: 'sales', data: { ...sample, byModel: null } }), /Sales report data is required/);
});
