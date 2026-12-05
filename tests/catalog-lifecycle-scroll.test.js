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

function buildFixtures() {
  const models = [
    {
      id: 'model-ranger',
      code: 'RGR',
      name: 'Ford Ranger Đường Trường Thế Hệ Mới',
      catalogStatus: 'active',
      isActive: true,
    },
    {
      id: 'model-everest',
      code: 'EVR',
      name: 'Ford Everest Titanium Phiên Bản Đặc Biệt',
      catalogStatus: 'active',
      isActive: true,
    },
    {
      id: 'model-territory',
      code: 'TER',
      name: 'Ford Territory Crossover Đô Thị Thông Minh',
      catalogStatus: 'procurement_only',
      isActive: true,
    },
  ];

  const colors = [
    { id: 'color-white', code: 'TRG', name: 'Trắng Tuyết Ánh Kim', isActive: true },
    { id: 'color-black', code: 'DEN', name: 'Đen Huyền Bí', isActive: true },
    { id: 'color-red', code: 'DOC', name: 'Đỏ Cam Rực Rỡ', isActive: true },
  ];

  const variants = Array.from({ length: 25 }, (_, idx) => {
    const num = idx + 1;
    const model = models[idx % models.length];
    let catalogStatus = 'active';
    if (idx % 5 === 2) catalogStatus = 'discontinued';
    if (idx % 5 === 1 || num === 25) catalogStatus = 'procurement_only';

    const suffix = num === 25
      ? 'Phiên Bản Đặc Biệt Đường Trường Cao Cấp Dòng Cuối 25'
      : `Phiên Bản Thương Mại Đường Dài Cấu Hình Chi Tiết Số ${num}`;

    return {
      id: `variant-${num}`,
      modelId: model.id,
      modelCode: `PMF-VAR-${String(num).padStart(2, '0')}`,
      name: `${model.name} - ${suffix}`,
      catalogStatus,
      isActive: catalogStatus !== 'discontinued',
    };
  });

  const variantColors = variants.slice(0, 6).map((v, idx) => {
    const color = colors[idx % colors.length];
    return {
      id: `vc-${idx + 1}`,
      variantId: v.id,
      colorId: color.id,
      wsPrice: '850000000.00',
      catalogStatus: v.catalogStatus,
      isActive: v.catalogStatus !== 'discontinued',
    };
  });

  return { models, colors, variants, variantColors };
}

async function startMockServer() {
  const { models, colors, variants, variantColors } = buildFixtures();
  const patchCalls = [];
  let versionCounter = 1;

  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', path.join(ROOT, 'views'));
  app.use(express.json());
  app.use(express.static(path.join(ROOT, 'public')));

  app.get('/ford-orders', (_req, res) => {
    res.render('vehicles/ford-orders', {
      title: 'Đặt Xe Nhà Máy',
      ssrAuth: {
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
          isAdmin: true,
        },
      },
    });
  });

  app.get('/api/v1/auth/me', (_req, res) => {
    res.json({
      data: {
        user: { id: 'admin-1', displayName: 'Quản trị viên' },
        roles: ['admin'],
        permissions: ['user.manage'],
        capabilities: {
          canViewFordOrders: true,
          canManageFordOrders: true,
          canDecideFordOrders: false,
          isAdmin: true,
        },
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

  app.get('/api/v1/ford-order-requests', (_req, res) => {
    res.json({ data: [], meta: { page: 1, pageSize: 10, total: 0, totalPages: 1 } });
  });

  app.get('/api/v1/vehicle-models', (_req, res) => {
    res.json({ data: models, meta: { page: 1, pageSize: 100, total: models.length, totalPages: 1 } });
  });
  app.get('/api/v1/vehicle-models/:id', (req, res) => {
    const item = models.find(m => m.id === req.params.id);
    if (!item) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Model not found' } });
    res.setHeader('ETag', `W/"model-${item.id}-v${versionCounter}"`);
    return res.json({ data: item });
  });
  app.patch('/api/v1/vehicle-models/:id', (req, res) => {
    const item = models.find(m => m.id === req.params.id);
    if (!item) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Model not found' } });
    item.catalogStatus = req.body.catalogStatus;
    item.isActive = req.body.catalogStatus !== 'discontinued';
    versionCounter += 1;
    patchCalls.push({ kind: 'model', id: item.id, body: req.body });
    res.setHeader('ETag', `W/"model-${item.id}-v${versionCounter}"`);
    return res.json({ data: item });
  });

  app.get('/api/v1/vehicle-variants', (_req, res) => {
    res.json({ data: variants, meta: { page: 1, pageSize: 100, total: variants.length, totalPages: 1 } });
  });
  app.get('/api/v1/vehicle-variants/:id', (req, res) => {
    const item = variants.find(v => v.id === req.params.id);
    if (!item) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Variant not found' } });
    res.setHeader('ETag', `W/"variant-${item.id}-v${versionCounter}"`);
    return res.json({ data: item });
  });
  app.patch('/api/v1/vehicle-variants/:id', (req, res) => {
    const item = variants.find(v => v.id === req.params.id);
    if (!item) return res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Variant not found' } });
    item.catalogStatus = req.body.catalogStatus;
    item.isActive = req.body.catalogStatus !== 'discontinued';
    versionCounter += 1;
    patchCalls.push({ kind: 'variant', id: item.id, body: req.body, ifMatch: req.get('If-Match') });
    res.setHeader('ETag', `W/"variant-${item.id}-v${versionCounter}"`);
    return res.json({ data: item });
  });

  app.get('/api/v1/colors', (_req, res) => {
    res.json({ data: colors, meta: { page: 1, pageSize: 100, total: colors.length, totalPages: 1 } });
  });
  app.get('/api/v1/variant-colors', (_req, res) => {
    res.json({ data: variantColors, meta: { page: 1, pageSize: 100, total: variantColors.length, totalPages: 1 } });
  });

  const server = http.createServer(app);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    patchCalls,
    variants,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

async function openCatalogModalAndWait(page) {
  const openBtn = page.locator('#btn-open-catalog-lifecycle');
  await openBtn.waitFor({ state: 'visible' });
  await openBtn.click();
  await page.locator('#modal-catalog-lifecycle.is-open').waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const tbody = document.getElementById('catalog-lifecycle-tbody');
    return tbody && tbody.querySelectorAll('tr').length === 25;
  });
  await page.waitForFunction(() => {
    const info = document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]');
    return info && info.textContent.includes('Trang 1 / 3');
  });
}

test('Catalog lifecycle modal scrolls, avoids clipping, wraps cleanly across viewports & 200% zoom, supports Vietnamese accent-free search and Escape focus restore', { timeout: 60000 }, async () => {
  const server = await startMockServer();
  const launchOptions = fs.existsSync(CHROME_PATH)
    ? { headless: true, executablePath: CHROME_PATH }
    : { headless: true };
  const browser = await chromium.launch(launchOptions);

  try {
    const viewports = [
      { name: '1280x720', width: 1280, height: 720, deviceScaleFactor: 1, cssZoom: 1, isMobile: false },
      { name: '1920x1080', width: 1920, height: 1080, deviceScaleFactor: 1, cssZoom: 1, isMobile: false },
      { name: '768x1024', width: 768, height: 1024, deviceScaleFactor: 1, cssZoom: 1, isMobile: false },
      { name: '375x667', width: 375, height: 667, deviceScaleFactor: 1, cssZoom: 1, isMobile: true },
      { name: '320x568', width: 320, height: 568, deviceScaleFactor: 1, cssZoom: 1, isMobile: true },
      { name: '1280x720-zoom-200', width: 1280, height: 720, deviceScaleFactor: 2, cssZoom: 2, isMobile: false },
    ];

    for (const vp of viewports) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        deviceScaleFactor: vp.deviceScaleFactor,
      });
      const page = await context.newPage();

      try {
        await page.goto(`${server.baseUrl}/ford-orders`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
          const btn = document.getElementById('btn-open-catalog-lifecycle');
          return btn && getComputedStyle(btn).display !== 'none';
        });

        if (vp.cssZoom !== 1) {
          await page.evaluate(z => {
            document.documentElement.style.zoom = String(z);
          }, vp.cssZoom);
        }

        await openCatalogModalAndWait(page);

        // Focus starts on search input and scrollTop starts at 0
        const initCheck = await page.evaluate(() => {
          const modal = document.getElementById('modal-catalog-lifecycle');
          const body = modal.querySelector('.pmf-modal-body');
          const dialog = modal.querySelector('.pmf-modal-dialog');
          const header = modal.querySelector('.pmf-modal-header');
          const footer = modal.querySelector('.pmf-modal-footer');
          const container = body.querySelector('.pmf-table-container');
          const table = container.querySelector('table');
          const pager = container.querySelector('.pmf-table-local-pager');

          const bodyRect = body.getBoundingClientRect();
          const dialogRect = dialog.getBoundingClientRect();
          const containerRect = container.getBoundingClientRect();
          const tableRect = table.getBoundingClientRect();
          const pagerRect = pager.getBoundingClientRect();

          return {
            activeId: document.activeElement?.id || null,
            ariaLabelledBy: modal.getAttribute('aria-labelledby'),
            titleId: modal.querySelector('.pmf-modal-title')?.id || null,
            scrollTop: body.scrollTop,
            scrollHeight: body.scrollHeight,
            clientHeight: body.clientHeight,
            bodyOverflowY: getComputedStyle(body).overflowY,
            containerOverflowY: getComputedStyle(container).overflowY,
            containerFlexShrink: getComputedStyle(container).flexShrink,
            headerFlexShrink: getComputedStyle(header).flexShrink,
            footerFlexShrink: getComputedStyle(footer).flexShrink,
            docScrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            dialogLeft: dialogRect.left,
            dialogRight: dialogRect.right,
            dialogHeight: dialogRect.height,
            innerHeight: window.innerHeight,
            bodyScrollWidth: body.scrollWidth,
            bodyClientWidth: body.clientWidth,
            containerHeight: containerRect.height,
            containerScrollHeight: container.scrollHeight,
            containerClientHeight: container.clientHeight,
            tableHeight: tableRect.height,
            pagerBottom: pagerRect.bottom,
            containerBottom: containerRect.bottom,
            bodyBottom: bodyRect.bottom,
          };
        });

        assert.equal(initCheck.activeId, 'catalog-lifecycle-search', `[${vp.name}] Expected search input focused on open`);
        assert.equal(initCheck.ariaLabelledBy, 'catalog-lifecycle-title', `[${vp.name}] Expected aria-labelledby`);
        assert.equal(initCheck.titleId, 'catalog-lifecycle-title', `[${vp.name}] Expected title id`);
        assert.equal(initCheck.scrollTop, 0, `[${vp.name}] Expected scrollTop reset to 0 on open`);
        assert.equal(initCheck.headerFlexShrink, '0', `[${vp.name}] Header must not shrink`);
        assert.equal(initCheck.footerFlexShrink, '0', `[${vp.name}] Footer must not shrink`);
        assert.equal(initCheck.containerFlexShrink, '0', `[${vp.name}] Table container must not shrink`);
        assert.notEqual(initCheck.containerOverflowY, 'hidden', `[${vp.name}] Table container overflow-y must not be hidden`);
        assert.ok(
          initCheck.containerScrollHeight <= initCheck.containerClientHeight + 1,
          `[${vp.name}] Table container must not trap vertical scroll (${initCheck.containerScrollHeight} > ${initCheck.containerClientHeight})`
        );
        assert.ok(initCheck.bodyOverflowY === 'auto' || initCheck.bodyOverflowY === 'scroll', `[${vp.name}] Modal body must allow vertical scroll`);

        // Container must never clip its table content
        assert.ok(
          initCheck.containerHeight + 1 >= initCheck.tableHeight,
          `[${vp.name}] Table container clipped table (${initCheck.containerHeight} < ${initCheck.tableHeight})`
        );

        // On viewports where 10 rows overflow (all except possibly unzoomed 1920x1080), body must scroll
        if (vp.name !== '1920x1080') {
          assert.ok(
            initCheck.scrollHeight > initCheck.clientHeight,
            `[${vp.name}] Expected modal body to overflow and scroll (${initCheck.scrollHeight} <= ${initCheck.clientHeight})`
          );
        }

        // Verify unpaginated 25 rows overflow and scroll cleanly even on 1920x1080
        const unpaginatedOverflow = await page.evaluate(() => {
          const body = document.querySelector('#modal-catalog-lifecycle .pmf-modal-body');
          const container = body.querySelector('.pmf-table-container');
          const table = container.querySelector('table');
          const hiddenRows = Array.from(document.querySelectorAll('#catalog-lifecycle-tbody tr[data-pmf-page-hidden]'));
          hiddenRows.forEach(r => r.removeAttribute('data-pmf-page-hidden'));
          const prevScroll = body.scrollTop;
          const fullScrollHeight = body.scrollHeight;
          const clientHeight = body.clientHeight;
          const cRect = container.getBoundingClientRect();
          const tRect = table.getBoundingClientRect();
          body.scrollTop = fullScrollHeight;
          const scrolledToBottom = body.scrollTop;
          const lastRow = document.querySelector('#catalog-lifecycle-tbody tr:last-child');
          const lastBtn = lastRow.querySelector('.btn-toggle-catalog-status');
          const bodyRect = body.getBoundingClientRect();
          const lastBtnRect = lastBtn.getBoundingClientRect();
          const lastBtnVisibleAtBottom = lastBtnRect.bottom <= bodyRect.bottom + 2 && lastBtnRect.top >= bodyRect.top - 2;
          lastRow.scrollIntoView({ block: 'nearest' });
          const lastRowRect = lastRow.getBoundingClientRect();
          const lastRowVisibleInBody = lastRowRect.height <= bodyRect.height
            ? (lastRowRect.bottom <= bodyRect.bottom + 2 && lastRowRect.top >= bodyRect.top - 2)
            : (lastRowRect.top < bodyRect.bottom && lastRowRect.bottom > bodyRect.top);
          // Restore pagination hidden attribute
          hiddenRows.forEach(r => r.setAttribute('data-pmf-page-hidden', ''));
          body.scrollTop = prevScroll;
          return {
            fullScrollHeight,
            clientHeight,
            cHeight: cRect.height,
            tHeight: tRect.height,
            scrolledToBottom,
            lastBtnVisibleAtBottom,
            lastRowVisibleInBody,
          };
        });
        assert.ok(
          unpaginatedOverflow.fullScrollHeight > unpaginatedOverflow.clientHeight,
          `[${vp.name}] All 25 rows must overflow modal body (${unpaginatedOverflow.fullScrollHeight} vs ${unpaginatedOverflow.clientHeight})`
        );
        assert.ok(
          unpaginatedOverflow.cHeight + 1 >= unpaginatedOverflow.tHeight,
          `[${vp.name}] Container must not clip 25 rows (${unpaginatedOverflow.cHeight} < ${unpaginatedOverflow.tHeight})`
        );
        assert.ok(unpaginatedOverflow.scrolledToBottom > 0, `[${vp.name}] Modal body must scroll when 25 rows exceed height`);
        assert.ok(unpaginatedOverflow.lastBtnVisibleAtBottom, `[${vp.name}] Scrolling to bottom must reveal 25th row action button`);
        assert.ok(unpaginatedOverflow.lastRowVisibleInBody, `[${vp.name}] Scrolling to 25th row must keep entire row visible in modal body`);

        // Mobile overflow assertions on 320px/375px
        if (vp.isMobile) {
          assert.ok(
            initCheck.docScrollWidth <= initCheck.innerWidth + 1,
            `[${vp.name}] Document overflowed horizontally (${initCheck.docScrollWidth} > ${initCheck.innerWidth})`
          );
          assert.ok(
            initCheck.dialogRight <= initCheck.innerWidth + 1 && initCheck.dialogLeft >= -1,
            `[${vp.name}] Modal dialog overflowed viewport (${initCheck.dialogLeft}..${initCheck.dialogRight} vs ${initCheck.innerWidth})`
          );
          assert.ok(
            initCheck.bodyScrollWidth <= initCheck.bodyClientWidth + 1,
            `[${vp.name}] Modal body overflowed horizontally (${initCheck.bodyScrollWidth} > ${initCheck.bodyClientWidth})`
          );

          const mobileActionOverflow = await page.evaluate(() => {
            const cards = Array.from(document.querySelectorAll('#catalog-lifecycle-tbody tr:not([data-pmf-page-hidden])'));
            const issues = [];
            for (const card of cards) {
              const cardRect = card.getBoundingClientRect();
              for (const btn of card.querySelectorAll('.btn')) {
                const btnRect = btn.getBoundingClientRect();
                if (btnRect.right > cardRect.right + 1 || btnRect.right > window.innerWidth + 1) {
                  issues.push({
                    text: btn.textContent.trim(),
                    btnRight: btnRect.right,
                    cardRight: cardRect.right,
                    winW: window.innerWidth,
                  });
                }
              }
            }
            return issues;
          });
          assert.deepEqual(mobileActionOverflow, [], `[${vp.name}] Action buttons overflowed card/viewport`);
        }

        // Scroll with PageDown and mouse wheel if modal body overflows
        if (initCheck.scrollHeight > initCheck.clientHeight) {
          const modalBody = page.locator('#modal-catalog-lifecycle .pmf-modal-body');
          const box = await modalBody.boundingBox();
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.wheel(0, 300);
          await page.waitForTimeout(50);
          const afterWheel = await modalBody.evaluate(el => el.scrollTop);
          assert.ok(afterWheel > 0, `[${vp.name}] Wheel scroll should advance modalBody.scrollTop`);

          await modalBody.evaluate(el => { el.scrollTop = 0; el.focus(); });
          await page.keyboard.press('PageDown');
          await page.waitForTimeout(50);
          const afterPageDown = await modalBody.evaluate(el => el.scrollTop);
          assert.ok(afterPageDown > 0, `[${vp.name}] PageDown should scroll modalBody`);
        }

        // Navigate to page 2 then page 3 via local pager and reach 25th row
        const pager = page.locator('#modal-catalog-lifecycle .pmf-table-local-pager');
        await pager.scrollIntoViewIfNeeded();
        await pager.locator('[data-page-next]').click();
        await page.waitForFunction(() => document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]')?.textContent.includes('Trang 2 / 3'));
        await pager.scrollIntoViewIfNeeded();
        await pager.locator('[data-page-next]').click();
        await page.waitForFunction(() => document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]')?.textContent.includes('Trang 3 / 3'));

        // On page 3, row 25 is visible (last visible row). Scroll to it and click its action button ("Kích hoạt kinh doanh")
        const row25Btn = page.locator('#catalog-lifecycle-tbody tr:not([data-pmf-page-hidden])').last().locator('.btn-toggle-catalog-status[data-next="active"]');
        await row25Btn.scrollIntoViewIfNeeded();
        await row25Btn.waitFor({ state: 'visible' });

        // Verify button is inside viewport
        const btnBox = await row25Btn.boundingBox();
        assert.ok(btnBox && btnBox.y >= 0 && btnBox.y + btnBox.height <= vp.height + 2, `[${vp.name}] Row 25 button must be visible in viewport`);

        const patchCountBefore = server.patchCalls.length;
        const patchPromise = page.waitForResponse(
          res => res.url().includes('/api/v1/vehicle-variants/variant-25') && res.request().method() === 'PATCH'
        );
        await row25Btn.click();
        const patchRes = await patchPromise;
        assert.equal(patchRes.status(), 200, `[${vp.name}] Expected 200 PATCH response for variant-25`);
        assert.equal(server.patchCalls.length, patchCountBefore + 1, `[${vp.name}] Expected PATCH call for row 25`);
        assert.equal(server.patchCalls[server.patchCalls.length - 1].id, 'variant-25');
        assert.equal(server.patchCalls[server.patchCalls.length - 1].body.catalogStatus, 'active');

        // After re-render, table-pagination resets to page 1; navigate to page 3 to verify row 25 shows active
        await page.waitForFunction(() => document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]')?.textContent.includes('Trang 1 / 3'));
        await pager.scrollIntoViewIfNeeded();
        await pager.locator('[data-page-next]').click();
        await page.waitForFunction(() => document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]')?.textContent.includes('Trang 2 / 3'));
        await pager.scrollIntoViewIfNeeded();
        await pager.locator('[data-page-next]').click();
        await page.waitForFunction(() => document.querySelector('#modal-catalog-lifecycle .pmf-table-local-pager [data-page-info]')?.textContent.includes('Trang 3 / 3'));
        await page.waitForFunction(() => {
          const rows = Array.from(document.querySelectorAll('#catalog-lifecycle-tbody tr:not([data-pmf-page-hidden])'));
          const last = rows[rows.length - 1];
          return last && last.textContent.includes('PMF-VAR-25') && last.textContent.includes('Đang kinh doanh');
        });

        // Reset variant-25 back to procurement_only on mock server for subsequent viewports
        const v25 = server.variants.find(v => v.id === 'variant-25');
        if (v25) {
          v25.catalogStatus = 'procurement_only';
          v25.isActive = true;
        }

        // Vietnamese accent-free search filters down cleanly
        const searchInput = page.locator('#catalog-lifecycle-search');
        await searchInput.fill('duong truong cao cap dong cuoi 25');
        await page.waitForFunction(() => {
          const rows = document.querySelectorAll('#catalog-lifecycle-tbody tr:not([data-pmf-page-hidden])');
          return rows.length === 1 && rows[0].textContent.includes('PMF-VAR-25');
        });
        await searchInput.fill('');
        await page.waitForFunction(() => document.querySelectorAll('#catalog-lifecycle-tbody tr').length === 25);

        // Escape closes modal and restores focus to opener button
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.getElementById('modal-catalog-lifecycle').classList.contains('is-open'));
        const restoredFocusId = await page.evaluate(() => document.activeElement?.id || null);
        assert.equal(restoredFocusId, 'btn-open-catalog-lifecycle', `[${vp.name}] Escape must restore focus to trigger button`);

        // Also test backdrop click close + create modal Vietnamese accent-free filter on primary viewport
        if (vp.name === '1280x720') {
          await openCatalogModalAndWait(page);
          await page.locator('#modal-catalog-lifecycle').click({ position: { x: 5, y: 5 } });
          await page.waitForFunction(() => !document.getElementById('modal-catalog-lifecycle').classList.contains('is-open'));

          // Check #create-ford-item-filter Vietnamese accent-free search
          await page.locator('#btn-open-create-ford-order').click();
          await page.locator('#modal-create-ford-order.is-open').waitFor({ state: 'visible' });
          await page.locator('#create-ford-item-filter').fill('trang tuyet anh kim');
          await page.waitForFunction(() => {
            const rows = document.querySelectorAll('#create-ford-order-tbody tr:not([data-pmf-page-hidden])');
            return rows.length > 0 && Array.from(rows).every(r => r.textContent.includes('Trắng Tuyết Ánh Kim'));
          });
        }
      } finally {
        await page.close();
        await context.close();
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
});
