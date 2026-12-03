const express=require('express');const {parseMultipart}=require('../files/multipart');
function createDealerOrderRouter({service,authenticate,authorizeAdmin,verifyCsrf}){
 if(!service||![authenticate,authorizeAdmin,verifyCsrf].every(x=>typeof x==='function'))throw new TypeError('Dealer import security dependencies required');
 const router=express.Router();const upload=parseMultipart({maxBytes:5*1024*1024,fixedAccessScope:'dealer-import'});
 router.use('/dealer-vehicle-imports',authenticate,authorizeAdmin,(_req,res,next)=>{res.set('Cache-Control','no-store');next()});
 router.post('/dealer-vehicle-imports/preview',verifyCsrf,upload,async(req,res)=>{const result=await service.preview(req.auth.user,req.upload);res.set('ETag',`"${result.importId}:${result.revision}"`).status(201).json({data:result})});
 router.get('/dealer-vehicle-imports/:id',async(req,res)=>{const result=await service.get(req.auth.user,req.params.id);res.set('ETag',`"${result.importId}:${result.revision}"`).json({data:result})});
 router.put('/dealer-vehicle-imports/:id/rows',verifyCsrf,async(req,res)=>{const result=await service.edit(req.auth.user,req.params.id,req.get('If-Match'),req.body);res.set('ETag',`"${result.importId}:${result.revision}"`).json({data:result})});
 router.post('/dealer-vehicle-imports/:id/commit',verifyCsrf,async(req,res)=>res.json({data:await service.commit(req.auth.user,req.params.id,req.get('Idempotency-Key'),req.get('If-Match'))}));
 return router;
}
module.exports={createDealerOrderRouter};
