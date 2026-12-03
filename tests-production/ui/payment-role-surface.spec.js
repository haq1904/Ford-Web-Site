'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('C01/E04: đúng role thấy action xác nhận khoản thu đang chờ',async({browser},testInfo)=>{
 const roles=['SALE','ACCOUNTANT','MANAGER'];
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||roles.some(r=>!credentials(r))||
  !process.env.PMF_UI_PAYMENT_PENDING_ID||!process.env.PMF_UI_PAYMENT_PENDING_ORDER_ID,
 'BLOCKED: pending tagged TEST payment/order and SALE/ACCOUNTANT/MANAGER accounts required');
 const paymentId=fixtureId('PMF_UI_PAYMENT_PENDING_ID'),orderId=fixtureId('PMF_UI_PAYMENT_PENDING_ORDER_ID');
 const sessions={};
 try{
  for(const role of roles)sessions[role]=await login(browser,role,testInfo);
  const sale=sessions.SALE.page,accountant=sessions.ACCOUNTANT.page;
  const order=await taggedFixture(sale,'orders',orderId);
  const res=await accountant.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);
  expect(res.status()).toBe(200);const payment=(await res.json()).data;
  expect(payment.orderId).toBe(orderId);
  test.skip(payment.status!=='pending','BLOCKED: test payment must remain pending');
  const saleMe=await sale.request.get(`${baseUrl()}/api/v1/auth/me`);expect(saleMe.status()).toBe(200);
  expect((await saleMe.json()).data.user.id).toBe(order.saleId);
  for(const role of roles){
   const page=sessions[role].page,me=await page.request.get(`${baseUrl()}/api/v1/auth/me`);
   expect(me.status()).toBe(200);const identity=(await me.json()).data;
   const aliases={SALE:['sale'],ACCOUNTANT:['accountant','ketoan'],MANAGER:['manager','quanly']}[role];
   expect(identity.roles).toHaveLength(1);expect(aliases).toContain(String(identity.roles[0]).toLowerCase());
   await page.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
   const row=page.locator('#receipts-table-body tr').filter({has:page.locator(`a[href="/orders/${orderId}"]`)});
   await expect(row.first()).toBeVisible({timeout:30000});
   const confirm=page.locator(`.btn-confirm-receipt[data-id="${paymentId}"]`);
   const reject=page.locator(`.btn-reject-receipt[data-id="${paymentId}"]`);
   if(role==='ACCOUNTANT'){await expect(confirm).toBeVisible();await expect(reject).toBeVisible();}
   else{await expect(confirm).toHaveCount(0);await expect(reject).toHaveCount(0);}
  }
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
