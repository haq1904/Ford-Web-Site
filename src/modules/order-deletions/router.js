'use strict';
const express=require('express');
function createOrderDeletionRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new TypeError('Deletion router security dependencies required');
 const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();},authenticate);
 r.get('/order-deletion-requests',async(req,res)=>res.json(await service.listQueue(req.auth.user.id,req.query)));
 r.get('/orders/:id/deletion-requests',async(req,res)=>res.json(await service.list(req.auth.user.id,req.params.id)));
 r.post('/orders/:id/deletion-requests',verifyCsrf,async(req,res)=>{const out=await service.create(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.status(201).location(`/api/v1/order-deletion-requests/${out.data.id}`).set('ETag',out.etag).json({data:out.data});});
 r.get('/order-deletion-requests/:id',async(req,res)=>{const out=await service.get(req.auth.user.id,req.params.id);res.set('ETag',out.etag).json({data:out.data});});
 for(const decision of ['approve','reject'])r.post(`/order-deletion-requests/:id/${decision}`,verifyCsrf,async(req,res)=>{const out=await service.decide(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),decision,req.body);res.set('ETag',out.etag).json({data:out.data});});
 return r;
}
module.exports={createOrderDeletionRouter};
