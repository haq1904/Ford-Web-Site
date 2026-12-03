'use strict';
const express=require('express');
const {invalid}=require('../../shared/errors');
function createHoldRouter({service,authenticate,verifyCsrf}) {
  if(!service||typeof authenticate!=='function'||typeof verifyCsrf!=='function') throw new TypeError('Hold router requires security dependencies');
  const r=express.Router();
  r.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();},authenticate);
  r.post('/vehicles/:id/holds',verifyCsrf,async(req,res)=>{
    if(!req.body || typeof req.body!=='object' || Array.isArray(req.body) || Object.keys(req.body).length) throw invalid(null,'Can doi tuong rong.');
    const result=await service.start(req.auth.user.id,req.get('Idempotency-Key'),req.params.id);
    res.status(201).location(`/api/v1/vehicle-holds/${result.data.id}`).json(result);
  });
  r.get('/vehicle-holds/active',async(req,res)=>res.json(await service.active(req.auth.user.id)));
  r.post('/vehicle-holds/:id/cancel',verifyCsrf,async(req,res)=>{
    if(!req.body || typeof req.body!=='object' || Array.isArray(req.body) || Object.keys(req.body).length) throw invalid(null,'Can doi tuong rong.');
    res.json(await service.cancel(req.auth.user.id,req.get('Idempotency-Key'),req.params.id));
  });
  r.get('/vehicle-holds/:id',async(req,res)=>res.json(await service.get(req.auth.user.id,req.params.id)));
  return r;
}
module.exports={createHoldRouter};
