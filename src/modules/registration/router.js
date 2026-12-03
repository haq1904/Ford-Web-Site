const express=require('express');
function createRegistrationRouter({service,authenticate,verifyCsrf}){
 if(!service||[authenticate,verifyCsrf].some(x=>typeof x!=='function'))throw new TypeError('Registration security dependencies required');
 const router=express.Router();router.use(authenticate);
 const send=(res,result)=>{for(const [key,value] of Object.entries(result.headers||{}))res.set(key,value);res.status(result.status).json(result.body);};
 router.get('/registration-cases',async(req,res)=>res.json(await service.list(req.auth.user,req.query)));
 router.get('/registration-cases/assignees',async(req,res)=>res.json(await service.assignees(req.auth.user)));
 router.post('/orders/:orderId/registration-case',verifyCsrf,async(req,res)=>send(res,await service.create(req.auth.user,req.params.orderId,req.body,req.get('Idempotency-Key'))));
 router.get('/registration-cases/:id',async(req,res)=>{const result=await service.get(req.auth.user,req.params.id);res.set('ETag',result.etag).json({data:result.data});});
 router.patch('/registration-cases/:id',verifyCsrf,async(req,res)=>send(res,await service.change(req.auth.user,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'))));
 for(const action of ['assign','accept'])router.post(`/registration-cases/:id/${action}`,verifyCsrf,async(req,res)=>send(res,await service.change(req.auth.user,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'),action)));
 router.get('/registration-cases/:id/checklist',async(req,res)=>res.json(await service.items(req.auth.user,req.params.id,req.query)));
 router.post('/registration-cases/:id/checklist',verifyCsrf,async(req,res)=>send(res,await service.createItem(req.auth.user,req.params.id,req.body,req.get('Idempotency-Key'))));
 router.get('/registration-checklist-items/:id',async(req,res)=>{const result=await service.item(req.auth.user,req.params.id);res.set('ETag',result.etag).json({data:result.data});});
 router.patch('/registration-checklist-items/:id',verifyCsrf,async(req,res)=>send(res,await service.changeItem(req.auth.user,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'))));
 router.post('/registration-checklist-items/:id/submit-document',verifyCsrf,async(req,res)=>send(res,await service.changeItem(req.auth.user,req.params.id,req.body,req.get('If-Match'),req.get('Idempotency-Key'),'submit-document')));
 return router;
}
module.exports={createRegistrationRouter};
