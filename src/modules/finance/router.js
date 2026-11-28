const express=require('express');
function createFinanceRouter({service,authenticate,verifyCsrf}){
 if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function')throw new Error('Finance requires service, authentication and CSRF');
 const r=express.Router();r.use(authenticate);
 r.get('/orders/:id/bank-loan',async(req,res)=>{const x=await service.getLoan(req.auth.user.id,req.params.id);if(x.etag)res.set('ETag',x.etag);res.json({data:x.data});});
 r.put('/orders/:id/bank-loan',verifyCsrf,async(req,res)=>{const x=await service.putLoan(req.auth.user.id,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'));res.set('ETag',x.etag).json({data:x.data});});
 r.get('/invoice-requests',async(req,res)=>res.json(await service.listRequests(req.auth.user.id,req.query)));
 r.get('/invoice-requests/:id',async(req,res)=>{const x=await service.getRequest(req.auth.user.id,req.params.id);res.set('ETag',x.etag).json({data:x.data});});
 r.post('/orders/:id/invoice-requests',verifyCsrf,async(req,res)=>{const x=await service.createRequest(req.auth.user.id,req.params.id,req.body,req.get('Idempotency-Key'));res.set('ETag',x.etag).location(`/api/v1/invoice-requests/${x.data.id}`).status(201).json({data:x.data});});
 for(const action of ['request-more','reject','complete'])r.post(`/invoice-requests/:id/${action}`,verifyCsrf,async(req,res)=>{const x=await service.decide(req.auth.user.id,req.params.id,action,req.body,req.get('Idempotency-Key'),req.get('If-Match'));res.set('ETag',x.etag).json({data:x.data});});
 r.get('/orders/:id/invoices',async(req,res)=>res.json(await service.listInvoices(req.auth.user.id,req.params.id,req.query)));
 return r;
}
module.exports={createFinanceRouter};
