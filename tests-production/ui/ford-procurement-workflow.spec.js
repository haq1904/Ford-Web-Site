'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('B03: Admin gửi, Giám đốc duyệt tổng hợp riêng với duyệt đơn khách',async({browser},testInfo)=>{
 const requestKey='PMF_UI_FORD_REQUEST_ID',orderKey='PMF_UI_FORD_ORDER_ID';
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
   ['SALE','ADMIN','MANAGER','ACCOUNTANT'].some(role=>!credentials(role))||!process.env[requestKey]||!process.env[orderKey],
   'BLOCKED: write flag, RUN_ID, SALE/ADMIN/MANAGER/ACCOUNTANT and tagged procurement/order fixtures required');
 const requestId=fixtureId(requestKey),orderId=fixtureId(orderKey),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.admin=await login(browser,'ADMIN',testInfo);sessions.manager=await login(browser,'MANAGER',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
  const sale=sessions.sale.page,admin=sessions.admin.page,manager=sessions.manager.page,accountant=sessions.accountant.page;
  await taggedFixture(sale,'orders',orderId);
  const detail=await admin.request.get(`${baseUrl()}/api/v1/ford-order-requests/${requestId}`);expect(detail.status()).toBe(200);
  const procurement=(await detail.json()).data;
  expect(procurement.note,'procurement fixture must contain the exact RUN_ID').toContain(process.env.PMF_RUN_ID);
  test.skip(procurement.status!=='draft'||!Array.isArray(procurement.items)||!procurement.items.length,
   'BLOCKED: procurement fixture must be draft with at least one line');
  const before=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/approval-steps`);expect(before.status()).toBe(200);
  const approvalBefore=(await before.json()).data.steps.map(x=>({stepNo:x.stepNo,status:x.status}));
  await admin.goto(`${baseUrl()}/ford-orders`,{waitUntil:'domcontentloaded'});
  const submit=admin.locator(`.btn-submit-director[data-id="${requestId}"]`);
  await expect(submit).toBeVisible({timeout:30000});await submit.click();
  await expect(admin.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
  const submitted=admin.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/ford-order-requests/${requestId}/submit`&&r.request().method()==='POST');
  await admin.locator('#pmf-modal-confirm-btn').click();expect((await submitted).status()).toBe(200);
  await manager.goto(`${baseUrl()}/ford-orders`,{waitUntil:'domcontentloaded'});
  const approve=manager.locator(`.btn-approve-batch[data-id="${requestId}"]`);
  await expect(approve).toBeVisible({timeout:30000});await approve.click();
  await expect(manager.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
  const mgrApproved=manager.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/ford-order-requests/${requestId}/approve`&&r.request().method()==='POST');
  await manager.locator('#pmf-modal-confirm-btn').click();expect((await mgrApproved).status()).toBe(200);
  await accountant.goto(`${baseUrl()}/ford-orders`,{waitUntil:'domcontentloaded'});
  const accApprove=accountant.locator(`.btn-approve-batch[data-id="${requestId}"]`);
  await expect(accApprove).toBeVisible({timeout:30000});await accApprove.click();
  await expect(accountant.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
  const accApproved=accountant.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/ford-order-requests/${requestId}/approve`&&r.request().method()==='POST');
  await accountant.locator('#pmf-modal-confirm-btn').click();expect((await accApproved).status()).toBe(200);
  const afterRequest=await admin.request.get(`${baseUrl()}/api/v1/ford-order-requests/${requestId}`);expect(afterRequest.status()).toBe(200);
  expect((await afterRequest.json()).data.status).toBe('approved');
  const after=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/approval-steps`);expect(after.status()).toBe(200);
  expect((await after.json()).data.steps.map(x=>({stepNo:x.stepNo,status:x.status}))).toEqual(approvalBefore);
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
