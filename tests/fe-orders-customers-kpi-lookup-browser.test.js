'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ejs = require('ejs');
const { chromium } = require('@playwright/test');
const { createOrderStore } = require('../src/modules/orders/store');
const { createOrderService } = require('../src/modules/orders/service');
const { createCustomerStore } = require('../src/modules/customers/store');
const { createCustomerService } = require('../src/modules/customers/service');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function makeStaticRoute(routeMap) {
  return route => {
    const url = new URL(route.request().url());
    if (Object.prototype.hasOwnProperty.call(routeMap, url.pathname)) {
      return route.fulfill({ body: routeMap[url.pathname], contentType: 'text/html' });
    }
    if (url.pathname === '/js/api.js') {
      return route.fulfill({ body: '', contentType: 'text/javascript' });
    }
    const file = path.join(process.cwd(), 'public', decodeURIComponent(url.pathname));
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      return route.fulfill({ path: file });
    }
    return route.fulfill({ status: 404, body: '' });
  };
}

test('Unit: order and customer store/service return filtered summary while preserving exact meta keys', async () => {
  const orderQueries = [];
  const orderDb = {
    async query(sql, values) {
      orderQueries.push({ sql, values });
      if (sql.includes('count(*)')) {
        return {
          rows: [{
            total: 11,
            pending_deposit_count: 11,
            bank_loan_count: 4,
            ready_delivery_count: 2,
          }],
        };
      }
      return {
        rows: [{
          id: '11111111-1111-4111-8111-111111111111',
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          order_code: 'SO-001',
          customer_id: '22222222-2222-4222-8222-222222222222',
          deal_id: null,
          sale_id: '33333333-3333-4333-8333-333333333333',
          purchase_type: 'bank_loan',
          variant_id: '44444444-4444-4444-8444-444444444444',
          color_id: '55555555-5555-4555-8555-555555555555',
          sale_price: '900000000.00',
          status: 'pending_deposit',
          estimated_delivery_date: null,
          note: null,
          customer_name: 'Công ty Test',
          customer_type: 'company',
          variant_name: 'Ranger Wildtrak',
          color_name: 'Trắng',
          sale_name: 'Nguyễn Văn Sale',
        }],
      };
    },
    async transaction(fn) {
      return fn({});
    },
  };
  const orderService = createOrderService({
    store: createOrderStore(orderDb),
    db: orderDb,
    assertDependencies: async () => {},
    assertOrderChange: async () => {},
    executeIdempotent: async ({ run }) => run({}),
  });
  const orderResult = await orderService.list(
    { scope: { kind: 'all' }, canViewPrice: true, canEditPrice: true },
    { page: '2', pageSize: '10' }
  );
  assert.deepEqual(orderResult.meta, { page: 2, pageSize: 10, total: 11, totalPages: 2 });
  assert.deepEqual(orderResult.summary, {
    total: 11,
    pendingDepositCount: 11,
    bankLoanCount: 4,
    readyDeliveryCount: 2,
  });
  assert.equal(orderResult.data[0].customerName, 'Công ty Test');
  assert.equal(orderResult.data[0].variantName, 'Ranger Wildtrak');
  assert.equal(orderQueries[1].sql.includes('LEFT JOIN public.customers _c'), true);
  assert.equal(orderQueries[1].sql.includes('_c.phone'), false);

  const custQueries = [];
  const custDb = {
    async query(sql, values) {
      custQueries.push({ sql, values });
      if (sql.startsWith('SELECT count')) {
        return { rows: [{ total: 12, company_count: 5, individual_count: 7 }] };
      }
      return { rows: [] };
    },
  };
  const custService = createCustomerService({ store: createCustomerStore(custDb) });
  const custResult = await custService.list(
    { scope: { kind: 'all' }, visibleFields: ['phone'], writeFields: [] },
    { page: '2', pageSize: '10' }
  );
  assert.deepEqual(custResult.meta, { page: 2, pageSize: 10, total: 12, totalPages: 2 });
  assert.deepEqual(custResult.summary, {
    total: 12,
    companyCount: 5,
    individualCount: 7,
  });
  assert.equal(custQueries[0].sql.startsWith('SELECT count'), true);
});

test('Browser orders/index.ejs: KPI uses server summary across pages and resolves >100 customer & variant lookups', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const html = await ejs.renderFile('views/orders/index.ejs', {
    title: 'Đơn hàng',
    ssrAuth: { authenticated: false, capabilities: {} },
  });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    const orders = Array.from({ length: 11 }, (_, idx) => {
      const n = idx + 1;
      const isLast = n === 11;
      return {
        id: `ord-${n}`,
        createdAt: '2026-12-01T00:00:00Z',
        orderCode: `SO-2026-${String(n).padStart(3, '0')}`,
        customerId: isLast ? 'cust-105' : `cust-${n}`,
        saleId: 'sale-1',
        purchaseType: 'cash',
        variantId: isLast ? 'var-105' : `var-${n}`,
        colorId: 'col-1',
        salePrice: '900000000.00',
        status: 'pending_deposit',
        customerName: isLast ? 'Khách Hàng Vượt 100' : `Khách ${n}`,
        customerType: 'individual',
        variantName: isLast ? 'Ford Everest Platinum 105' : `Ranger ${n}`,
        colorName: 'Trắng',
        saleName: 'Sale Test',
      };
    });

    const customersFirst100 = Array.from({ length: 10 }, (_, i) => ({
      id: `cust-${i + 1}`,
      legalName: `Khách ${i + 1}`,
      phone: `09000000${i}`,
      customerType: 'individual',
    }));

    const extraCustomer105 = {
      id: 'cust-105',
      legalName: 'Khách Hàng Vượt 100',
      phone: '0987654105',
      customerType: 'individual',
    };

    const variantsPage1 = Array.from({ length: 100 }, (_, i) => ({
      id: `var-${i + 1}`,
      name: `Ranger ${i + 1}`,
    }));
    const variantsPage2 = [
      { id: 'var-105', name: 'Ford Everest Platinum 105' },
    ];

    window.__orderLookupCalls = { customerGet: [], variantPages: [] };
    window.pmfApi = {
      ensureSession: async () => ({ user: { id: 'sale-1' }, roles: ['sale'], permissions: [] }),
      getCapabilities: () => ({ canReadOrders: true, canCreateOrder: true, canReadCustomers: true }),
      getCustomers: async () => ({ data: customersFirst100, meta: { page: 1, pageSize: 100, total: 105, totalPages: 2 } }),
      getCustomer: async id => {
        window.__orderLookupCalls.customerGet.push(id);
        return { data: id === 'cust-105' ? extraCustomer105 : customersFirst100.find(c => c.id === id) || null };
      },
      getVehicleVariants: async q => {
        const p = Number(q?.page || 1);
        window.__orderLookupCalls.variantPages.push(p);
        return {
          data: p === 1 ? variantsPage1 : variantsPage2,
          meta: { page: p, pageSize: 100, total: 101, totalPages: 2 },
        };
      },
      getVehicleVariant: async id => ({
        data: id === 'var-105' ? { id: 'var-105', name: 'Ford Everest Platinum 105' } : null,
      }),
      getColors: async () => ({ data: [{ id: 'col-1', name: 'Trắng' }], meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 } }),
      getOrders: async q => {
        const p = Number(q?.page || 1);
        const pageSize = Number(q?.pageSize || 10);
        const slice = orders.slice((p - 1) * pageSize, p * pageSize);
        const summary = { total: 11, pendingDepositCount: 11, bankLoanCount: 0, readyDeliveryCount: 0 };
        return {
          data: slice,
          meta: { page: p, pageSize, total: 11, totalPages: 2 },
          raw: { data: slice, meta: { page: p, pageSize, total: 11, totalPages: 2 }, summary },
        };
      },
      getOrderSummary: async () => ({ data: null }),
      formatMoney: v => `${v} ₫`,
      formatApiError: e => e?.message || String(e),
      translateStatus: s => s,
    };
  });
  await page.route('http://preview.local/**', makeStaticRoute({ '/orders': html }));
  try {
    await page.goto('http://preview.local/orders');
    await page.waitForFunction(() => document.querySelectorAll('#orders-tbody tr').length === 10);
    const kpiPage1 = await page.locator('#kpi-pending-deposit').innerText();
    assert.match(kpiPage1.replace(/\s+/g, ' ').trim(), /^11\s*đơn$/);

    await page.locator('#orders-next-page').click();
    await page.waitForFunction(() => document.querySelectorAll('#orders-tbody tr').length === 1);
    const kpiPage2 = await page.locator('#kpi-pending-deposit').innerText();
    assert.match(kpiPage2.replace(/\s+/g, ' ').trim(), /^11\s*đơn$/);

    const rowText = await page.locator('#orders-tbody tr').first().innerText();
    assert.equal(rowText.includes('Khách Hàng Vượt 100'), true);
    assert.equal(rowText.includes('0987654105'), true);
    assert.equal(rowText.includes('Ford Everest Platinum 105'), true);
    assert.equal(rowText.includes('KH #'), false);
    assert.equal(rowText.includes('Phiên bản #'), false);
  } finally {
    await browser.close();
  }
});

test('Browser customers/index.ejs: KPI uses server summary across pages (5 company, 7 individual)', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const html = await ejs.renderFile('views/customers/index.ejs', {
    title: 'Khách hàng',
    ssrAuth: { authenticated: false, capabilities: {} },
  });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    const customers = Array.from({ length: 12 }, (_, idx) => ({
      id: `cust-${idx + 1}`,
      customerType: idx < 5 ? 'company' : 'individual',
      legalName: idx < 5 ? `Công ty ${idx + 1}` : `Cá nhân ${idx + 1}`,
      phone: `09010000${String(idx + 1).padStart(2, '0')}`,
      createdBy: 'sale-1',
      careStatus: null,
      careStatusNote: null,
    }));
    window.pmfApi = {
      ensureSession: async () => ({ user: { id: 'sale-1' }, roles: ['sale'], permissions: [] }),
      getCapabilities: () => ({ canReadCustomers: true, canWriteCustomers: true, canCreateOrder: true, isSale: true }),
      isOwner: () => true,
      getCustomers: async q => {
        const p = Number(q?.page || 1);
        const pageSize = Number(q?.pageSize || 10);
        const slice = customers.slice((p - 1) * pageSize, p * pageSize);
        const summary = { total: 12, companyCount: 5, individualCount: 7 };
        return {
          data: slice,
          meta: { page: p, pageSize, total: 12, totalPages: 2 },
          summary,
        };
      },
      formatApiError: e => e?.message || String(e),
      translateStatus: s => s,
    };
  });
  await page.route('http://preview.local/**', makeStaticRoute({ '/customers': html }));
  try {
    await page.goto('http://preview.local/customers');
    await page.waitForFunction(() => document.querySelectorAll('#customers-tbody tr').length === 10);
    assert.equal(await page.locator('#kpi-total-cust').innerText(), '12 Khách');
    assert.equal(await page.locator('#kpi-company-cust').innerText(), '5 Công Ty');
    assert.equal(await page.locator('#kpi-deal-cust').innerText(), '7 Cá Nhân');
    assert.equal(await page.locator('#kpi-won-cust').innerText(), '10 Hiển Thị');

    await page.locator('#btn-cust-next').click();
    await page.waitForFunction(() => document.querySelectorAll('#customers-tbody tr').length === 2);
    assert.equal(await page.locator('#kpi-total-cust').innerText(), '12 Khách');
    assert.equal(await page.locator('#kpi-company-cust').innerText(), '5 Công Ty');
    assert.equal(await page.locator('#kpi-deal-cust').innerText(), '7 Cá Nhân');
    assert.equal(await page.locator('#kpi-won-cust').innerText(), '2 Hiển Thị');
  } finally {
    await browser.close();
  }
});

test('Browser orders/create.ejs: paginates all available vehicles beyond first 100 into #vehicle-vin-select', { skip: !fs.existsSync(chrome), timeout: 30000 }, async () => {
  const html = await ejs.renderFile('views/orders/create.ejs', {
    title: 'Tạo đơn hàng',
    ssrAuth: { authenticated: false, capabilities: {} },
  });
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript(() => {
    const variantId = '33333333-3333-4333-8333-333333333333';
    const colorId = '44444444-4444-4444-8444-444444444444';
    const vehicles = Array.from({ length: 120 }, (_, i) => ({
      id: `veh-${i + 1}`,
      variantId,
      colorId,
      internalCode: `PMF-${String(i + 1).padStart(3, '0')}`,
      vin: `VIN${String(i + 1).padStart(14, '0')}`,
      location: 'Kho PMF',
      availabilityStatus: 'available',
      sourceStatus: 'Sẵn',
    }));
    window.__vehiclePagesCalled = [];
    window.pmfApi = {
      ensureSession: async () => ({ user: { id: 'sale-1', fullName: 'Sale 1' }, roles: ['sale'], permissions: [] }),
      getCapabilities: () => ({ canCreateOrder: true, canHoldVehicle: true, canReadCustomers: true }),
      getVehicleModels: async () => ({ data: [{ id: 'm1', name: 'Ranger' }], meta: { page: 1, totalPages: 1 } }),
      getVehicleVariants: async () => ({
        data: [{ id: variantId, modelId: 'm1', name: 'Ranger Wildtrak', catalogStatus: 'active' }],
        meta: { page: 1, totalPages: 1 },
      }),
      getColors: async () => ({ data: [{ id: colorId, name: 'Trắng', code: 'W' }], meta: { page: 1, totalPages: 1 } }),
      getVariantColors: async () => ({
        data: [{ variantId, colorId, approvedRetailPrice: '965000000.00', catalogStatus: 'active' }],
        meta: { page: 1, totalPages: 1 },
      }),
      getCustomers: async () => ({ data: [], meta: { page: 1, totalPages: 1 } }),
      getStock: async () => ({ data: { items: [{ variantId, colorId, available: 120, held: 0, incoming: 0 }] } }),
      getActiveVehicleHolds: async () => ({ data: [] }),
      getVehicles: async q => {
        const p = Number(q?.page || 1);
        const pageSize = Number(q?.pageSize || 100);
        window.__vehiclePagesCalled.push({ page: p, pageSize });
        return {
          data: vehicles.slice((p - 1) * pageSize, p * pageSize),
          meta: { page: p, pageSize, total: 120, totalPages: 2 },
        };
      },
      formatApiError: e => e?.message || String(e),
      formatMoney: v => `${v} ₫`,
      addMoney: (a, b) => String(Number(a || 0) + Number(b || 0)),
      subMoney: (a, b) => String(Number(a || 0) - Number(b || 0)),
      mulMoneyQty: (a, b) => String(Number(a || 0) * Number(b || 0)),
      compareMoney: (a, b) => Math.sign(Number(a || 0) - Number(b || 0)),
      formatDateVi: v => String(v || ''),
      normalizeRole: v => v,
      translateStatus: s => s,
    };
  });
  await page.route('http://preview.local/**', makeStaticRoute({ '/orders/create': html }));
  try {
    await page.goto('http://preview.local/orders/create?mode=waiting');
    await page.locator('#cust-name').waitFor({ state: 'visible' });
    await page.locator('#cust-name').fill('Nguyễn Văn Test');
    await page.locator('#cust-phone').fill('0901234567');
    await page.locator('#cust-idcard').fill('079099001234');
    await page.locator('#cust-address').fill('123 Nguyễn Văn Linh, Q7');
    await page.locator('#wizard-btn-next').click();
    await page.locator('#vehicle-model-select').waitFor({ state: 'visible' });
    await page.locator('#vehicle-model-select').selectOption('33333333-3333-4333-8333-333333333333');
    await page.waitForFunction(() => document.querySelectorAll('#vehicle-vin-select option').length === 121);

    const optionsInfo = await page.evaluate(() => {
      const sel = document.getElementById('vehicle-vin-select');
      const opts = Array.from(sel.options).map(o => ({ value: o.value, text: o.textContent }));
      return { count: opts.length, last: opts[opts.length - 1], calls: window.__vehiclePagesCalled };
    });
    assert.equal(optionsInfo.count, 121);
    assert.equal(optionsInfo.last.value, 'veh-120');
    assert.equal(optionsInfo.last.text.includes('PMF-120'), true);
    assert.deepEqual(optionsInfo.calls, [{ page: 1, pageSize: 100 }, { page: 2, pageSize: 100 }]);
  } finally {
    await browser.close();
  }
});
