function scopeClause(scope,values,alias='o'){
  if(scope.kind==='all')return 'TRUE';
  if(scope.kind!=='sale'||typeof scope.userId!=='string')throw new Error('Invalid document scope');
  values.push(scope.userId);return `${alias}.sale_id = $${values.length}::uuid`;
}
function createDocumentStore(db){return {
  async order(client,scope,id,lock=false){const v=[id],s=scopeClause(scope,v);return (await client.query(`SELECT o.* FROM public.sales_orders o WHERE o.id=$1 AND ${s}${lock?' FOR UPDATE':''}`,v)).rows[0]},
  async document(client,scope,id,lock=false){const v=[id],s=scopeClause(scope,v);return (await client.query(`SELECT d.* FROM public.documents d JOIN public.sales_orders o ON o.id=d.order_id WHERE d.id=$1 AND ${s}${lock?' FOR UPDATE OF d':''}`,v)).rows[0]},
  async documentVersion(client,scope,id,lock=false){const v=[id],s=scopeClause(scope,v);return (await client.query(`SELECT dv.* FROM public.document_versions dv JOIN public.documents d ON d.id=dv.document_id JOIN public.sales_orders o ON o.id=d.order_id WHERE dv.id=$1 AND ${s}${lock?' FOR UPDATE OF dv':''}`,v)).rows[0]},
  async documentVersionForDocument(client,documentId,id,lock=false){return (await client.query(`SELECT * FROM public.document_versions WHERE id=$1 AND document_id=$2${lock?' FOR UPDATE':''}`,[id,documentId])).rows[0]},
  async listDocuments(scope,orderId){const v=[orderId],s=scopeClause(scope,v);return (await db.query(`SELECT d.* FROM public.documents d JOIN public.sales_orders o ON o.id=d.order_id WHERE d.order_id=$1 AND ${s} ORDER BY d.created_at,d.id`,v)).rows},
  async listVersions(scope,documentId){const v=[documentId],s=scopeClause(scope,v);return (await db.query(`SELECT dv.* FROM public.document_versions dv JOIN public.documents d ON d.id=dv.document_id JOIN public.sales_orders o ON o.id=d.order_id WHERE dv.document_id=$1 AND ${s} ORDER BY dv.version_number,dv.id`,v)).rows},
  async insertDocument(client,orderId,actor,input){return (await client.query("INSERT INTO public.documents (order_id,document_type,document_number,status,created_by) VALUES ($1,$2,$3,'draft',$4) RETURNING *",[orderId,input.documentType,input.documentNumber??null,actor])).rows[0]},
  async nextVersion(client,documentId){return (await client.query('SELECT COALESCE(MAX(version_number),0)+1 AS next FROM public.document_versions WHERE document_id=$1',[documentId])).rows[0].next},
  // Versions are append-only from this module.  A signed file is never updated
  // or replaced; corrections require a separately approved new version/addendum.
  async insertVersion(client,documentId,actor,input,snapshot,versionNumber){return (await client.query('INSERT INTO public.document_versions (document_id,version_number,template_code,data_snapshot,file_id,is_signed,created_by) VALUES ($1,$2,$3,$4,$5,false,$6) RETURNING *',[documentId,versionNumber,input.templateCode??null,snapshot,input.fileId??null,actor])).rows[0]},
  async insertSignedVersion(client,documentId,actor,input,snapshot,versionNumber){return (await client.query('INSERT INTO public.document_versions (document_id,version_number,template_code,data_snapshot,file_id,is_signed,signed_at,created_by) VALUES ($1,$2,$3,$4,$5,true,$6,$7) RETURNING *',[documentId,versionNumber,input.templateCode??null,snapshot,input.fileId,input.signedAt,actor])).rows[0]},
}}
module.exports={createDocumentStore};
