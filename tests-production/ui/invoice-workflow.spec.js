'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

for(const scenario of [
 {name:'thiếu tiền',order:'PMF_UI_INVOICE_UNPAID_ORDER_ID',request:'PMF_UI_INVOICE_UNPAID_REQUEST_ID',paid:false},
 {name:'đủ tiền',order:'PMF_UI_INVOICE_PAID_ORDER_ID',request:'PMF_UI_INVOICE_PAID_REQUEST_ID',paid:true},
]){
 test(`C02: Kế toán ghi nhận hóa đơn khi ${scenario.name}; Sale không được ghi nhận`,async({browser},testInfo)=>{
  test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
    process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||!credentials('SALE')||!credentials('ACCOUNTANT')||
    !process.env[scenario.order]||!process.env[scenario.request],
    `BLOCKED: write and simulated financial flags, SALE/ACCOUNTANT and ${scenario.order}/${scenario.request} required`);
  const orderId=fixtureId(scenario.order),invoiceId=fixtureId(scenario.request),sessions={};
  try{
   sessions.sale=await login(browser,'SALE',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
   const sale=sessions.sale.page,accountant=sessions.accountant.page;
   const order=await taggedFixture(sale,'orders',orderId);
   test.skip(order.purchaseType!=='cash','BLOCKED: use a separate cash order fixture');
   const sum=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(sum.status()).toBe(200);
   const summary=(await sum.json()).data;
   const balance=summary.paymentSummary?.balance;
   test.skip(typeof balance!=='string'||!/^\d+(?:\.\d{1,2})?$/.test(balance),'BLOCKED: known payment balance required');
   test.skip(scenario.paid?Number(balance)!==0:Number(balance)<=0,`BLOCKED: fixture balance must be ${scenario.paid?'zero':'positive'}`);
   test.skip(!Array.isArray(summary.approvalSteps)||summary.approvalSteps.length!==3||summary.approvalSteps.some(s=>s.status!=='approved'),
    'BLOCKED: fixture must already have all three approvals');
   const req=await accountant.request.get(`${baseUrl()}/api/v1/invoice-requests/${invoiceId}`);expect(req.status()).toBe(200);
   const request=(await req.json()).data;expect(request.orderId).toBe(orderId);
   test.skip(request.status!=='pending','BLOCKED: invoice request must be pending');
   await sale.goto(`${baseUrl()}/finance/invoices`,{waitUntil:'domcontentloaded'});
   const saleRow=sale.locator('#invoices-table-body tr').filter({has:sale.locator(`a[href="/orders/${orderId}"]`)});
   await expect(saleRow).toBeVisible({timeout:30000});
   await expect(saleRow.locator(`.btn-issue-invoice[data-id="${invoiceId}"]`)).toHaveCount(0);
   await accountant.goto(`${baseUrl()}/finance/invoices`,{waitUntil:'domcontentloaded'});
   const action=accountant.locator(`.btn-issue-invoice[data-id="${invoiceId}"]`);
   await expect(action).toBeVisible({timeout:30000});await action.click();
   await expect(accountant.locator('#pmf-modal-root')).toHaveAttribute('aria-hidden','false');
   await accountant.locator('#modal-invoice-no').fill(`${process.env.PMF_RUN_ID}-INVOICE`);
   const completion=accountant.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/invoice-requests/${invoiceId}/complete`&&r.request().method()==='POST');
   await accountant.locator('#pmf-modal-confirm-btn').click();
   const result=await completion;expect(result.status()).toBe(scenario.paid?200:422);
   const after=await accountant.request.get(`${baseUrl()}/api/v1/invoice-requests/${invoiceId}`);expect(after.status()).toBe(200);
   expect((await after.json()).data.status).toBe(scenario.paid?'completed':'pending');
  }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
 });
}
