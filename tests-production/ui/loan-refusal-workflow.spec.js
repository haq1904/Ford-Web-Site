'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,fixtureId,login,taggedFixture}=require('./helpers');
test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('C04: Sale không có lựa chọn từ chối vay, Kế toán xác nhận từ chối',async({browser},testInfo)=>{
 const orderKey='PMF_UI_LOAN_REFUSAL_ORDER_ID',vehicleKey='PMF_UI_LOAN_REFUSAL_VEHICLE_ID';
 test.skip(!process.env.PMF_BASE_URL||!process.env.PMF_RUN_ID||process.env.PMF_UI_ALLOW_WRITES!=='1'||
   process.env.PMF_ALLOW_SIMULATED_FINANCIAL_EVENTS!=='1'||!credentials('SALE')||!credentials('ACCOUNTANT')||
   !process.env[orderKey]||!process.env[vehicleKey],
   'BLOCKED: write and financial flags, SALE/ACCOUNTANT, dedicated tagged loan order and vehicle required');
 const orderId=fixtureId(orderKey),vehicleId=fixtureId(vehicleKey),sessions={};
 try{
  sessions.sale=await login(browser,'SALE',testInfo);sessions.accountant=await login(browser,'ACCOUNTANT',testInfo);
  const sale=sessions.sale.page,accountant=sessions.accountant.page;
  const order=await taggedFixture(sale,'orders',orderId);await taggedFixture(sale,'vehicles',vehicleId);
  test.skip(order.purchaseType!=='bank_loan'||['cancelled','completed','delivered','closed'].includes(order.status),
   'BLOCKED: fixture must be an open bank-loan order');
  const summaryResponse=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}/summary`);expect(summaryResponse.status()).toBe(200);
  const summary=(await summaryResponse.json()).data;
  test.skip(summary.allocation?.vehicleId!==vehicleId&&summary.activeHold?.vehicleId!==vehicleId,
   'BLOCKED: the vehicle must be the test order active hold/allocation');
  const loanBefore=await accountant.request.get(`${baseUrl()}/api/v1/orders/${orderId}/bank-loan`);expect(loanBefore.status()).toBe(200);
  test.skip((await loanBefore.json()).data?.status!=='reviewing','BLOCKED: loan must be in reviewing state');
  await sale.goto(`${baseUrl()}/finance/loans`,{waitUntil:'domcontentloaded'});
  const saleAction=sale.locator(`.btn-update-loan[data-id="${orderId}"]`);
  await expect(saleAction).toBeVisible({timeout:30000});await saleAction.click();
  await expect(sale.locator('#modal-loan-status')).toBeVisible();
  await expect(sale.locator('#modal-loan-status option[value="rejected"]')).toHaveCount(0);
  await sale.locator('#pmf-modal-cancel-btn').click();
  await accountant.goto(`${baseUrl()}/finance/loans`,{waitUntil:'domcontentloaded'});
  const action=accountant.locator(`.btn-update-loan[data-id="${orderId}"]`);
  await expect(action).toBeVisible({timeout:30000});await action.click();
  await accountant.locator('#modal-loan-status').selectOption('rejected');
  await expect(accountant.locator('#modal-loan-reject-warning')).toBeVisible();
  await accountant.locator('#modal-loan-note').fill('');
  const writes=[];
  accountant.on('request',req=>{if(req.method()==='PUT'&&new URL(req.url()).pathname===`/api/v1/orders/${orderId}/bank-loan`)writes.push(req);});
  await accountant.locator('#pmf-modal-confirm-btn').click();
  await expect(accountant.getByText('Thiếu lý do từ chối',{exact:true})).toBeVisible();expect(writes).toHaveLength(0);
  await accountant.locator('#modal-loan-note').fill(`${process.env.PMF_RUN_ID} ngân hàng từ chối hồ sơ test`);
  const rejected=accountant.waitForResponse(r=>new URL(r.url()).pathname===`/api/v1/orders/${orderId}/bank-loan`&&r.request().method()==='PUT');
  await accountant.locator('#pmf-modal-confirm-btn').click();expect((await rejected).status()).toBe(200);
  const loan=await accountant.request.get(`${baseUrl()}/api/v1/orders/${orderId}/bank-loan`);expect(loan.status()).toBe(200);expect((await loan.json()).data.status).toBe('rejected');
  const cancelled=await sale.request.get(`${baseUrl()}/api/v1/orders/${orderId}`);expect(cancelled.status()).toBe(200);expect((await cancelled.json()).data.status).toBe('cancelled');
  const released=await sale.request.get(`${baseUrl()}/api/v1/vehicles/${vehicleId}`);expect(released.status()).toBe(200);expect((await released.json()).data.availabilityStatus).toBe('available');
 }finally{await Promise.all(Object.values(sessions).map(s=>s.context.close()));}
});
