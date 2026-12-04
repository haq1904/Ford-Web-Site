const express = require('express');
const { invalid } = require('../../shared/errors');
const { parseMultipart } = require('../files/multipart');

function createVehiclesRouter({service,authenticate,verifyCsrf}) {
  if (!service || [authenticate,verifyCsrf].some(x=>typeof x!=='function')) throw new TypeError('Vehicles router needs security middleware');
  const router=express.Router(); router.use(authenticate);
  const uploadImportXlsx = parseMultipart({ maxBytes: 5 * 1024 * 1024, fixedAccessScope: 'vehicle-import' });
  const optionalImportUpload = (req, res, next) => (
    req.is('multipart/form-data') ? uploadImportXlsx(req, res, next) : next()
  );
  // Static template route must precede GET /vehicles/:id so "import-template" is never captured as an :id.
  router.get('/vehicles/import-template',async(req,res)=>{
    const out=await service.importTemplate(req.auth.user);
    if (out?.headers && typeof out.headers === 'object') {
      for (const [k,v] of Object.entries(out.headers)) {
        if (typeof v === 'string' && !/[\r\n]/.test(v)) res.set(k,v);
      }
    }
    if (Buffer.isBuffer(out) || Buffer.isBuffer(out?.buffer)) {
      const buffer=Buffer.isBuffer(out)?out:out.buffer;
      const safeFilename=String((!Buffer.isBuffer(out)&&out?.filename)||'vehicles-import-template.xlsx').replace(/[\r\n"\\/]/g,'_');
      res.set('Content-Type',(!Buffer.isBuffer(out)&&out?.contentType)||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      if (!res.getHeader('Content-Disposition')) res.set('Content-Disposition',`attachment; filename="${safeFilename}"`);
      return res.send(buffer);
    }
    return res.json({data:out});
  });
  for(const [url,resource] of [['vehicles','vehicles'],['vehicle-batches','batches']]) {
    router.get(`/${url}`,async(req,res)=>res.json(await service.list(req.auth.user,resource,req.query)));
    router.get(`/${url}/:id`,async(req,res)=>{const r=await service.get(req.auth.user,resource,req.params.id);res.set('ETag',r.etag).json({data:r.data});});
    router.post(`/${url}`,verifyCsrf,async(req,res)=>{const r=await service.create(req.auth.user,resource,req.body,req.get('Idempotency-Key'));res.set('ETag',r.etag).location(`/api/v1/${url}/${r.data.id}`).status(201).json({data:r.data});});
    router.patch(`/${url}/:id`,verifyCsrf,async(req,res)=>{const r=await service.update(req.auth.user,resource,req.params.id,req.body,req.get('If-Match'));res.set('ETag',r.etag).json({data:r.data});});
  }
  router.get('/vehicles/:id/status-history',async(req,res)=>res.json(await service.history(req.auth.user,req.params.id,req.query)));
  router.post('/vehicles/:id/status-changes',verifyCsrf,async(req,res)=>{
    const body=req.body;
    if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(k=>!['availabilityStatus','sourceStatus','reason'].includes(k)) || !Object.hasOwn(body,'availabilityStatus')) throw invalid(null,'Du lieu khong hop le.');
    const {reason,...input}=body;
    if(reason!==undefined && reason!==null && (typeof reason!=='string'||!reason.trim()||reason.length>10000)) throw invalid('reason','Ly do khong hop le.');
    const r=await service.update(req.auth.user,'vehicles',req.params.id,input,req.get('If-Match'),reason||null);
    res.set('ETag',r.etag).json({data:r.data});
  });
  router.post('/vehicle-batches/:id/materialize',verifyCsrf,async(req,res)=>res.json({data:await service.materialize(req.auth.user,req.params.id)}));
  router.get('/vehicle-imports/:id',async(req,res)=>res.json({data:await service.getImport(req.auth.user,req.params.id)}));
  router.post('/vehicle-imports/preview',verifyCsrf,optionalImportUpload,async(req,res)=>{
    const input=req.upload?{upload:req.upload}:req.body;
    res.json({data:await service.previewImport(req.auth.user,input)});
  });
  router.post('/vehicle-imports/:id/commit',verifyCsrf,async(req,res)=>res.json({data:await service.commitImport(req.auth.user,req.params.id,req.get('Idempotency-Key'),req.body)}));
  router.get('/stock',async(req,res)=>res.json({data:await service.stock(req.auth.user,req.query)}));
  router.get('/sales-stock/vehicles',async(req,res)=>res.json(await service.salesVehicles(req.auth.user,req.query)));
  router.get('/stock/export',async(req,res)=>{
    const out=await service.exportStock(req.auth.user,req.query);
    const safeFilename=String(out.filename||'stock.xlsx').replace(/[\r\n"\\/]/g,'_');
    res.set('Content-Type',out.contentType||'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition',`attachment; filename="${safeFilename}"`);
    res.send(out.buffer);
  });
  return router;
}
module.exports={createVehiclesRouter};
