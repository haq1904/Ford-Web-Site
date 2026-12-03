'use strict';
const {test,expect}=require('@playwright/test');
const {baseUrl,credentials,login}=require('./helpers');

test.use({trace:'off',screenshot:'off',video:'off'});
test.setTimeout(120000);

test('E08: lỗi mạng dashboard hiện lỗi và phục hồi sau tải lại',async({browser},testInfo)=>{
 test.skip(!process.env.PMF_BASE_URL||!credentials('SALE'),'BLOCKED: production origin and SALE account required');
 const {context,page}=await login(browser,'SALE',testInfo);
 const endpoint=url=>url.pathname==='/api/v1/dashboard';
 try {
  // Fault injection aborts one request; no simulated API response or local server is used.
  await page.route(endpoint,route=>route.abort('failed'));
  await page.goto(`${baseUrl()}/`,{waitUntil:'domcontentloaded'});
  await expect(page.locator('#priority-queue-count')).toHaveText('Lỗi tải',{timeout:30000});
  await expect(page.locator('#priority-queue-list')).toBeVisible();
  await page.unroute(endpoint);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/dashboard'&&r.request().method()==='GET',{timeout:30000});
  await page.reload({waitUntil:'domcontentloaded'});
  expect((await response).status(),'dashboard must recover from the injected failure').toBe(200);
  await expect(page.locator('#priority-queue-count')).not.toHaveText('Lỗi tải',{timeout:30000});
 } finally {await context.close();}
});

test('E08: lỗi tải phiếu thu không biến thành danh sách rỗng hay thành công giả',async({browser},testInfo)=>{
 test.skip(!process.env.PMF_BASE_URL||!credentials('ACCOUNTANT'),'BLOCKED: production origin and ACCOUNTANT account required');
 const {context,page}=await login(browser,'ACCOUNTANT',testInfo);
 const endpoint=url=>url.pathname==='/api/v1/payment-requests';
 try{
  await page.route(endpoint,route=>route.request().method()==='GET'?route.abort('failed'):route.continue());
  await page.goto(`${baseUrl()}/finance/receipts`,{waitUntil:'domcontentloaded'});
  await expect(page.locator('#receipts-table-body')).toContainText('Không tải được dữ liệu thu tiền',{timeout:30000});
  await expect(page.locator('.btn-confirm-receipt')).toHaveCount(0);
  await page.unroute(endpoint);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/payment-requests'&&r.request().method()==='GET',{timeout:30000});
  await page.reload({waitUntil:'domcontentloaded'});expect((await response).status()).toBe(200);
  await expect(page.locator('#receipts-table-body')).not.toContainText('Không tải được dữ liệu thu tiền',{timeout:30000});
 }finally{await context.close();}
});

test('E08: lỗi tải hóa đơn hiển thị lỗi và khôi phục khi tải lại',async({browser},testInfo)=>{
 test.skip(!process.env.PMF_BASE_URL||!credentials('ACCOUNTANT'),'BLOCKED: production origin and ACCOUNTANT account required');
 const {context,page}=await login(browser,'ACCOUNTANT',testInfo);
 const endpoint=url=>url.pathname==='/api/v1/invoice-requests';
 try{
  await page.route(endpoint,route=>route.request().method()==='GET'?route.abort('failed'):route.continue());
  await page.goto(`${baseUrl()}/finance/invoices`,{waitUntil:'domcontentloaded'});
  await expect(page.locator('#invoices-table-body')).toContainText('Không tải được dữ liệu hóa đơn',{timeout:30000});
  await expect(page.locator('.btn-issue-invoice')).toHaveCount(0);
  await page.unroute(endpoint);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/v1/invoice-requests'&&r.request().method()==='GET',{timeout:30000});
  await page.reload({waitUntil:'domcontentloaded'});expect((await response).status()).toBe(200);
  await expect(page.locator('#invoices-table-body')).not.toContainText('Không tải được dữ liệu hóa đơn',{timeout:30000});
 }finally{await context.close();}
});
