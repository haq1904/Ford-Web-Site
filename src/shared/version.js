const { ApiError } = require('./errors');

/** A strong ETag only when revision changes for every change to the selected representation. */
function versionTag(version) {
  const value = String(version);
  if (!/^[1-9]\d*$/.test(value)) throw new Error('Invalid resource version');
  return `"v${value}"`;
}

/** Enforce the contract's single ETag precondition; the caller must still compare atomically in SQL. */
function requireVersion(header) {
  if (!header) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can gui If-Match.');
  const match = /^"v([1-9]\d*)"$/.exec(header);
  if (!match) throw new ApiError(412, 'VERSION_CONFLICT', 'Phien ban khong hop le.');
  return match[1];
}

function versionConflict() { return new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.'); }
module.exports = { versionTag, requireVersion, versionConflict };
