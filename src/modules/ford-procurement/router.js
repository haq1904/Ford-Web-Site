'use strict';
const express=require('express');
function createFordProcurementRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new TypeError('Procurement router security dependencies required');
 const router=express.Router();router.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();},authenticate);
 router.post('/ford-order-requests/:id/submit',verifyCsrf,async(req,res)=>{const out=await service.submit(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data});});
 for(const action of ['approve','reject'])router.post(`/ford-order-requests/:id/${action}`,verifyCsrf,async(req,res)=>{const out=await service.decide(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),action,req.body);res.set('ETag',out.etag).json({data:out.data});});
 return router;
}
module.exports={createFordProcurementRouter};
