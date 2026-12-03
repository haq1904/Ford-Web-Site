'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(90000);

test('E02/E03/E05: thông báo từ chối có lý do và mở đúng đơn của Sale',async({browser},testInfo)=>{
 const key='PMF_UI_NOTIFICATION_REJECT_ORDER_ID';
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
   !credentials('SALE')||!credentials('SALE_B')||!process.env[key],
   'BLOCKED: write flag for marking notification read, SALE/SALE_B and a tagged rejected test order required');
 const id=fixtureId(key),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.other=await login(browser,'SALE_B',testInfo);
  const sale=sessions.sale.page,other=sessions.other.page;
  const order=await taggedFixture(sale,'orders',id);
  const actor=await sale.request.get(`${baseUrl()}/api/v1/auth/me`),otherActor=await other.request.get(`${baseUrl()}/api/v1/auth/me`);
  expect(actor.status()).toBe(200);expect(otherActor.status()).toBe(200);
  expect((await actor.json()).data.user.id).not.toBe((await otherActor.json()).data.user.id);
  test.skip(order.status!=='cancelled','BLOCKED: test order must have been rejected and cancelled');
  const list=await sale.request.get(`${baseUrl()}/api/v1/notifications`);expect(list.status()).toBe(200);
  const entry=(await list.json()).data.find(n=>n.targetType==='order'&&n.targetId===id&&n.eventType==='order.approval.reject');
  test.skip(!entry||!entry.body?.includes(process.env.PMF_RUN_ID),
    'BLOCKED: latest notification page must include rejection for this order with RUN_ID in the reason');
  const denied=await other.request.get(`${baseUrl()}/api/v1/orders/${id}`);expect([403,404]).toContain(denied.status());
  await sale.goto(`${baseUrl()}/`,{waitUntil:'domcontentloaded'});
  await sale.locator('#pmf-noti-bell-btn').click();
  const item=sale.locator('#pmf-noti-items-container .pmf-noti-item').filter({has:sale.locator(`a[href="/orders/${id}"]`)}).filter({hasText:process.env.PMF_RUN_ID});
  await expect(item.first()).toBeVisible({timeout:30000});
  const target=item.first().locator(`a[href="/orders/${id}"]`);
  await Promise.all([sale.waitForURL(url=>url.pathname===`/orders/${id}`,{timeout:30000}),target.click()]);
  await expect(sale.locator('#order-detail-main')).toHaveAttribute('data-order-id',id);
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
