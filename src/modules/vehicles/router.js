const express = require('express');
const { invalid } = require('../../shared/errors');

function createVehiclesRouter({service,authenticate,verifyCsrf}) {
  if (!service || [authenticate,verifyCsrf].some(x=>typeof x!=='function')) throw new TypeError('Vehicles router needs security middleware');
  const router=express.Router(); router.use(authenticate);
  for(const [url,resource] of [['vehicles','vehicles'],['vehicle-batches','batches']]) {
    router.get(`/${url}`,async(req,res)=>res.json(await service.list(req.auth.user,resource,req.query)));
    router.get(`/${url}/:id`,async(req,res)=>{const r=await service.get(req.auth.user,resource,req.params.id);res.set('ETag',r.etag).json({data:r.data});});
    router.post(`/${url}`,verifyCsrf,async(req,res)=>{const r=await service.create(req.auth.user,resource,req.body);res.set('ETag',r.etag).location(`/api/v1/${url}/${r.data.id}`).status(201).json({data:r.data});});
    router.patch(`/${url}/:id`,verifyCsrf,async(req,res)=>{const r=await service.update(req.auth.user,resource,req.params.id,req.body,req.get('If-Match'));res.set('ETag',r.etag).json({data:r.data});});
  }
  router.get('/vehicles/:id/status-history',async(req,res)=>res.json(await service.history(req.auth.user,req.params.id,req.query)));
  router.post('/vehicles/:id/status-changes',verifyCsrf,async(req,res)=>{
    const body=req.body;
    if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(k=>!['availabilityStatus','sourceStatus','reason'].includes(k)) || !Object.hasOwn(body,'availabilityStatus')) throw invalid(null,'Du lieu khong hop le.');
    const {reason,...input}=body;
    if(reason!==undefined && reason!==null && (typeof reason!=='string'||!reason.trim()||reason.length>10000)) throw invalid('reason','Ly do khong hop le.');
    const r=await service.update(req.auth.user,'vehicles',req.params.id,input,req.get('If-Match'),reason||null);
    res.set('ETag',r.etag).json({data:r.data});
  });
  router.post('/vehicle-batches/:id/materialize',verifyCsrf,async(req,res)=>res.json({data:await service.materialize(req.auth.user,req.params.id)}));
  router.get('/stock',async(req,res)=>res.json({data:await service.stock(req.auth.user,req.query)}));
  return router;
}
module.exports={createVehiclesRouter};
