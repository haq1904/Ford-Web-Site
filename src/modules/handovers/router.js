const express=require('express');
/** resolvePolicy must authorize the action and return an explicit record scope. */
function createHandoverRouter({service,authenticate,verifyCsrf,resolvePolicy}){
  if(!service||[authenticate,verifyCsrf,resolvePolicy].some(x=>typeof x!=='function'))throw new TypeError('Handover security dependencies required');
  const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate);
  r.get('/orders/:id/handover',async(req,res)=>{const out=await service.byOrder(await resolvePolicy(req,'get'),req.params.id);if(out.etag)res.set('ETag',out.etag);res.json({data:out.data})});
  r.post('/orders/:id/handover',verifyCsrf,async(req,res)=>{const out=await service.create(await resolvePolicy(req,'create'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.location(`/api/v1/handovers/${out.data.id}`).set('ETag',out.etag).status(201).json({data:out.data})});
  r.get('/handovers/:id',async(req,res)=>{const out=await service.get(await resolvePolicy(req,'get'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.patch('/handovers/:id',verifyCsrf,async(req,res)=>{const out=await service.update(await resolvePolicy(req,'update'),req.auth?.user?.id,req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/handovers/:id/checklist',async(req,res)=>res.json({data:await service.checklist(await resolvePolicy(req,'checklist'),req.params.id)}));
  r.get('/handover-checklist-items/:id',async(req,res)=>{const out=await service.getItem(await resolvePolicy(req,'getItem'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.patch('/handover-checklist-items/:id',verifyCsrf,async(req,res)=>{const out=await service.updateItem(await resolvePolicy(req,'updateItem'),req.auth?.user?.id,req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/handovers/:id/readiness',async(req,res)=>res.json({data:await service.readiness(await resolvePolicy(req,'readiness'),req.auth?.user?.id,req.params.id)}));
  r.post('/handovers/:id/inspection',verifyCsrf,async(req,res)=>{const out=await service.confirmInspection(await resolvePolicy(req,'inspection'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  r.post('/handovers/:id/complete',verifyCsrf,async(req,res)=>{const out=await service.complete(await resolvePolicy(req,'complete'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  return r;
}
module.exports={createHandoverRouter};
