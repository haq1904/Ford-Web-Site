'use strict';

const { ApiError } = require('../../shared/errors');
const { buildXlsxFromRows } = require('../vehicles/import-xlsx');

const CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// Excel keeps at most 15 significant decimal digits. Keep larger values as
// text instead of silently changing the original amount.
function moneyCell(value) {
  const text = String(value ?? '');
  if (!/^\d{1,100}(?:\.\d{1,2})?$/.test(text)) {
    throw new TypeError('Invalid sales report amount');
  }
  const digits = text.replace('.', '').replace(/^0+/, '');
  return digits.length <= 15 ? Number(text) : text;
}

function countCell(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('Invalid sales report count');
  return value;
}

function timestamp(value) {
  const date = new Date(value);
  if (!value || !Number.isFinite(date.valueOf())) return 'Không xác định';
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(date);
}

function buildSalesReportXlsx({ type, data }) {
  if (type !== 'sales') {
    throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chưa cấu hình xuất báo cáo này.');
  }
  if (!data || !data.period || !data.summary ||
      !Array.isArray(data.rows) || !Array.isArray(data.byModel) || !Array.isArray(data.byVariant)) {
    throw new TypeError('Sales report data is required');
  }

  const rows = [
    ['BÁO CÁO GIÁ BÁN XE ĐÃ BÀN GIAO'],
    ['Từ ngày', data.period.from || 'Tất cả', 'Đến ngày', data.period.to || 'Tất cả'],
    ['Múi giờ', 'Asia/Ho_Chi_Minh', 'Xuất lúc', timestamp(data.generatedAt)],
    ['Phạm vi', 'Chỉ tính xe đã được Sale xác nhận bàn giao trong kỳ.'],
    ['Lưu ý', 'Tổng giá bán xe không phải tiền thực thu, doanh thu kế toán hay hoa hồng.'],
    ['Độ chính xác', 'Số tiền có trên 15 chữ số được lưu dạng chữ để giữ nguyên giá trị.'],
    [],
    ['TỔNG QUAN'],
    ['Số xe đã giao', countCell(data.summary.deliveredVehicles)],
    ['Tổng giá bán xe (VND)', moneyCell(data.summary.deliveredSalesAmount)],
    ['Đơn đã giao thiếu thời điểm xác nhận', countCell(data.summary.missingCompletedAtCount)],
    [],
    ['THEO NHÂN VIÊN BÁN HÀNG'],
    ['STT', 'Nhân viên', 'Số xe đã giao', 'Tổng giá bán xe (VND)'],
    ...(data.rows.length ? data.rows.map((item, i) => [i + 1, item.saleName || 'Chưa có tên', countCell(item.completedVehicles), moneyCell(item.salesAmount)]) : [['', 'Không có dữ liệu']]),
    [],
    ['THEO DÒNG XE'],
    ['STT', 'Mã dòng xe', 'Dòng xe', 'Số xe đã giao', 'Tổng giá bán xe (VND)'],
    ...(data.byModel.length ? data.byModel.map((item, i) => [i + 1, item.modelCode || '', item.modelName || 'Chưa có tên', countCell(item.deliveredCount), moneyCell(item.salesAmount)]) : [['', 'Không có dữ liệu']]),
    [],
    ['THEO PHIÊN BẢN VÀ MÀU'],
    ['STT', 'Dòng xe', 'Mã phiên bản', 'Phiên bản', 'Mã màu', 'Màu sắc', 'Số xe đã giao', 'Tổng giá bán xe (VND)'],
    ...(data.byVariant.length ? data.byVariant.map((item, i) => [i + 1, item.modelName || '', item.variantCode || '', item.variantName || 'Chưa có tên', item.colorCode || '', item.colorName || 'Chưa có tên', countCell(item.deliveredCount), moneyCell(item.salesAmount)]) : [['', 'Không có dữ liệu']]),
  ];
  const headerRows = rows.flatMap((row, index) =>
    ['TỔNG QUAN', 'THEO NHÂN VIÊN BÁN HÀNG', 'THEO DÒNG XE', 'THEO PHIÊN BẢN VÀ MÀU', 'STT'].includes(row[0])
      ? [index + 1] : []
  );
  const moneyCells = [];
  let section = null;
  rows.forEach((row, index) => {
    if (row[0] === 'Tổng giá bán xe (VND)') moneyCells.push(`B${index + 1}`);
    if (row[0] === 'THEO NHÂN VIÊN BÁN HÀNG') section = 'D';
    if (row[0] === 'THEO DÒNG XE') section = 'E';
    if (row[0] === 'THEO PHIÊN BẢN VÀ MÀU') section = 'H';
    if (section && Number.isInteger(row[0])) moneyCells.push(`${section}${index + 1}`);
  });
  return {
    buffer: buildXlsxFromRows(rows, 'Xe da ban giao', {
      columnWidths: [32, 26, 26, 38, 20, 24, 20, 30],
      titleRows: [1],
      headerRows,
      moneyCells,
    }),
    filename: 'gia-ban-xe-da-ban-giao.xlsx',
    contentType: CONTENT_TYPE,
  };
}

module.exports = { buildSalesReportXlsx };
