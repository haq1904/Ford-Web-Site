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

test('admin manages model/variant/color images with inheritance & clear fallback; sale is read-only and sees color image', {skip:!fs.existsSync(chrome),timeout:45000}, async()=>{
  const tokens={admin:'c'.repeat(43),sale:'d'.repeat(43)};
  const hashes=Object.fromEntries(Object.entries(tokens).map(([role,token])=>[createHash('sha256').update(token).digest('hex'),role]));
  const store={async getSession(hash){const role=hashes[hash];return role?{id:role,username:role,full_name:role,is_active:true,must_change_password:false,expires_at:new Date(Date.now()+3600000).toISOString()}:null},async getRolesAndPermissions(role){return {roles:[role],permissions:[]}}};
  const server=createApp({config:{secure:false,origins:[],csrfSecret:'test-only',ttl:3600,limit:100,windowSeconds:60},store}).listen(0,'127.0.0.1');
  await new Promise(resolve=>server.once('listening',resolve));let browser;
  const modelId='11111111-1111-4111-8111-111111111111';
  const variantId='22222222-2222-4222-8222-222222222222';
  const colorRedId='33333333-3333-4333-8333-333333333333';
  const colorZeroId='44444444-4444-4444-8444-444444444444';
  const vcRedId='55555555-5555-4555-8555-555555555555';
  const vcZeroId='66666666-6666-4666-8666-666666666666';
  const vehId='77777777-7777-4777-8777-777777777777';

  let modelsData=[{id:modelId,code:'RANGER',name:'Ford Ranger',imageUrl:'/images/vehicles/ranger.jpg',imageFileId:null,isActive:true,catalogStatus:'active'}];
  let variantsData=[{id:variantId,modelId,modelCode:'RNG-WT',name:'Wildtrak 4x4',imageUrl:null,imageFileId:null,isActive:true,catalogStatus:'active'}];
  const colorsData=[{id:colorRedId,code:'RED',name:'Đỏ Cam',isActive:true},{id:colorZeroId,code:'WHT',name:'Trắng (0 tồn)',isActive:true}];
  let vcData=[
    {id:vcRedId,variantId,colorId:colorRedId,imageUrl:null,imageFileId:null,isActive:true,catalogStatus:'active',colorName:'Đỏ Cam'},
    {id:vcZeroId,variantId,colorId:colorZeroId,imageUrl:null,imageFileId:null,isActive:true,catalogStatus:'active',colorName:'Trắng (0 tồn)'},
  ];
  let vcVersion=1;
  let patchFailOnce=true;

  try {
    browser=await chromium.launch({executablePath:chrome,headless:true});const base=`http://127.0.0.1:${server.address().port}`;
    const installRoutes = async (page, role) => {
      await page.route('**/api/v1/**', async route => {
        const req=route.request(),url=new URL(req.url()),method=req.method();
        const headers={};
        const okJson=(data,extra={})=>route.fulfill({status:200,headers,contentType:'application/json',body:JSON.stringify({data,meta:{page:1,total:Array.isArray(data)?data.length:0,totalPages:1},...extra})});
        if(url.pathname.endsWith('/auth/me'))return okJson({user:{id:'11111111-1111-4111-8111-111111111111',fullName:role},roles:[role],permissions:[],csrfToken:'test'});
        if(url.pathname==='/api/v1/vehicle-models')return okJson(modelsData);
        if(url.pathname===`/api/v1/vehicle-models/${modelId}`){headers.etag=`"${modelId}:1:standard"`;return okJson(modelsData[0]);}
        if(url.pathname==='/api/v1/vehicle-variants')return okJson(variantsData);
        if(url.pathname===`/api/v1/vehicle-variants/${variantId}`){headers.etag=`"${variantId}:1:standard"`;return okJson(variantsData[0]);}
        if(url.pathname==='/api/v1/colors')return okJson(colorsData);
        if(url.pathname==='/api/v1/variant-colors')return okJson(vcData);
        if(url.pathname===`/api/v1/variant-colors/${vcRedId}`){
          if(method==='GET'){headers.etag=`"${vcRedId}:${vcVersion}:standard"`;return okJson(vcData[0]);}
          if(method==='PATCH'){
            const body=req.postDataJSON();
            vcVersion++;
            vcData[0]={...vcData[0],imageUrl:body.imageUrl??null,imageFileId:body.imageFileId??null};
            headers.etag=`"${vcRedId}:${vcVersion}:standard"`;
            return okJson(vcData[0]);
          }
        }
        if(url.pathname===`/api/v1/variant-colors/${vcZeroId}`){
          if(method==='GET'){headers.etag=`"${vcZeroId}:1:standard"`;return okJson(vcData[1]);}
          if(method==='PATCH'){
            if(patchFailOnce){patchFailOnce=false;return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:{code:'INTERNAL_ERROR',message:'Simulated failure'}})});}
            const body=req.postDataJSON();
            vcData[1]={...vcData[1],imageUrl:body.imageUrl??null,imageFileId:body.imageFileId??null};
            headers.etag=`"${vcZeroId}:2:standard"`;
            return okJson(vcData[1]);
          }
        }
        if(url.pathname==='/api/v1/vehicle-catalog/configs'&&method==='POST'){
          const body=req.postDataJSON();
          return route.fulfill({status:201,contentType:'application/json',body:JSON.stringify({data:{
            model:{id:modelId,code:body.modelCode,name:body.modelName},
            variant:{id:variantId,modelId,modelCode:body.variantCode,name:body.variantName},
            color:{id:colorZeroId,code:body.colorCode,name:body.colorName},
            variantColor:{id:vcZeroId,variantId,colorId:colorZeroId},
          }})});
        }
        if(url.pathname==='/api/v1/stock')return okJson({items:[{modelId,variantId,colorId:colorRedId,available:1,incoming:0,held:0,unknown:0}],summary:{available:1,sourceReady:1,held:0,onHand:1,incoming:0,unknown:0}});
        if(url.pathname==='/api/v1/sales-stock/vehicles')return okJson([{id:vehId,modelId,variantId,colorId:colorRedId,vin:'VNTEST0001',internalCode:'PMF-01',availabilityStatus:'available',sourceStatus:'Sẵn',salesStatus:'available'}]);
        if(url.pathname==='/api/v1/vehicle-holds/active')return okJson([]);
        return okJson([]);
      });
    };

    // 1. Admin flow
    const adminCtx=await browser.newContext();
    await adminCtx.addCookies([{name:'pmf_session',value:tokens.admin,url:base}]);
    const adminPage=await adminCtx.newPage();
    await installRoutes(adminPage,'admin');
    await adminPage.goto(`${base}/stock`);
    await adminPage.locator(`.sales-model-tile[data-line-id="${modelId}"]`).click();

    // Admin sees model button + admin image management card including 0-stock color
    assert.equal(await adminPage.locator('#btn-change-model-image').isVisible(),true);
    assert.equal(await adminPage.locator('#admin-vehicle-images-card').isVisible(),true);
    assert.equal(await adminPage.locator(`[data-vc-row="${vcRedId}"]`).count(),1);
    assert.equal(await adminPage.locator(`[data-vc-row="${vcZeroId}"]`).count(),1);
    assert.match(await adminPage.locator(`[data-vc-row="${vcRedId}"]`).innerText(),/Kế thừa từ dòng xe/);

    // Edit color-level image: URL input must be empty (not pre-filled with inherited model URL)
    await adminPage.locator(`[data-vc-row="${vcRedId}"] .btn-admin-change-img`).click();
    assert.equal(await adminPage.locator('#veh-img-url').inputValue(),'');
    assert.equal(await adminPage.locator('#btn-clear-veh-img-modal').isVisible(),false);
    await adminPage.locator('#veh-img-url').fill('/images/vehicles/everest.jpg');
    await adminPage.locator('#btn-save-veh-img-modal').click();
    await adminPage.locator('#modal-change-vehicle-image.is-open').waitFor({ state: 'detached' });

    // Color row now shows own badge & vehicle row uses color image
    assert.match(await adminPage.locator(`[data-vc-row="${vcRedId}"]`).innerText(),/Ảnh riêng theo màu/);
    assert.match(await adminPage.locator(`[data-vc-row="${vcZeroId}"]`).innerText(),/Kế thừa từ dòng xe/);
    assert.equal(await adminPage.locator('#sales-vehicle-body img').first().getAttribute('src'),'/images/vehicles/everest.jpg');

    // Clear color-level image -> falls back to model image
    await adminPage.locator(`[data-vc-row="${vcRedId}"] .btn-admin-clear-img`).click();
    await adminPage.locator(`[data-vc-row="${vcRedId}"] .btn-admin-clear-img`).waitFor({ state: 'detached' });
    assert.match(await adminPage.locator(`[data-vc-row="${vcRedId}"]`).innerText(),/Kế thừa từ dòng xe/);
    assert.equal(await adminPage.locator('#sales-vehicle-body img').first().getAttribute('src'),'/images/vehicles/ranger.jpg');

    // Re-apply color-level image for Sale check
    await adminPage.locator(`[data-vc-row="${vcRedId}"] .btn-admin-change-img`).click();
    await adminPage.locator('#veh-img-url').fill('/images/vehicles/everest.jpg');
    await adminPage.locator('#btn-save-veh-img-modal').click();
    await adminPage.locator('#modal-change-vehicle-image.is-open').waitFor({ state: 'detached' });

    // Test partial failure recovery in catalog-config-modal
    await adminPage.locator('#btn-open-create-catalog-config').click();
    await adminPage.locator('#cat-cfg-model-code').fill('RANGER');
    await adminPage.locator('#cat-cfg-model-name').fill('Ford Ranger');
    await adminPage.locator('#cat-cfg-variant-code').fill('RNG-WT');
    await adminPage.locator('#cat-cfg-variant-name').fill('Wildtrak 4x4');
    await adminPage.locator('#cat-cfg-color-code').fill('WHT');
    await adminPage.locator('#cat-cfg-color-name').fill('Trắng');
    await adminPage.locator('#cat-cfg-img-url').fill('/images/vehicles/transit.jpg');
    await adminPage.locator('#btn-submit-cat-cfg').click();
    await adminPage.locator('#cat-cfg-warn-banner').waitFor({ state: 'visible' });
    assert.match(await adminPage.locator('#cat-cfg-warn-banner').innerText(),/Đã tạo loại xe thành công, nhưng chưa gắn được ảnh/);
    assert.equal(await adminPage.locator('#cat-cfg-model-code').isDisabled(),true);
    assert.equal(await adminPage.locator('#btn-submit-cat-cfg').innerText(),'Thử gắn lại ảnh');
    await adminPage.locator('#btn-submit-cat-cfg').click();
    await adminPage.locator('#modal-catalog-config-create.is-open').waitFor({ state: 'detached' });
    assert.equal(await adminPage.locator('#modal-catalog-config-create.is-open').count(),0);
    await adminCtx.close();

    // 2. Sale flow: read-only, no admin controls, sees color-specific image
    const saleCtx=await browser.newContext();
    await saleCtx.addCookies([{name:'pmf_session',value:tokens.sale,url:base}]);
    const salePage=await saleCtx.newPage();
    await installRoutes(salePage,'sale');
    await salePage.goto(`${base}/stock`);
    await salePage.locator(`.sales-model-tile[data-line-id="${modelId}"]`).click();
    await salePage.locator('#sales-vehicle-body img').first().waitFor({ state: 'visible' });
    assert.equal(await salePage.locator('#btn-change-model-image').count(),0);
    assert.equal(await salePage.locator('#admin-vehicle-images-card').count(),0);
    assert.equal(await salePage.locator('#sales-vehicle-body img').first().getAttribute('src'),'/images/vehicles/everest.jpg');
    await saleCtx.close();
  } finally {if(browser)await browser.close();await new Promise(resolve=>server.close(resolve))}
});
