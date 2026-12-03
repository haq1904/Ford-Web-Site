const express = require('express');
/** resolvePolicy(req, action) must authorize the action and return an explicit scope and field policy. */
function createCustomerRouter({service,authenticate,verifyCsrf,idempotency,resolvePolicy}) {
  if (!service || [authenticate,verifyCsrf,idempotency,resolvePolicy].some(x=>typeof x!=='function')) throw new TypeError('Customer security, idempotency and policy dependencies are required');
  const router=express.Router();
  router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();},authenticate);
  router.get('/customers/duplicate-check',async(req,res)=>res.json({data:await service.duplicate(await resolvePolicy(req,'duplicate'),req.query)}));
  router.get('/customers',async(req,res)=>res.json(await service.list(await resolvePolicy(req,'list'),req.query)));
  const authorizeCreate = async (req, _res, next) => {
    try {
      req._customerCreatePolicy = await resolvePolicy(req, 'create');
      return next();
    } catch (err) {
      return next(err);
    }
  };
  router.post('/customers',verifyCsrf,authorizeCreate,idempotency,async(req,res)=>{const policy=req._customerCreatePolicy||await resolvePolicy(req,'create');const result=await service.create(policy,req.auth?.user?.id,req.body);res.location(`/api/v1/customers/${result.data.id}`).set('ETag',result.etag).status(201).json({data:result.data});});
  router.get('/customers/:id',async(req,res)=>{const result=await service.get(await resolvePolicy(req,'get'),req.params.id);res.set('ETag',result.etag).json({data:result.data});});
  router.patch('/customers/:id',verifyCsrf,async(req,res)=>{const result=await service.update(await resolvePolicy(req,'update'),req.params.id,req.body,req.get('If-Match'));res.set('ETag',result.etag).json({data:result.data});});
  return router;
}
module.exports={createCustomerRouter};
