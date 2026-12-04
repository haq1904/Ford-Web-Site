'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const {chromium}=require('@playwright/test');
const {createApp}=require('../src/app');
const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';

test('dealer import and export appear only on admin sales stock, showroom examples stay separate', {skip:!fs.existsSync(chrome),timeout:45000}, async()=>{
  const tokens={admin:'a'.repeat(43),sale:'b'.repeat(43)};
  const hashes=Object.fromEntries(Object.entries(tokens).map(([role,token])=>[createHash('sha256').update(token).digest('hex'),role]));
  const store={async getSession(hash){const role=hashes[hash];return role?{id:role,username:role,full_name:role,is_active:true,must_change_password:false,expires_at:new Date(Date.now()+3600000).toISOString()}:null},async getRolesAndPermissions(role){return {roles:[role],permissions:[]}}};
  const server=createApp({config:{secure:false,origins:[],csrfSecret:'test-only',ttl:3600,limit:100,windowSeconds:60},store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));let browser;
  try {
    browser=await chromium.launch({executablePath:chrome,headless:true});const base=`http://127.0.0.1:${server.address().port}`;
    for(const role of ['admin','sale']) {
      const context=await browser.newContext();await context.addCookies([{name:'pmf_session',value:tokens[role],url:base}]);const page=await context.newPage();const requests=[];
      await page.route('**/api/v1/**',async route=>{
        const req=route.request(),url=new URL(req.url());requests.push([req.method(),url.pathname]);let data=[];const headers={};
        if(url.pathname.endsWith('/auth/me'))data={user:{id:'11111111-1111-4111-8111-111111111111',fullName:role},roles:[role],permissions:[],csrfToken:'test'};
        else if(url.pathname==='/api/v1/stock')data={items:[]};
        else if(url.pathname==='/api/v1/dealer-vehicle-imports/preview'){
          headers.etag='"imp:1"';data={importId:'imp',revision:'1',totalRows:1,errorRows:0,canCommit:true,rows:[{rowNumber:7,parsedData:{variantCode:'R',variantName:'Ranger',vin:'1FTAA1234TA123456',colorCode:'P',colorName:'Trắng',quantity:'1',wsPrice:'1000',suggestedPrice:'1100',approvedPrice:'1100'},validationErrors:[]}]};
        }
        await route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify({data,meta:{page:1,total:Array.isArray(data)?data.length:0,totalPages:1}})});
      });
      await page.goto(`${base}/stock`);
      assert.equal(await page.locator('#btn-open-dealer-import').count(),role==='admin'?1:0);
      assert.equal(await page.locator('#btn-export-stock').count(),role==='admin'?1:0);
      if (role === 'sale') {
        assert.equal(await page.locator('#sales-smart-vehicle-search').count(), 1);
      }
      if(role==='admin'){
        assert.equal(await page.locator('#btn-export-stock').getAttribute('href'),'/api/v1/stock/export');
        await page.locator('#btn-open-dealer-import').click();
        await page.locator('#dealer-import-file').setInputFiles({name:'dealer.xlsx',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('mock')});
        await page.locator('#dealer-import-preview').click();
        assert.equal(await page.locator('[data-dealer-field="vin"]').inputValue(),'1FTAA1234TA123456');
        assert.equal(await page.locator('#dealer-import-commit').isEnabled(),true);
        await page.locator('[data-dealer-field="wsPrice"]').fill('2000');
        assert.equal(await page.locator('[data-dealer-field="approvedPrice"]').inputValue(),'');
        assert.equal(await page.locator('#dealer-import-commit').isDisabled(),true);
        assert.ok(requests.some(([method,path])=>method==='POST'&&path==='/api/v1/dealer-vehicle-imports/preview'));
        await page.goto(`${base}/vehicles`);
        assert.equal(await page.locator('#btn-open-dealer-import, #btn-import-excel, #btn-export-excel').count(),0);
        const vehText = await page.locator('main').innerText();
        assert.match(vehText,/Tra Cứu Xe Tại Showroom Ford Khác/i);
        assert.equal(/minh họa|Showroom mẫu|dữ liệu giả/i.test(vehText),false,'Showroom UI must not display sample/demo labels');
        await page.locator('#other-showrooms-search').fill('wt');
        assert.match(await page.locator('#other-showrooms-results').innerText(), /Wildtrak/);
        assert.ok((await page.locator('#other-showrooms-results mark.pmf-search-mark').count()) > 0);
        await page.locator('[data-showroom-chip="Everest"]').click();
        assert.match(await page.locator('#other-showrooms-results').innerText(), /Everest/);
        await page.locator('#other-showrooms-search').fill('KhongCoXeNay999');
        assert.match(await page.locator('#other-showrooms-results').innerText(), /Không tìm thấy kết quả phù hợp/);
      }
      await context.close();
    }
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
});
