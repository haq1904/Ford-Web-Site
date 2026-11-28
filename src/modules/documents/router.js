const express=require('express');const {ApiError}=require('../../shared/errors');
/** resolvePolicy must authorize the specific action before returning a restricted record scope. */
function createDocumentRouter({service,authenticate,verifyCsrf,resolvePolicy}){
  if(!service||[authenticate,verifyCsrf,resolvePolicy].some(x=>typeof x!=='function'))throw new TypeError('Document security dependencies required');
  const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate);
  r.get('/orders/:id/documents',async(req,res)=>res.json({data:await service.listDocuments(await resolvePolicy(req,'listDocuments'),req.params.id)}));
  r.post('/orders/:id/documents',verifyCsrf,async(req,res)=>{const out=await service.createDocument(await resolvePolicy(req,'createDocument'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.location(`/api/v1/documents/${out.data.id}`).set('ETag',out.etag).status(201).json({data:out.data})});
  r.get('/documents/:id',async(req,res)=>{const out=await service.getDocument(await resolvePolicy(req,'getDocument'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/documents/:id/versions',async(req,res)=>res.json({data:await service.listVersions(await resolvePolicy(req,'listVersions'),req.params.id)}));
  r.post('/documents/:id/versions',verifyCsrf,async(req,res)=>{const out=await service.createVersion(await resolvePolicy(req,'createVersion'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.location(`/api/v1/document-versions/${out.data.id}`).set('ETag',out.etag).status(201).json({data:out.data})});
  r.get('/document-versions/:id',async(req,res)=>{const out=await service.getVersion(await resolvePolicy(req,'getVersion'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/document-versions/:id/draft',async(req,res)=>{const out=await service.getDraft(await resolvePolicy(req,'getDraft'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.patch('/document-versions/:id/draft',verifyCsrf,async(req,res)=>{const out=await service.updateDraft(await resolvePolicy(req,'updateDraft'),req.auth?.user?.id,req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/document-versions/:id/preview',async(req,_res)=>{await service.getVersion(await resolvePolicy(req,'preview'),req.params.id);throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Mau chung tu chua duoc phe duyet.')});
  r.post('/documents/:id/signed-versions',verifyCsrf,async(req,_res)=>{await service.getDocument(await resolvePolicy(req,'sign'),req.params.id);throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Dieu kien ky chua duoc phe duyet.')});
  return r;
}
module.exports={createDocumentRouter};
