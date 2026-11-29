const express=require('express');
/** Middleware must fail closed and the idempotency middleware must cover the action transaction. */
function createDealRouter({service,authenticate,verifyCsrf,idempotency}){
 if(!service||[authenticate,verifyCsrf,idempotency].some(x=>typeof x!=='function'))throw new Error('Deals require auth, CSRF and idempotency middleware');
 const r=express.Router();r.use(authenticate);
 r.get('/deals',async(req,res)=>res.json(await service.list(req.auth.user.id,req.query)));
 r.get('/deals/duplicate-check',async(req,res)=>res.json({data:await service.duplicate(req.auth.user.id,req.query)}));
 r.get('/deals/:id',async(req,res)=>{const x=await service.get(req.auth.user.id,req.params.id);res.set('ETag',x.etag).json({data:x.data});});
 r.get('/deals/:id/history',async(req,res)=>res.json(await service.history(req.auth.user.id,req.params.id,req.query)));
 r.post('/deals',verifyCsrf,idempotency,async(req,res)=>{const x=await service.create(req.auth.user.id,req.body);res.set('ETag',x.etag).location(`/api/v1/deals/${x.data.id}`).status(201).json({data:x.data});});
 r.patch('/deals/:id',verifyCsrf,async(req,res)=>{const x=await service.update(req.auth.user.id,req.params.id,req.body,req.get('If-Match'));res.set('ETag',x.etag).json({data:x.data});});
 r.post('/deals/:id/close',verifyCsrf,async(req,res)=>{const x=await service.close(req.auth.user.id,req.params.id,req.body,req.get('If-Match'));res.set('ETag',x.etag).json({data:x.data});});
 r.post('/deals/:id/transfer',verifyCsrf,idempotency,async(req,res)=>{const x=await service.transfer(req.auth.user.id,req.params.id,req.body,req.get('If-Match'));res.set('ETag',x.etag).json({data:x.data});});
 return r;
}
module.exports={createDealRouter};
