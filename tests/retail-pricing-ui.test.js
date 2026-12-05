'use strict';
const test=require('node:test');const assert=require('node:assert/strict');const {createHash}=require('node:crypto');const fs=require('node:fs');const {chromium}=require('@playwright/test');const {createApp}=require('../src/app');
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
const id='11111111-1111-4111-8111-111111111111',model='22222222-2222-4222-8222-222222222222',user='33333333-3333-4333-8333-333333333333',color='44444444-4444-4444-8444-444444444444',pair='55555555-5555-4555-8555-555555555555';
test('admin enters wholesale and approves calculated price; manager does not see editor', {skip:!fs.existsSync(chrome),timeout:45000},async()=>{
 const tokens={admin:'a'.repeat(43),manager:'b'.repeat(43),sale:'c'.repeat(43)},hashes=Object.fromEntries(Object.entries(tokens).map(([r,t])=>[createHash('sha256').update(t).digest('hex'),r]));
 const store={async getSession(hash){const role=hashes[hash];return role?{id:role,username:role,full_name:role,is_active:true,must_change_password:false,expires_at:new Date(Date.now()+3600000).toISOString()}:null},async getRolesAndPermissions(role){return {roles:[role],permissions:[]}}};
 const server=createApp({config:{secure:false,origins:[],csrfSecret:'test-only',ttl:3600,limit:100,windowSeconds:60},store}).listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));let browser;
 try{
  browser=await chromium.launch({executablePath:chrome,headless:true});const base=`http://127.0.0.1:${server.address().port}`;
  const ctx=await browser.newContext();await ctx.addCookies([{name:'pmf_session',value:tokens.admin,url:base}]);const page=await ctx.newPage();let ws=null,suggestion=null,approved=null,version=1;const calls=[];
  const variant=()=>({id,modelId:model,name:'Ranger XLS',isActive:true}); const pairData=()=>({id:pair,variantId:id,colorId:color,isActive:true,wsPrice:ws,suggestedRetailPrice:suggestion,approvedRetailPrice:approved});
  await page.route('**/api/v1/**',async route=>{const req=route.request(),url=new URL(req.url());let data=[];const headers={};
   if(url.pathname.endsWith('/auth/me'))data={user:{id:user,fullName:'Admin'},roles:['admin'],permissions:[],csrfToken:'test'};
   else if(url.pathname.endsWith('/vehicle-models'))data=[{id:model,name:'Ranger',isActive:true}];
   else if(url.pathname.endsWith('/vehicle-variants'))data=[variant()];
   else if(url.pathname.endsWith(`/variant-colors/${pair}`)){data=pairData();headers.etag=`"${pair}:${version}:wholesale"`;}
   else if(url.pathname.endsWith(`/variant-colors/${pair}/wholesale-price`)){calls.push({kind:'wholesale',body:req.postDataJSON(),match:req.headers()['if-match']});ws='660000000.00';suggestion='726000000.00';version++;data={id,wsPrice:ws,suggestedRetailPrice:suggestion};}
   else if(url.pathname.endsWith(`/variant-colors/${pair}/retail-price/approve`)){calls.push({kind:'approve',body:req.postDataJSON(),match:req.headers()['if-match']});approved='726000000.00';version++;data={id,approvedRetailPrice:approved};}
   else if(url.pathname.endsWith('/colors'))data=[{id:color,name:'Đen',isActive:true}];
   else if(url.pathname.endsWith('/variant-colors'))data=[pairData()];
   else if(url.pathname.endsWith('/stock'))data={items:[]};
   await route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify({data,meta:{page:1,total:Array.isArray(data)?data.length:0,totalPages:1}})});
  });
  await page.goto(`${base}/stock`);await page.locator('[data-line-id]').first().click();await page.locator('summary').filter({hasText:'Giá bán theo phiên bản và màu'}).click();await page.waitForSelector('[data-save-wholesale]');
  assert.equal(await page.locator('[data-approve-retail]').isDisabled(),true);await page.locator('[data-wholesale-price]').fill('660000000');await page.locator('[data-save-wholesale]').click();
  await page.waitForFunction(()=>document.querySelector('[data-approve-retail]')&&!document.querySelector('[data-approve-retail]').disabled);assert.match(await page.locator('#retail-pricing-body').innerText(),/726[.,]000[.,]000/);
  await Promise.all([
    page.waitForResponse(r => r.url().includes(`/variant-colors/${pair}/retail-price/approve`) && r.request().method() === 'POST'),
    page.locator('[data-approve-retail]').click(),
  ]);
  await page.waitForFunction(() => !document.querySelector('#retail-pricing-body')?.innerText.includes('Chưa duyệt'));
  assert.deepEqual(calls.map(x=>x.kind),['wholesale','approve']);assert.equal(calls[0].body.wsPrice,'660000000');assert.equal(calls[1].body.approvedPrice,'726000000.00');assert.equal(calls[1].match,`"${pair}:2:wholesale"`);await ctx.close();
  const mgr=await browser.newContext();await mgr.addCookies([{name:'pmf_session',value:tokens.manager,url:base}]);const managerPage=await mgr.newPage();await managerPage.goto(`${base}/stock`);assert.equal(await managerPage.locator('#retail-pricing-body').count(),0);await mgr.close();
  const sale=await browser.newContext();await sale.addCookies([{name:'pmf_session',value:tokens.sale,url:base}]);const salePage=await sale.newPage();
  await salePage.route('**/api/v1/**',async route=>{const url=new URL(route.request().url());let data=[];
   if(url.pathname.endsWith('/auth/me'))data={user:{id:user,fullName:'Sale'},roles:['sale'],permissions:[],csrfToken:'test'};
   else if(url.pathname.endsWith('/vehicle-models'))data=[{id:model,name:'Ranger',isActive:true}];
   else if(url.pathname.endsWith('/vehicle-variants'))data=[{id,modelId:model,name:'Ranger XLS',isActive:true,approvedRetailPrice:'726000000.00'}];
   else if(url.pathname.endsWith('/colors'))data=[{id:color,name:'Đen',isActive:true}];
   else if(url.pathname.endsWith('/variant-colors'))data=[{id:pair,variantId:id,colorId:color,isActive:true,approvedRetailPrice:'726000000.00'}];
   else if(url.pathname.endsWith('/stock'))data={items:[]};
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data,meta:{page:1,total:Array.isArray(data)?data.length:0,totalPages:1}})});
  });
  await salePage.goto(`${base}/orders/create?mode=waiting&variantId=${id}`);await salePage.locator('#cust-name').fill('Nguyen Van A');await salePage.locator('#cust-phone').fill('0901234567');await salePage.locator('#cust-idcard').fill('079099000123');await salePage.locator('#cust-address').fill('123 Nguyen Thi Thap');await salePage.locator('[data-step="2"]').click();await salePage.locator('#vehicle-color-select').waitFor({state:'visible'});await salePage.locator('#vehicle-color-select').selectOption(color);await salePage.waitForFunction(()=>document.getElementById('order-sale-price')?.value==='726000000');
  assert.match(await salePage.locator('#display-list-price').innerText(),/726[.,]000[.,]000/);assert.equal(await salePage.locator('#retail-pricing-body').count(),0);await sale.close();
 }finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
});
