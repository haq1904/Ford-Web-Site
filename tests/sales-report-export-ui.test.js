'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { chromium } = require('@playwright/test');
const { createApp } = require('../src/app');
const { buildXlsxFromRows } = require('../src/modules/vehicles/import-xlsx');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const uid = '11111111-1111-4111-8111-111111111111';

test('Admin and Giám đốc export the selected date range once; Sale cannot export', {skip: !fs.existsSync(chrome), timeout: 60000}, async () => {
  const tokens = { admin: 'a'.repeat(43), manager: 'm'.repeat(43), sale: 's'.repeat(43) };
  const rolesByHash = Object.fromEntries(Object.entries(tokens).map(([role, token]) => [createHash('sha256').update(token).digest('hex'), role]));
  const store = {
    async getSession(hash) {
      const role = rolesByHash[hash];
      return role ? { id: role, username: role, full_name: role, is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600000).toISOString() } : null;
    },
    async getRolesAndPermissions(role) { return { roles: [role], permissions: [] }; },
  };
  const server = createApp({ config: { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 }, store }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath: chrome, headless: true});
    const base = `http://127.0.0.1:${server.address().port}`;
    const workbook = buildXlsxFromRows([['Giá bán xe đã bàn giao'], ['Xe', 'Giá'], ['Ranger', '951500000.00']], 'Bao cao');
    for (const role of ['admin', 'manager', 'sale']) {
      const ctx = await browser.newContext({acceptDownloads: true});
      try {
        await ctx.addCookies([{name: 'pmf_session', value: tokens[role], url: base}]);
        const page = await ctx.newPage();
        let calls = 0;
        let releaseFirst;
        const gate = new Promise(resolve => {releaseFirst = resolve;});
        const queries = [];
        await page.route('**/api/v1/**', async route => {
          const url = new URL(route.request().url());
          if (url.pathname.endsWith('/auth/me')) return route.fulfill({status: 200, contentType: 'application/json', body: JSON.stringify({data:{user:{id:uid,fullName:role},roles:[role],permissions:[],csrfToken:'test'}})});
          if (url.pathname.endsWith('/reports/sales/export')) {
            calls++;
            queries.push({from:url.searchParams.get('from'), to:url.searchParams.get('to')});
            if (calls === 1) {
              await gate;
              return route.fulfill({status:200, contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', body:workbook});
            }
            return route.fulfill({status:500, contentType:'application/json', body:JSON.stringify({error:{code:'INTERNAL_ERROR',message:'Lỗi xuất báo cáo thử nghiệm'}})});
          }
          if (url.pathname.endsWith('/reports/sales')) return route.fulfill({status:200, contentType:'application/json', body:JSON.stringify({data:{period:{from:'2026-01-01',to:'2026-12-31',timeZone:'Asia/Ho_Chi_Minh'},summary:{deliveredVehicles:1,deliveredSalesAmount:'951500000.00',missingCompletedAtCount:0},rows:[],byModel:[],byVariant:[],generatedAt:new Date().toISOString()}})});
          return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({data:[]})});
        });
        await page.goto(`${base}/reports/sales`, {waitUntil:'domcontentloaded'});
        await page.waitForFunction(() => document.querySelector('#kpi-sales-vehicles')?.innerText.includes('1 Xe'), {timeout:10000});
        const button = page.locator('#btn-export-sales');
        if (role === 'sale') {
          assert.equal(await button.isVisible(), false, 'Sale must not see the export button');
          assert.equal(calls, 0);
          continue;
        }
        await page.locator('#report-date-from').fill('2026-02-01');
        await page.locator('#report-date-to').fill('2026-02-28');
        await page.waitForFunction(() => document.querySelector('#report-date-to')?.value === '2026-02-28');
        await button.click();
        await page.waitForFunction(() => document.querySelector('#btn-export-sales')?.disabled === true);
        await page.evaluate(() => {const el=document.querySelector('#btn-export-sales');el.click();el.click();});
        assert.equal(calls, 1, `${role}: repeated clicks while pending must not send more requests`);
        const downloaded = page.waitForEvent('download');
        releaseFirst();
        const download = await downloaded;
        assert.match(download.suggestedFilename(), /\.xlsx$/);
        assert.deepEqual(fs.readFileSync(await download.path()), workbook);
        assert.deepEqual(queries[0], {from:'2026-02-01',to:'2026-02-28'});
        await page.waitForFunction(() => document.querySelector('#btn-export-sales')?.disabled === false);
        await button.click();
        await page.waitForFunction(() => document.querySelector('#reports-api-banner')?.style.display === 'block');
        assert.equal(calls, 2, `${role}: a later independent attempt is allowed`);
        assert.notEqual((await page.locator('#reports-api-banner').innerText()).trim(), '', 'server failure must be visible to user');
        assert.equal(await button.isDisabled(), false, 'button must recover after failure');
      } finally { await ctx.close(); }
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
