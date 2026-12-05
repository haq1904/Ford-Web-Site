'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
for (const [template, route, prefix, tbody] of [
  ['views/admin/users.ejs', '/admin/users', 'users', '#users-table-body'],
  ['views/registration/index.ejs', '/registration', 'reg', '#registrations-table-body'],
  ['views/handover/index.ejs', '/handover', 'handover', '#handover-table-body'],
]) {
  test(`${prefix} table paginates after filtering across all API pages`, { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
    const html = await ejs.renderFile(template, { title:'Test', ssrAuth:{ authenticated:false, capabilities:{} } });
    const browser = await chromium.launch({ executablePath:chrome, headless:true });
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const rows = Array.from({length:111}, (_,i) => ({
        id:`id-${i+1}`, username:`user-${i+1}`, fullName:`Người ${i+1}`, isActive:true, roles:['sale'],
        orderId:`id-${i+1}`, orderCode:`ORDER-${i+1}`, saleId:'sale', status:'pending', purchaseType:'cash',
      }));
      const paged = async q => {
        const matched = rows.filter(r => (!q?.q || `${r.username} ${r.fullName}`.toLowerCase().includes(q.q.toLowerCase())) && (q?.isActive === undefined || r.isActive === q.isActive));
        const size = q?.pageSize || 100, current = q?.page || 1;
        return {data:matched.slice((current-1)*size,current*size),meta:{total:matched.length,totalPages:Math.ceil(matched.length/size),page:current}};
      };
      window.pmfApi = {
        ensureSession:async()=>({user:{id:'sale'},roles:['sale'],permissions:['user.manage']}),
        hasPermission:()=>true, hasRole:r=>r==='sale', getCapabilities:()=>({canReadRegistration:true,canReadOrders:true,canReadHandover:true,canWriteHandover:true}),
        getUsers:paged,getOrders:paged,getRegistrationCases:paged,getRoles:async()=>({data:[]}),getPermissions:async()=>({data:[]}),
        getOrderHandover:async()=>({data:null}),getRegistrationChecklist:async()=>({data:[]}),
        formatApiError:e=>e.message||String(e),normalizeRole:r=>r,translateStatus:s=>s,
      };
    });
    await page.route('http://preview.local/**', route => {
      const url = new URL(route.request().url());
      if (url.pathname === routePath) return route.fulfill({body:html,contentType:'text/html'});
      if (url.pathname === '/js/api.js') return route.fulfill({body:'',contentType:'text/javascript'});
      const file = path.join(process.cwd(), 'public', decodeURIComponent(url.pathname));
      return fs.existsSync(file) && fs.statSync(file).isFile() ? route.fulfill({path:file}) : route.fulfill({status:404,body:''});
    });
    const routePath = route;
    try {
      await page.goto(`http://preview.local${route}`);
      await page.locator(`#${prefix}-page-info`).getByText(/Tổng 111 dòng/).waitFor();
      assert.equal(await page.locator(`${tbody} tr`).count(),10);
      await page.locator(`#${prefix}-page-next`).click();
      assert.equal(await page.locator(`${tbody} tr`).count(),10);
      await page.locator(`#${prefix}-page-prev`).click();
      const search = prefix==='users' ? '#user-search' : prefix==='reg' ? '#reg-search' : '#handover-search';
      await page.locator(search).fill(prefix==='users' ? 'user-111' : 'ORDER-111');
      await page.locator(`#${prefix}-page-info`).getByText(/Tổng 1 dòng/).waitFor();
      assert.equal(await page.locator(`${tbody} tr`).count(),1);
    } finally { await browser.close(); }
  });
}
