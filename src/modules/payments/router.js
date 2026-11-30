const express=require('express');
function createPaymentRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new Error('Payment router requires service, authentication and CSRF');
 const r=express.Router();r.use(authenticate);
 r.get('/payment-requests',async(req,res)=>res.json(await service.list(req.auth.user.id,req.query)));
 r.get('/payment-requests/:id',async(req,res)=>{const result=await service.get(req.auth.user.id,req.params.id);res.set('ETag',result.etag).json({data:result.data});});
 r.get('/payment-requests/:id/confirmations',async(req,res)=>res.json(await service.confirmations(req.auth.user.id,req.params.id,req.query)));
 r.post('/orders/:id/payment-requests',verifyCsrf,async(req,res)=>{const result=await service.create(req.auth.user.id,req.params.id,req.body,req.get('Idempotency-Key'));res.set('ETag',result.etag).location(`/api/v1/payment-requests/${result.data.id}`).status(201).json({data:result.data});});
 for(const decision of ['confirm','reject'])r.post(`/payment-requests/:id/${decision}`,verifyCsrf,async(req,res)=>{const result=await service.decide(req.auth.user.id,req.params.id,decision,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',result.etag).json({data:result.data});});
 r.get('/payment-adjustments',async(req,res)=>res.json(await service.listAdjustments(req.auth.user.id,req.query)));
 r.post('/payment-requests/:id/adjustments',verifyCsrf,async(req,res)=>{const result=await service.createAdjustment(req.auth.user.id,req.params.id,req.body,req.get('Idempotency-Key'));res.set('ETag',result.etag).location(`/api/v1/payment-adjustments/${result.data.id}`).status(201).json({data:result.data});});
 for(const decision of ['approve','reject'])r.post(`/payment-adjustments/:id/${decision}`,verifyCsrf,async(req,res)=>{const result=await service.decideAdjustment(req.auth.user.id,req.params.id,decision,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',result.etag).json({data:result.data});});
 r.post('/payment-adjustments/:id/settle',verifyCsrf,async(req,res)=>{const result=await service.settleAdjustment(req.auth.user.id,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',result.etag).json({data:result.data});});
 return r;
}
module.exports={createPaymentRouter};
