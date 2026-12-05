'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('payment list paginates and searches beyond the first API page', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const html = await ejs.renderFile('views/finance/receipts.ejs', { title: 'Test', ssrAuth: { authenticated: false, capabilities: {} } });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage();
  try {
    await page.addInitScript(() => {
      const orders = Array.from({length:101}, (_, i) => ({id:`order-${i}`,orderCode:`ORDER-${String(i).padStart(3,'0')}`,customerId:'customer-1',variantId:'variant-1',status:'new'}));
      const payments = orders.map((o,i) => ({id:`payment-${i}`,orderId:o.id,status:'pending',paymentType:'deposit',amount:'100.00'}));
      const paginate = (items, q={}) => ({data:items.slice(((q.page||1)-1)*(q.pageSize||100),(q.page||1)*(q.pageSize||100)),meta:{totalPages:Math.ceil(items.length/(q.pageSize||100)),total:items.length}});
      const caps={canReadPayments:true,canReadOrders:true,canReadCustomers:true,canReadOrderStep1:true,canReadRefunds:true,canConfirmPayments:true};
      window.pmfApi={getCapabilities:()=>caps,ensureSession:async()=>({user:{id:'sale'},roles:['accountant']}),getPaymentRequests:async q=>paginate(payments,q),getOrderApprovalQueue:async q=>paginate([],q),getRefundQueue:async q=>paginate([],q),getOrders:async q=>paginate(orders,q),getCustomers:async q=>paginate([{id:'customer-1',legalName:'Khách hàng'}],q),getVehicleVariants:async q=>paginate([{id:'variant-1',name:'Ranger'}],q),getOrder:async id=>({data:orders.find(o=>o.id===id)}),formatApiError:e=>e.message||String(e),formatMoney:v=>String(v),formatDateVi:v=>String(v||''),normalizeRole:r=>r};
    });
    await page.route('http://preview.local/**', route => {
      const u = new URL(route.request().url());
      if(u.pathname==='/finance/receipts') return route.fulfill({body:html,contentType:'text/html'});
      if(u.pathname==='/js/api.js') return route.fulfill({body:'',contentType:'text/javascript'});
      const file=path.join(process.cwd(),'public',decodeURIComponent(u.pathname));
      return fs.existsSync(file)&&fs.statSync(file).isFile()?route.fulfill({path:file}):route.fulfill({status:404,body:''});
    });
    await page.goto('http://preview.local/finance/receipts');
    await page.waitForFunction(() => document.getElementById('receipts-page-info')?.textContent.includes('101 dòng'));
    assert.equal(await page.locator('#receipts-table-body tr').count(),10);
    await page.locator('#receipts-next-page').click();
    assert.match(await page.locator('#receipts-page-info').innerText(),/Trang 2 \/ 11/);
    await page.locator('#receipt-search').fill('ORDER-100');
    assert.equal(await page.locator('#receipts-table-body tr').count(),1);
    assert.match(await page.locator('#receipts-table-body').innerText(),/ORDER-100/);
    assert.match(await page.locator('#receipts-page-info').innerText(),/Trang 1 \/ 1/);
  } finally { await browser.close(); }
});

test('invoice and loan lists show ten records and search the full result', { skip: !fs.existsSync(chrome), timeout: 40000 }, async () => {
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    for (const config of [
      {template:'views/finance/invoices.ejs',url:'/finance/invoices',body:'invoices-table-body',info:'invoices-page-info',next:'invoices-next-page',search:'invoice-search'},
      {template:'views/finance/loans.ejs',url:'/finance/loans',body:'loans-table-body',info:'loans-page-info',next:'loans-next-page',search:'loan-search'}
    ]) {
      const html=await ejs.renderFile(config.template,{title:'Test',ssrAuth:{authenticated:false,capabilities:{}}});
      const page=await browser.newPage();
      await page.addInitScript(() => {
        const orders=Array.from({length:21},(_,i)=>({id:`order-${i}`,orderCode:`ORDER-${String(i).padStart(3,'0')}`,customerId:'customer-1',variantId:'variant-1',status:'new',purchaseType:'bank_loan',salePrice:'100.00',saleId:'sale'}));
        const requests=orders.map((o,i)=>({id:`invoice-${i}`,orderId:o.id,status:'pending'}));
        const paginate=(items,q={})=>({data:items.slice(((q.page||1)-1)*(q.pageSize||100),(q.page||1)*(q.pageSize||100)),meta:{totalPages:Math.ceil(items.length/(q.pageSize||100)),total:items.length}});
        const caps={canReadLoans:true,canReadInvoices:true,canReadOrders:true,canReadCustomers:true,canReadPayments:true,isSale:false};
        window.pmfApi={getCapabilities:()=>caps,ensureSession:async()=>({user:{id:'sale'},roles:['accountant']}),getInvoiceRequests:async q=>paginate(requests,q),getOrders:async q=>paginate(orders,q),getCustomers:async q=>paginate([{id:'customer-1',legalName:'Khách hàng'}],q),getVehicleVariants:async q=>paginate([{id:'variant-1',name:'Ranger'}],q),getPaymentRequests:async q=>paginate([],q),getBankLoan:async()=>({data:null}),getOrderSummary:async id=>({data:{order:orders.find(o=>o.id===id)}}),requestRaw:async()=>({data:[]}),formatApiError:e=>e.message||String(e),formatMoney:v=>String(v),formatDateVi:v=>String(v||''),normalizeRole:r=>r};
      });
      await page.route('http://preview.local/**',route=>{const u=new URL(route.request().url());if(u.pathname===config.url)return route.fulfill({body:html,contentType:'text/html'});if(u.pathname==='/js/api.js')return route.fulfill({body:'',contentType:'text/javascript'});const f=path.join(process.cwd(),'public',decodeURIComponent(u.pathname));return fs.existsSync(f)&&fs.statSync(f).isFile()?route.fulfill({path:f}):route.fulfill({status:404,body:''});});
      await page.goto('http://preview.local'+config.url);
      await page.waitForFunction(id => document.getElementById(id)?.textContent.includes('21 '),config.info);
      assert.equal(await page.locator('#'+config.body+' tr').count(),10,config.url);
      await page.locator('#'+config.next).click();
      assert.match(await page.locator('#'+config.info).innerText(),/Trang 2 \/ 3/);
      await page.locator('#'+config.search).fill('ORDER-020');
      assert.equal(await page.locator('#'+config.body+' tr').count(),1);
      assert.match(await page.locator('#'+config.body).innerText(),/ORDER-020/);
      await page.close();
    }
  } finally { await browser.close(); }
});
