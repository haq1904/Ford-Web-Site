const express=require('express');const {ApiError}=require('../../shared/errors');
/** resolvePolicy checks action-specific permissions before returning an explicit record scope. */
function createAllocationRouter({service,authenticate,verifyCsrf,resolvePolicy}){
  if(!service||[authenticate,verifyCsrf,resolvePolicy].some(x=>typeof x!=='function'))throw new TypeError('Allocation security dependencies required');
  const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate);
  r.get('/allocation-requests',async(req,res)=>res.json(await service.list(await resolvePolicy(req,'list'),req.query)));
  r.get('/allocation-requests/:id',async(req,res)=>{const out=await service.get(await resolvePolicy(req,'get'),req.params.id);res.set('ETag',out.etag).json({data:out.data})});
  r.get('/orders/:id/allocations',async(req,res)=>res.json({data:await service.allocations(await resolvePolicy(req,'listAllocations'),req.params.id)}));
  r.post('/orders/:id/allocation-requests',verifyCsrf,async(req,res)=>{const out=await service.create(await resolvePolicy(req,'create'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.location(`/api/v1/allocation-requests/${out.data.id}`).set('ETag',out.etag).status(201).json({data:out.data})});
  for(const action of ['approve','reject','cancel'])r.post(`/allocation-requests/:id/${action}`,verifyCsrf,async(req,res)=>{const out=await service[action](await resolvePolicy(req,action),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data})});
  for(const action of ['release','replace'])r.post(`/allocations/:id/${action}`,verifyCsrf,async(req,_res)=>{await resolvePolicy(req,action);throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy trinh chua duoc phe duyet.')});
  return r;
}
module.exports={createAllocationRouter};
