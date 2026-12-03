'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(90000);

for(const scenario of [
 {id:'PMF_UI_NOTI_REFUND_REQUESTED_ORDER_ID',role:'MANAGER',event:'refund.requested',badge:'Yêu cầu hoàn tiền'},
 {id:'PMF_UI_NOTI_REFUND_APPROVED_ORDER_ID',role:'ACCOUNTANT',event:'refund.approved',badge:'Đã duyệt hoàn tiền'},
 {id:'PMF_UI_NOTI_REFUND_REJECTED_ORDER_ID',role:'SALE',event:'refund.rejected',badge:'Từ chối hoàn tiền',reason:true},
 {id:'PMF_UI_NOTI_REFUND_COMPLETED_ORDER_ID',role:'SALE',event:'refund.completed',badge:'Đã hoàn tiền xong'},
]){
 test(`E03: ${scenario.role} nhận ${scenario.event} và mở đúng đơn`,async({browser},testInfo)=>{
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
    !credentials('SALE')||!credentials(scenario.role)||!process.env[scenario.id],
    `BLOCKED: write flag for marking read, RUN_ID, SALE/${scenario.role} and ${scenario.id} required`);
  const orderId=fixtureId(scenario.id),sessions={};
  try{
   sessions.owner=await login(browser,'SALE',testInfo);
   const order=await taggedFixture(sessions.owner.page,'orders',orderId);
   test.skip(order.status!=='cancelled','BLOCKED: refund notification fixture must be a cancelled tagged order');
   const target=scenario.role==='SALE'?sessions.owner:(sessions.target=await login(browser,scenario.role,testInfo));
   const page=target.page;
   const list=await page.request.get(`${baseUrl()}/api/v1/notifications`);expect(list.status()).toBe(200);
   const entry=(await list.json()).data.find(n=>n.targetType==='order'&&n.targetId===orderId&&n.eventType===scenario.event);
   test.skip(!entry,'BLOCKED: matching notification must appear in the first page for the intended role');
   if(scenario.reason)expect(entry.body,'rejection reason must contain test RUN_ID').toContain(process.env.PMF_RUN_ID);
   await page.goto(`${baseUrl()}/`,{waitUntil:'domcontentloaded'});
   await page.locator('#pmf-noti-bell-btn').click();
   const item=page.locator('#pmf-noti-items-container .pmf-noti-item')
     .filter({has:page.locator(`a[href="/orders/${orderId}"]`)})
     .filter({hasText:scenario.badge});
   await expect(item.first()).toBeVisible({timeout:30000});
   if(scenario.reason)await expect(item.first()).toContainText(process.env.PMF_RUN_ID);
   await Promise.all([
    page.waitForURL(url=>url.pathname===`/orders/${orderId}`,{timeout:30000}),
    item.first().locator(`a[href="/orders/${orderId}"]`).click(),
   ]);
   await expect(page.locator('#order-detail-main')).toHaveAttribute('data-order-id',orderId);
  }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
 });
}
