const { createHash, timingSafeEqual } = require('node:crypto');
const { ApiError } = require('./errors');

/** Strong tag: revision must advance whenever this exact representation changes. */
function makeETag({ resource, id, revision, representation }) {
  if (![resource, id, revision, representation].every(value => typeof value === 'string' && value.length > 0)) throw new TypeError('ETag inputs must be non-empty strings');
  const digest = createHash('sha256').update(JSON.stringify([resource, id, revision, representation])).digest('base64url');
  return `"${digest}"`;
}

/** Invoke after locking and reading current representation, within the transaction. */
function assertIfMatch(header, currentTag) {
  if (typeof currentTag !== 'string' || !/^"[A-Za-z0-9_-]{43}"$/.test(currentTag)) throw new TypeError('Invalid current ETag');
  if (header === undefined) throw new ApiError(428, 'PRECONDITION_REQUIRED', 'Can gui If-Match.');
  const supplied = typeof header === 'string' ? Buffer.from(header) : Buffer.alloc(0);
  const current = Buffer.from(currentTag);
  if (supplied.length !== current.length || !timingSafeEqual(supplied, current)) throw new ApiError(412, 'VERSION_CONFLICT', 'Du lieu da thay doi.');
}
module.exports = { makeETag, assertIfMatch };
