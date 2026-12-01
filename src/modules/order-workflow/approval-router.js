'use strict';
const express=require('express');
const {invalid}=require('../../shared/errors');
function createOrderApprovalRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new TypeError('Approval router requires security dependencies');
 const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();},authenticate);
 r.get('/order-approval-queue',async(req,res)=>res.json(await service.listQueue(req.auth.user.id,req.query)));
 r.get('/orders/:id/approval-steps',async(req,res)=>res.json(await service.getSteps(req.auth.user.id,req.params.id)));
 r.post('/orders/:id/submit',verifyCsrf,async(req,res)=>{const out=await service.submit(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.set('ETag',out.etag).json({data:out.data});});
 r.post('/orders/:id/approval-steps/:step/:decision',verifyCsrf,async(req,res)=>{
  if(!/^[123]$/.test(req.params.step)||!['approve','reject'].includes(req.params.decision))throw invalid('step','Buoc duyet khong hop le.');
  const out=await service.decide(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,Number(req.params.step),req.params.decision,req.get('If-Match'),req.body);
  res.set('ETag',out.etag).json({data:out.data});
 });
 return r;
}
module.exports={createOrderApprovalRouter};
