'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('C03: vay được duyệt chưa giải ngân thì chưa xuất hóa đơn',async({browser},testInfo)=>{
 const keys=['PMF_UI_LOAN_DISBURSE_ORDER_ID','PMF_UI_LOAN_DISBURSE_PAYMENT_ID','PMF_UI_LOAN_DISBURSE_INVOICE_ID'];
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
  process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||!credentials('SALE')||!credentials('ACCOUNTANT')||keys.some(k=>!process.env[k]),
 'BLOCKED: separate tagged financed order, pending disbursement/invoice and write/financial flags required');
 const [orderId,paymentId,invoiceId]=keys.map(fixtureId),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
  const sale=sessions.sale.page,page=sessions.accountant.page;
  const order=await taggedFixture(sale,'orders',orderId);test.skip(order.purchaseType!=='bank_loan','BLOCKED: bank-loan order required');
  const loanResponse=await page.request.get(`${baseUrl()}/api/v1/orders/${orderId}/bank-loan`);expect(loanResponse.status()).toBe(200);
  const loan=(await loanResponse.json()).data;test.skip(loan?.status!=='approved','BLOCKED: loan notice must be approved');
  const payResponse=await page.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);expect(payResponse.status()).toBe(200);
  const payment=(await payResponse.json()).data;expect(payment.orderId).toBe(orderId);
  test.skip(payment.paymentType!=='bank_disbursement'||payment.status!=='pending'||!String(payment.note||'').includes(process.env.PMF_RUN_ID),
   'BLOCKED: tagged bank disbursement payment must be pending');
  const invResponse=await page.request.get(`${baseUrl()}/api/v1/invoice-requests/${invoiceId}`);expect(invResponse.status()).toBe(200);
  const invoice=(await invResponse.json()).data;expect(invoice.orderId).toBe(orderId);
  test.skip(invoice.status!=='pending','BLOCKED: invoice request must be pending');
  async function invoiceAttempt(expectedStatus){
    await page.goto(`${baseUrl()}/finance/invoices`,{waitUntil:'domcontentloaded'});
    const btn=page.locator(`.btn-issue-invoice[data-id="${invoiceId}"]`);await expect(btn).toBeVisible({timeout:30000});await btn.click();
    await page.locator('#modal-invoice-no').fill(`${process.env.PMF_RUN_ID}-BANK-INVOICE`);
    const response=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/invoice-requests/${invoiceId}/complete`&&r.request().method()==='POST');
    await page.locator('#pmf-modal-confirm-btn').click();expect((await response).status()).toBe(expectedStatus);
  }
  await invoiceAttempt(422);
  const still=await page.request.get(`${baseUrl()}/api/v1/invoice-requests/${invoiceId}`);expect(still.status()).toBe(200);
  expect((await still.json()).data.status).toBe('pending');
  await page.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
  const action=page.locator(`.btn-confirm-receipt[data-id="${paymentId}"]`);await expect(action).toBeVisible({timeout:30000});await action.click();
  await page.locator('#modal-confirmed-amount').fill(String(payment.amount));
  const confirm=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/payment-requests/${paymentId}/confirm`&&r.request().method()==='POST');
  await page.locator('#pmf-modal-confirm-btn').click();expect((await confirm).status()).toBe(200);
  const afterPay=await page.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);expect(afterPay.status()).toBe(200);
  expect((await afterPay.json()).data.status).toBe('confirmed');
  await invoiceAttempt(200);
  const done=await page.request.get(`${baseUrl()}/api/v1/invoice-requests/${invoiceId}`);expect(done.status()).toBe(200);
  expect((await done.json()).data.status).toBe('completed');
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
