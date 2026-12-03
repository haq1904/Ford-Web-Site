const test = require('node:test');
const assert = require('node:assert/strict');
const { createRetailPricingService,createRetailPricingRouter } = require('../src/modules/vehicle-catalog/retail-pricing');
const { createOrderService } = require('../src/modules/orders/service');
const id='11111111-1111-4111-8111-111111111111',variant='22222222-2222-4222-8222-222222222222',order='33333333-3333-4333-8333-333333333333',key='44444444-4444-4444-8444-444444444444';

test('admin approval requires current ETag and records source, approver and history', async () => {
  let row={id:variant,variant_id:order,version:'2',is_active:true,ws_price:'660000000.00',retail_markup_percent:'10.0000',suggested_retail_price:'726000000.00',approved_retail_price:null};
  const history=[],audit=[];
  const client={async query(sql,args){
    if(sql.startsWith('SELECT *')) return {rows:[{...row}]};
    if(sql.startsWith('UPDATE')) {row={...row,approved_retail_price:args[1],retail_price_approved_at:'2026-12-03T00:00:00Z',version:'3'};return {rows:[row]};}
    if(sql.startsWith('INSERT')) {history.push(args);return {rows:[]};}
    throw Error('unexpected SQL');
  }};
  const service=createRetailPricingService({db:{transaction:fn=>fn(client)},recordAudit:async(_c,e)=>audit.push(e)});
  await assert.rejects(service.approve({id},variant,{approvedPrice:'726000000'},'"'+variant+':1:wholesale"'),{code:'VERSION_CONFLICT'});
  await assert.rejects(service.approve({id},variant,{approvedPrice:'0'},'"'+variant+':2:wholesale"'),{status:422});
  const result=await service.approve({id},variant,{approvedPrice:'726000000'},'"'+variant+':2:wholesale"');
  assert.equal(result.data.approvedRetailPrice,'726000000.00');assert.equal(history.length,1);assert.equal(history[0][4],'660000000.00');assert.equal(history[0][5],'10.0000');assert.equal(history[0][6],id);assert.equal(audit[0].afterData.approvedRetailPrice,'726000000.00');
});

test('order requires approved price and permits exactly one distinct price adjustment', async () => {
  let row;let approved=null;let changeCount=0;
  const store={
    async retailPrice(){return approved;},
    async insert(_c,data){row={id:order,version:'1',sale_id:id,customer_id:id,variant_id:variant,color_id:id,sale_price:data.salePrice,status:'new',approved_retail_price_snapshot:data.retailPrice.approved_retail_price,sale_price_adjusted_at:data.adjusted?'now':null};return {...row}},
    async get(){return {...row}},
    async update(_c,_s,_id,_v,data,pricing){row={...row,sale_price:data.salePrice??row.sale_price,version:String(Number(row.version)+1),sale_price_adjusted_at:pricing.adjustedBy?'now':row.sale_price_adjusted_at};if(pricing.adjustedBy)changeCount++;return {...row}},
    async insertItem(){}
  };
  const s=createOrderService({store,db:{transaction:fn=>fn({})},assertDependencies:async()=>{},assertOrderChange:async()=>{},executeIdempotent:async({run})=>run({})});
  const policy={scope:{kind:'sale',userId:id},canViewPrice:true,canEditPrice:true};
  const body={customerId:id,purchaseType:'cash',variantId:variant,colorId:id,salePrice:'726000000.00'};
  await assert.rejects(s.create(policy,id,key,body),{code:'RETAIL_PRICE_NOT_APPROVED'});
  approved={approved_retail_price:'726000000.00',retail_price_approved_by:id,retail_price_approved_at:'now'};
  const created=await s.create(policy,id,key,body);assert.equal(created.data.salePriceAdjustedAt,null);
  const unchanged=await s.update(policy,id,order,created.etag,{salePrice:'726000000'});assert.equal(changeCount,0);
  const changed=await s.update(policy,id,order,unchanged.etag,{salePrice:'700000000'});assert.equal(changeCount,1);
  await assert.rejects(s.update(policy,id,order,changed.etag,{salePrice:'699000000'}),{code:'SALE_PRICE_ADJUSTMENT_LIMIT'});
  const discounted=await s.create(policy,id,key,{...body,salePrice:'700000000'});assert.equal(discounted.data.salePriceAdjustedAt,'now');
  await assert.rejects(s.update(policy,id,order,discounted.etag,{salePrice:'690000000'}),{code:'SALE_PRICE_ADJUSTMENT_LIMIT'});
});

test('pricing endpoints enforce admin authorization and CSRF before calling the service', async () => {
  const express=require('express');const http=require('node:http');const {Duplex}=require('node:stream');let writes=0;
  const run=(app,method,url)=>new Promise((resolve,reject)=>{const chunks=[];const socket=new Duplex({read(){},write(chunk,_e,cb){chunks.push(Buffer.from(chunk));cb()}});const req=new http.IncomingMessage(socket);req.method=method;req.url=url;req.headers={};const res=new http.ServerResponse(req);res.assignSocket(socket);res.on('error',reject);res.on('finish',()=>{const match=/^HTTP\/1\.1 (\d+)/.exec(Buffer.concat(chunks).toString());socket.destroy();resolve(Number(match[1]))});app(req,res);req.push(null)});
  const service={async approve(){writes++;return {data:{},etag:'x'}},async setWholesale(){writes++;return {data:{},etag:'x'}}};
  const allow=(_q,_s,next)=>next();const forbid=(_q,_s,next)=>next(Object.assign(new Error('forbidden'),{status:403}));
  for(const [admin,csrf] of [[forbid,allow],[allow,forbid]]){
    const app=express();app.use(createRetailPricingRouter({service,authenticate:allow,authorizeAdmin:admin,verifyCsrf:csrf}));app.use((e,_q,res,_n)=>res.status(e.status||500).end());
    assert.equal(await run(app,'POST',`/variant-colors/${variant}/retail-price/approve`),403);
    assert.equal(await run(app,'PUT',`/variant-colors/${variant}/wholesale-price`),403);
  }
  assert.equal(writes,0);
});
