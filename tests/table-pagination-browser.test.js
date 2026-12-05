'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('@playwright/test');
const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

test('browser pagination preserves edits and exposes all rows', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const browser = await chromium.launch({ headless: true, executablePath: chrome });
  try {
    const page = await browser.newPage();
    await page.setContent('<style>tr[data-pmf-page-hidden] {display:none!important} nav[hidden] {display:none}</style><table><tbody id="dealer-import-rows"></tbody></table>');
    await page.addScriptTag({ path: path.join(process.cwd(), 'public/js/table-pagination.js') });
    await page.locator('#dealer-import-rows').evaluate(body => {
      body.innerHTML = Array.from({length: 21}, (_, i) => `<tr><td><input value="row-${i + 1}"></td></tr>`).join('');
    });
    await page.waitForFunction(() => document.querySelectorAll('#dealer-import-rows tr[data-pmf-page-hidden]').length === 11);
    assert.equal(await page.locator('#dealer-import-rows tr:visible').count(), 10);
    await page.locator('#dealer-import-rows input').first().fill('edited');
    await page.locator('[data-page-next]').click();
    assert.equal(await page.locator('#dealer-import-rows tr:visible').count(), 10);
    await page.locator('[data-page-next]').click();
    assert.equal(await page.locator('#dealer-import-rows tr:visible').count(), 1);
    await page.locator('[data-page-prev]').click();
    await page.locator('[data-page-prev]').click();
    assert.equal(await page.locator('#dealer-import-rows input').first().inputValue(), 'edited');
    assert.equal(await page.locator('#dealer-import-rows input').count(), 21);
  } finally { await browser.close(); }
});
