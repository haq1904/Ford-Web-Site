const { ApiError } = require('../../shared/errors');

/** Supabase Storage REST adapter; key is server-only, bucket must already be private. */
function createSupabaseStorage({ url, key, timeoutMs = 10000, fetchImpl = fetch }) {
  let base;
  try { base = new URL(url); } catch { throw new TypeError('Invalid Storage URL'); }
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/' || base.search || base.hash || !key || typeof key !== 'string') throw new TypeError('Invalid Storage credentials');
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw new TypeError('Invalid timeout');
  const headers = { apikey: key, Authorization: `Bearer ${key}` };
  const endpoint = (bucket, objectKey) => `${base.origin}/storage/v1/object/${encodeURIComponent(bucket)}/${encodeURIComponent(objectKey)}`;
  async function request(path, options) {
    try {
      const res = await fetchImpl(path, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error('Storage error');
      return res;
    } catch { throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Luu tru tep tam thoi khong kha dung.'); }
  }
  return {
    async upload(bucket, objectKey, data, mimeType) {
      await request(endpoint(bucket, objectKey), { method: 'POST', headers: { ...headers, 'content-type': mimeType, 'x-upsert': 'false' }, body: data });
    },
    async remove(bucket, objectKey) {
      await request(`${base.origin}/storage/v1/object/${encodeURIComponent(bucket)}`, { method: 'DELETE', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: [objectKey] }) });
    },
    async download(bucket, objectKey, maxBytes) {
      const res = await request(`${base.origin}/storage/v1/object/authenticated/${encodeURIComponent(bucket)}/${encodeURIComponent(objectKey)}`, { method: 'GET', headers });
      try {
        const len = Number(res.headers.get('content-length'));
        if (Number.isFinite(len) && len > maxBytes) throw new Error('File too large');
        const chunks = []; let size = 0;
        for await (const chunk of res.body) {
          size += chunk.length;
          if (size > maxBytes) throw new Error('File too large');
          chunks.push(Buffer.from(chunk));
        }
        return Buffer.concat(chunks, size);
      } catch { throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Tep khong kha dung.'); }
    },
  };
}
module.exports = { createSupabaseStorage };
