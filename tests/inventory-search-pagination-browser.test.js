'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const {chromium} = require('@playwright/test');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('inventory search finds matches on later API pages and paginates the ranked results', {skip:!fs.existsSync(chrome),timeout:30000}, async () => {
  const html=await ejs.renderFile('views/vehicles/inventory.ejs',{title:'Kho',ssrAuth:{authenticated:true,roles:['quanly'],capabilities:{isManager:true}}});
  const browser=await chromium.launch({headless:true,executablePath:chrome});
  const page=await browser.newPage();
  try {
    await page.addInitScript(()=>{
      const vehicles=Array.from({length:105},(_,i)=>({id:`id-${i}`,variantId:'variant',colorId:'color',internalCode:i>=84?`TARGET-${i}`:`OTHER-${i}`,vin:`VIN-${i}`,availabilityStatus:'available',sourceStatus:'Sẵn'}));
      window.__inventoryTotal=vehicles.length;
      window.pmfApi={ensureSession:async()=>({user:{id:'manager'},roles:['manager']}),getCapabilities:()=>({isManager:true}),
        getVehicleModels:async()=>({data:[{id:'model',name:'Ranger'}],meta:{totalPages:1}}),
        getVehicleVariants:async()=>({data:[{id:'variant',modelId:'model',name:'Wildtrak'}],meta:{totalPages:1}}),
        getColors:async()=>({data:[{id:'color',name:'Trắng'}],meta:{totalPages:1}}),getVariantColors:async()=>({data:[],meta:{totalPages:1}}),
        getVehicles:async q=>{const matching=q.q?vehicles.filter(vehicle=>vehicle.internalCode.toLowerCase().includes(q.q.toLowerCase())):vehicles;const start=(q.page-1)*q.pageSize;return {data:matching.slice(start,start+q.pageSize),meta:{page:q.page,pageSize:q.pageSize,total:matching.length,totalPages:Math.ceil(matching.length/q.pageSize)}}},
        getStock:async()=>({data:{items:[]}}),formatApiError:e=>e.message,formatMoney:v=>String(v),normalizeRole:r=>r};
    });
    await page.route('http://inventory.test/**', route=>{
      const url=new URL(route.request().url());
      if(url.pathname==='/vehicles')return route.fulfill({body:html,contentType:'text/html'});
      if(url.pathname==='/js/api.js')return route.fulfill({body:'',contentType:'text/javascript'});
      const file=path.join(process.cwd(),'public',decodeURIComponent(url.pathname));
      return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404,body:''});
    });
    await page.goto('http://inventory.test/vehicles');
    await page.locator('[data-model-id="model"]').first().click();
    await page.locator('#vin-search-input').fill('TARGET');
    await page.waitForFunction(()=>document.querySelector('#vin-count-total')?.textContent==='21');
    assert.equal(await page.locator('#vin-table-body tr').count(),10);
    assert.match(await page.locator('#vin-page-info').innerText(),/1 \/ 3/);
    await page.locator('#btn-next-page').click();
    await page.waitForFunction(()=>document.querySelector('#vin-page-info')?.textContent.includes('2 / 3'));
    assert.equal(await page.locator('#vin-table-body tr').count(),10);
    await page.locator('#btn-next-page').click();
    await page.waitForFunction(()=>document.querySelector('#vin-page-info')?.textContent.includes('3 / 3'));
    assert.equal(await page.locator('#vin-table-body tr').count(),1);
    await page.locator('#vin-search-input').fill('NEW');
    await page.waitForFunction(()=>document.querySelector('#vin-count-total')?.textContent==='0');
  } finally { await page.close(); await browser.close(); }
});
