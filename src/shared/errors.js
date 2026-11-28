class ApiError extends Error {
  constructor(status, code, message, details = []) {
    super(message); this.status = status; this.code = code; this.details = details;
  }
}
const invalid = (field, message) => new ApiError(422, 'VALIDATION_ERROR', 'Du lieu khong hop le.', [{ field, code: 'INVALID', message }]);
function validateObject(body, fields) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw invalid(null, 'Can mot doi tuong JSON.');
  for (const key of Object.keys(body)) if (!fields.includes(key)) throw invalid(key, 'Truong khong duoc ho tro.');
  for (const field of fields) if (typeof body[field] !== 'string' || !body[field] || Buffer.byteLength(body[field]) > 1024) throw invalid(field, 'Can chuoi khong rong, toi da 1024 byte.');
}
module.exports = { ApiError, invalid, validateObject };
