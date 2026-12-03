'use strict';
const {test,expect}=require('@playwright/test');
const {existsSync}=require('node:fs');
const {baseUrl,credentials,login}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('B04: Admin xem trước rồi xác nhận nhập một xe test từ Excel',async({browser},testInfo)=>{
 const path=process.env.PMF_UI_IMPORT_XLSX_PATH,code=process.env.PMF_UI_IMPORT_INTERNAL_CODE,vin=process.env.PMF_UI_IMPORT_VIN;
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
   process.env.PMF_UI_IMPORT_DEDICATED!=='1'||!credentials('ADMIN')||!path||!code||!vin,
   'BLOCKED: write flag, isolated import declaration, ADMIN, RUN_ID, XLSX path, internal code and operator-provided test VIN required');
 expect(existsSync(path),'XLSX fixture must exist on the test runner').toBe(true);
 expect(code).toContain(process.env.PMF_RUN_ID);
 const {context,page}=await login(browser,'ADMIN',testInfo);
 try{
  const lookup=async()=>{
    const res=await page.request.get(`${baseUrl()}/api/v1/vehicles?internalCode=${encodeURIComponent(code)}&pageSize=100`);
    expect(res.status()).toBe(200);return (await res.json()).data;
  };
  expect(await lookup(),'test internal code must not already exist').toHaveLength(0);
  await page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
  await page.locator('#btn-import-excel').click();
  await page.locator('#excel-file-input').setInputFiles(path);
  const previewResponse=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/vehicle-imports/preview'&&r.request().method()==='POST');
  await page.locator('#btn-preview-import').click();const response=await previewResponse;expect(response.status()).toBe(200);
  const preview=(await response.json()).data;
  expect(preview.totalRows,'fixture must contain exactly one isolated row').toBe(1);
  expect(preview.canCommit).toBe(true);expect(preview.rows).toHaveLength(1);
  const row=preview.rows[0].parsedData;
  expect(row.internalCode).toBe(code);expect(row.note).toContain(process.env.PMF_RUN_ID);
  expect(row.vin===vin,'fixture VIN must match the operator-provided authorized test VIN').toBe(true);
  expect(row.variantId).toBeTruthy();expect(row.colorId).toBeTruthy();
  await expect(page.locator('#import-preview-tbody')).toContainText(code);
  expect(await lookup(),'preview must not create a vehicle').toHaveLength(0);
  const queue=await page.request.get(`${baseUrl()}/api/v1/vehicle-proposal-queue?variantId=${encodeURIComponent(row.variantId)}&colorId=${encodeURIComponent(row.colorId)}&pageSize=100`);
  expect(queue.status()).toBe(200);expect((await queue.json()).data,'dedicated test queue must be empty').toHaveLength(0);
  const commitPath=`/api/v1/vehicle-imports/${preview.importId}/commit`;
  const commit=page.waitForResponse(r=>new URL(r.url()).pathname===commitPath&&r.request().method()==='POST');
  await page.locator('#btn-confirm-import').click();expect((await commit).status()).toBe(200);
  const vehicles=await lookup();expect(vehicles).toHaveLength(1);
  expect(vehicles[0].internalCode).toBe(code);expect(vehicles[0].note).toContain(process.env.PMF_RUN_ID);
 }finally{await context.close();}
});

test('B04: file .xlsx không hợp lệ không được xem trước hay nhập kho',async({browser},testInfo)=>{
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||!credentials('ADMIN'),
  'BLOCKED: production URL, write flag, RUN_ID and ADMIN required for import preview');
 const {context,page}=await login(browser,'ADMIN',testInfo);
 try{
  await page.goto(`${baseUrl()}/vehicles`,{waitUntil:'domcontentloaded'});
  await page.locator('#btn-import-excel').click();
  await page.locator('#excel-file-input').setInputFiles({name:`${process.env.PMF_RUN_ID}-invalid.xlsx`,mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',buffer:Buffer.from('not an excel file')});
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/vehicle-imports/preview'&&r.request().method()==='POST');
  await page.locator('#btn-preview-import').click();expect((await response).status()).toBeGreaterThanOrEqual(400);
  await expect(page.locator('#import-error-banner')).toBeVisible();
  await expect(page.locator('#btn-confirm-import')).toBeDisabled();
 }finally{await context.close();}
});
