const express=require('express');
function createApprovalRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new Error('Approval router requires service, authentication and CSRF');
 const r=express.Router();r.use(authenticate);
 r.get('/approval-requests',async(req,res)=>res.json(await service.list(req.auth.user.id,req.query)));
 r.get('/approval-requests/:id',async(req,res)=>{const x=await service.get(req.auth.user.id,req.params.id);res.set('ETag',x.etag).json({data:x.data});});
 r.post('/approval-requests',verifyCsrf,async(req,res)=>{const x=await service.create(req.auth.user.id,req.body,req.get('Idempotency-Key'));res.set('ETag',x.etag).location(`/api/v1/approval-requests/${x.data.id}`).status(201).json({data:x.data});});
 for(const action of ['approve','reject'])r.post(`/approval-requests/:id/${action}`,verifyCsrf,async(req,res)=>{const x=await service.decide(req.auth.user.id,req.params.id,action,req.body,req.get('Idempotency-Key'),req.get('If-Match'));res.set('ETag',x.etag).json({data:x.data});});
 return r;
}
module.exports={createApprovalRouter};
