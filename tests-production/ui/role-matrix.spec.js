'use strict';
const { test, expect } = require('@playwright/test');
const { baseUrl, credentials, login } = require('./helpers');

// Read-only checks against the deployed site, with real authenticated sessions.
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.setTimeout(90000);
for (const [role, aliases, viewsInventory, managesVehicles] of [
  ['SALE', ['sale'], false, false], ['ACCOUNTANT', ['accountant', 'ketoan'], false, false],
  ['ADMIN', ['admin'], true, true], ['MANAGER', ['manager', 'quanly'], true, false],
  ['REGISTRATION', ['registration', 'dangky'], false, false],
]) {
  for (const [form, viewport] of [['desktop', {width: 1366, height: 900}], ['mobile', {width: 375, height: 812}]]) {
    test(`RB-INVENTORY-${role}-${form}: quyền kho nội bộ và tồn kho bán hàng`, async ({browser}, testInfo) => {
      test.skip(!process.env.PMF_BASE_URL || !credentials(role), `BLOCKED: ${role} credentials required`);
      const { context, page } = await login(browser, role, testInfo);
      try {
        const response = await page.request.get(`${baseUrl()}/api/v1/auth/me`);
        expect(response.status()).toBe(200);
        const roles = (await response.json()).data.roles.map(r => String(r).toLowerCase());
        expect(roles.length, 'Use a dedicated single-role test account').toBe(1);
        expect(aliases).toContain(roles[0]);
        await page.setViewportSize(viewport);
        for (let attempt = 0; attempt < 2; attempt++) {
          const inventoryResponse = attempt === 0
            ? await page.goto(`${baseUrl()}/vehicles`, {waitUntil: 'domcontentloaded'})
            : await page.reload({waitUntil: 'domcontentloaded'});
          expect(inventoryResponse.status()).toBe(viewsInventory ? 200 : 403);
          if (!viewsInventory) {
            await expect(page.getByRole('heading', {name: 'Không có quyền truy cập'})).toBeVisible();
            continue;
          }
          if (role === 'ADMIN') {
            await expect(page.getByText(/Tra Cứu Xe Tại Showroom Ford Khác/i)).toBeVisible();
            await expect(page.locator('#inventory-kpi-grid')).toHaveCount(0);
          } else {
            await expect(page.locator('#inventory-models')).toBeVisible();
            await expect(page.locator('#inventory-model-detail')).toBeHidden();
          }
        }
        if (role === 'ADMIN') {
          const adminStockResponse = await page.goto(`${baseUrl()}/stock`, {waitUntil: 'domcontentloaded'});
          expect(adminStockResponse.status()).toBe(200);
          await expect(page.locator('#btn-open-create-vehicle')).toBeVisible();
          await expect(page.locator('#btn-open-dealer-import')).toBeVisible();
        }
        if (role === 'SALE') {
          const stockResponse = await page.goto(`${baseUrl()}/stock`, {waitUntil: 'domcontentloaded'});
          expect(stockResponse.status()).toBe(200);
          await expect(page.getByRole('heading', {name: /Tồn Kho Bán Hàng/i})).toBeVisible();
          await expect(page.locator('#sales-model-grid')).toBeVisible();
          await expect(page.locator('#sales-detail')).toBeHidden();
          const saleMenu = page.locator('.pmf-role-section[data-role="sale"]');
          await expect(saleMenu.locator('a[href="/stock"]')).toHaveCount(1);
          await expect(saleMenu.locator('a[href="/vehicles"]')).toHaveCount(0);
          await expect(saleMenu.locator('a[href="/registration"]')).toHaveCount(0);
          await expect(saleMenu.locator('a[href="/handover"]')).toHaveCount(0);
        }
      } finally { await context.close(); }
    });
  }
}

const access = {
  SALE:         ['/orders/create', '/customers/check-deal', '/finance/receipts', '/finance/loans', '/finance/invoices', '/registration', '/registration/checklist', '/handover', '/handover/checklist', '/reports/sales'],
  ACCOUNTANT:   ['/ford-orders', '/finance/receipts', '/finance/loans', '/finance/invoices'],
  ADMIN:        ['/ford-orders', '/customers/check-deal', '/handover', '/handover/checklist', '/reports/sales'],
  MANAGER:      ['/ford-orders', '/customers/check-deal', '/finance/receipts', '/finance/loans', '/finance/invoices', '/registration', '/registration/checklist', '/handover', '/handover/checklist', '/reports/sales'],
  REGISTRATION: ['/registration', '/registration/checklist'],
};
const roleAliases = {SALE:['sale'],ACCOUNTANT:['accountant','ketoan'],ADMIN:['admin'],MANAGER:['manager','quanly'],REGISTRATION:['registration','dangky']};
const paths = [...new Set(Object.values(access).flat())];
for (const role of Object.keys(access)) {
  test(`RB-ROUTES-${role}: truy cập trực tiếp đúng trang theo role đơn`, async ({browser}, testInfo) => {
    test.skip(!process.env.PMF_BASE_URL || !credentials(role), `BLOCKED: ${role} credentials required`);
    const {context, page} = await login(browser, role, testInfo);
    try {
      const me = await page.request.get(`${baseUrl()}/api/v1/auth/me`);
      expect(me.status()).toBe(200);
      const roles = (await me.json()).data.roles.map(r => String(r).toLowerCase());
      expect(roles.length, 'Use a dedicated single-role test account').toBe(1);
      expect(roleAliases[role]).toContain(roles[0]);
      for (const path of paths) {
        const response = await page.goto(`${baseUrl()}${path}`, {waitUntil:'domcontentloaded'});
        expect(response.status(), `${role} ${path}`).toBe(access[role].includes(path) ? 200 : 403);
        if (!access[role].includes(path)) await expect(page.getByRole('heading', {name:'Không có quyền truy cập'})).toBeVisible();
      }
      for(const path of ['/','/vehicles','/stock','/customers','/orders','/approvals','/admin/profile']){
        const response=await page.goto(`${baseUrl()}${path}`,{waitUntil:'domcontentloaded'});
        const expected = path === '/vehicles' && !['ADMIN','MANAGER'].includes(role) ? 403 : 200;
        expect(response.status(),`${role} ${path} shared page`).toBe(expected);
      }
    } finally { await context.close(); }
  });
}

for(const role of ['SALE','MANAGER']){
  for(const [label,viewport] of [['desktop',{width:1366,height:900}],['mobile',{width:375,height:812}]]){
    test(`E04-${role}-${label}: không hiện action xác nhận thu và hóa đơn của Kế toán`,async({browser},testInfo)=>{
      test.skip(!process.env.PMF_BASE_URL||!credentials(role),`BLOCKED: ${role} credentials required`);
      const {context,page}=await login(browser,role,testInfo);
      try{
        const me=await page.request.get(`${baseUrl()}/api/v1/auth/me`);expect(me.status()).toBe(200);
        const roles=(await me.json()).data.roles.map(r=>String(r).toLowerCase());
        expect(roles).toHaveLength(1);expect(roleAliases[role]).toContain(roles[0]);
        await page.setViewportSize(viewport);
        for(const [path,ready,forbidden] of [
          ['/finance/receipts','#receipts-table-body',['.btn-confirm-receipt','.btn-reject-receipt','.btn-complete-refund']],
          ['/finance/invoices','#invoices-table-body',['.btn-issue-invoice','.btn-request-more-invoice','.btn-reject-invoice']],
        ]){
          const response=await page.goto(`${baseUrl()}${path}`,{waitUntil:'domcontentloaded'});expect(response.status()).toBe(200);
          await expect(page.locator(ready)).toBeVisible();
          await expect(page.locator(`${ready} .pmf-spinner`)).toHaveCount(0,{timeout:30000});
          for(const selector of forbidden)await expect(page.locator(selector)).toHaveCount(0);
          await page.reload({waitUntil:'domcontentloaded'});
          await expect(page.locator(ready)).toBeVisible();
          await expect(page.locator(`${ready} .pmf-spinner`)).toHaveCount(0,{timeout:30000});
          for(const selector of forbidden)await expect(page.locator(selector)).toHaveCount(0);
        }
      }finally{await context.close();}
    });
  }
}
