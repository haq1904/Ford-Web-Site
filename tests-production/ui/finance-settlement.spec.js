'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=','base64');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);
const ready=()=>Boolean(process.env.PMF_BASE_URL&&process.env.PMF_RUN_ID&&process.env.PMF_UI_ALLOW_WRITES==='1'&&process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS==='1'&&credentials('SALE')&&credentials('ACCOUNTANT'));

test('C01: Kế toán xác nhận phiếu thu TEST đang chờ',async({browser},testInfo)=>{
 const p='PMF_UI_PAYMENT_WRITE_ID',o='PMF_UI_PAYMENT_WRITE_ORDER_ID';
 test.skip(!ready()||!process.env[p]||!process.env[o],'BLOCKED: isolated pending TEST payment, order, credentials and write/financial flags required');
 const paymentId=fixtureId(p),orderId=fixtureId(o),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
  const sale=sessions.sale.page,page=sessions.accountant.page;
  await taggedFixture(sale,'orders',orderId);
  const prior=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/payment-summary`);expect(prior.status()).toBe(200);
  const before=(await prior.json()).data;
  const req=await page.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);expect(req.status()).toBe(200);
  const payment=(await req.json()).data;expect(payment.orderId).toBe(orderId);
  test.skip(payment.status!=='pending'||typeof payment.note!=='string'||!payment.note.includes(process.env.PMF_RUN_ID),'BLOCKED: a tagged pending TEST payment is required');
  await page.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
  const button=page.locator(`.btn-confirm-receipt[data-id="${paymentId}"]`);await expect(button).toBeVisible({timeout:30000});
  await button.click();await expect(page.locator('#modal-confirmed-amount')).toBeVisible();
  await page.locator('#modal-confirmed-amount').fill(String(payment.amount));
  const response=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/payment-requests/${paymentId}/confirm`&&r.request().method()==='POST');
  await page.locator('#pmf-modal-confirm-btn').click();expect((await response).status()).toBe(200);
  const after=await page.request.get(`${baseUrl()}/api/v1/payment-requests/${paymentId}`);expect(after.status()).toBe(200);expect((await after.json()).data.status).toBe('confirmed');
  const summary=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/payment-summary`);expect(summary.status()).toBe(200);
  const toCents=x=>{expect(String(x)).toMatch(/^\d+(?:\.\d{1,2})?$/);const [a,b='']=String(x).split('.');return BigInt(a)*100n+BigInt(b.padEnd(2,'0'));};
  expect(toCents((await summary.json()).data.confirmedPaid)-toCents(before.confirmedPaid)).toBe(toCents(payment.amount));
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});

test('C07: Kế toán chỉ xác nhận hoàn sau khi tải chứng từ TEST',async({browser},testInfo)=>{
 const r='PMF_UI_REFUND_COMPLETE_ID',o='PMF_UI_REFUND_COMPLETE_ORDER_ID';
 test.skip(!ready()||!process.env[r]||!process.env[o],'BLOCKED: isolated approved TEST refund, order, credentials and write/financial flags required');
 const refundId=fixtureId(r),orderId=fixtureId(o),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
  const sale=sessions.sale.page,page=sessions.accountant.page;await taggedFixture(sale,'orders',orderId);
  const get=()=>page.request.get(`${baseUrl()}/api/v1/refunds/${refundId}`);
  const before=await get();expect(before.status()).toBe(200);const refund=(await before.json()).data;
  expect(refund.orderId).toBe(orderId);test.skip(refund.status!=='approved','BLOCKED: refund must already be approved');
  await page.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
  await page.locator('#tab-btn-refunds').click();
  const button=page.locator(`.btn-complete-refund[data-id="${refundId}"]`);await expect(button).toBeVisible({timeout:30000});
  await button.click();await expect(page.locator('#modal-refund-evidence-file')).toBeVisible();
  const writes=[];page.on('request',r=>{if(r.method()==='POST'&&new URL(r.url()).pathname===`/api/v1/refunds/${refundId}/complete`)writes.push(r);});
  await page.locator('#pmf-modal-confirm-btn').click();
  await expect(page.getByText('Thiếu chứng từ hoàn tiền',{exact:true})).toBeVisible();expect(writes).toHaveLength(0);
  // The modal closes after this validation handler; reopen it before uploading.
  await button.click();await expect(page.locator('#modal-refund-evidence-file')).toBeVisible();
  const upload=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/files'&&r.request().method()==='POST');
  await page.locator('#modal-refund-evidence-file').setInputFiles({name:`${process.env.PMF_RUN_ID}-refund.png`,mimeType:'image/png',buffer:png});
  expect((await upload).status()).toBe(201);
  const complete=page.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/refunds/${refundId}/complete`&&r.request().method()==='POST');
  await page.locator('#pmf-modal-confirm-btn').click();expect((await complete).status()).toBe(200);
  const after=await get();expect(after.status()).toBe(200);const value=(await after.json()).data;
  expect(value.status).toBe('completed');expect(value.evidenceFileId).toBeTruthy();
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
