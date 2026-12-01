const express=require('express');
const {invalid}=require('../../shared/errors');
function object(body,fields,required=[]){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!fields.includes(k))||required.some(k=>!Object.hasOwn(body,k)))throw invalid(null,'Du lieu khong hop le.')}
function createProposalRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new TypeError('Proposal router security dependencies required');
 const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate);
 r.get('/vehicle-proposal-queue',async(req,res)=>{const q=req.query;if(Object.keys(q).some(k=>!['variantId','colorId','page','pageSize'].includes(k))||!/^\d+$/.test(q.page??'1')||!/^\d+$/.test(q.pageSize??'20'))throw invalid(null,'Bo loc khong hop le.');res.json({data:await service.queue(req.auth.user.id,q.variantId,q.colorId,Number(q.page??1),Number(q.pageSize??20))})});
 r.get('/vehicle-proposals',async(req,res)=>res.json(await service.list(req.auth.user.id,req.query)));
 r.get('/vehicle-proposals/:id',async(req,res)=>{const out=await service.get(req.auth.user.id,req.params.id);res.set('ETag',out.etag).json({data:out.data})});
 r.post('/vehicles/:id/proposals',verifyCsrf,async(req,res)=>{object(req.body,[]);const out=await service.create(req.auth.user.id,req.get('Idempotency-Key'),req.params.id);res.status(201).location(`/api/v1/vehicle-proposals/${out.data.id}`).set('ETag',out.etag).json({data:out.data})});
 r.post('/vehicle-proposals/:id/reject',verifyCsrf,async(req,res)=>{object(req.body,['reason'],['reason']);const out=await service.reject(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body.reason);res.set('ETag',out.etag).json({data:out.data})});
 r.post('/vehicle-proposals/:id/approve',verifyCsrf,async(req,res)=>{object(req.body,[]);const out=await service.approve(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'));res.set('ETag',out.etag).json({data:out.data})});
 r.post('/vehicle-proposals/:id/exceptions',verifyCsrf,async(req,res)=>{object(req.body,['targetOrderId','reason'],['targetOrderId','reason']);const out=await service.requestException(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body.targetOrderId,req.body.reason);res.status(201).set('ETag',out.etag).json({data:out.data})});
 for(const action of ['approved','rejected'])r.post(`/vehicle-proposals/:id/exceptions/:exceptionId/${action}`,verifyCsrf,async(req,res)=>{object(req.body,['reason']);const out=await service.decideException(req.auth.user.id,req.get('Idempotency-Key'),req.params.id,req.params.exceptionId,req.get('If-Match'),action,req.body.reason);res.set('ETag',out.etag).json({data:out.data})});
 return r;
}
module.exports={createProposalRouter};
