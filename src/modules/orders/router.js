const express=require('express'); const {ApiError}=require('../../shared/errors');
/** resolvePolicy authorizes each action and returns scope and explicit price permissions. */
function createOrderRouter({service,authenticate,verifyCsrf,resolvePolicy}){
  if(!service||[authenticate,verifyCsrf,resolvePolicy].some(x=>typeof x!=='function'))throw new TypeError('Order security dependencies are required');
  const r=express.Router();r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next()},authenticate);
  r.get('/orders',async(req,res)=>res.json(await service.list(await resolvePolicy(req,'list'),req.query)));
  r.post('/orders',verifyCsrf,async(req,res)=>{const result=await service.create(await resolvePolicy(req,'create'),req.auth?.user?.id,req.get('Idempotency-Key'),req.body);res.location(`/api/v1/orders/${result.data.id}`).set('ETag',result.etag).status(201).json({data:result.data})});
  r.get('/orders/:id',async(req,res)=>{const result=await service.get(await resolvePolicy(req,'get'),req.params.id);res.set('ETag',result.etag).json({data:result.data})});
  r.get('/orders/:id/payment-summary',async(req,res)=>res.json({data:await service.paymentSummary(await resolvePolicy(req,'paymentSummary'),req.params.id)}));
  r.get('/orders/:id/summary',async(req,res)=>res.json({data:await service.summary(await resolvePolicy(req,'summary'),req.params.id)}));
  r.patch('/orders/:id',verifyCsrf,async(req,res)=>{const result=await service.update(await resolvePolicy(req,'update'),req.auth?.user?.id,req.params.id,req.get('If-Match'),req.body);res.set('ETag',result.etag).json({data:result.data})});
  r.get('/orders/:id/items',async(req,res)=>res.json({data:await service.listItems(await resolvePolicy(req,'listItems'),req.params.id)}));
  r.post('/orders/:id/items',verifyCsrf,async(req,res)=>{const result=await service.addItem(await resolvePolicy(req,'addItem'),req.auth?.user?.id,req.get('Idempotency-Key'),req.params.id,req.get('If-Match'),req.body);res.location(`/api/v1/order-items/${result.data.id}`).set('ETag',result.etag).status(201).json({data:result.data})});
  r.get('/order-items/:id',async(req,res)=>{const result=await service.getItem(await resolvePolicy(req,'getItem'),req.params.id);res.set('ETag',result.etag).json({data:result.data})});
  r.patch('/order-items/:id',verifyCsrf,async(req,res)=>{const result=await service.updateItem(await resolvePolicy(req,'updateItem'),req.auth?.user?.id,req.params.id,req.get('If-Match'),req.body);res.set('ETag',result.etag).json({data:result.data})});
  for(const action of ['cancel','transfer'])r.post(`/orders/:id/${action}`,verifyCsrf,async(req,_res)=>{await resolvePolicy(req,action);throw new ApiError(422,'BUSINESS_RULE_UNCONFIGURED','Quy trinh chua duoc phe duyet.')});
  return r;
}
module.exports={createOrderRouter};
