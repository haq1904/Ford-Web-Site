const zlib = require('node:zlib');
const { invalid } = require('../../shared/errors');

const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const MAX_UNCOMPRESSED_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_UNCOMPRESSED_TOTAL_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 200;
const MAX_IMPORT_ROWS = 500;
const SHEET_NAME = 'Danh_sach_xe';

const TEMPLATE_HEADERS = Object.freeze([
  'Mã nội bộ',
  'Số khung',
  'Số máy',
  'Mã phiên bản',
  'Tên phiên bản',
  'Mã màu',
  'Màu',
  'Trạng thái nguồn',
  'Năm SX',
  'Ngày về thực tế',
  'Vị trí',
  'Ghi chú',
]);

const HEADER_ALIASES = new Map([
  ['mã nội bộ', 'internalCode'],
  ['ma noi bo', 'internalCode'],
  ['internal_code', 'internalCode'],
  ['internalcode', 'internalCode'],

  ['số khung', 'vin'],
  ['so khung', 'vin'],
  ['vin', 'vin'],

  ['số máy', 'engineNumber'],
  ['so may', 'engineNumber'],
  ['engine_number', 'engineNumber'],
  ['enginenumber', 'engineNumber'],

  ['mã xe', 'variantCode'],
  ['ma xe', 'variantCode'],
  ['mã phiên bản', 'variantCode'],
  ['ma phien ban', 'variantCode'],
  ['model_code', 'variantCode'],
  ['variant_code', 'variantCode'],
  ['variantcode', 'variantCode'],

  ['tên xe', 'variantName'],
  ['ten xe', 'variantName'],
  ['tên phiên bản', 'variantName'],
  ['ten phien ban', 'variantName'],
  ['variant_name', 'variantName'],
  ['variantname', 'variantName'],

  ['mã màu', 'colorCode'],
  ['ma mau', 'colorCode'],
  ['color_code', 'colorCode'],
  ['colorcode', 'colorCode'],

  ['màu', 'colorName'],
  ['mau', 'colorName'],
  ['color_name', 'colorName'],
  ['colorname', 'colorName'],

  ['trạng thái nguồn', 'sourceStatus'],
  ['trang thai nguon', 'sourceStatus'],
  ['tt xe', 'sourceStatus'],
  ['source_status', 'sourceStatus'],
  ['sourcestatus', 'sourceStatus'],

  ['năm', 'modelYear'],
  ['nam', 'modelYear'],
  ['năm sx', 'modelYear'],
  ['nam sx', 'modelYear'],
  ['model_year', 'modelYear'],
  ['modelyear', 'modelYear'],

  ['ngày về', 'actualArrivalDate'],
  ['ngay ve', 'actualArrivalDate'],
  ['ngày về thực tế', 'actualArrivalDate'],
  ['ngay ve thuc te', 'actualArrivalDate'],
  ['actual_arrival_date', 'actualArrivalDate'],
  ['actualarrivaldate', 'actualArrivalDate'],

  ['vị trí', 'location'],
  ['vi tri', 'location'],
  ['location', 'location'],

  ['ghi chú', 'note'],
  ['ghi chu', 'note'],
  ['note', 'note'],
]);

const CANONICAL_FIELDS = Object.freeze([
  'internalCode',
  'vin',
  'engineNumber',
  'variantCode',
  'variantName',
  'colorCode',
  'colorName',
  'sourceStatus',
  'modelYear',
  'actualArrivalDate',
  'location',
  'note',
]);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function escapeXml(value) {
  return String(value)
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeXmlEntities(value) {
  return String(value).replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, entity => {
    switch (entity) {
      case '&amp;': return '&';
      case '&lt;': return '<';
      case '&gt;': return '>';
      case '&quot;': return '"';
      case '&apos;': return "'";
      default: {
        const isHex = entity.startsWith('&#x');
        const code = Number.parseInt(entity.slice(isHex ? 3 : 2, -1), isHex ? 16 : 10);
        if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return '';
        return String.fromCodePoint(code);
      }
    }
  });
}

function colIndexToLetters(index) {
  let n = index;
  let letters = '';
  while (n >= 0) {
    letters = String.fromCharCode((n % 26) + 65) + letters;
    n = Math.floor(n / 26) - 1;
  }
  return letters;
}

function lettersToColIndex(letters) {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

function writeZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5421, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function badFile(message = 'Tep XLSX khong hop le hoac bi hong.') {
  return invalid('file', message);
}

function readZip(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw badFile('Tep XLSX rong.');
  }
  if (buffer.length > MAX_IMPORT_BYTES) {
    throw badFile('Tep XLSX vuot qua gioi han 5MB.');
  }
  if (buffer.length < 22) {
    throw badFile();
  }

  const minOffset = Math.max(0, buffer.length - 65557);
  let eocdPos = -1;
  for (let pos = buffer.length - 22; pos >= minOffset; pos--) {
    if (
      buffer[pos] === 0x50 &&
      buffer[pos + 1] === 0x4b &&
      buffer[pos + 2] === 0x05 &&
      buffer[pos + 3] === 0x06
    ) {
      const commentLen = buffer.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buffer.length) {
        eocdPos = pos;
        break;
      }
    }
  }

  if (eocdPos === -1) {
    throw badFile('Tep khong phai dinh dang ZIP/XLSX hop le.');
  }

  const diskNo = buffer.readUInt16LE(eocdPos + 4);
  const cdDisk = buffer.readUInt16LE(eocdPos + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdPos + 8);
  const totalEntries = buffer.readUInt16LE(eocdPos + 10);
  const cdSize = buffer.readUInt32LE(eocdPos + 12);
  const cdOffset = buffer.readUInt32LE(eocdPos + 16);

  if (
    diskNo !== 0 ||
    cdDisk !== 0 ||
    entriesOnDisk !== totalEntries ||
    totalEntries > MAX_ZIP_ENTRIES ||
    cdOffset + cdSize > eocdPos
  ) {
    throw badFile();
  }

  const files = new Map();
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > cdOffset + cdSize) throw badFile();
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) throw badFile();

    const flags = buffer.readUInt16LE(cursor + 8);
    const method = buffer.readUInt16LE(cursor + 10);
    const expectedCrc = buffer.readUInt32LE(cursor + 16);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);

    if (cursor + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) throw badFile();
    if ((flags & 0x0001) !== 0) throw badFile('Tep XLSX duoc bao ve bang mat khau khong duoc ho tro.');
    if (uncompressedSize > MAX_UNCOMPRESSED_ENTRY_BYTES) throw badFile('Tep XLSX vuot qua kich thuoc cho phep.');

    const entryName = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLen).replace(/^\/+/, '');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (entryName.endsWith('/')) continue;
    if (localOffset + 30 > cdOffset) throw badFile();
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw badFile();

    const lfNameLen = buffer.readUInt16LE(localOffset + 26);
    const lfExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lfNameLen + lfExtraLen;
    if (dataStart + compressedSize > cdOffset) throw badFile();

    const compressedSlice = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) {
      data = Buffer.from(compressedSlice);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(compressedSlice, { maxOutputLength: MAX_UNCOMPRESSED_ENTRY_BYTES });
      } catch {
        throw badFile();
      }
    } else {
      throw badFile();
    }

    totalUncompressed += data.length;
    if (totalUncompressed > MAX_UNCOMPRESSED_TOTAL_BYTES) {
      throw badFile('Tep XLSX vuot qua kich thuoc cho phep.');
    }
    if (crc32(data) !== expectedCrc) {
      throw badFile();
    }

    files.set(entryName, data);
  }

  return files;
}

function buildXlsxFromRows(rows, sheetName = SHEET_NAME, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new TypeError('XLSX rows must be a non-empty array');
  }
  const safeSheet = escapeXml(String(sheetName || SHEET_NAME).slice(0, 31));
  const titleRows = new Set(options.titleRows || []);
  const headerRows = new Set(options.headerRows || []);
  const moneyCells = new Set(options.moneyCells || []);
  const styled = titleRows.size > 0 || headerRows.size > 0 || moneyCells.size > 0;
  const rowXml = rows
    .map((cells, rIdx) => {
      const rowNum = rIdx + 1;
      const cellXml = (Array.isArray(cells) ? cells : [])
        .map((val, cIdx) => {
          if (val === null || val === undefined || val === '') return '';
          const ref = `${colIndexToLetters(cIdx)}${rowNum}`;
          const style = titleRows.has(rowNum) ? ' s="1"' : headerRows.has(rowNum) ? ' s="2"' : moneyCells.has(ref) && typeof val === 'number' ? ' s="3"' : '';
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c r="${ref}" t="n"${style}><v>${val}</v></c>`;
          }
          return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${escapeXml(val)}</t></is></c>`;
        })
        .filter(Boolean)
        .join('');
      return `<row r="${rowNum}">${cellXml}</row>`;
    })
    .join('');

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    (styled ? '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' : '') +
    '</Types>';

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>';

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    `<sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>` +
    '</workbook>';

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    (styled ? '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' : '') +
    '</Relationships>';

  const columns = Array.isArray(options.columnWidths) ? options.columnWidths.map((width, i) => {
    if (typeof width !== 'number' || !Number.isFinite(width) || width < 1 || width > 100) throw new TypeError('Invalid XLSX column width');
    return `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`;
  }).join('') : '';
  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    (styled ? '<sheetViews><sheetView workbookViewId="0" showGridLines="0"/></sheetViews>' : '') +
    (columns ? `<cols>${columns}</cols>` : '') +
    `<sheetData>${rowXml}</sheetData>` +
    '</worksheet>';

  const entries = [
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/worksheets/sheet1.xml', data: sheetXml },
  ];
  if (styled) entries.push({name:'xl/styles.xml',data:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="3"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="14"/><color rgb="FF003478"/><name val="Arial"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF003478"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '</styleSheet>'});
  return writeZip(entries);
}

function buildImportTemplateXlsx() {
  return buildXlsxFromRows([TEMPLATE_HEADERS], SHEET_NAME);
}

function extractXmlAttr(attrs, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attrs);
  return match ? decodeXmlEntities(match[1] ?? match[2] ?? '') : null;
}

function extractTextElements(xml) {
  const cleaned = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let text = '';
  const tRe = /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g;
  let match;
  while ((match = tRe.exec(cleaned)) !== null) {
    text += decodeXmlEntities(match[1]);
  }
  return text;
}

function parseSharedStrings(xml) {
  const strings = [];
  const siRe = /<si(?:\s+[^>]*)?>([\s\S]*?)<\/si>/g;
  let match;
  while ((match = siRe.exec(xml)) !== null) {
    strings.push(extractTextElements(match[1]));
  }
  return strings;
}

function resolveFirstWorksheet(files) {
  const workbookBuf = files.get('xl/workbook.xml');
  const relsBuf = files.get('xl/_rels/workbook.xml.rels');
  let sheetName = null;

  if (workbookBuf) {
    const wbXml = workbookBuf.toString('utf8');
    const sheetMatch = /<sheet\b([^>]*?)\/?>/.exec(wbXml);
    if (sheetMatch) {
      sheetName = extractXmlAttr(sheetMatch[1], 'name');
      const rId = extractXmlAttr(sheetMatch[1], 'r:id') || extractXmlAttr(sheetMatch[1], 'id');
      if (rId && relsBuf) {
        const relsXml = relsBuf.toString('utf8');
        const relRe = /<Relationship\b([^>]*?)\/?>/g;
        let relMatch;
        while ((relMatch = relRe.exec(relsXml)) !== null) {
          if (extractXmlAttr(relMatch[1], 'Id') === rId) {
            const target = extractXmlAttr(relMatch[1], 'Target');
            if (target) {
              const normalized = target.replace(/^\/+/, '');
              const path = normalized.startsWith('xl/') ? normalized : `xl/${normalized}`;
              if (files.has(path)) {
                return { sheetName, buffer: files.get(path) };
              }
            }
          }
        }
      }
    }
  }

  if (files.has('xl/worksheets/sheet1.xml')) {
    return { sheetName, buffer: files.get('xl/worksheets/sheet1.xml') };
  }

  for (const [name, buf] of files.entries()) {
    if (/^xl\/worksheets\/sheet[^/]*\.xml$/i.test(name)) {
      return { sheetName, buffer: buf };
    }
  }

  throw badFile('Khong tim thay trang tinh trong tep XLSX.');
}

function excelSerialToIsoDate(serial) {
  if (!Number.isFinite(serial) || serial < 1 || serial > 2958465) return null;
  const wholeDays = Math.floor(serial);
  const adjusted = wholeDays > 59 ? wholeDays : wholeDays + 1;
  const date = new Date(Date.UTC(1899, 11, 30) + adjusted * 86400000);
  if (!Number.isFinite(date.valueOf())) return null;
  return date.toISOString().slice(0, 10);
}

function normalizeHeader(value) {
  return String(value ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function parseWorksheetRows(xml, sharedStrings) {
  const rows = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>/g;
  let rowMatch;
  let sequentialRow = 0;

  while ((rowMatch = rowRe.exec(xml)) !== null) {
    sequentialRow++;
    const rowAttrs = rowMatch[1] || '';
    const rowBody = rowMatch[2] || '';
    const rAttr = extractXmlAttr(rowAttrs, 'r');
    const rowNumber = rAttr && /^\d+$/.test(rAttr) ? Number.parseInt(rAttr, 10) : sequentialRow;

    const cells = new Map();
    const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cellMatch;
    let sequentialCol = 0;

    while ((cellMatch = cellRe.exec(rowBody)) !== null) {
      const attrs = cellMatch[1] || '';
      const body = cellMatch[2] || '';
      const ref = extractXmlAttr(attrs, 'r');
      let colIndex = sequentialCol;
      if (ref) {
        const refMatch = /^([A-Za-z]+)\d+$/.exec(ref.trim());
        if (refMatch) {
          colIndex = lettersToColIndex(refMatch[1]);
        }
      }
      sequentialCol = colIndex + 1;

      const cellType = extractXmlAttr(attrs, 't') || 'n';
      let value = '';
      let isNumeric = false;
      let numValue = null;

      if (cellType === 'inlineStr') {
        const isMatch = /<is(?:\s+[^>]*)?>([\s\S]*?)<\/is>/.exec(body);
        value = isMatch ? extractTextElements(isMatch[1]) : extractTextElements(body);
      } else {
        const vMatch = /<v(?:\s+[^>]*)?>([\s\S]*?)<\/v>/.exec(body);
        const raw = vMatch ? decodeXmlEntities(vMatch[1]) : '';
        if (cellType === 's') {
          const idx = Number.parseInt(raw.trim(), 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : '';
        } else if (cellType === 'str') {
          value = raw;
        } else if (cellType === 'b') {
          const trimmed = raw.trim().toLowerCase();
          value = trimmed === '1' || trimmed === 'true' ? 'true' : trimmed === '0' || trimmed === 'false' ? 'false' : '';
        } else if (cellType === 'e') {
          value = '';
        } else {
          value = raw.trim();
          const parsedNum = Number(value);
          if (value !== '' && Number.isFinite(parsedNum)) {
            isNumeric = true;
            numValue = parsedNum;
          }
        }
      }

      cells.set(colIndex, { value: value.normalize('NFC'), isNumeric, numValue, hasFormula: /<f(?:\s|>|\/)/.test(body), hasError: cellType === 'e' });
    }

    rows.push({ rowNumber, cells });
  }

  return rows;
}

function parseVehicleXlsx(buffer) {
  const files = readZip(buffer);
  const sharedStringsBuf = files.get('xl/sharedStrings.xml');
  const sharedStrings = sharedStringsBuf ? parseSharedStrings(sharedStringsBuf.toString('utf8')) : [];
  const { sheetName, buffer: sheetBuf } = resolveFirstWorksheet(files);

  const rawRows = parseWorksheetRows(sheetBuf.toString('utf8'), sharedStrings);
  const headerRowIndex = rawRows.findIndex(r => {
    for (const cell of r.cells.values()) {
      if (String(cell.value).trim() !== '') return true;
    }
    return false;
  });

  if (headerRowIndex === -1) {
    throw badFile('Tep XLSX khong co dong tieu de.');
  }

  const headerRow = rawRows[headerRowIndex];
  const headers = [];
  const columnMap = new Map();
  let maxHeaderCol = -1;
  for (const colIdx of headerRow.cells.keys()) {
    if (colIdx > maxHeaderCol) maxHeaderCol = colIdx;
  }

  for (let colIdx = 0; colIdx <= maxHeaderCol; colIdx++) {
    const cell = headerRow.cells.get(colIdx);
    const rawHeader = cell ? String(cell.value).trim() : '';
    headers.push(rawHeader);
    if (!rawHeader) continue;
    const field = HEADER_ALIASES.get(normalizeHeader(rawHeader));
    if (field && !Array.from(columnMap.values()).includes(field)) {
      columnMap.set(colIdx, field);
    }
  }

  if (columnMap.size === 0) {
    throw badFile('Khong nhan dien duoc cot du lieu hop le trong tep XLSX.');
  }

  const parsedRows = [];
  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const rawRow = rawRows[i];
    let hasValue = false;
    for (const cell of rawRow.cells.values()) {
      if (String(cell.value).trim() !== '') {
        hasValue = true;
        break;
      }
    }
    if (!hasValue) continue;

    if (parsedRows.length >= MAX_IMPORT_ROWS) {
      throw badFile(`Toi da ${MAX_IMPORT_ROWS} dong du lieu moi lan nhap.`);
    }

    const record = { rowNumber: rawRow.rowNumber };
    for (const field of CANONICAL_FIELDS) {
      record[field] = null;
    }

    for (const [colIdx, field] of columnMap.entries()) {
      const cell = rawRow.cells.get(colIdx);
      if (!cell) continue;
      if (field === 'actualArrivalDate' && cell.isNumeric) {
        const iso = excelSerialToIsoDate(cell.numValue);
        record[field] = iso ?? String(cell.value).trim();
        continue;
      }
      const trimmed = String(cell.value).trim();
      record[field] = trimmed === '' ? null : trimmed;
    }

    parsedRows.push(record);
  }

  return {
    sheetName: sheetName || SHEET_NAME,
    headers,
    rows: parsedRows,
  };
}

module.exports = {
  MAX_IMPORT_BYTES,
  MAX_IMPORT_ROWS,
  SHEET_NAME,
  TEMPLATE_HEADERS,
  buildImportTemplateXlsx,
  buildXlsxFromRows,
  parseVehicleXlsx,
  excelSerialToIsoDate,
  readZip,
  resolveFirstWorksheet,
  parseSharedStrings,
  parseWorksheetRows,
};
