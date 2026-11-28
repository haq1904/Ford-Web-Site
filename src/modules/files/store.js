function createFileStore(db) {
  if (!db || typeof db.query !== 'function') throw new TypeError('Database is required');
  return {
    async create(file) {
      const { rows } = await db.query(`INSERT INTO public.stored_files
        (bucket, object_key, original_name, mime_type, size_bytes, uploaded_by, access_scope)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [file.bucket, file.objectKey, file.originalName, file.mimeType, file.sizeBytes, file.uploadedBy, file.accessScope]);
      return rows[0];
    },
    async get(id) { return (await db.query('SELECT * FROM public.stored_files WHERE id=$1', [id])).rows[0] || null; },
  };
}
module.exports = { createFileStore };
