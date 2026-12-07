'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const express = require('express');
const { chromium } = require('@playwright/test');

const ROOT = path.join(__dirname, '..');
const CHROME_PATH = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const HAS_CHROME = fs.existsSync(CHROME_PATH);

function buildMockFixtures() {
  const models = [
    { id: 'model-ranger', code: 'RGR', name: 'Ford Ranger', catalogStatus: 'active', isActive: true },
    { id: 'model-everest', code: 'EVR', name: 'Ford Everest', catalogStatus: 'active', isActive: true },
  ];
  const colors = [
    { id: 'color-a', code: 'TRG', name: 'Trắng Tuyết', isActive: true },
    { id: 'color-b', code: 'DEN', name: 'Đen Huyền', isActive: true },
  ];
  const variants = [
    { id: 'variant-a', modelId: 'model-ranger', modelCode: 'RGR-WT-A', name: 'Ranger Wildtrak Alpha', catalogStatus: 'active', isActive: true },
    { id: 'variant-b', modelId: 'model-everest', modelCode: 'EVR-TIT-B', name: 'Everest Titanium Beta', catalogStatus: 'active', isActive: true },
  ];
  const variantColors = [
    { id: 'vc-a', variantId: 'variant-a', colorId: 'color-a', wsPrice: '800000000.00', catalogStatus: 'active', isActive: true },
    { id: 'vc-b', variantId: 'variant-b', colorId: 'color-b', wsPrice: '900000000.00', catalogStatus: 'active', isActive: true },
  ];

  const batches = Array.from({ length: 15 }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(2, '0');
    return {
      id: `ford-req-${num}`,
      requestNumber: `PMF-FORD-2026-${padded}`,
      requestDate: `2026-04-${padded}`,
      status: num === 1 ? 'draft' : (num % 2 === 0 ? 'approved' : 'submitted'),
      createdBy: 'Quản trị viên',
      note: num === 1 ? 'Phiếu nháp chỉnh sửa' : `Đợt đặt xe số ${num}`,
      exportedAt: null,
      items: [
        {
          variantId: 'variant-a',
          colorId: 'color-a',
          quantity: 2,
          wsPrice: '800000000.00',
          modelCodeSnapshot: 'RGR-WT-A',
          modelDescriptionSnapshot: 'Ranger Wildtrak Alpha',
          colorCodeSnapshot: 'TRG',
          colorDescriptionSnapshot: 'Trắng Tuyết',
        },
        {
          variantId: 'variant-b',
          colorId: 'color-b',
          quantity: 1,
          wsPrice: '900000000.00',
          modelCodeSnapshot: 'EVR-TIT-B',
          modelDescriptionSnapshot: 'Everest Titanium Beta',
          colorCodeSnapshot: 'DEN',
          colorDescriptionSnapshot: 'Đen Huyền',
        },
      ],
      total: '2500000000.00',
    };
  });

  const vehicles = Array.from({ length: 25 }, (_, idx) => {
    const num = idx + 1;
    const padded = String(num).padStart(3, '0');
    return {
      id: `veh-${num}`,
      internalCode: `VEH-${padded}`,
      vin: `VIN00000000000${padded}`,
      availabilityStatus: 'available',
      variantId: 'variant-a',
      colorId: 'color-a',
    };
  });

  return { models, colors, variants, variantColors, batches, vehicles };
}

async function startBrowserTestServer() {
  const fixtures = buildMockFixtures();
  const recorded = {
    createdFordOrders: [],
    updatedFordOrders: [],
    createdProposals: [],
    vehicleQueries: [],
  };

  const adminSsrAuth = {
    authenticated: true,
    userId: 'admin-1',
    role: 'admin',
    roles: ['admin'],
    permissions: ['user.manage'],
    canManageUsers: true,
    displayName: 'Quản trị viên',
    mustChangePassword: false,
    capabilities: {
      canViewFordOrders: true,
      canManageFordOrders: true,
      canDecideFordOrders: false,
      canHoldVehicle: false,
      canCreateOrder: false,
      canReadApprovalsOrders: true,
      canReadProposals: true,
      canDecideProposals: true,
      isAdmin: true,
    },
  };

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));
  app.use(express.json());
  app.use(express.static(path.join(ROOT, 'public')));

  app.get('/stock', (_req, res) => {
    res.render('vehicles/stock', { title: 'Tồn Kho Bán Hàng', ssrAuth: adminSsrAuth });
  });
  app.get('/ford-orders', (_req, res) => {
    res.render('vehicles/ford-orders', { title: 'Đặt Xe Nhà Máy', ssrAuth: adminSsrAuth });
  });
  app.get('/approvals', (_req, res) => {
    res.render('management/approvals', { title: 'Duyệt Ngoại Lệ', ssrAuth: adminSsrAuth });
  });

  app.get('/api/v1/auth/me', (_req, res) => {
    res.json({
      data: {
        user: { id: 'admin-1', displayName: 'Quản trị viên', fullName: 'Quản trị viên' },
        roles: ['admin'],
        permissions: ['user.manage'],
        capabilities: adminSsrAuth.capabilities,
        csrfToken: 'test-csrf-token',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        mustChangePassword: false,
      },
    });
  });

  app.get('/api/v1/notifications/unread-count', (_req, res) => res.json({ data: { unreadCount: 0 } }));
  app.get('/api/v1/notifications', (_req, res) => res.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }));
  app.get('/api/v1/events/stream', (_req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.write(': ok\n\n');
    res.end();
  });

  app.get('/api/v1/stock', (_req, res) => {
    res.json({ data: [], summary: { available: 0, holding: 0, allocated: 0, total: 0 }, meta: { page: 1, pageSize: 50, total: 0, totalPages: 1 } });
  });
  app.get('/api/v1/vehicle-models', (_req, res) => res.json({ data: fixtures.models, meta: { page: 1, pageSize: 100, total: fixtures.models.length, totalPages: 1 } }));
  app.get('/api/v1/vehicle-variants', (_req, res) => res.json({ data: fixtures.variants, meta: { page: 1, pageSize: 100, total: fixtures.variants.length, totalPages: 1 } }));
  app.get('/api/v1/colors', (_req, res) => res.json({ data: fixtures.colors, meta: { page: 1, pageSize: 100, total: fixtures.colors.length, totalPages: 1 } }));
  app.get('/api/v1/variant-colors', (_req, res) => res.json({ data: fixtures.variantColors, meta: { page: 1, pageSize: 100, total: fixtures.variantColors.length, totalPages: 1 } }));

  app.get('/api/v1/ford-order-requests', (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = 10;
    const total = fixtures.batches.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const slice = fixtures.batches.slice((page - 1) * pageSize, page * pageSize).map(b => ({
      id: b.id,
      requestNumber: b.requestNumber,
      requestDate: b.requestDate,
      status: b.status,
      createdBy: b.createdBy,
      note: b.note,
      exportedAt: b.exportedAt,
    }));
    res.json({ data: slice, meta: { page, pageSize, total, totalPages } });
  });

  app.get('/api/v1/ford-order-requests/:id', (req, res) => {
    const item = fixtures.batches.find(b => b.id === req.params.id);
    if (!item) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } });
    res.setHeader('ETag', `W/"ford-${item.id}-v1"`);
    return res.json({ data: item });
  });

  app.post('/api/v1/ford-order-requests', (req, res) => {
    recorded.createdFordOrders.push(req.body);
    return res.status(201).json({ data: { id: 'ford-req-new', requestNumber: 'PMF-FORD-2026-NEW', ...req.body } });
  });

  app.patch('/api/v1/ford-order-requests/:id', (req, res) => {
    recorded.updatedFordOrders.push({ id: req.params.id, ifMatch: req.get('If-Match'), body: req.body });
    return res.json({ data: { id: req.params.id, requestNumber: 'PMF-FORD-2026-01', ...req.body } });
  });

  app.get('/api/v1/vehicles', (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const pageSize = Math.max(1, parseInt(req.query.pageSize, 10) || 20);
    const q = String(req.query.q || '').trim().toLowerCase();
    recorded.vehicleQueries.push({ page, pageSize, q, availabilityStatus: req.query.availabilityStatus || '' });
    const filtered = q
      ? fixtures.vehicles.filter(v => v.internalCode.toLowerCase().includes(q) || v.vin.toLowerCase().includes(q))
      : fixtures.vehicles;
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const slice = filtered.slice((page - 1) * pageSize, page * pageSize);
    res.json({ data: slice, meta: { page, pageSize, total, totalPages } });
  });

  app.post('/api/v1/vehicles/:id/proposals', (req, res) => {
    recorded.createdProposals.push({ vehicleId: req.params.id, body: req.body });
    return res.status(201).json({ data: { id: `prop-${req.params.id}`, vehicleId: req.params.id, status: 'pending' } });
  });

  app.get('/api/v1/order-approval-queue', (_req, res) => res.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }));
  app.get('/api/v1/vehicle-proposal-queue', (_req, res) => res.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }));
  app.get('/api/v1/order-deletion-requests', (_req, res) => res.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }));
  app.get('/api/v1/refund-requests', (_req, res) => res.json({ data: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }));

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    recorded,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

test('Mobile dealer import modal footer buttons stay inside dialog and viewport without horizontal overflow', { skip: !HAS_CHROME, timeout: 60000 }, async () => {
  const server = await startBrowserTestServer();
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const viewports = [
      { width: 320, height: 568 },
      { width: 360, height: 740 },
      { width: 390, height: 844 },
      { width: 430, height: 932 },
      { width: 390, height: 480 },
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: vp });
      const page = await context.newPage();
      try {
        await page.goto(`${server.baseUrl}/stock`, { waitUntil: 'domcontentloaded' });
        await page.locator('#btn-open-dealer-import').waitFor({ state: 'visible' });
        await page.locator('#btn-open-dealer-import').click();
        await page.locator('#modal-dealer-import.is-open').waitFor({ state: 'visible' });
        await page.waitForFunction(() => {
          const dlg = document.querySelector('#modal-dealer-import .pmf-modal-dialog');
          if (!dlg) return false;
          const t = getComputedStyle(dlg).transform;
          return t === 'none' || t === 'matrix(1, 0, 0, 1, 0, 0)';
        });

        const check = await page.evaluate(() => {
          const dialog = document.querySelector('#modal-dealer-import .pmf-modal-dialog').getBoundingClientRect();
          const ids = ['dealer-import-cancel', 'dealer-import-revalidate', 'dealer-import-commit'];
          const buttons = ids.map(id => {
            const el = document.getElementById(id);
            const r = el.getBoundingClientRect();
            return {
              id,
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              height: r.height,
              width: r.width,
            };
          });
          return {
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            dialog: { left: dialog.left, right: dialog.right, top: dialog.top, bottom: dialog.bottom },
            buttons,
          };
        });

        assert.ok(check.scrollWidth <= vp.width, `Expected no horizontal overflow at ${vp.width}x${vp.height}, got scrollWidth=${check.scrollWidth}`);
        for (const btn of check.buttons) {
          assert.ok(btn.height >= 44, `Button ${btn.id} height ${btn.height} < 44 at ${vp.width}x${vp.height}`);
          assert.ok(
            btn.left >= check.dialog.left - 1 &&
            btn.right <= check.dialog.right + 1 &&
            btn.top >= check.dialog.top - 1 &&
            btn.bottom <= check.dialog.bottom + 1,
            `Button ${btn.id} escaped dialog at ${vp.width}x${vp.height}: btn=${JSON.stringify(btn)}, dialog=${JSON.stringify(check.dialog)}`
          );
          assert.ok(
            btn.left >= 0 &&
            btn.right <= check.viewportWidth + 1 &&
            btn.top >= 0 &&
            btn.bottom <= check.viewportHeight + 1,
            `Button ${btn.id} escaped viewport at ${vp.width}x${vp.height}: btn=${JSON.stringify(btn)}`
          );
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Ford orders create and edit modals preserve filtered-out row quantities and prices on save', { skip: !HAS_CHROME, timeout: 60000 }, async () => {
  const server = await startBrowserTestServer();
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(`${server.baseUrl}/ford-orders`, { waitUntil: 'domcontentloaded' });
      await page.locator('#btn-open-create-ford-order').waitFor({ state: 'visible' });
      await page.waitForFunction(() => document.querySelectorAll('#ford-orders-tbody tr').length === 10);

      // Create modal flow while filtering
      await page.locator('#btn-open-create-ford-order').click();
      await page.locator('#modal-create-ford-order.is-open').waitFor({ state: 'visible' });

      const qtyInputA = page.locator('#create-ford-order-tbody .batch-qty-input[data-variant-id="variant-a"][data-color-id="color-a"]');
      await qtyInputA.waitFor({ state: 'visible' });
      await qtyInputA.fill('2');

      await page.locator('#create-ford-item-filter').fill('Everest');
      await page.waitForFunction(() => document.querySelectorAll('#create-ford-order-tbody .batch-qty-input').length === 1);

      const qtyInputB = page.locator('#create-ford-order-tbody .batch-qty-input[data-variant-id="variant-b"][data-color-id="color-b"]');
      await qtyInputB.fill('3');

      assert.equal(await page.locator('#modal-total-qty').textContent(), '5 Xe');

      await page.locator('#btn-submit-create-ford-order').click();
      await page.waitForFunction(() => !document.getElementById('modal-create-ford-order').classList.contains('is-open'));

      assert.equal(server.recorded.createdFordOrders.length, 1);
      const createdPayload = server.recorded.createdFordOrders[0];
      assert.deepEqual(createdPayload.items, [
        { variantId: 'variant-a', colorId: 'color-a', quantity: 2, wsPrice: '800000000.00' },
        { variantId: 'variant-b', colorId: 'color-b', quantity: 3, wsPrice: '900000000.00' },
      ]);

      // Edit modal flow while filtering
      await page.locator('.btn-edit-batch[data-id="ford-req-1"]').click();
      await page.locator('#modal-create-ford-order.is-open').waitFor({ state: 'visible' });
      assert.equal(await page.locator('#modal-total-qty').textContent(), '3 Xe');

      await page.locator('#create-ford-item-filter').fill('Everest');
      await page.waitForFunction(() => document.querySelectorAll('#create-ford-order-tbody .batch-qty-input').length === 1);

      const editQtyB = page.locator('#create-ford-order-tbody .batch-qty-input[data-variant-id="variant-b"][data-color-id="color-b"]');
      await editQtyB.fill('4');
      assert.equal(await page.locator('#modal-total-qty').textContent(), '6 Xe');

      await page.locator('#btn-submit-create-ford-order').click();
      await page.waitForFunction(() => !document.getElementById('modal-create-ford-order').classList.contains('is-open'));

      assert.equal(server.recorded.updatedFordOrders.length, 1);
      const updated = server.recorded.updatedFordOrders[0];
      assert.equal(updated.id, 'ford-req-1');
      assert.deepEqual(updated.body.items, [
        { variantId: 'variant-a', colorId: 'color-a', quantity: 2, wsPrice: '800000000.00' },
        { variantId: 'variant-b', colorId: 'color-b', quantity: 4, wsPrice: '900000000.00' },
      ]);
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Ford orders export modal loads batches beyond page 1 and filters dynamically via search', { skip: !HAS_CHROME, timeout: 60000 }, async () => {
  const server = await startBrowserTestServer();
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(`${server.baseUrl}/ford-orders`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelectorAll('#ford-orders-tbody tr').length === 10);

      await page.locator('#btn-export-payment-form').click();
      await page.locator('#pmf-modal-root.is-open').waitFor({ state: 'visible' });
      await page.locator('#ford-export-picker').waitFor({ state: 'visible' });

      const initialOptions = await page.locator('#ford-export-picker option').allTextContents();
      assert.ok(initialOptions.some(t => t.includes('PMF-FORD-2026-15')), 'Expected batch #15 from page 2 to appear in export picker');
      assert.equal(initialOptions.length, 16);

      await page.locator('#ford-export-search').fill('2026-15');
      const filteredOptions = await page.locator('#ford-export-picker option').allTextContents();
      assert.ok(filteredOptions.some(t => t.includes('PMF-FORD-2026-15')));
      assert.ok(!filteredOptions.some(t => t.includes('PMF-FORD-2026-01')));
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});

test('Approvals FIFO trigger proposal modal supports page 2+ pagination and vehicle search', { skip: !HAS_CHROME, timeout: 60000 }, async () => {
  const server = await startBrowserTestServer();
  const browser = await chromium.launch({ executablePath: CHROME_PATH, headless: true });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
      await page.goto(`${server.baseUrl}/approvals`, { waitUntil: 'domcontentloaded' });
      await page.locator('#tab-proposals').waitFor({ state: 'visible' });
      await page.locator('#tab-proposals').click();
      await page.locator('#btn-trigger-vehicle-proposal').waitFor({ state: 'visible' });
      await page.locator('#btn-trigger-vehicle-proposal').click();

      await page.locator('#pmf-modal-root.is-open').waitFor({ state: 'visible' });
      await page.locator('#modal-trigger-vehicle-id').waitFor({ state: 'visible' });
      assert.match(await page.locator('#modal-trigger-vehicle-page-info').textContent(), /Trang 1 \/ 2/);

      // Navigate to page 2
      await page.locator('#modal-trigger-vehicle-next').click();
      await page.waitForFunction(() => {
        const info = document.getElementById('modal-trigger-vehicle-page-info');
        return info && info.textContent.includes('Trang 2 / 2');
      });
      const page2Values = await page.locator('#modal-trigger-vehicle-id option').evaluateAll(opts => opts.map(o => o.value));
      assert.ok(page2Values.includes('veh-25'), 'Expected vehicle #25 on page 2');

      // Search for VEH-025 (debounced 250ms)
      await page.locator('#modal-trigger-vehicle-search').fill('VEH-025');
      await page.waitForFunction(() => {
        const sel = document.getElementById('modal-trigger-vehicle-id');
        return sel && sel.options.length === 1 && sel.options[0].value === 'veh-25';
      });
      await page.locator('#modal-trigger-vehicle-id').selectOption('veh-25');
      await page.locator('#pmf-modal-confirm-btn').click();
      await page.waitForFunction(() => !document.getElementById('pmf-modal-root').classList.contains('is-open'));

      assert.equal(server.recorded.createdProposals.length, 1);
      assert.equal(server.recorded.createdProposals[0].vehicleId, 'veh-25');
    } finally {
      await context.close();
    }
  } finally {
    await browser.close();
    await server.close();
  }
});
