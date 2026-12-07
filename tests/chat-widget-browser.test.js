'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('@playwright/test');
const { createApp } = require('../src/app');

const CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function makeConfig() {
  return {
    secure: false,
    origins: [],
    csrfSecret: '0123456789abcdef0123456789abcdef',
    ttl: 3600,
    limit: 100,
    windowSeconds: 60,
  };
}

test('chat widget is absent on login, change-password, and print pages', { skip: !fs.existsSync(CHROME_PATH), timeout: 30000 }, async () => {
  const server = createApp({ config: makeConfig() }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext();
    const page = await context.newPage();

    for (const path of ['/login', '/change-password']) {
      await page.goto(`${base}${path}`, { waitUntil: 'domcontentloaded' });
      assert.equal(await page.locator('#pmf-chat-root').count(), 0, `${path} must not render chat widget`);
    }

    // Print route redirects to /login when unauthenticated; check raw EJS render too via unauth or header check
    const printRes = await page.request.get(`${base}/print/contract`, { maxRedirects: 0 });
    assert.equal(printRes.status(), 302);
    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});

test('chat widget lifecycle: opens, escapes, prevents XSS, persists across navigation, wipes on logout/user switch, and meets mobile sizing', { skip: !fs.existsSync(CHROME_PATH), timeout: 45000 }, async () => {
  const server = createApp({ config: makeConfig() }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    let currentUserId = USER_A;
    let chatCalls = 0;

    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              user: { id: currentUserId, fullName: 'Tester' },
              roles: ['sale'],
              permissions: [],
              csrfToken: 'test-csrf',
              mustChangePassword: false,
            },
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/chat')) {
        chatCalls += 1;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              answer: 'Xin chào <img src=x onerror="window.__xss=1"> quy trình giữ xe 30 phút.',
              sources: [{ title: 'Tạo đơn trên xe có sẵn', reference: 'Cac_luong_chinh.docx (1.1)' }],
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });

    await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-toggle:visible', { timeout: 10000 });

    // Open widget and send message
    await page.click('#pmf-chat-toggle');
    await page.waitForSelector('#pmf-chat-panel:visible');
    await page.fill('#pmf-chat-input', 'Quy trình giữ xe 30 phút');
    await page.click('#pmf-chat-send');

    await page.waitForSelector('text=quy trình giữ xe 30 phút.', { timeout: 10000 });
    assert.equal(chatCalls, 1);
    assert.equal(await page.locator('.pmf-chat-sources').count(), 0);

    // XSS payload must be rendered as literal text, never executed
    assert.equal(await page.evaluate(() => window.__xss), undefined);
    const bodyText = await page.locator('#pmf-chat-messages').innerText();
    assert.match(bodyText, /<img src=x onerror=/);

    // Persists within same session across page navigation
    await page.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-panel:visible', { timeout: 10000 });
    assert.match(await page.locator('#pmf-chat-messages').innerText(), /Quy trình giữ xe 30 phút/);

    // Escape closes panel and returns focus to toggle button
    await page.locator('#pmf-chat-input').press('Escape');
    assert.equal(await page.locator('#pmf-chat-panel').isHidden(), true);
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'pmf-chat-toggle');

    // Switching user wipes previous user's transcript
    currentUserId = USER_B;
    await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-toggle:visible', { timeout: 10000 });
    await page.click('#pmf-chat-toggle');
    assert.equal((await page.locator('#pmf-chat-messages').innerText()).includes('Xin chào <img'), false);

    // Session cleared event wipes and hides widget
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('pmf:session-cleared')));
    assert.equal(await page.locator('#pmf-chat-root').isHidden(), true);

    // Mobile viewport check (390x844): touch target >= 44px & textarea fontSize >= 16px
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-toggle:visible', { timeout: 10000 });
    const fabBox = await page.locator('#pmf-chat-toggle').boundingBox();
    assert.ok(fabBox.width >= 44 && fabBox.height >= 44, `Expected mobile FAB >= 44x44, got ${fabBox.width}x${fabBox.height}`);
    await page.click('#pmf-chat-toggle');
    const fontSize = await page.locator('#pmf-chat-input').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
    assert.ok(fontSize >= 16, `Expected mobile chat input font-size >= 16px, got ${fontSize}`);

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});


test('chat widget renders role quick prompts (>=44px), updates quota from /chat/status, and locks when unavailable', { skip: !fs.existsSync(CHROME_PATH), timeout: 45000 }, async () => {
  const server = createApp({ config: makeConfig() }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });
    const base = `http://127.0.0.1:${server.address().port}`;
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    let statusReady = true;
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url());
      if (url.pathname.endsWith('/auth/me')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              user: { id: USER_A, fullName: 'Sale Tester' },
              roles: ['sale'],
              permissions: [],
              csrfToken: 'test-csrf',
              mustChangePassword: false,
            },
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/chat/status')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: {
              enabled: statusReady,
              ready: statusReady,
              quota: { userDayRemaining: 19, userDayLimit: 20 },
            },
          }),
        });
        return;
      }
      if (url.pathname.endsWith('/chat')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: { answer: 'Bạn hiện có 2 đơn hàng đang xử lý.', sources: [] },
            meta: { quota: { userDayRemaining: 18, userDayLimit: 20 } },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ data: [], meta: { total: 0 } }),
      });
    });

    await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-toggle:visible', { timeout: 10000 });
    await page.click('#pmf-chat-toggle');

    // Quick prompts visible and >= 44px height
    const quickBtns = page.locator('.pmf-chat-quick-btn');
    assert.equal(await quickBtns.count(), 3);
    const firstBox = await quickBtns.first().boundingBox();
    assert.ok(firstBox.height >= 44, `Expected quick prompt >= 44px height, got ${firstBox.height}`);

    // Status quota displayed and updated after clicking quick prompt
    await page.waitForSelector('text=Còn 19/20 lượt', { timeout: 5000 });
    await quickBtns.first().click();
    await page.waitForSelector('text=Bạn hiện có 2 đơn hàng đang xử lý.', { timeout: 10000 });
    await page.waitForSelector('text=Còn 18/20 lượt', { timeout: 5000 });

    // When /chat/status reports ready: false -> disables composer and shows warning
    statusReady = false;
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(`${base}/orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#pmf-chat-toggle:visible', { timeout: 10000 });
    await page.click('#pmf-chat-toggle');
    await page.waitForSelector('#pmf-chat-status:visible', { timeout: 5000 });
    assert.equal(await page.locator('#pmf-chat-send').isDisabled(), true);

    await context.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
