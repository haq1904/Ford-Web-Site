const express = require('express');
function createRefundRouter({service,authenticate,verifyCsrf}) {
  if (!service || typeof authenticate!=='function' || typeof verifyCsrf!=='function') throw new TypeError('Refund security middleware required');
  const router=express.Router(); router.use(authenticate);
  router.get('/refunds',async(req,res)=>res.json(await service.listQueue(req.auth.user.id,req.query)));
  router.get('/orders/:id/refunds',async(req,res)=>res.json(await service.list(req.auth.user.id,req.params.id,req.query)));
  router.post('/orders/:id/refunds',verifyCsrf,async(req,res)=>{const result=await service.create(req.auth.user.id,req.params.id,req.body,req.get('Idempotency-Key')); res.location(`/api/v1/refunds/${result.data.id}`).set('ETag',result.etag).status(201).json({data:result.data});});
  router.get('/refunds/:id',async(req,res)=>{const result=await service.get(req.auth.user.id,req.params.id);res.set('ETag',result.etag).json({data:result.data});});
  for (const decision of ['approve','reject']) router.post(`/refunds/:id/${decision}`,verifyCsrf,async(req,res)=>{const result=await service.decide(req.auth.user.id,req.params.id,decision,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',result.etag).json({data:result.data});});
  router.post('/refunds/:id/complete',verifyCsrf,async(req,res)=>{const result=await service.complete(req.auth.user.id,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',result.etag).json({data:result.data});});
  return router;
}
module.exports={createRefundRouter};
