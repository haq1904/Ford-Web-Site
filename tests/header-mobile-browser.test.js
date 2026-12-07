'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
test('mobile header fits long account names and keeps full identity in the menu', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const name = 'Nguyễn Thị Phương Anh Hoàng Minh Châu';
  const roles = ['sale', 'manager', 'registration'];
  const html = await ejs.renderFile('views/partials/header.ejs', { ssrAuth: { authenticated: true, displayName: name, roles } });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  try {
    const page = await browser.newPage();
    for (const width of [320, 360, 375, 390, 414, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      await page.setContent(`<!doctype html><html><head></head><body><script>window.pmfApi={ensureSession:async()=>({user:{fullName:${JSON.stringify(name)}},roles:${JSON.stringify(roles)}})};</script><div id="pmf-noti-drawer-backdrop"></div>${html}</body></html>`);
      await page.addStyleTag({ path: path.join(process.cwd(), 'public/css/style.css') });
      await page.addStyleTag({ path: path.join(process.cwd(), 'public/css/components.css') });
      await page.locator('#nav-user-info').waitFor({ state: 'visible' });
      const geometry = await page.evaluate(() => {
        const box = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height }; };
        return { viewport: innerWidth, header: box('.pmf-header'), toggle: box('#pmf-sidebar-toggle-btn'), bell: box('#pmf-noti-bell-btn'), trigger: box('#nav-user-info'), name: box('#nav-user-name'), role: box('#nav-user-role-badge'), scroll: document.documentElement.scrollWidth };
      });
      assert.ok(geometry.scroll <= width, `horizontal overflow at ${width}`);
      assert.ok(geometry.toggle.right <= geometry.bell.left && geometry.bell.right <= geometry.trigger.left, `overlap at ${width}`);
      assert.ok(geometry.trigger.right <= width && geometry.trigger.height >= 44, `trigger clipped or too small at ${width}`);
      assert.ok(geometry.role.top >= geometry.name.bottom - 1, `identity is not stacked at ${width}`);
      await page.locator('#nav-user-info').click();
      assert.equal(await page.locator('#nav-user-info').getAttribute('aria-expanded'), 'true');
      assert.equal(await page.locator('#nav-user-full-name').textContent(), name);
      assert.match(await page.locator('#nav-user-full-roles').textContent(), /Bán hàng, Quản lý, Đăng ký/);
      const dropdown = await page.locator('#pmf-user-dropdown').boundingBox();
      assert.ok(dropdown.x >= 0 && dropdown.x + dropdown.width <= width + 1, `dropdown clipped at ${width}`);
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('#nav-user-info').getAttribute('aria-expanded'), 'false');
    }
  } finally { await browser.close(); }
});
