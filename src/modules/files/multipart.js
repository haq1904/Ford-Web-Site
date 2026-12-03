const Busboy = require('busboy');
const { ApiError, invalid } = require('../../shared/errors');

/**
 * Parse one bounded multipart file.  General uploads supply `accessScope`; a
 * caller with a fixed server-owned scope can pass fixedAccessScope so the
 * browser cannot choose or escalate that scope.
 */
function parseMultipart({ maxBytes, fixedAccessScope } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 20 * 1024 * 1024) throw new TypeError('Invalid upload size');
  if (fixedAccessScope !== undefined && (typeof fixedAccessScope !== 'string' || !/^[a-zA-Z0-9._-]{1,50}$/.test(fixedAccessScope))) throw new TypeError('Invalid fixed access scope');
  return (req, _res, next) => {
    let parser;
    // Busboy signals partsLimit at the boundary, so allow one extra part and reject it explicitly.
    const requiresScope = fixedAccessScope === undefined;
    try { parser = Busboy({ headers: req.headers, limits: { files: 2, fields: requiresScope ? 3 : 1, parts: requiresScope ? 4 : 2, fileSize: maxBytes, fieldSize: 100 } }); }
    catch { return next(invalid('file', 'Can multipart/form-data hop le.')); }
    let error; let file; let scope; let targetRef; let files = 0; let finished = false;
    const fail = err => { if (!error) error = err; };
    const done = err => { if (finished) return; finished = true; next(err); };
    parser.on('field', (name, value, info) => {
      if (!requiresScope) return fail(invalid(name, 'Truong khong hop le.'));
      if (name === 'accessScope') {
        if (scope !== undefined || info.valueTruncated) return fail(invalid(name, 'Truong khong hop le.'));
        scope = value;
        return;
      }
      if (name === 'targetRef') {
        if (targetRef !== undefined || info.valueTruncated) return fail(invalid(name, 'Truong khong hop le.'));
        targetRef = value;
        return;
      }
      return fail(invalid(name, 'Truong khong hop le.'));
    });
    parser.on('file', (name, stream, info) => {
      files++;
      if (name !== 'file') { fail(invalid(name, 'Truong file khong hop le.')); stream.resume(); return; }
      const chunks = []; let size = 0;
      file = { originalName: info.filename, mimeType: info.mimeType, buffer: null };
      stream.on('data', chunk => { size += chunk.length; chunks.push(chunk); });
      stream.on('limit', () => fail(new ApiError(413, 'BODY_TOO_LARGE', 'Tep qua lon.')));
      stream.on('error', () => fail(invalid('file', 'Khong doc duoc tep.')));
      stream.on('end', () => { file.buffer = Buffer.concat(chunks, size); });
    });
    parser.on('filesLimit', () => fail(invalid('file', 'Chi duoc gui mot tep.')));
    parser.on('fieldsLimit', () => fail(invalid(null, 'Qua nhieu truong.')));
    parser.on('partsLimit', () => fail(invalid(null, 'Qua nhieu thanh phan.')));
    parser.on('error', () => done(invalid('file', 'Multipart khong hop le.')));
    req.on('aborted', () => done(invalid('file', 'Tai tep bi gian doan.')));
    parser.on('close', () => {
      if (error) return done(error);
      if (files !== 1 || !file?.buffer || (requiresScope && scope === undefined)) return done(invalid('file', requiresScope ? 'Can tep va accessScope.' : 'Can tep.'));
      req.upload = { ...file, accessScope: fixedAccessScope ?? scope, ...(targetRef !== undefined ? { targetRef } : {}) }; done();
    });
    req.pipe(parser);
  };
}
module.exports = { parseMultipart };
