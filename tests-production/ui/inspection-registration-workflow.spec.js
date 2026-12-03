'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64');
test.use({trace:'off',screenshot:'off',video:'off'});test.setTimeout(120000);

test('D01: Sale kiểm tra xe đạt trước khi chuyển sang Đăng ký',async({browser},testInfo)=>{
 const keys=['PMF_UI_INSPECTION_ORDER_ID','PMF_UI_INSPECTION_HANDOVER_ID'];
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||!credentials('SALE')||keys.some(k=>!process.env[k]),
  'BLOCKED: tagged order, open uninspected handover, SALE and UI write flag required');
 const [orderId,handoverId]=keys.map(fixtureId),{context,page}=await login(browser,'SALE',testInfo);
 try{
  const order=await taggedFixture(page,'orders',orderId);
  const me=await page.request.get(`${baseUrl()}/api/v1/auth/me`);expect(me.status()).toBe(200);
  expect(order.saleId).toBe((await me.json()).data.user.id);
  const h=await page.request.get(`${baseUrl()}/api/v1/handovers/${handoverId}`);expect(h.status()).toBe(200);
  const handover=(await h.json()).data;expect(handover.orderId).toBe(orderId);
  test.skip(handover.inspectionConfirmedAt||handover.inspectionPhotoFileId,'BLOCKED: fixture must be uninspected');
  const summary=await page.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(summary.status()).toBe(200);
  const detail=(await summary.json()).data;
  test.skip(detail.registration,'BLOCKED: fixture already has a registration case');
  await page.goto(`${baseUrl()}/handover/checklist?handoverId=${handoverId}`,{waitUntil:'domcontentloaded'});
  const selector=page.locator('#select-handover-target');await expect(selector).toHaveValue(handoverId,{timeout:30000});
  await expect(page.locator('#btn-send-to-registration')).toBeHidden();
  await page.locator('#input-inspection-photo').setInputFiles({name:`${process.env.PMF_RUN_ID}-inspection.png`,mimeType:'image/png',buffer:png});
  const inspection=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/handovers/${handoverId}/inspection`&&r.request().method()==='POST');
  await page.locator('#btn-confirm-inspection').click();expect((await inspection).status()).toBe(200);
  await expect(page.locator('#btn-send-to-registration')).toBeVisible({timeout:30000});
  const request=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${orderId}/registration-case`&&r.request().method()==='POST');
  await page.locator('#btn-send-to-registration').click();const result=await request;expect(result.status()).toBe(201);
  expect((await result.json()).data.orderId).toBe(orderId);
  const after=await page.request.get(`${baseUrl()}/api/v1/handovers/${handoverId}`);expect(after.status()).toBe(200);
  const saved=(await after.json()).data;expect(saved.inspectionConfirmedBy).toBe(order.saleId);expect(saved.inspectionPhotoFileId).toBeTruthy();
 }finally{await context.close();}
});
