'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('A05: Sale sửa đơn đã gửi nhưng chưa có bước được duyệt',async({browser},testInfo)=>{
 const key='PMF_UI_PREAPPROVAL_EDIT_ORDER_ID';
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||!credentials('SALE')||!process.env[key],
  'BLOCKED: write flag, RUN_ID, SALE and dedicated submitted order required');
 const id=fixtureId(key),{context,page}=await login(browser,'SALE',testInfo);
 try{
  const order=await taggedFixture(page,'orders',id);
  const before=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);expect(before.status()).toBe(200);
  const summary=(await before.json()).data;
  test.skip(!Array.isArray(summary.approvalSteps)||summary.approvalSteps.length!==3||summary.approvalSteps.some(step=>step.status!=='pending'),
   'BLOCKED: a submitted order with all three approval steps pending is required');
  await openOrder(page,id);
  await page.getByRole('button',{name:'Chỉnh sửa đơn',exact:true}).click();
  await expect(page.locator('#edit-order-note')).toBeVisible();
  const note=`${process.env.PMF_RUN_ID} edited while no approval has been granted`;
  await page.locator('#edit-order-note').fill(note);
  const update=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${id}`&&r.request().method()==='PATCH');
  await page.locator('#pmf-modal-confirm-btn').click();
  expect((await update).status()).toBe(200);
  const after=await page.request.get(`${baseUrl()}/api/v1/orders/${id}`);expect(after.status()).toBe(200);
  const changed=(await after.json()).data;
  expect(changed.note).toBe(note);expect(changed.saleId).toBe(order.saleId);
  const state=await page.request.get(`${baseUrl()}/api/v1/orders/${id}/summary`);expect(state.status()).toBe(200);
  expect((await state.json()).data.approvalSteps.map(s=>s.status)).toEqual(['pending','pending','pending']);
  await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByRole('button',{name:'Chỉnh sửa đơn',exact:true})).toBeVisible({timeout:30000});
 }finally{await context.close();}
});
