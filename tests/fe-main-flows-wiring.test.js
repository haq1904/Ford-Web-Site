require('dotenv').config();
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const express = require('express');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');

const ROOT = path.join(__dirname, '..');

function walkEjsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkEjsFiles(fullPath));
    } else if (fullPath.endsWith('.ejs')) {
      results.push(fullPath);
    }
  }
  return results;
}

function loadPmfApiMethods() {
  const code = fs.readFileSync(path.join(ROOT, 'public', 'js', 'api.js'), 'utf8');
  const windowObj = { crypto: require('node:crypto').webcrypto };
  vm.runInNewContext(
    code,
    {
      window: windowObj,
      globalThis: windowObj,
      fetch: async () => ({}),
      URLSearchParams,
      Headers,
      FormData,
      Blob,
      Error,
      Number,
      String,
      Object,
      Array,
      Promise,
      Uint8Array,
      Math,
      parseInt,
      setTimeout,
    },
    { filename: 'public/js/api.js' }
  );
  return new Set(Object.keys(windowObj.pmfApi || {}));
}

test('Static audit: all pmfApi calls across views/**/*.ejs exist in public/js/api.js and critical flows are wired', () => {
  const definedMethods = loadPmfApiMethods();
  const ejsFiles = walkEjsFiles(path.join(ROOT, 'views'));
  const missingCalls = [];

  for (const filePath of ejsFiles) {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const content = fs.readFileSync(filePath, 'utf8');
    for (const m of content.matchAll(/\bpmfApi\.([a-zA-Z0-9_]+)\s*\(/g)) {
      if (!definedMethods.has(m[1])) {
        missingCalls.push({ file: rel, method: m[1] });
      }
    }
  }

  assert.deepEqual(missingCalls, [], `Missing pmfApi methods referenced in views: ${JSON.stringify(missingCalls)}`);

  const expectedViewWirings = [
    ['views/vehicles/inventory.ejs', ['previewVehicleImport', 'commitVehicleImport', 'downloadVehicleImportTemplate', 'startVehicleHold', 'approveVehicleProposal', 'rejectVehicleProposal', 'requestProposalException', 'decideProposalException']],
    ['views/vehicles/stock.ejs', ['startVehicleHold']],
    ['views/vehicles/ford-orders.ejs', ['submitFordOrderRequest', 'decideFordOrderRequest']],
    ['views/orders/create.ejs', ['getActiveVehicleHolds', 'startVehicleHold', 'getVehicleHold']],
    ['views/orders/detail.ejs', ['getOrderSummary', 'submitOrderForApproval', 'decideOrderApprovalStep', 'createDocumentVersion', 'previewDocumentVersion', 'attachSignedDocumentVersion', 'createOrderDeletionRequest', 'decideOrderDeletionRequest', 'createOrderRefund', 'confirmHandoverInspection', 'getHandoverReadiness', 'getOrderItem']],
    ['views/finance/receipts.ejs', ['getOrderApprovalQueue', 'decideOrderApprovalStep', 'getRefundQueue', 'completeRefund']],
    ['views/management/approvals.ejs', ['getOrderApprovalQueue', 'decideOrderApprovalStep', 'getOrderDeletionQueue', 'decideOrderDeletionRequest', 'getRefundQueue', 'decideRefund', 'getVehicleProposals', 'decideProposalException', 'decideFordOrderRequest']],
    ['views/handover/checklist.ejs', ['confirmHandoverInspection', 'getHandoverReadiness']],
    ['views/handover/index.ejs', ['getHandoverReadiness', 'completeHandover']],
    ['views/registration/checklist.ejs', ['uploadFile', 'registration-result', 'resultFileId', 'createRegistrationCase']],
  ];

  for (const [relPath, expectedTokens] of expectedViewWirings) {
    const text = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
    for (const token of expectedTokens) {
      assert.ok(text.includes(token), `Expected "${token}" to be wired in ${relPath}`);
    }
  }
});

test('FE main flow routes return HTTP 200 and locked contract print renders server template + items', async () => {
  const config = loadConfig();
  const db = createDatabase(config.databaseUrl);
  const rawStore = createAuthStore(db);

  const saleToken = 'r'.repeat(43);
  const saleHash = createHash('sha256').update(saleToken).digest('hex');
  const saleUserId = '11111111-1111-4111-8111-111111111111';
  const orderUuid = '22222222-2222-4222-8222-222222222222';
  const custUuid = '33333333-3333-4333-8333-333333333333';
  const varUuid = '44444444-4444-4444-8444-444444444444';
  const colUuid = '55555555-5555-4555-8555-555555555555';
  const vehUuid = '66666666-6666-4666-8666-666666666666';

  const mockStore = {
    ...rawStore,
    async getSession(hash) {
      if (hash === saleHash) {
        return {
          id: saleUserId,
          username: 'sale_wiring',
          full_name: 'Sale Wiring Test',
          is_active: true,
          must_change_password: false,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
          last_login_at: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      }
      return rawStore.getSession(hash);
    },
    async getRolesAndPermissions(userId) {
      if (userId === saleUserId) {
        return { roles: ['sale'], permissions: [] };
      }
      return rawStore.getRolesAndPermissions(userId);
    },
  };

  const mockDb = {
    async query(sql) {
      if (sql.includes('FROM public.sales_orders WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: orderUuid,
            order_code: 'PMF-DH-261201',
            purchase_type: 'bank_loan',
            sale_price: '1499000000.00',
            customer_id: custUuid,
            variant_id: varUuid,
            color_id: colUuid,
            sale_id: saleUserId,
          }],
        };
      }
      if (sql.includes('FROM public.customers WHERE id = $1')) {
        return {
          rowCount: 1,
          rows: [{
            id: custUuid,
            customer_type: 'company',
            legal_name: 'CÔNG TY TNHH KIỂM THỬ VẬN TẢI',
            phone: '0909123456',
            email: 'ops@test-transport.vn',
            address: '123 Nguyễn Huệ, Q1, TP.HCM',
            identity_number: null,
            tax_code: '0312345678',
            representative_name: 'Nguyễn Văn Đại Diện',
            representative_title: 'Giám Đốc',
          }],
        };
      }
      if (sql.includes('FROM public.vehicle_variants WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: varUuid, name: 'Ford Everest Titanium+ 4x4' }] };
      }
      if (sql.includes('FROM public.colors WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: colUuid, name: 'Trắng Tuyết' }] };
      }
      if (sql.includes('FROM public.vehicle_allocations va')) {
        return {
          rowCount: 1,
          rows: [{ id: vehUuid, internal_code: 'PMF-XE-2026-088', vin: 'RLL11122233344455', engine_number: 'ENG998877' }],
        };
      }
      if (sql.includes('FROM public.users WHERE id = $1')) {
        return { rowCount: 1, rows: [{ id: saleUserId, username: 'sale_wiring', full_name: 'Sale Wiring Test' }] };
      }
      if (sql.includes('FROM public.bank_loans WHERE order_id = $1')) {
        return { rowCount: 1, rows: [{ bank_name: 'Techcombank', status: 'approved', expected_financed_amount: '950000000.00' }] };
      }
      if (sql.includes('FROM public.documents d')) {
        return {
          rowCount: 1,
          rows: [{
            id: '77777777-7777-4777-8777-777777777777',
            document_number: 'HD-261201',
            document_type: 'contract',
            status: 'signed',
            version_number: 2,
            template_code: 'company_bank_loan',
            is_signed: true,
          }],
        };
      }
      if (sql.includes('FROM public.order_items')) {
        return {
          rowCount: 1,
          rows: [{
            item_type: 'accessory',
            description: 'Dán phim cách nhiệt 3M Crystalline',
            quantity: '1',
            unit_price: '12000000.00',
            amount: '12000000.00',
          }],
        };
      }
      return { rowCount: 0, rows: [] };
    },
    async close() {},
  };

  const app = createApp({ config, store: mockStore, db: mockDb, apiRouter: express.Router() });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const authHeaders = { Cookie: `pmf_session=${saleToken}` };

  try {
    const routes = [
      '/orders',
      '/orders/create',
      '/orders/ORD-2026-0312',
      '/vehicles',
      '/stock',
      '/ford-orders',
      '/finance/receipts',
      '/finance/loans',
      '/finance/invoices',
      '/approvals',
      '/handover',
      '/handover/checklist',
      '/registration',
      '/registration/checklist',
      '/print/contract/ORD-2026-0312',
    ];

    for (const route of routes) {
      const res = await fetch(`${baseUrl}${route}`, { headers: authHeaders });
      assert.equal(res.status, ['/ford-orders', '/vehicles'].includes(route) ? 403 : 200, `Unexpected access for ${route}`);
    }

    const lockedRes = await fetch(`${baseUrl}/print/contract/${orderUuid}`, { headers: authHeaders });
    assert.equal(lockedRes.status, 200, 'Expected 200 for locked contract UUID route');
    const lockedHtml = await lockedRes.text();

    assert.equal(lockedHtml.includes('class="contract-type-pill"'), false, 'Locked contract must hide manual 4-button switcher');
    assert.ok(lockedHtml.includes('id="contract-locked-template-badge"'), 'Locked contract must render locked template badge');
    assert.ok(lockedHtml.includes('company_bank_loan'), 'Locked contract must show server templateCode');
    assert.ok(lockedHtml.includes('v2'), 'Locked contract must show contract version number');
    assert.ok(lockedHtml.includes('PMF-XE-2026-088'), 'Locked contract must show vehicle internalCode');
    assert.ok(lockedHtml.includes('Dán phim cách nhiệt 3M Crystalline'), 'Locked contract must render order_items table');
    assert.ok(lockedHtml.includes('"lockedTemplate":true'), 'Locked contract client payload must lock switchContractMode');
  } finally {
    await new Promise(resolve => server.close(resolve));
    await db.close();
  }
});
