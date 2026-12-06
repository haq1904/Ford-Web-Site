'use strict';

const { expect } = require('@playwright/test');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLES = ['SALE', 'SALE_B', 'ACCOUNTANT', 'ADMIN', 'MANAGER', 'REGISTRATION', 'REGISTRATION_B', 'USER_MANAGE', 'ADMIN_NO_MANAGE'];

function baseUrl() {
  const raw = process.env.PMF_BASE_URL;
  if (!raw) throw new Error('BLOCKED: set PMF_BASE_URL to the production HTTPS origin');
  let url;
  try { url = new URL(raw); } catch { throw new Error('BLOCKED: PMF_BASE_URL is not a valid URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('BLOCKED: PMF_BASE_URL must be an HTTPS origin without credentials or path');
  }
  const hostname = url.hostname.toLowerCase();
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || hostname.startsWith('127.')) {
    throw new Error('BLOCKED: PMF_BASE_URL must not use a loopback host');
  }
  return url.origin;
}

function credentials(role) {
  if (!ROLES.includes(role)) throw new Error('Unknown role');
  const username = process.env[`PMF_${role}_USERNAME`];
  const password = process.env[`PMF_${role}_PASSWORD`];
  return username && password ? { username, password } : null;
}

function fixtureId(name) {
  const value = process.env[name];
  if (!value) return null;
  if (!UUID.test(value)) throw new Error(`BLOCKED: ${name} must be a UUID`);
  return value;
}

function testTag() {
  const value = process.env.PMF_RUN_ID;
  // The full tag must be pre-applied to the fixture's server-side note. A
  // generic TEST string must never be enough to claim production data.
  if (!value || !/^(?:TEST|MANUAL)-[A-Za-z0-9_-]{4,40}$/.test(value)) {
    throw new Error('BLOCKED: set a unique PMF_RUN_ID beginning TEST- or MANUAL-');
  }
  return value;
}

async function login(browser, role, testInfo) {
  const auth = credentials(role);
  if (!auth) throw new Error(`BLOCKED: missing credentials for ${role}`);
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await page.route(
      url => url.pathname === '/login' && (url.searchParams.has('username') || url.searchParams.has('password')),
      route => route.abort('blockedbyclient'),
    );
    await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/auth/me', { timeout: 30000 }).catch(() => null),
      page.goto(`${baseUrl()}/login`, { waitUntil: 'load', timeout: 60000 }),
    ]);
    await page.locator('#username').fill(auth.username);
    await page.locator('#password').fill(auth.password);
    await Promise.all([
      page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/auth/login' && r.method() === 'POST', { timeout: 30000 }),
      page.waitForURL(url => url.pathname !== '/login', { timeout: 30000 }),
      page.locator('#login-form button[type="submit"]').click(),
    ]);
    await expect(page).not.toHaveURL(/\/change-password(?:\?|$)/);
    // A successful page redirect is not enough to identify an active session.
    const me = await page.request.get(`${baseUrl()}/api/v1/auth/me`);
    expect(me.status(), `${role}: active session must be readable`).toBe(200);
    const data = (await me.json()).data;
    const aliases = { SALE:['sale'], SALE_B:['sale'], ACCOUNTANT:['accountant','ketoan'], ADMIN:['admin'], MANAGER:['manager','quanly'], REGISTRATION:['registration','dangky'], REGISTRATION_B:['registration','dangky'], USER_MANAGE:['sale'], ADMIN_NO_MANAGE:['admin'] };
    const roles = Array.isArray(data?.roles) ? data.roles.map(x => String(x).toLowerCase()) : [];
    expect(roles.some(x => aliases[role].includes(x)), `${role}: account must have the intended role`).toBe(true);
    if (process.env.PMF_SAVE_TRACE === '1') {
      if (!testInfo) throw new Error('Trace requires Playwright testInfo');
      // Explicitly start after login: do not record the password-entry action.
      // Snapshots may still contain private data, so traces are opt-in.
      await context.tracing.start({screenshots:true,snapshots:true});
      const close = context.close.bind(context);
      context.close = async () => {
        try { await context.tracing.stop({path:testInfo.outputPath(`trace-${role.toLowerCase()}.zip`)}); }
        finally { await close(); }
      };
    }
    return { context, page };
  } catch (error) {
    await context.close();
    throw error;
  }
}

async function taggedFixture(page, resource, id) {
  if (!['orders', 'vehicles'].includes(resource) || !UUID.test(id)) throw new Error('Invalid fixture');
  const response = await page.request.get(`${baseUrl()}/api/v1/${resource}/${id}`);
  expect(response.status(), `Cannot read tagged ${resource} fixture`).toBe(200);
  const payload = await response.json();
  const note = payload?.data?.note;
  if (typeof note !== 'string' || !note.includes(testTag())) {
    throw new Error(`BLOCKED: ${resource} fixture is not tagged with PMF_RUN_ID`);
  }
  return payload.data;
}

async function openOrder(page, orderId) {
  await page.goto(`${baseUrl()}/orders/${orderId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#order-detail-main')).toHaveAttribute('data-order-id', orderId);
  await expect(page.locator('#approvals-section-body .pmf-step-tracker')).toBeVisible({ timeout: 30000 });
}

async function openSalesStockVehicle(page, vehicle) {
  const response = await page.request.get(`${baseUrl()}/api/v1/vehicle-variants/${encodeURIComponent(vehicle.variantId)}`);
  expect(response.status(), 'Vehicle variant must be readable').toBe(200);
  const variant = (await response.json()).data;
  expect(variant.modelId, 'Vehicle variant must identify its model').toBeTruthy();
  await page.goto(`${baseUrl()}/stock`, { waitUntil: 'domcontentloaded' });
  const model = page.locator(`.sales-model-tile[data-line-id="${variant.modelId}"]`);
  await expect(model).toBeVisible({ timeout: 30000 });
  await model.click();
  const filter = page.locator('#sales-code-filter');
  await expect(filter).toBeVisible();
  await filter.fill(vehicle.internalCode);
  await page.locator('#sales-filter-apply').click();
}

module.exports = { baseUrl, credentials, fixtureId, testTag, login, taggedFixture, openOrder, openSalesStockVehicle };
