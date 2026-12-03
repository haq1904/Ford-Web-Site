'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture,openOrder}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});test.setTimeout(120000);

test('B01: Kế toán xác nhận cọc trên UI, đơn chưa xe vào hàng chờ',async({browser},testInfo)=>{
 const keys=['PMF_UI_WAIT_QUEUE_ORDER_ID','PMF_UI_WAIT_QUEUE_PAYMENT_ID'];
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
   process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||process.env.PMF_UI_WAIT_QUEUE_DEDICATED!=='1'||
   ['SALE','ACCOUNTANT','ADMIN'].some(r=>!credentials(r))||keys.some(k=>!process.env[k]),
  'BLOCKED: dedicated queue, tagged TEST order/payment and SALE/ACCOUNTANT/ADMIN with write/financial flags required');
 const [orderId,paymentId]=keys.map(fixtureId),sessions={};
 try{
  for(const role of ['SALE','ACCOUNTANT','ADMIN'])sessions[role]=await login(browser,role,testInfo);
  const sale=sessions.SALE.page,accountant=sessions.ACCOUNTANT.page,admin=sessions.ADMIN.page;
  const order=await taggedFixture(sale,'orders',orderId);
  const summary=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(summary.status()).toBe(200);
  const before=(await summary.json()).data;
  test.skip(before.activeHold||before.allocation||!Array.isArray(before.approvalSteps)||before.approvalSteps.map(x=>x.status).join(',')!=='pending,pending,pending',
   'BLOCKED: submitted test order must have three pending steps and no hold or allocation');
  const readPayment=()=>accountant.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);
  const request=await readPayment();expect(request.status()).toBe(200);const payment=(await request.json()).data;
  expect(payment.orderId).toBe(orderId);
  test.skip(payment.status!=='pending'||!['deposit','full'].includes(payment.paymentType)||!String(payment.note||'').includes(process.env.PMF_RUN_ID),
   'BLOCKED: tagged deposit/full request must be pending');
  const queuePath=`${baseUrl()}/api/v1/vehicle-proposal-queue?variantId=${encodeURIComponent(order.variantId)}&colorId=${encodeURIComponent(order.colorId)}&pageSize=100`;
  const queue=async()=>{const r=await admin.request.get(queuePath);expect(r.status()).toBe(200);return (await r.json()).data;};
  expect(await queue(),'dedicated queue must be empty before confirming payment').toHaveLength(0);
  await accountant.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
  const button=accountant.locator(`.btn-confirm-receipt[data-id="${paymentId}"]`);await expect(button).toBeVisible({timeout:30000});await button.click();
  await accountant.locator('#modal-confirmed-amount').fill(String(payment.amount));
  const confirm=accountant.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/payment-requests/${paymentId}/confirm`&&r.request().method()==='POST');
  await accountant.locator('#pmf-modal-confirm-btn').click();expect((await confirm).status()).toBe(200);
  // Word requires queue eligibility as soon as money is confirmed, even before
  // the separate approval action. A soft assertion preserves the discrepancy
  // while allowing the next step to be examined on the same test fixture.
  expect.soft((await queue()).map(x=>x.id),'confirmed payment must put the order in queue before step 1 approval').toEqual([orderId]);
  await openOrder(accountant,orderId);
  const step=accountant.locator('#approvals-section-body .pmf-step-card').nth(0);
  await step.getByRole('button',{name:'Duyệt',exact:true}).click();
  const approve=accountant.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${orderId}/approval-steps/1/approve`&&r.request().method()==='POST');
  await accountant.locator('#pmf-modal-confirm-btn').click();expect((await approve).status()).toBe(200);
  const after=await queue();expect(after.map(x=>x.id)).toEqual([orderId]);
  const updated=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(updated.status()).toBe(200);
  const state=(await updated.json()).data;expect(state.activeHold).toBeNull();expect(state.allocation).toBeNull();
  expect(state.approvalSteps.map(x=>x.status)).toEqual(['approved','pending','pending']);
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
