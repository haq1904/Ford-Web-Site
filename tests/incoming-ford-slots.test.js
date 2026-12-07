'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const { Duplex } = require('node:stream');
const { createHash, randomUUID } = require('node:crypto');
const { Client } = require('pg');
const { chromium } = require('@playwright/test');

require('dotenv').config({ quiet: true });

const { createApp } = require('../src/app');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');
const { createIncomingSlotsService, MIN_PROVISIONAL_PRICE_VND } = require('../src/modules/ford-orders/incoming-slots');
const { buildXlsxFromRows, TEMPLATE_HEADERS } = require('../src/modules/vehicles/import-xlsx');

const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function centsFromMoney(value) {
  if (value === null || value === undefined) return 0n;
  const s = String(value).trim();
  const neg = s.startsWith('-');
  const unsigned = neg ? s.slice(1) : s;
  const [whole, frac = ''] = unsigned.split('.');
  const c = BigInt(whole || '0') * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
  return neg ? -c : c;
}

function moneyFromCents(cents) {
  const neg = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${neg}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function isOrderOpen(o) {
  return Boolean(
    o &&
    !o.cancelled_at &&
    !o.deleted_at &&
    !o.completed_at &&
    !o.locked_at &&
    !['cancelled', 'closed', 'completed', 'delivered'].includes(o.status)
  );
}

function rawRequest(app, method, url, payload, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const socket = new Duplex({
      read() {},
      write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); },
    });
    socket.remoteAddress = '127.0.0.1';
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = { ...headers };
    let bodyBuf = null;
    if (payload !== undefined) {
      if (Buffer.isBuffer(payload)) {
        bodyBuf = payload;
      } else {
        bodyBuf = Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload));
        if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
      }
      req.headers['content-length'] = String(bodyBuf.length);
    }
    const res = new http.ServerResponse(req);
    res.assignSocket(socket);
    res.on('error', reject);
    res.on('finish', () => {
      const raw = Buffer.concat(chunks).toString();
      const [head, ...bodyParts] = raw.split('\r\n\r\n');
      const responseHeaders = {};
      for (const line of head.split('\r\n').slice(1)) {
        const idx = line.indexOf(':');
        if (idx !== -1) responseHeaders[line.slice(0, idx).toLowerCase()] = line.slice(idx + 1).trim();
      }
      const text = bodyParts.join('\r\n\r\n');
      socket.destroy();
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }
      resolve({ status: res.statusCode, headers: responseHeaders, body: parsed });
    });
    app(req, res);
    if (bodyBuf) req.push(bodyBuf);
    req.complete = true;
    req.push(null);
  });
}

function makeAuthServer(tokensMap, extras = {}) {
  const store = {
    async getSession(hash) {
      const u = tokensMap[hash];
      return u
        ? {
            id: u.id,
            username: u.username,
            full_name: u.fullName,
            is_active: true,
            must_change_password: false,
            expires_at: new Date(Date.now() + 3600_000).toISOString(),
          }
        : null;
    },
    async getRolesAndPermissions(uid) {
      for (const u of Object.values(tokensMap)) {
        if (u.id === uid) return { roles: u.roles, permissions: u.permissions || [] };
      }
      return { roles: [], permissions: [] };
    },
  };
  return createApp({
    config: { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 },
    store,
    ...extras,
  });
}

function createSlotsInMemoryHarness(passwordHash = 'hash') {
  const ts0 = '2026-12-01T00:00:00.000Z';
  const IDS = {
    sale: '11111111-1111-4111-8111-111111111111',
    admin: '22222222-2222-4222-8222-222222222222',
    accountant: '33333333-3333-4333-8333-333333333333',
    manager: '44444444-4444-4444-8444-444444444444',
    dangky: '55555555-5555-4555-8555-555555555555',
    roleSale: 'aaaa1111-1111-4111-8111-111111111111',
    roleAdmin: 'aaaa2222-2222-4222-8222-222222222222',
    roleAccountant: 'aaaa3333-3333-4333-8333-333333333333',
    roleManager: 'aaaa4444-4444-4444-8444-444444444444',
    roleDangky: 'aaaa5555-5555-4555-8555-555555555555',
    modelId: 'cccc1111-1111-4111-8111-111111111111',
    variantActiveId: 'dddd1111-1111-4111-8111-111111111111',
    variantProcId: 'dddd2222-2222-4222-8222-222222222222',
    variantEmptyId: 'dddd3333-3333-4333-8333-333333333333',
    colorId: 'eeee1111-1111-4111-8111-111111111111',
  };

  let state = {
    users: [
      { id: IDS.sale, username: 'sale', full_name: 'Sale 1', is_active: true, must_change_password: false, password_hash: passwordHash },
      { id: IDS.admin, username: 'admin', full_name: 'Admin Ops', is_active: true, must_change_password: false, password_hash: passwordHash },
      { id: IDS.accountant, username: 'ketoan', full_name: 'Ke Toan', is_active: true, must_change_password: false, password_hash: passwordHash },
      { id: IDS.manager, username: 'quanly', full_name: 'Giam Doc', is_active: true, must_change_password: false, password_hash: passwordHash },
      { id: IDS.dangky, username: 'dangky', full_name: 'Dang Ky', is_active: true, must_change_password: false, password_hash: passwordHash },
    ],
    roles: [
      { id: IDS.roleSale, code: 'sale', name: 'Sale' },
      { id: IDS.roleAdmin, code: 'admin', name: 'Admin' },
      { id: IDS.roleAccountant, code: 'ketoan', name: 'Ke toan' },
      { id: IDS.roleManager, code: 'quanly', name: 'Quan ly' },
      { id: IDS.roleDangky, code: 'dangky', name: 'Dang ky' },
    ],
    user_roles: [
      { user_id: IDS.sale, role_id: IDS.roleSale },
      { user_id: IDS.admin, role_id: IDS.roleAdmin },
      { user_id: IDS.accountant, role_id: IDS.roleAccountant },
      { user_id: IDS.manager, role_id: IDS.roleManager },
      { user_id: IDS.dangky, role_id: IDS.roleDangky },
    ],
    auth_sessions: [],
    api_idempotency: new Map(),
    vehicle_models: [
      { id: IDS.modelId, code: 'TERR', name: 'Ford Territory', image_url: null, is_active: true, catalog_status: 'active' },
    ],
    vehicle_variants: [
      { id: IDS.variantActiveId, model_id: IDS.modelId, model_code: 'TERR-TIT-26', name: 'Territory Titanium', description: 'Territory Titanium', ws_price: '820000000.00', approved_retail_price: '850000000.00', image_url: null, is_active: true, catalog_status: 'active' },
      { id: IDS.variantProcId, model_id: IDS.modelId, model_code: 'TERR-PROC-26', name: 'Territory Procurement', description: 'Territory Procurement', ws_price: '800000000.00', approved_retail_price: null, image_url: null, is_active: false, catalog_status: 'procurement_only' },
      { id: IDS.variantEmptyId, model_id: IDS.modelId, model_code: 'TERR-EMP-26', name: 'Territory Empty', description: 'Territory Empty', ws_price: '790000000.00', approved_retail_price: '830000000.00', image_url: null, is_active: true, catalog_status: 'active' },
    ],
    colors: [{ id: IDS.colorId, code: 'WHT', name: 'Trang Kim Cuong', is_active: true }],
    variant_colors: [
      { id: randomUUID(), variant_id: IDS.variantActiveId, color_id: IDS.colorId, image_url: null, is_active: true, catalog_status: 'active', approved_retail_price: '850000000.00', retail_price_approved_by: IDS.admin, retail_price_approved_at: ts0 },
      { id: randomUUID(), variant_id: IDS.variantProcId, color_id: IDS.colorId, image_url: null, is_active: true, catalog_status: 'procurement_only', approved_retail_price: null, retail_price_approved_by: null, retail_price_approved_at: null },
      { id: randomUUID(), variant_id: IDS.variantEmptyId, color_id: IDS.colorId, image_url: null, is_active: true, catalog_status: 'active', approved_retail_price: '830000000.00', retail_price_approved_by: IDS.admin, retail_price_approved_at: ts0 },
    ],
    vehicles: [],
    vehicle_status_history: [],
    vehicle_holds: [],
    vehicle_proposals: [],
    vehicle_allocations: [],
    customers: [],
    sales_orders: [],
    order_items: [],
    order_approval_steps: [],
    payment_requests: [],
    payment_confirmations: [],
    payment_adjustments: [],
    approval_requests: [],
    ford_order_requests: [],
    ford_order_request_items: [],
    notifications: [],
    audit_logs: [],
  };

  let clock = 0;
  function nextIso() {
    clock += 1;
    return new Date(Date.UTC(2026, 11, 2, 9, 0, 0, clock)).toISOString();
  }

  function hasWaitingDeposit(orderId) {
    return state.payment_requests.some(pr => {
      if (pr.order_id !== orderId || !['deposit', 'full'].includes(pr.payment_type) || pr.status !== 'confirmed') return false;
      const confs = state.payment_confirmations.filter(c => c.payment_request_id === pr.id && c.decision === 'confirmed');
      return confs.length === 1 && centsFromMoney(confs[0].confirmed_amount) === centsFromMoney(pr.amount) && centsFromMoney(pr.amount) > 0n;
    });
  }

  function isWaitingDepositOrder(o2) {
    if (!isOrderOpen(o2)) return false;
    if (state.order_approval_steps.some(s => s.order_id === o2.id && s.status === 'rejected')) return false;
    if (state.vehicle_allocations.some(a => a.order_id === o2.id && a.released_at === null)) return false;
    if (state.vehicle_holds.some(h => h.order_id === o2.id && h.ended_at === null)) return false;
    return hasWaitingDeposit(o2.id);
  }

  function pairInfo(variantId, colorId) {
    const vc = state.variant_colors.find(x => x.variant_id === variantId && x.color_id === colorId);
    const vv = state.vehicle_variants.find(x => x.id === variantId);
    const vm = vv && state.vehicle_models.find(x => x.id === vv.model_id);
    const c = state.colors.find(x => x.id === colorId);
    if (!vc || !vv || !vm || !c) return null;
    return { vc, vv, vm, c };
  }

  function vehicleHasClaims(vehicleId) {
    return state.vehicle_holds.some(h => h.vehicle_id === vehicleId && h.ended_at === null) ||
      state.vehicle_proposals.some(p => p.vehicle_id === vehicleId && ['pending', 'exception_pending'].includes(p.status)) ||
      state.vehicle_allocations.some(a => a.vehicle_id === vehicleId && a.released_at === null);
  }

  function paymentMetrics(orderId) {
    const prs = state.payment_requests.filter(p => p.order_id === orderId);
    let confirmedPaidCents = 0n;
    for (const p of prs) {
      if (p.status === 'confirmed') {
        const confs = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
        if (confs.length === 1) confirmedPaidCents += centsFromMoney(confs[0].confirmed_amount);
      }
    }
    const order = state.sales_orders.find(o => o.id === orderId);
    const itemsCents = state.order_items.filter(i => i.order_id === orderId).reduce((s, i) => s + centsFromMoney(i.amount), 0n);
    const totalDueCents = (order ? centsFromMoney(order.sale_price) : 0n) + itemsCents;
    return { confirmedPaidCents, totalDueCents };
  }

  async function runQuery(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();
    if (/^SELECT pg_advisory_xact_lock\(/i.test(sql)) return { rows: [{}], rowCount: 1 };

    // api_idempotency
    if (/^INSERT INTO public\.api_idempotency/i.test(sql)) {
      const k = `${params[0]}:${params[1]}`;
      if (!state.api_idempotency.has(k)) {
        state.api_idempotency.set(k, { actor_id: params[0], idempotency_key: params[1], request_hash: params[2], response_status: null, response_body: null, response_headers: null, completed_at: null });
        return { rows: [{ actor_id: params[0] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT request_hash, response_status, response_body, response_headers, completed_at FROM public\.api_idempotency/i.test(sql)) {
      const row = state.api_idempotency.get(`${params[0]}:${params[1]}`);
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/^UPDATE public\.api_idempotency SET response_status/i.test(sql)) {
      const row = state.api_idempotency.get(`${params[0]}:${params[1]}`);
      if (row) {
        row.response_status = params[2];
        row.response_body = typeof params[3] === 'string' ? JSON.parse(params[3]) : params[3];
        row.response_headers = typeof params[4] === 'string' ? JSON.parse(params[4]) : params[4];
        row.completed_at = nextIso();
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (/^DELETE FROM public\.api_idempotency/i.test(sql)) {
      const k = `${params[0]}:${params[1]}`;
      const row = state.api_idempotency.get(k);
      if (row && row.completed_at === null) { state.api_idempotency.delete(k); return { rows: [], rowCount: 1 }; }
      return { rows: [], rowCount: 0 };
    }

    // customers
    if (/^INSERT INTO public\.customers/i.test(sql)) {
      const cols = /^INSERT INTO public\.customers \(([^)]+)\)/i.exec(sql)[1].split(',').map(c => c.trim());
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, version: 1 };
      cols.forEach((col, i) => { row[col] = params[i]; });
      state.customers.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT id, created_by FROM public\.customers WHERE id = \$1$/i.test(sql)) {
      const r = state.customers.find(c => c.id === params[0]);
      return { rows: r ? [{ id: r.id, created_by: r.created_by }] : [], rowCount: r ? 1 : 0 };
    }

    // catalog & pricing checks
    if (/^SELECT vc\.catalog_status AS pair_status/i.test(sql)) {
      const p = pairInfo(params[0], params[1]);
      const allowed = new Set(params[2] || []);
      if (!p || !p.c.is_active || !allowed.has(p.vc.catalog_status) || !allowed.has(p.vv.catalog_status) || !allowed.has(p.vm.catalog_status)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ pair_status: p.vc.catalog_status, variant_status: p.vv.catalog_status, model_status: p.vm.catalog_status }], rowCount: 1 };
    }
    if (/^SELECT vc\.id,vc\.approved_retail_price/i.test(sql)) {
      const p = pairInfo(params[0], params[1]);
      const allowed = new Set(['active', 'discontinued', 'procurement_only']);
      if (!p || !p.c.is_active || !allowed.has(p.vc.catalog_status) || !allowed.has(p.vv.catalog_status) || !allowed.has(p.vm.catalog_status)) {
        return { rows: [], rowCount: 0 };
      }
      return {
        rows: [structuredClone({
          id: p.vc.id,
          approved_retail_price: p.vc.approved_retail_price,
          retail_price_approved_by: p.vc.retail_price_approved_by,
          retail_price_approved_at: p.vc.retail_price_approved_at,
          pair_catalog_status: p.vc.catalog_status,
          variant_catalog_status: p.vv.catalog_status,
          model_catalog_status: p.vm.catalog_status,
        })],
        rowCount: 1,
      };
    }
    if (/^SELECT vc\.variant_id AS "variantId"/i.test(sql)) {
      const p = pairInfo(params[0], params[1]);
      if (!p || !p.c.is_active || !['active', 'procurement_only'].includes(p.vc.catalog_status) || !['active', 'procurement_only'].includes(p.vv.catalog_status) || !['active', 'procurement_only'].includes(p.vm.catalog_status)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ variantId: p.vv.id, colorId: p.c.id, modelCode: p.vv.model_code, modelDescription: p.vv.description || p.vv.name, colorCode: p.c.code, colorDescription: p.c.name }], rowCount: 1 };
    }

    // incoming-slots queries
    if (/^SELECT count\(DISTINCT v\.id\)::int AS available_count FROM public\.vehicles v/i.test(sql)) {
      const available_count = state.vehicles.filter(v => {
        if (v.variant_id !== params[0] || v.color_id !== params[1]) return false;
        if (v.source_status !== params[2] || v.availability_status !== 'available' || !v.vin || !String(v.vin).trim()) return false;
        if (vehicleHasClaims(v.id)) return false;
        const p = pairInfo(v.variant_id, v.color_id);
        return Boolean(p && p.c.is_active && ['active', 'discontinued'].includes(p.vc.catalog_status) && ['active', 'discontinued'].includes(p.vv.catalog_status) && ['active', 'discontinued'].includes(p.vm.catalog_status));
      }).length;
      return { rows: [{ available_count }], rowCount: 1 };
    }
    if (/^SELECT COALESCE\(SUM\(GREATEST\(i\.quantity - i\.received_quantity, 0\)\), 0\)::int AS incoming_ordered/i.test(sql)) {
      let incoming_ordered = 0;
      for (const i of state.ford_order_request_items) {
        if (i.variant_id !== params[0] || i.color_id !== params[1] || i.closed_at !== null) continue;
        const r = state.ford_order_requests.find(req => req.id === i.request_id && req.status === 'approved');
        if (!r) continue;
        const p = pairInfo(i.variant_id, i.color_id);
        if (!p || !p.c.is_active || !['active', 'procurement_only'].includes(p.vc.catalog_status) || !['active', 'procurement_only'].includes(p.vv.catalog_status) || !['active', 'procurement_only'].includes(p.vm.catalog_status)) continue;
        incoming_ordered += Math.max(Number(i.quantity) - Number(i.received_quantity || 0), 0);
      }
      return { rows: [{ incoming_ordered }], rowCount: 1 };
    }
    if (/^SELECT count\(DISTINCT o2\.id\)::int AS confirmed_waiting_deposits FROM public\.sales_orders o2/i.test(sql)) {
      const excludeId = sql.includes('o2.id <> $3') ? params[2] : null;
      const count = state.sales_orders.filter(o2 =>
        o2.variant_id === params[0] &&
        o2.color_id === params[1] &&
        (!excludeId || o2.id !== excludeId) &&
        isWaitingDepositOrder(o2)
      ).length;
      return { rows: [{ confirmed_waiting_deposits: count }], rowCount: 1 };
    }
    if (/^SELECT i\.id, i\.quantity, i\.received_quantity FROM public\.ford_order_request_items i/i.test(sql)) {
      const rows = state.ford_order_request_items
        .filter(i => {
          if (i.variant_id !== params[0] || i.color_id !== params[1] || i.closed_at !== null) return false;
          if (Number(i.received_quantity || 0) >= Number(i.quantity || 0)) return false;
          return state.ford_order_requests.some(r => r.id === i.request_id && r.status === 'approved');
        })
        .map(i => ({ i, r: state.ford_order_requests.find(req => req.id === i.request_id) }))
        .sort((a, b) => a.r.request_date.localeCompare(b.r.request_date) || a.r.created_at.localeCompare(b.r.created_at) || a.i.created_at.localeCompare(b.i.created_at) || a.i.id.localeCompare(b.i.id))
        .map(({ i }) => ({ id: i.id, quantity: i.quantity, received_quantity: i.received_quantity }));
      return { rows, rowCount: rows.length };
    }
    if (/^UPDATE public\.ford_order_request_items SET received_quantity = received_quantity \+ \$2 WHERE id = \$1$/i.test(sql)) {
      const item = state.ford_order_request_items.find(i => i.id === params[0]);
      if (!item) return { rows: [], rowCount: 0 };
      item.received_quantity = Number(item.received_quantity || 0) + Number(params[1]);
      item.updated_at = nextIso();
      return { rows: [structuredClone(item)], rowCount: 1 };
    }
    if (/^SELECT i\.\*, r\.status AS request_status, r\.request_number FROM public\.ford_order_request_items i/i.test(sql)) {
      const item = state.ford_order_request_items.find(i => i.id === params[0]);
      if (!item) return { rows: [], rowCount: 0 };
      const req = state.ford_order_requests.find(r => r.id === item.request_id);
      return { rows: [{ ...structuredClone(item), request_status: req?.status ?? null, request_number: req?.request_number ?? null }], rowCount: 1 };
    }
    if (/^UPDATE public\.ford_order_request_items SET closed_at = now\(\), closed_by = \$2, close_reason = \$3 WHERE id = \$1 RETURNING \*$/i.test(sql)) {
      const item = state.ford_order_request_items.find(i => i.id === params[0]);
      if (!item) return { rows: [], rowCount: 0 };
      item.closed_at = nextIso();
      item.closed_by = params[1];
      item.close_reason = params[2];
      item.updated_at = item.closed_at;
      return { rows: [structuredClone(item)], rowCount: 1 };
    }
    if (/FROM public\.ford_order_request_items i JOIN public\.ford_order_requests r ON r\.id = i\.request_id LEFT JOIN public\.vehicle_variants vv/i.test(sql)) {
      const rows = state.ford_order_request_items
        .filter(i => state.ford_order_requests.some(r => r.id === i.request_id && r.status === 'approved'))
        .map(i => {
          const r = state.ford_order_requests.find(req => req.id === i.request_id);
          const p = pairInfo(i.variant_id, i.color_id);
          return {
            ...structuredClone(i),
            request_number: r.request_number,
            request_date: r.request_date,
            request_created_at: r.created_at,
            request_note: r.note,
            model_id: p?.vm.id ?? null,
            model_code: p?.vm.code ?? null,
            model_name: p?.vm.name ?? null,
            model_catalog_status: p?.vm.catalog_status ?? null,
            variant_code: p?.vv.model_code ?? null,
            variant_name: p?.vv.name ?? null,
            variant_catalog_status: p?.vv.catalog_status ?? null,
            color_code: p?.c.code ?? null,
            color_name: p?.c.name ?? null,
            color_is_active: p?.c.is_active ?? false,
            pair_catalog_status: p?.vc.catalog_status ?? null,
            approved_retail_price: p?.vc.approved_retail_price ?? null,
          };
        })
        .sort((a, b) => a.request_date.localeCompare(b.request_date) || a.request_created_at.localeCompare(b.request_created_at) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT i\.variant_id, i\.color_id, vm\.id AS model_id/i.test(sql)) {
      const groups = new Map();
      const filterModelId = sql.includes('AND vm.id = $1') ? params[0] : null;
      for (const i of state.ford_order_request_items) {
        const r = state.ford_order_requests.find(req => req.id === i.request_id && req.status === 'approved');
        if (!r) continue;
        const p = pairInfo(i.variant_id, i.color_id);
        if (!p || !p.c.is_active || !['active', 'procurement_only'].includes(p.vc.catalog_status) || !['active', 'procurement_only'].includes(p.vv.catalog_status) || !['active', 'procurement_only'].includes(p.vm.catalog_status)) continue;
        if (filterModelId && p.vm.id !== filterModelId) continue;
        const key = `${i.variant_id}:${i.color_id}`;
        if (!groups.has(key)) {
          groups.set(key, {
            variant_id: i.variant_id,
            color_id: i.color_id,
            model_id: p.vm.id,
            model_code: p.vm.code,
            model_name: p.vm.name,
            model_image_url: p.vm.image_url,
            model_catalog_status: p.vm.catalog_status,
            variant_code: p.vv.model_code,
            variant_name: p.vv.name,
            variant_image_url: p.vv.image_url,
            variant_catalog_status: p.vv.catalog_status,
            color_code: p.c.code,
            color_name: p.c.name,
            pair_image_url: p.vc.image_url,
            pair_catalog_status: p.vc.catalog_status,
            approved_retail_price: p.vc.approved_retail_price,
            pending_arrival: 0,
            has_open_unreceived: false,
          });
        }
        const g = groups.get(key);
        if (i.closed_at === null) {
          g.pending_arrival += Math.max(Number(i.quantity) - Number(i.received_quantity || 0), 0);
          if (Number(i.received_quantity || 0) < Number(i.quantity)) g.has_open_unreceived = true;
        }
      }
      const rows = [...groups.values()]
        .filter(g => g.has_open_unreceived)
        .sort((a, b) => a.model_name.localeCompare(b.model_name) || a.variant_name.localeCompare(b.variant_name) || a.color_name.localeCompare(b.color_name));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT o2\.variant_id, o2\.color_id, count\(DISTINCT o2\.id\)::int AS confirmed_waiting_deposits FROM public\.sales_orders o2/i.test(sql)) {
      const byPair = new Map();
      for (const o2 of state.sales_orders) {
        if (!isWaitingDepositOrder(o2)) continue;
        const key = `${o2.variant_id}:${o2.color_id}`;
        byPair.set(key, (byPair.get(key) || 0) + 1);
      }
      const rows = [...byPair.entries()].map(([k, confirmed_waiting_deposits]) => {
        const [variant_id, color_id] = k.split(':');
        return { variant_id, color_id, confirmed_waiting_deposits };
      });
      return { rows, rowCount: rows.length };
    }

    // sales_orders
    if (/^INSERT INTO public\.sales_orders/i.test(sql)) {
      const ts = nextIso();
      const row = {
        id: randomUUID(), created_at: ts, updated_at: ts,
        order_code: params[0], customer_id: params[1], deal_id: params[2], sale_id: params[3],
        purchase_type: params[4], variant_id: params[5], color_id: params[6],
        sale_price: moneyFromCents(centsFromMoney(params[7])), status: 'new',
        estimated_delivery_date: params[8], note: params[9],
        approved_retail_price_snapshot: params[10], retail_price_approved_by_snapshot: params[11], retail_price_approved_at_snapshot: params[12],
        sale_price_adjusted_at: params[13] ? ts : null, sale_price_adjusted_by: params[13] ? params[3] : null,
        submitted_at: null, cancelled_at: null, cancel_reason: null, deleted_at: null, deleted_by: null, completed_at: null, locked_at: null, version: 1,
      };
      state.sales_orders.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT id, order_code, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, order_code: r.order_code, sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, variant_id, color_id, approved_retail_price_snapshot FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, variant_id: r.variant_id, color_id: r.color_id, approved_retail_price_snapshot: r.approved_retail_price_snapshot }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT variant_id,color_id FROM public\.sales_orders WHERE id=\$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ variant_id: r.variant_id, color_id: r.color_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id(?:,variant_id,color_id)? FROM public\.sales_orders WHERE id=\$1(?: FOR UPDATE)?$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE order_id = \$1 AND released_at IS NULL UNION ALL SELECT 1 FROM public\.vehicle_holds WHERE order_id = \$1 AND ended_at IS NULL/i.test(sql)) {
      const ok = state.vehicle_allocations.some(a => a.order_id === params[0] && a.released_at === null) ||
        state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (sql.includes('AS total_due') && sql.includes('AS pending_requested') && sql.includes('FROM public.sales_orders o')) {
      const order = state.sales_orders.find(o => o.id === params[0]);
      if (!order) return { rows: [], rowCount: 0 };
      const m = paymentMetrics(order.id);
      const pendC = state.payment_requests
        .filter(p => p.order_id === order.id && p.status === 'pending' && (!params[1] || p.id !== params[1]))
        .reduce((s, p) => s + centsFromMoney(p.amount), 0n);
      return { rows: [{ total_due: moneyFromCents(m.totalDueCents), confirmed_paid: moneyFromCents(m.confirmedPaidCents), pending_requested: moneyFromCents(pendC) }], rowCount: 1 };
    }

    // payment_requests & payment_confirmations
    if (/^INSERT INTO public\.payment_requests/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], payment_type: params[1], amount: String(params[2]), payment_date: params[3], method: params[4], evidence_file_id: params[5], requested_by: params[6], status: 'pending', note: params[7], version: 1 };
      state.payment_requests.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/^SELECT o\.id AS order_id,o\.variant_id,o\.color_id FROM public\.sales_orders o JOIN public\.payment_requests p ON p\.order_id=o\.id WHERE p\.id=\$1/i.test(sql)) {
      const p = state.payment_requests.find(x => x.id === params[0]);
      const o = p && state.sales_orders.find(x => x.id === p.order_id);
      return { rows: o ? [{ order_id: o.id, variant_id: o.variant_id, color_id: o.color_id }] : [], rowCount: o ? 1 : 0 };
    }
    if (/FROM public\.payment_requests p WHERE p\.id=\$1/i.test(sql) || /FROM public\.payment_requests p JOIN public\.sales_orders o ON o\.id=p\.order_id WHERE p\.id=\$1/i.test(sql)) {
      const p = state.payment_requests.find(x => x.id === params[0]);
      const o = p && state.sales_orders.find(x => x.id === p.order_id);
      if (!p || !o) return { rows: [], rowCount: 0 };
      if (/o\.sale_id=\$2/.test(sql) && o.sale_id !== params[1]) return { rows: [], rowCount: 0 };
      return { rows: [structuredClone(p)], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL AND expires_at<=clock_timestamp\(\) LIMIT 1$/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT 1 FROM public\.payment_requests p WHERE p\.order_id=\$1 AND p\.id<>\$2 AND p\.payment_type='deposit'/i.test(sql)) {
      const ok = state.payment_requests.some(p => p.order_id === params[0] && p.id !== params[1] && p.payment_type === 'deposit' && (p.status === 'confirmed' || state.payment_confirmations.some(c => c.payment_request_id === p.id && c.decision === 'confirmed')));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^UPDATE public\.payment_requests SET status=\$2 WHERE id=\$1$/i.test(sql)) {
      const p = state.payment_requests.find(x => x.id === params[0]);
      if (p) { p.status = params[1]; p.version += 1; p.updated_at = nextIso(); }
      return { rows: [], rowCount: p ? 1 : 0 };
    }
    if (/^INSERT INTO public\.payment_confirmations/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, payment_request_id: params[0], decision: params[1], confirmed_amount: params[2] == null ? null : String(params[2]), actor_id: params[3], reason: params[4], evidence_note: params[5], decided_at: ts };
      state.payment_confirmations.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }

    // ford_order_requests & procurement
    if (/^INSERT INTO public\.ford_order_requests/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, request_number: params[0], ship_to: params[1], document_send_to: params[2], offset_amount: params[3], deduct_amount: params[4], actual_paid: params[5], bank_details: params[6], request_date: params[7], status: params[8], created_by: params[9], exported_at: null, approval_request_id: null, note: params[10], version: 1 };
      state.ford_order_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.ford_order_request_items/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, request_id: params[0], variant_id: params[1], color_id: params[2], model_code_snapshot: params[3], model_description_snapshot: params[4], color_code_snapshot: params[5], color_description_snapshot: params[6], quantity: params[7], received_quantity: 0, closed_at: null, closed_by: null, close_reason: null, ws_price: String(params[8]), line_total: String(params[9]) };
      state.ford_order_request_items.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/FROM public\.ford_order_requests WHERE id\s*=\s*\$1/i.test(sql)) {
      const r = state.ford_order_requests.find(x => x.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/FROM public\.ford_order_request_items WHERE request_id = \$1/i.test(sql)) {
      const rows = state.ford_order_request_items.filter(x => x.request_id === params[0]);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT 1 FROM public\.ford_order_request_items WHERE request_id=\$1 AND quantity>0 LIMIT 1$/i.test(sql)) {
      const ok = state.ford_order_request_items.some(x => x.request_id === params[0] && x.quantity > 0);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^INSERT INTO public\.approval_requests\(request_type,requested_by,status,reason\) VALUES\('ford_procurement'/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, request_type: 'ford_procurement', requested_by: params[0], status: 'pending', version: 1 };
      state.approval_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.ford_procurement_approval_steps/i.test(sql)) return { rows: [], rowCount: 1 };
    if (/^UPDATE public\.ford_order_requests SET status='submitted',approval_request_id=\$2 WHERE id=\$1/i.test(sql)) {
      const r = state.ford_order_requests.find(x => x.id === params[0] && ['draft', 'rejected'].includes(x.status));
      if (!r) return { rows: [], rowCount: 0 };
      r.status = 'submitted'; r.approval_request_id = params[1]; r.version += 1; r.updated_at = nextIso();
      return { rows: [structuredClone(r)], rowCount: 1 };
    }
    if (/^SELECT \* FROM public\.approval_requests WHERE id=\$1 AND request_type='ford_procurement'/i.test(sql)) {
      const r = state.approval_requests.find(x => x.id === params[0] && x.request_type === 'ford_procurement');
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^UPDATE public\.approval_requests SET status=\$2,decision_by=\$3/i.test(sql)) {
      const r = state.approval_requests.find(x => x.id === params[0] && x.status === 'pending');
      if (!r) return { rows: [], rowCount: 0 };
      r.status = params[1]; r.decision_by = params[2]; r.decided_at = nextIso(); r.decision_reason = params[3]; r.version += 1;
      return { rows: [structuredClone(r)], rowCount: 1 };
    }
    if (/^UPDATE public\.ford_order_requests SET status=\$3,approval_request_id=COALESCE\(\$5,approval_request_id\) WHERE id=\$1/i.test(sql)) {
      const r = state.ford_order_requests.find(x => x.id === params[0] && x.approval_request_id === params[1] && x.status === params[3]);
      if (!r) return { rows: [], rowCount: 0 };
      r.status = params[2]; r.approval_request_id = params[4] || r.approval_request_id; r.version += 1; r.updated_at = nextIso();
      return { rows: [structuredClone(r)], rowCount: 1 };
    }

    // audit, notifications, vehicle_proposals reconcile
    if (/^INSERT INTO public\.audit_logs/i.test(sql)) {
      state.audit_logs.push({ id: randomUUID(), actor_id: params[0], action: params[1], entity_type: params[2], entity_id: params[3], occurred_at: nextIso() });
      return { rows: [{ id: randomUUID() }], rowCount: 1 };
    }
    if (/^SELECT DISTINCT u\.id FROM public\.users u JOIN public\.user_roles ur/i.test(sql)) {
      const codes = (params[0] || []).map(c => String(c).toLowerCase());
      const rIds = new Set(state.roles.filter(r => codes.includes(r.code.toLowerCase())).map(r => r.id));
      const uIds = [...new Set(state.user_roles.filter(ur => rIds.has(ur.role_id)).map(ur => ur.user_id))];
      return { rows: uIds.map(id => ({ id })), rowCount: uIds.length };
    }
    if (/^SELECT u\.is_active, LOWER\(r\.code\) AS role_code FROM public\.users u/i.test(sql)) {
      const u = state.users.find(x => x.id === params[0]);
      if (!u) return { rows: [], rowCount: 0 };
      const rIds = state.user_roles.filter(ur => ur.user_id === u.id).map(ur => ur.role_id);
      const roles = state.roles.filter(r => rIds.includes(r.id));
      const rows = roles.length ? roles.map(r => ({ is_active: u.is_active, role_code: r.code.toLowerCase() })) : [{ is_active: u.is_active, role_code: null }];
      return { rows, rowCount: rows.length };
    }
    if (/^INSERT INTO public\.notifications\(/i.test(sql)) {
      return { rows: [{ id: randomUUID() }], rowCount: 1 };
    }
    if (/^SELECT v\.id FROM public\.vehicles v WHERE v\.variant_id=\$1 AND v\.color_id=\$2 AND v\.source_status='Sẵn'/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }

    throw new Error(`Unhandled SQL in incoming-ford-slots.test.js: ${sql}`);
  }

  const db = {
    query: (sql, params) => runQuery(sql, params),
    async transaction(fn) {
      const snapshot = structuredClone(state);
      const hooks = [];
      const client = {
        query: (sql, params) => runQuery(sql, params),
        onCommit: h => { if (typeof h === 'function') hooks.push(h); },
      };
      try {
        const res = await fn(client);
        for (const h of hooks) await h();
        return res;
      } catch (err) {
        state = snapshot;
        throw err;
      }
    },
  };

  const authStore = {
    async checkLimit() { return { allowed: true, retryAfter: 0 }; },
    async clearLimit() {},
    async consumeLimit() { return { allowed: true, retryAfter: 0 }; },
    async findUser(username) { return state.users.find(u => u.username === username) || null; },
    async createSession(userId, expectedHash, tokenHash) {
      const u = state.users.find(x => x.id === userId);
      if (!u || !u.is_active || u.password_hash !== expectedHash) return false;
      state.auth_sessions.push({ user_id: userId, token_hash: tokenHash, expires_at: new Date(Date.now() + 3600_000).toISOString(), revoked_at: null });
      return true;
    },
    async getSession(tokenHash) {
      const s = state.auth_sessions.find(x => x.token_hash === tokenHash && !x.revoked_at);
      if (!s) return null;
      const u = state.users.find(x => x.id === s.user_id && x.is_active);
      return u ? { ...u, expires_at: s.expires_at } : null;
    },
    async getRolesAndPermissions(userId) {
      const rIds = state.user_roles.filter(ur => ur.user_id === userId).map(ur => ur.role_id);
      const roles = state.roles.filter(r => rIds.includes(r.id)).map(r => r.code).sort();
      return { roles, permissions: [] };
    },
    async revokeSession(tokenHash) {
      const s = state.auth_sessions.find(x => x.token_hash === tokenHash);
      if (s) s.revoked_at = nextIso();
    },
  };

  return { IDS, db, authStore, getState: () => state };
}

function createSavepointRollbackDb(client) {
  let spCounter = 0;
  let chain = Promise.resolve();
  let queryChain = Promise.resolve();
  let insideTx = false;
  const pendingQueries = new Set();

  function enqueue(fn) {
    const p = chain.then(fn, fn);
    chain = p.catch(() => {});
    return p;
  }

  function serialQuery(...args) {
    const p = queryChain.then(() => client.query(...args), () => client.query(...args));
    queryChain = p.catch(() => {});
    return p;
  }

  function makeProxy() {
    const commitHooks = [];
    return {
      commitHooks,
      query: (...args) => serialQuery(...args),
      onCommit: fn => { if (typeof fn === 'function') commitHooks.push(fn); },
      transaction: async fn => runSavepoint(fn),
    };
  }

  async function runSavepoint(fn) {
    const sp = `sp_slots_${++spCounter}`;
    const proxy = makeProxy();
    await serialQuery(`SAVEPOINT ${sp}`);
    try {
      const result = await fn(proxy);
      await serialQuery(`RELEASE SAVEPOINT ${sp}`);
      for (const hook of proxy.commitHooks) await hook();
      return result;
    } catch (err) {
      await serialQuery(`ROLLBACK TO SAVEPOINT ${sp}`);
      await serialQuery(`RELEASE SAVEPOINT ${sp}`).catch(() => {});
      throw err;
    }
  }

  return {
    query(...args) {
      if (insideTx) return serialQuery(...args);
      const p = enqueue(() => serialQuery(...args));
      pendingQueries.add(p);
      p.finally(() => pendingQueries.delete(p));
      return p;
    },
    transaction(fn) {
      if (insideTx) return runSavepoint(fn);
      return enqueue(async () => {
        insideTx = true;
        try {
          return await runSavepoint(fn);
        } finally {
          insideTx = false;
        }
      });
    },
    async flush() {
      while (pendingQueries.size > 0) await Promise.allSettled([...pendingQueries]);
      await chain;
    },
  };
}

// =========================================================================
// 1. Unit / Service tests (createIncomingSlotsService)
// =========================================================================

test('createIncomingSlotsService counts only approved open items and confirmed unheld/unallocated waiting deposits', async () => {
  const h = createSlotsInMemoryHarness();
  const state = h.getState();
  const svc = createIncomingSlotsService({ db: h.db });
  const vId = h.IDS.variantActiveId;
  const cId = h.IDS.colorId;

  const mkReq = (status, requestDate = '2026-12-01') => {
    const id = randomUUID();
    state.ford_order_requests.push({
      id, request_number: `FORD-${id.slice(0, 6)}`, request_date: requestDate, status,
      created_at: requestDate + 'T00:00:00Z', updated_at: requestDate + 'T00:00:00Z', note: null,
    });
    return id;
  };
  const mkItem = (requestId, quantity, received = 0, closedAt = null) => {
    const id = randomUUID();
    state.ford_order_request_items.push({
      id, request_id: requestId, variant_id: vId, color_id: cId,
      model_code_snapshot: 'TERR-TIT-26', model_description_snapshot: 'Territory',
      color_code_snapshot: 'WHT', color_description_snapshot: 'White',
      quantity, received_quantity: received, closed_at: closedAt, closed_by: null, close_reason: null,
      created_at: '2026-12-01T01:00:00Z', updated_at: '2026-12-01T01:00:00Z',
    });
    return id;
  };

  // Non-approved statuses & closed item MUST be ignored
  mkItem(mkReq('draft'), 5);
  mkItem(mkReq('submitted'), 4);
  mkItem(mkReq('submitted_accounting'), 3);
  mkItem(mkReq('rejected'), 2);
  const approvedId = mkReq('approved');
  mkItem(approvedId, 4, 1, null); // 3 pending arrival
  mkItem(approvedId, 6, 0, '2026-12-01T05:00:00Z'); // closed -> ignored

  const addOrderWithPayment = ({ payStatus = 'confirmed', payType = 'deposit', confirmedAmount = '50000000.00', orderStatus = 'new', cancelledAt = null, withHold = false, withAlloc = false }) => {
    const oId = randomUUID();
    state.sales_orders.push({
      id: oId, variant_id: vId, color_id: cId, status: orderStatus,
      cancelled_at: cancelledAt, deleted_at: null, completed_at: null, locked_at: null,
    });
    if (withHold) state.vehicle_holds.push({ id: randomUUID(), order_id: oId, vehicle_id: randomUUID(), ended_at: null });
    if (withAlloc) state.vehicle_allocations.push({ id: randomUUID(), order_id: oId, vehicle_id: randomUUID(), released_at: null });
    if (payStatus) {
      const pId = randomUUID();
      state.payment_requests.push({ id: pId, order_id: oId, payment_type: payType, amount: '50000000.00', status: payStatus });
      if (payStatus === 'confirmed') {
        state.payment_confirmations.push({ id: randomUUID(), payment_request_id: pId, decision: 'confirmed', confirmed_amount: confirmedAmount });
      }
    }
    return oId;
  };

  const validWaitingId = addOrderWithPayment({ payStatus: 'confirmed', payType: 'deposit', confirmedAmount: '50000000.00' });
  addOrderWithPayment({ payStatus: 'pending', payType: 'deposit' }); // unconfirmed -> ignored
  addOrderWithPayment({ payStatus: 'rejected', payType: 'deposit' }); // rejected -> ignored
  addOrderWithPayment({ payStatus: 'confirmed', payType: 'deposit', cancelledAt: '2026-12-02T00:00:00Z' }); // cancelled -> ignored
  addOrderWithPayment({ payStatus: 'confirmed', payType: 'deposit', withHold: true }); // held -> ignored
  addOrderWithPayment({ payStatus: 'confirmed', payType: 'deposit', withAlloc: true }); // allocated -> ignored

  const status = await svc.getSlotStatusForConfig(null, vId, cId);
  assert.equal(status.availableStock, 0);
  assert.equal(status.incomingOrdered, 3);
  assert.equal(status.confirmedWaitingDeposits, 1);
  assert.equal(status.netIncomingSlots, 2);
  assert.equal(status.remainingIncomingSlots, 2);
  assert.equal(status.hasIncomingSlot, true);
  assert.equal(status.hasSupply, true);

  const excluded = await svc.getSlotStatusForConfig(null, vId, cId, { excludeOrderId: validWaitingId });
  assert.equal(excluded.confirmedWaitingDeposits, 0);
  assert.equal(excluded.remainingIncomingSlots, 3);
});

test('consumeIncomingOnVehicleReceived decrements quantity - received_quantity FIFO across approved requests', async () => {
  const h = createSlotsInMemoryHarness();
  const state = h.getState();
  const svc = createIncomingSlotsService({ db: h.db });
  const vId = h.IDS.variantActiveId;
  const cId = h.IDS.colorId;

  const r1 = randomUUID();
  const r2 = randomUUID();
  const rDraft = randomUUID();
  state.ford_order_requests.push(
    { id: r2, request_number: 'FORD-2', request_date: '2026-12-05', status: 'approved', created_at: '2026-12-05T00:00:00Z', note: null },
    { id: r1, request_number: 'FORD-1', request_date: '2026-12-01', status: 'approved', created_at: '2026-12-01T00:00:00Z', note: null },
    { id: rDraft, request_number: 'FORD-D', request_date: '2026-11-30', status: 'draft', created_at: '2026-11-30T00:00:00Z', note: null }
  );
  const item1 = { id: randomUUID(), request_id: r1, variant_id: vId, color_id: cId, quantity: 2, received_quantity: 1, closed_at: null, created_at: '2026-12-01T01:00:00Z', updated_at: '2026-12-01T01:00:00Z' };
  const item2 = { id: randomUUID(), request_id: r2, variant_id: vId, color_id: cId, quantity: 2, received_quantity: 0, closed_at: null, created_at: '2026-12-05T01:00:00Z', updated_at: '2026-12-05T01:00:00Z' };
  const itemDraft = { id: randomUUID(), request_id: rDraft, variant_id: vId, color_id: cId, quantity: 3, received_quantity: 0, closed_at: null, created_at: '2026-11-30T01:00:00Z', updated_at: '2026-11-30T01:00:00Z' };
  state.ford_order_request_items.push(item2, item1, itemDraft);

  const res = await h.db.transaction(client => svc.consumeIncomingOnVehicleReceived(client, { variantId: vId, colorId: cId, count: 2 }));
  assert.equal(res.consumed, 2);
  assert.deepEqual(res.updatedItemIds, [item1.id, item2.id]);
  assert.equal(state.ford_order_request_items.find(x => x.id === item1.id).received_quantity, 2);
  assert.equal(state.ford_order_request_items.find(x => x.id === item2.id).received_quantity, 1);
  assert.equal(state.ford_order_request_items.find(x => x.id === itemDraft.id).received_quantity, 0);
});

test('closeIncomingItem sets closed metadata, prevents double close (409), records audit, and emits onInventoryChanged', async () => {
  const h = createSlotsInMemoryHarness();
  const state = h.getState();
  const audits = [];
  const syncEvents = [];
  const svc = createIncomingSlotsService({
    db: h.db,
    recordAudit: async (_c, entry) => audits.push(entry),
    onInventoryChanged: async (_c, evt) => syncEvents.push(evt),
  });

  const reqId = randomUUID();
  const itemId = randomUUID();
  state.ford_order_requests.push({ id: reqId, request_number: 'FORD-CLOSE-1', request_date: '2026-12-01', status: 'approved', created_at: '2026-12-01T00:00:00Z', note: null });
  state.ford_order_request_items.push({
    id: itemId, request_id: reqId, variant_id: h.IDS.variantActiveId, color_id: h.IDS.colorId,
    quantity: 3, received_quantity: 1, closed_at: null, closed_by: null, close_reason: null,
    created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z',
  });

  const closed = await svc.closeIncomingItem({ id: h.IDS.admin }, itemId, { reason: 'Hang huy dot giao' });
  assert.equal(closed.id, itemId);
  assert.ok(closed.closedAt);
  assert.equal(closed.closedBy, h.IDS.admin);
  assert.equal(closed.closeReason, 'Hang huy dot giao');
  assert.equal(audits.length, 1);
  assert.equal(audits[0].action, 'ford_orders.incoming_item_closed');
  assert.equal(syncEvents.length, 1);
  assert.equal(syncEvents[0].eventType, 'ford_orders.incoming_closed');

  await assert.rejects(
    svc.closeIncomingItem({ id: h.IDS.admin }, itemId, { reason: 'Double close' }),
    err => err.status === 409 && err.code === 'INVALID_TRANSITION'
  );
  assert.equal(audits.length, 1);
  assert.equal(syncEvents.length, 1);
});

test('listAdminIncomingSummary filters by month, quarter, year, and modelId preserving FIFO deposit allocation and listSalesIncomingAvailability filters by modelId', async () => {
  const h = createSlotsInMemoryHarness();
  const state = h.getState();
  const svc = createIncomingSlotsService({ db: h.db });

  const otherModelId = randomUUID();
  const otherVarId = randomUUID();
  state.vehicle_models.push({ id: otherModelId, code: 'EVR', name: 'Ford Everest', image_url: null, is_active: true, catalog_status: 'active' });
  state.vehicle_variants.push({ id: otherVarId, model_id: otherModelId, model_code: 'EVR-TIT', name: 'Everest Titanium', description: 'Everest Titanium', ws_price: '1200000000.00', approved_retail_price: '1300000000.00', image_url: null, is_active: true, catalog_status: 'active' });
  state.variant_colors.push({ id: randomUUID(), variant_id: otherVarId, color_id: h.IDS.colorId, image_url: null, is_active: true, catalog_status: 'active', approved_retail_price: '1300000000.00', retail_price_approved_by: h.IDS.admin, retail_price_approved_at: '2026-01-01T00:00:00.000Z' });

  const rQ3 = randomUUID();
  const rQ4 = randomUUID();
  const r2025 = randomUUID();
  state.ford_order_requests.push(
    { id: rQ3, request_number: 'FORD-Q3', request_date: '2026-08-10', status: 'approved', created_at: '2026-08-10T00:00:00Z', note: null },
    { id: rQ4, request_number: 'FORD-Q4', request_date: '2026-10-15', status: 'approved', created_at: '2026-10-15T00:00:00Z', note: null },
    { id: r2025, request_number: 'FORD-2025', request_date: '2025-11-05', status: 'approved', created_at: '2025-11-05T00:00:00Z', note: null }
  );
  state.ford_order_request_items.push(
    { id: randomUUID(), request_id: rQ3, variant_id: h.IDS.variantActiveId, color_id: h.IDS.colorId, quantity: 2, received_quantity: 0, closed_at: null, closed_by: null, close_reason: null, created_at: '2026-08-10T01:00:00Z', updated_at: '2026-08-10T01:00:00Z' },
    { id: randomUUID(), request_id: rQ4, variant_id: h.IDS.variantActiveId, color_id: h.IDS.colorId, quantity: 3, received_quantity: 0, closed_at: null, closed_by: null, close_reason: null, created_at: '2026-10-15T01:00:00Z', updated_at: '2026-10-15T01:00:00Z' },
    { id: randomUUID(), request_id: rQ4, variant_id: otherVarId, color_id: h.IDS.colorId, quantity: 1, received_quantity: 0, closed_at: null, closed_by: null, close_reason: null, created_at: '2026-10-15T02:00:00Z', updated_at: '2026-10-15T02:00:00Z' },
    { id: randomUUID(), request_id: r2025, variant_id: h.IDS.variantProcId, color_id: h.IDS.colorId, quantity: 1, received_quantity: 0, closed_at: null, closed_by: null, close_reason: null, created_at: '2025-11-05T01:00:00Z', updated_at: '2025-11-05T01:00:00Z' }
  );

  // 1 confirmed waiting deposit on variantActiveId -> consumes FIFO slot from rQ3 (Aug) first
  const oId = randomUUID();
  const pId = randomUUID();
  state.sales_orders.push({ id: oId, variant_id: h.IDS.variantActiveId, color_id: h.IDS.colorId, status: 'new', cancelled_at: null, deleted_at: null, completed_at: null, locked_at: null });
  state.payment_requests.push({ id: pId, order_id: oId, payment_type: 'deposit', amount: '50000000.00', status: 'confirmed' });
  state.payment_confirmations.push({ id: randomUUID(), payment_request_id: pId, decision: 'confirmed', confirmed_amount: '50000000.00' });

  const augOnly = await svc.listAdminIncomingSummary({ periodType: 'month', year: 2026, month: 8 });
  assert.equal(augOnly.items.length, 1);
  assert.equal(augOnly.items[0].requestNumber, 'FORD-Q3');
  assert.equal(augOnly.items[0].depositedWaitingCount, 1);
  assert.equal(augOnly.items[0].remainingSlots, 1);
  assert.equal(augOnly.totals.totalPendingArrival, 2);
  assert.equal(augOnly.totals.totalRemainingSlots, 1);
  assert.ok(augOnly.availableYears.includes(2025));
  assert.ok(augOnly.availableYears.includes(2026));

  const q4All = await svc.listAdminIncomingSummary({ periodType: 'quarter', year: 2026, quarter: 4 });
  assert.equal(q4All.items.length, 2);
  assert.equal(q4All.totals.totalPendingArrival, 4);
  assert.equal(q4All.totals.totalRemainingSlots, 4);

  const q4Everest = await svc.listAdminIncomingSummary({ periodType: 'quarter', year: 2026, quarter: 4, modelId: otherModelId });
  assert.equal(q4Everest.items.length, 1);
  assert.equal(q4Everest.items[0].modelId, otherModelId);
  assert.equal(q4Everest.totals.totalRemainingSlots, 1);

  const year2025 = await svc.listAdminIncomingSummary({ periodType: 'year', year: 2025 });
  assert.equal(year2025.items.length, 1);
  assert.equal(year2025.items[0].requestNumber, 'FORD-2025');

  const saleEverest = await svc.listSalesIncomingAvailability({ modelId: otherModelId });
  assert.equal(saleEverest.length, 1);
  assert.equal(saleEverest[0].modelId, otherModelId);
  assert.equal(saleEverest[0].hasIncomingSlot, true);
  assert.equal(Object.hasOwn(saleEverest[0], 'quantity'), false);

  await assert.rejects(svc.listAdminIncomingSummary({ periodType: 'week', year: 2026 }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
  await assert.rejects(svc.listAdminIncomingSummary({ periodType: 'month', year: 2026, month: 13 }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
  await assert.rejects(svc.listAdminIncomingSummary({ periodType: 'quarter', year: 2026, quarter: 5 }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
  await assert.rejects(svc.listAdminIncomingSummary({ periodType: 'month', month: 8 }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
  await assert.rejects(svc.listAdminIncomingSummary({ modelId: 'not-a-uuid' }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
  await assert.rejects(svc.listSalesIncomingAvailability({ modelId: 'not-a-uuid' }), err => err.status === 422 && err.code === 'VALIDATION_ERROR');
});

// =========================================================================
// 2. HTTP API & Security tests (via createApp / createApiRouter)
// =========================================================================

test('HTTP API & Security: RBAC, sales incoming privacy, manual OK2S block, procurement_only min 50M, and deposit race 409', async () => {
  const pwHash = await hashPassword('SlotSecret123!');
  const h = createSlotsInMemoryHarness(pwHash);
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'postgres://localhost:5432/unused',
    CSRF_SECRET: 'slots-csrf-secret-32-chars-minimum-x',
    COOKIE_SECURE: 'false',
    ALLOWED_ORIGINS: 'http://localhost:3000',
  });

  const api = createApiRouter({ db: h.db, authStore: h.authStore, config, overrides: { disableRealtime: true } });
  const app = createApp({ config, store: h.authStore, apiRouter: api });

  const login = async username => {
    const res = await rawRequest(app, 'POST', '/api/v1/auth/login', { username, password: 'SlotSecret123!' }, { origin: 'http://localhost:3000' });
    assert.equal(res.status, 200, `Login failed for ${username}`);
    const setCookies = String(res.headers['set-cookie'] || '');
    const match = /pmf_session=([^;]+)/.exec(setCookies);
    return { cookie: `pmf_session=${match[1]}`, csrf: res.body.data.csrfToken };
  };

  const sessions = {
    sale: await login('sale'),
    admin: await login('admin'),
    ketoan: await login('ketoan'),
    quanly: await login('quanly'),
    dangky: await login('dangky'),
  };

  const call = (actor, method, path, body, extra = {}) => {
    const headers = { origin: 'http://localhost:3000', cookie: sessions[actor].cookie };
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
      headers['x-csrf-token'] = sessions[actor].csrf;
      if (extra.idempotencyKey !== false) headers['idempotency-key'] = extra.idempotencyKey || randomUUID();
    }
    if (extra.ifMatch) headers['if-match'] = extra.ifMatch;
    return rawRequest(app, method, path, body, headers);
  };

  try {
    // Seed 1 customer owned by sale
    const custRes = await call('sale', 'POST', '/api/v1/customers', { customerType: 'individual', legalName: 'Khach Incoming', phone: '0901234567' });
    assert.equal(custRes.status, 201);
    const customerId = custRes.body.data.id;

    // 1. Admin creates Ford order with 1 active item + 1 procurement_only item, Manager & Accountant approve
    const fordRes = await call('admin', 'POST', '/api/v1/ford-order-requests', {
      requestDate: '2026-12-02',
      shipTo: 'Phu My Ford Q7',
      items: [
        { variantId: h.IDS.variantActiveId, colorId: h.IDS.colorId, quantity: 1, wsPrice: '820000000.00' },
        { variantId: h.IDS.variantProcId, colorId: h.IDS.colorId, quantity: 1, wsPrice: '800000000.00' },
      ],
    });
    assert.equal(fordRes.status, 201);
    const fordId = fordRes.body.data.id;
    const fordItemActiveId = fordRes.body.data.items[0].id;
    const fordSub = await call('admin', 'POST', `/api/v1/ford-order-requests/${fordId}/submit`, {}, { ifMatch: fordRes.headers.etag });
    assert.equal(fordSub.status, 200);
    const fordMgr = await call('quanly', 'POST', `/api/v1/ford-order-requests/${fordId}/approve`, {}, { ifMatch: fordSub.headers.etag });
    assert.equal(fordMgr.status, 200);
    const fordAcc = await call('ketoan', 'POST', `/api/v1/ford-order-requests/${fordId}/approve`, {}, { ifMatch: fordMgr.headers.etag });
    assert.equal(fordAcc.status, 200);

    // 2. GET /api/v1/sales-stock/incoming privacy & RBAC
    const saleInc = await call('sale', 'GET', '/api/v1/sales-stock/incoming');
    assert.equal(saleInc.status, 200);
    assert.equal(saleInc.body.data.length, 2);
    const forbiddenFields = ['quantity', 'receivedQuantity', 'remainingSlots', 'confirmedWaitingDeposits', 'wsPrice', 'requestNumber'];
    for (const row of saleInc.body.data) {
      for (const field of forbiddenFields) {
        assert.equal(Object.hasOwn(row, field), false, `Sale incoming MUST NOT expose ${field}`);
      }
      assert.equal(row.hasIncomingSlot, true);
      assert.equal(row.incomingStatus, 'available');
    }
    assert.equal((await call('ketoan', 'GET', '/api/v1/sales-stock/incoming')).status, 403);
    assert.equal((await call('dangky', 'GET', '/api/v1/sales-stock/incoming')).status, 403);

    // 3. GET /api/v1/ford-order-requests/incoming-summary RBAC & period/modelId filters
    const admSum = await call('admin', 'GET', '/api/v1/ford-order-requests/incoming-summary');
    assert.equal(admSum.status, 200);
    assert.equal(admSum.body.data.totals.totalRemainingSlots, 2);
    assert.ok(Array.isArray(admSum.body.data.availableYears) && admSum.body.data.availableYears.includes(2026));
    const admDec = await call('admin', 'GET', `/api/v1/ford-order-requests/incoming-summary?periodType=month&year=2026&month=12&modelId=${h.IDS.modelId}`);
    assert.equal(admDec.status, 200);
    assert.equal(admDec.body.data.items.length, 2);
    assert.equal(admDec.body.data.filters.month, 12);
    const admQ1 = await call('admin', 'GET', '/api/v1/ford-order-requests/incoming-summary?periodType=quarter&year=2026&quarter=1');
    assert.equal(admQ1.status, 200);
    assert.equal(admQ1.body.data.items.length, 0);
    assert.equal((await call('admin', 'GET', '/api/v1/ford-order-requests/incoming-summary?periodType=bad')).status, 422);
    const saleIncModel = await call('sale', 'GET', `/api/v1/sales-stock/incoming?modelId=${h.IDS.modelId}`);
    assert.equal(saleIncModel.status, 200);
    assert.equal(saleIncModel.body.data.length, 2);
    assert.equal((await call('sale', 'GET', '/api/v1/sales-stock/incoming?modelId=invalid')).status, 422);
    assert.equal((await call('quanly', 'GET', '/api/v1/ford-order-requests/incoming-summary')).status, 200);
    assert.equal((await call('sale', 'GET', '/api/v1/ford-order-requests/incoming-summary')).status, 403);
    assert.equal((await call('ketoan', 'GET', '/api/v1/ford-order-requests/incoming-summary')).status, 403);
    assert.equal((await call('dangky', 'GET', '/api/v1/ford-order-requests/incoming-summary')).status, 403);

    // 4. Manual vehicle creation with OK2S + incoming rejected 422
    const manualIncoming = await call('admin', 'POST', '/api/v1/vehicles', {
      variantId: h.IDS.variantActiveId,
      colorId: h.IDS.colorId,
      vin: 'RL0OK2S0000000001',
      sourceStatus: 'OK2S',
      availabilityStatus: 'incoming',
    });
    assert.equal(manualIncoming.status, 422);

    // 5. Waiting order blocked 409 INCOMING_SLOTS_EXHAUSTED when exhausted (variantEmptyId has 0 stock & 0 incoming)
    const exhaustedOrd = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: h.IDS.variantEmptyId, colorId: h.IDS.colorId, salePrice: '830000000.00',
    });
    assert.equal(exhaustedOrd.status, 409);
    assert.equal(exhaustedOrd.body.error.code, 'INCOMING_SLOTS_EXHAUSTED');

    // 6. procurement_only without approved_retail_price: < 50M rejected 422, >= 50M allowed 201
    const procLowPrice = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: h.IDS.variantProcId, colorId: h.IDS.colorId, salePrice: '49999999.99',
    });
    assert.equal(procLowPrice.status, 422);
    const procValid = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: h.IDS.variantProcId, colorId: h.IDS.colorId, salePrice: MIN_PROVISIONAL_PRICE_VND,
    });
    assert.equal(procValid.status, 201);
    assert.equal(procValid.body.data.approvedRetailPriceSnapshot, null);

    // Provisional procurement_only deposit < 50M blocked 422 BUSINESS_RULE_UNMET on confirm
    const procPayLow = await call('sale', 'POST', `/api/v1/orders/${procValid.body.data.id}/payment-requests`, {
      paymentType: 'deposit', amount: '49000000.00', paymentDate: '2026-12-02', method: 'transfer',
    });
    assert.equal(procPayLow.status, 201);
    const procConfLow = await call('ketoan', 'POST', `/api/v1/payment-requests/${procPayLow.body.data.id}/confirm`, {
      confirmedAmount: '49000000.00',
    }, { ifMatch: procPayLow.headers.etag });
    assert.equal(procConfLow.status, 422);
    assert.equal(procConfLow.body.error.code, 'BUSINESS_RULE_UNMET');

    // 7. Payment confirm race on last incoming slot (1 slot on variantActiveId):
    // 1st and 2nd waiting orders created while 1 slot is un-deposited; 1st confirms -> 200; 2nd confirms -> 409 INCOMING_SLOTS_EXHAUSTED
    const w1 = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: h.IDS.variantActiveId, colorId: h.IDS.colorId, salePrice: '850000000.00',
    });
    const w2 = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: h.IDS.variantActiveId, colorId: h.IDS.colorId, salePrice: '850000000.00',
    });
    assert.equal(w1.status, 201);
    assert.equal(w2.status, 201);
    const p1 = await call('sale', 'POST', `/api/v1/orders/${w1.body.data.id}/payment-requests`, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-02', method: 'transfer',
    });
    const p2 = await call('sale', 'POST', `/api/v1/orders/${w2.body.data.id}/payment-requests`, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-02', method: 'transfer',
    });
    assert.equal(p1.status, 201);
    assert.equal(p2.status, 201);

    const c1 = await call('ketoan', 'POST', `/api/v1/payment-requests/${p1.body.data.id}/confirm`, {
      confirmedAmount: '50000000.00',
    }, { ifMatch: p1.headers.etag });
    assert.equal(c1.status, 200);

    const c2 = await call('ketoan', 'POST', `/api/v1/payment-requests/${p2.body.data.id}/confirm`, {
      confirmedAmount: '50000000.00',
    }, { ifMatch: p2.headers.etag });
    assert.equal(c2.status, 409);
    assert.equal(c2.body.error.code, 'INCOMING_SLOTS_EXHAUSTED');

    // 8. POST /api/v1/ford-order-requests/items/:itemId/close RBAC & Admin close
    assert.equal((await call('sale', 'POST', `/api/v1/ford-order-requests/items/${fordItemActiveId}/close`, {})).status, 403);
    assert.equal((await call('quanly', 'POST', `/api/v1/ford-order-requests/items/${fordItemActiveId}/close`, {})).status, 403);
    assert.equal((await call('ketoan', 'POST', `/api/v1/ford-order-requests/items/${fordItemActiveId}/close`, {})).status, 403);

    const closeRes = await call('admin', 'POST', `/api/v1/ford-order-requests/items/${fordItemActiveId}/close`, { reason: 'Dong suat test' });
    assert.equal(closeRes.status, 200);
    assert.ok(closeRes.body.data.closedAt);
    assert.equal((await call('admin', 'POST', `/api/v1/ford-order-requests/items/${fordItemActiveId}/close`, { reason: 'Lai' })).status, 409);
  } finally {
    api.close();
  }
});

// =========================================================================
// 3. PostgreSQL Transactional Integration Test (BEGIN ... ROLLBACK)
// =========================================================================

test('PostgreSQL transactional integration: incoming Ford order slots, waiting order gates, XLSX FIFO consumption, and close', async t => {
  if (!process.env.DATABASE_URL) {
    t.skip('DATABASE_URL not set');
    return;
  }

  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
  } catch (err) {
    t.skip(`PostgreSQL unreachable: ${err.message}`);
    return;
  }

  const colCheck = await client.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'ford_order_request_items'
       AND column_name IN ('received_quantity', 'closed_at', 'closed_by', 'close_reason')`
  );
  if (colCheck.rowCount < 4) {
    await client.end();
    t.skip('incoming_ford_order_slots migration not applied yet');
    return;
  }

  const suffix = randomUUID().slice(0, 8);
  const ids = {
    sale: randomUUID(),
    admin: randomUUID(),
    ketoan: randomUUID(),
    quanly: randomUUID(),
    model: randomUUID(),
    variantActive: randomUUID(),
    variantProc: randomUUID(),
    color: randomUUID(),
  };

  let db;
  let api;
  try {
    await client.query('BEGIN');

    const rolesRes = await client.query('SELECT id, code FROM public.roles');
    const roleByCode = new Map(rolesRes.rows.map(r => [r.code.toLowerCase(), r.id]));
    const pwHash = await hashPassword('PgSlots123!');

    const usersToCreate = [
      [ids.sale, `pg_slot_sale_${suffix}`, 'PG Slot Sale', 'sale'],
      [ids.admin, `pg_slot_admin_${suffix}`, 'PG Slot Admin', 'admin'],
      [ids.ketoan, `pg_slot_acc_${suffix}`, 'PG Slot Acc', 'ketoan'],
      [ids.quanly, `pg_slot_mgr_${suffix}`, 'PG Slot Mgr', 'quanly'],
    ];
    for (const [id, uname, fname, roleCode] of usersToCreate) {
      await client.query(
        'INSERT INTO public.users (id, username, password_hash, full_name, is_active, must_change_password) VALUES ($1,$2,$3,$4,true,false)',
        [id, uname, pwHash, fname]
      );
      const roleId = roleByCode.get(roleCode);
      assert.ok(roleId, `Role ${roleCode} must exist in public.roles`);
      await client.query('INSERT INTO public.user_roles (user_id, role_id, assigned_at) VALUES ($1,$2,now())', [id, roleId]);
    }

    await client.query(
      "INSERT INTO public.vehicle_models (id, code, name, is_active, catalog_status) VALUES ($1,$2,$3,true,'active')",
      [ids.model, `PGM_${suffix}`, `PG Territory ${suffix}`]
    );
    await client.query(
      `INSERT INTO public.vehicle_variants (id, model_id, model_code, name, description, ws_price, approved_retail_price, retail_price_approved_by, retail_price_approved_at, is_active, catalog_status)
       VALUES ($1,$2,$3,'PG Active','PG Active','820000000.00','850000000.00',$4,now(),true,'active'),
              ($5,$2,$6,'PG Proc','PG Proc','800000000.00',NULL,NULL,NULL,false,'procurement_only')`,
      [ids.variantActive, ids.model, `PGVA-${suffix}`, ids.admin, ids.variantProc, `PGVP-${suffix}`]
    );
    await client.query(
      'INSERT INTO public.colors (id, code, name, is_active) VALUES ($1,$2,$3,true)',
      [ids.color, `PGC_${suffix}`, `White ${suffix}`]
    );
    await client.query(
      `INSERT INTO public.variant_colors (variant_id, color_id, is_active, catalog_status, approved_retail_price, retail_price_approved_by, retail_price_approved_at)
       VALUES ($1,$2,true,'active','850000000.00',$3,now()),
              ($4,$2,true,'procurement_only',NULL,NULL,NULL)`,
      [ids.variantActive, ids.color, ids.admin, ids.variantProc]
    );

    db = createSavepointRollbackDb(client);
    const { createAuthStore } = require('../src/modules/auth/store');
    const authStore = createAuthStore(db);
    const config = loadConfig({
      NODE_ENV: 'test',
      DATABASE_URL: process.env.DATABASE_URL,
      CSRF_SECRET: 'pg-slots-csrf-secret-32-chars-min-xx',
      COOKIE_SECURE: 'false',
      ALLOWED_ORIGINS: 'http://localhost:3000',
    });
    api = createApiRouter({ db, authStore, config, overrides: { disableRealtime: true } });
    const app = createApp({ config, store: authStore, apiRouter: api });

    const login = async username => {
      const res = await rawRequest(app, 'POST', '/api/v1/auth/login', { username, password: 'PgSlots123!' }, { origin: 'http://localhost:3000' });
      assert.equal(res.status, 200);
      const m = /pmf_session=([^;]+)/.exec(String(res.headers['set-cookie'] || ''));
      return { cookie: `pmf_session=${m[1]}`, csrf: res.body.data.csrfToken };
    };
    const sessions = {
      sale: await login(`pg_slot_sale_${suffix}`),
      admin: await login(`pg_slot_admin_${suffix}`),
      ketoan: await login(`pg_slot_acc_${suffix}`),
      quanly: await login(`pg_slot_mgr_${suffix}`),
    };
    const call = (actor, method, path, body, extra = {}) => {
      const headers = { origin: 'http://localhost:3000', cookie: sessions[actor].cookie };
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) {
        headers['x-csrf-token'] = sessions[actor].csrf;
        if (extra.idempotencyKey !== false) headers['idempotency-key'] = extra.idempotencyKey || randomUUID();
      }
      if (extra.ifMatch) headers['if-match'] = extra.ifMatch;
      return rawRequest(app, method, path, body, headers);
    };

    const cust = await call('sale', 'POST', '/api/v1/customers', { customerType: 'individual', legalName: 'PG Khach', phone: '0908887766' });
    assert.equal(cust.status, 201);
    const customerId = cust.body.data.id;

    // Waiting order blocked before any approved Ford order
    const preBlocked = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: ids.variantActive, colorId: ids.color, salePrice: '850000000.00',
    });
    assert.equal(preBlocked.status, 409);
    assert.equal(preBlocked.body.error.code, 'INCOMING_SLOTS_EXHAUSTED');

    // Approve 2 Ford order requests (each quantity 1) for FIFO consumption test, plus 1 procurement_only item
    const approveFordOrder = async (reqDate, items) => {
      const c = await call('admin', 'POST', '/api/v1/ford-order-requests', { requestDate: reqDate, shipTo: 'PMF Q7', items });
      assert.equal(c.status, 201);
      const s = await call('admin', 'POST', `/api/v1/ford-order-requests/${c.body.data.id}/submit`, {}, { ifMatch: c.headers.etag });
      assert.equal(s.status, 200);
      const m = await call('quanly', 'POST', `/api/v1/ford-order-requests/${c.body.data.id}/approve`, {}, { ifMatch: s.headers.etag });
      assert.equal(m.status, 200);
      const a = await call('ketoan', 'POST', `/api/v1/ford-order-requests/${c.body.data.id}/approve`, {}, { ifMatch: m.headers.etag });
      assert.equal(a.status, 200);
      return c.body.data;
    };

    const f1 = await approveFordOrder('2026-12-01', [{ variantId: ids.variantActive, colorId: ids.color, quantity: 1, wsPrice: '820000000.00' }]);
    const f2 = await approveFordOrder('2026-12-02', [
      { variantId: ids.variantActive, colorId: ids.color, quantity: 1, wsPrice: '820000000.00' },
      { variantId: ids.variantProc, colorId: ids.color, quantity: 1, wsPrice: '800000000.00' },
    ]);

    // Sale reads incoming without leak
    const saleInc = await call('sale', 'GET', '/api/v1/sales-stock/incoming');
    assert.equal(saleInc.status, 200);
    const pgActiveInc = saleInc.body.data.find(x => x.variantId === ids.variantActive);
    const pgProcInc = saleInc.body.data.find(x => x.variantId === ids.variantProc);
    assert.ok(pgActiveInc && pgProcInc);
    assert.equal(Object.hasOwn(pgActiveInc, 'quantity'), false);
    assert.equal(Object.hasOwn(pgActiveInc, 'wsPrice'), false);
    assert.equal(Object.hasOwn(pgActiveInc, 'requestNumber'), false);

    // Waiting orders on procurement_only: min 50M
    const procBad = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: ids.variantProc, colorId: ids.color, salePrice: '45000000.00',
    });
    assert.equal(procBad.status, 422);
    const procOk = await call('sale', 'POST', '/api/v1/orders', {
      customerId, purchaseType: 'cash', variantId: ids.variantProc, colorId: ids.color, salePrice: '50000000.00',
    });
    assert.equal(procOk.status, 201);

    // XLSX import 1 Sẵn vehicle for variantActive -> FIFO consumes f1 item (received_quantity = 1), leaving f2 open
    const xlsxBuf = buildXlsxFromRows([
      TEMPLATE_HEADERS,
      [`PMF-PG-${suffix}`, `RL0PG${suffix.toUpperCase()}00001`, `ENGPG${suffix}`, `PGVA-${suffix}`, '', `PGC_${suffix}`, '', 'Sẵn', 2026, '2026-12-02', 'Kho Q7', 'PG FIFO import'],
    ]);
    const boundary = `----PmfPgSlots${randomUUID().replace(/-/g, '')}`;
    const mpBody = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="pg-slot.xlsx"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n`),
      xlsxBuf,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const prev = await rawRequest(app, 'POST', '/api/v1/vehicle-imports/preview', mpBody, {
      origin: 'http://localhost:3000', cookie: sessions.admin.cookie, 'x-csrf-token': sessions.admin.csrf, 'content-type': `multipart/form-data; boundary=${boundary}`,
    });
    assert.equal(prev.status, 200);
    assert.equal(prev.body.data.canCommit, true);
    const comm = await call('admin', 'POST', `/api/v1/vehicle-imports/${prev.body.data.importId}/commit`, {});
    assert.equal(comm.status, 200);

    const f1Row = (await client.query('SELECT received_quantity FROM public.ford_order_request_items WHERE id = $1', [f1.items[0].id])).rows[0];
    const f2Row = (await client.query('SELECT received_quantity FROM public.ford_order_request_items WHERE id = $1', [f2.items[0].id])).rows[0];
    assert.equal(Number(f1Row.received_quantity), 1);
    assert.equal(Number(f2Row.received_quantity), 0);

    // Admin closes f2 item -> 200; double close -> 409
    const closeRes = await call('admin', 'POST', `/api/v1/ford-order-requests/items/${f2.items[0].id}/close`, { reason: 'PG close test' });
    assert.equal(closeRes.status, 200);
    assert.equal((await call('admin', 'POST', `/api/v1/ford-order-requests/items/${f2.items[0].id}/close`, {})).status, 409);
  } finally {
    if (api) api.close();
    if (db) await db.flush().catch(() => {});
    await client.query('ROLLBACK').catch(() => {});
    const left = await client.query('SELECT count(*)::int AS c FROM public.users WHERE id = ANY($1::uuid[])', [[ids.sale, ids.admin, ids.ketoan, ids.quanly]]);
    await client.end();
    assert.equal(left.rows[0].c, 0, 'PG test must roll back all fixtures');
  }
});

// =========================================================================
// 4. Playwright Browser UI Tests
// =========================================================================

test('Playwright UI: Admin 5th KPI panel, prominent model badges, lazy line tabs (Sale & Admin), month/quarter filters, and waiting order UI', { skip: !fs.existsSync(chrome), timeout: 60000 }, async () => {
  const adminToken = 'c'.repeat(43);
  const saleToken = 'd'.repeat(43);
  const adminUid = '11111111-1111-4111-8111-111111111201';
  const saleUid = '22222222-2222-4222-8222-222222222202';
  const modelId = '33333333-3333-4333-8333-333333333201';
  const explorerModelId = '33333333-3333-4333-8333-333333333202';
  const varProcId = '44444444-4444-4444-8444-444444444201';
  const varExhId = '44444444-4444-4444-8444-444444444202';
  const varExpId = '44444444-4444-4444-8444-444444444203';
  const colorId = '55555555-5555-4555-8555-555555555201';
  const incomingItemId = '66666666-6666-4666-8666-666666666201';
  const incomingItemQ1Id = '66666666-6666-4666-8666-666666666202';

  const tokensMap = {
    [createHash('sha256').update(adminToken).digest('hex')]: { id: adminUid, username: 'admin', fullName: 'Admin UI', roles: ['admin'] },
    [createHash('sha256').update(saleToken).digest('hex')]: { id: saleUid, username: 'sale', fullName: 'Sale UI', roles: ['sale'] },
  };
  const server = makeAuthServer(tokensMap).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  let browser;

  const uiState = {
    closedRequests: [],
    adminIncomingQueries: [],
    salesIncomingQueries: [],
    salesVehiclesQueries: [],
    allAdminItems: [
      {
        id: incomingItemId,
        requestId: randomUUID(),
        requestNumber: 'FORD-20261207-001',
        requestDate: '2026-12-07',
        modelId,
        modelCode: 'TERR',
        modelName: 'Ford Territory',
        variantId: varProcId,
        variantCode: 'TERR-PROC',
        variantName: 'Territory Sport (Procurement)',
        colorId,
        colorCode: 'WHT',
        colorName: 'Trắng',
        catalogStatus: 'procurement_only',
        approvedRetailPrice: null,
        quantity: 3,
        receivedQuantity: 1,
        pendingArrivalQuantity: 2,
        depositedWaitingCount: 1,
        remainingSlots: 1,
        slotStatus: 'available',
        closedAt: null,
        closedBy: null,
        closeReason: null,
      },
      {
        id: incomingItemQ1Id,
        requestId: randomUUID(),
        requestNumber: 'FORD-20260215-002',
        requestDate: '2026-02-15',
        modelId,
        modelCode: 'TERR',
        modelName: 'Ford Territory',
        variantId: varExhId,
        variantCode: 'TERR-EXH',
        variantName: 'Territory Trend (Exhausted)',
        colorId,
        colorCode: 'WHT',
        colorName: 'Trắng',
        catalogStatus: 'active',
        approvedRetailPrice: '820000000.00',
        quantity: 2,
        receivedQuantity: 1,
        pendingArrivalQuantity: 1,
        depositedWaitingCount: 1,
        remainingSlots: 0,
        slotStatus: 'sold_out',
        closedAt: null,
        closedBy: null,
        closeReason: null,
      },
    ],
    salesIncoming: [
      {
        modelId,
        modelCode: 'TERR',
        modelName: 'Ford Territory',
        modelImageUrl: null,
        variantId: varProcId,
        variantCode: 'TERR-PROC',
        variantName: 'Territory Sport (Procurement)',
        variantImageUrl: null,
        colorId,
        colorCode: 'WHT',
        colorName: 'Trắng',
        pairImageUrl: null,
        catalogStatus: 'procurement_only',
        approvedRetailPrice: null,
        hasIncomingSlot: true,
        incomingStatus: 'available',
        minProvisionalPrice: '50000000.00',
      },
      {
        modelId,
        modelCode: 'TERR',
        modelName: 'Ford Territory',
        modelImageUrl: null,
        variantId: varExhId,
        variantCode: 'TERR-EXH',
        variantName: 'Territory Trend (Exhausted)',
        variantImageUrl: null,
        colorId,
        colorCode: 'WHT',
        colorName: 'Trắng',
        pairImageUrl: null,
        catalogStatus: 'active',
        approvedRetailPrice: '820000000.00',
        hasIncomingSlot: false,
        incomingStatus: 'exhausted',
        minProvisionalPrice: '50000000.00',
      },
    ],
  };

  function buildFilteredAdminSummary(url) {
    const qModelId = url.searchParams.get('modelId') || null;
    const periodType = url.searchParams.get('periodType') || 'all';
    const year = Number(url.searchParams.get('year') || 0) || null;
    const month = Number(url.searchParams.get('month') || 0) || null;
    const quarter = Number(url.searchParams.get('quarter') || 0) || null;
    uiState.adminIncomingQueries.push({ modelId: qModelId, periodType, year, month, quarter });

    const filtered = uiState.allAdminItems.filter(it => {
      if (qModelId && it.modelId !== qModelId) return false;
      if (periodType === 'month' && year && month) {
        const prefix = `${year}-${String(month).padStart(2, '0')}`;
        if (!it.requestDate.startsWith(prefix)) return false;
      } else if (periodType === 'quarter' && year && quarter) {
        const y = Number(it.requestDate.slice(0, 4));
        const m = Number(it.requestDate.slice(5, 7));
        const q = Math.floor((m - 1) / 3) + 1;
        if (y !== year || q !== quarter) return false;
      } else if (periodType === 'year' && year) {
        if (!it.requestDate.startsWith(String(year))) return false;
      }
      return true;
    });

    return {
      asOf: '2026-12-07T00:00:00.000Z',
      filters: { modelId: qModelId, periodType, year, month, quarter },
      availableYears: [2026, 2025],
      totals: {
        itemCount: filtered.length,
        openItemCount: filtered.filter(x => !x.closedAt && x.pendingArrivalQuantity > 0).length,
        availableSlotItemCount: filtered.filter(x => x.slotStatus === 'available').length,
        soldOutItemCount: filtered.filter(x => x.slotStatus === 'sold_out').length,
        totalOrdered: filtered.reduce((s, x) => s + x.quantity, 0),
        totalReceived: filtered.reduce((s, x) => s + x.receivedQuantity, 0),
        totalPendingArrival: filtered.reduce((s, x) => s + x.pendingArrivalQuantity, 0),
        totalRemainingSlots: filtered.reduce((s, x) => s + x.remainingSlots, 0),
      },
      configs: [],
      items: filtered,
    };
  }

  try {
    browser = await chromium.launch({ executablePath: chrome, headless: true });

    const installRoute = async (page, role) => {
      await page.route('**/api/v1/**', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.pathname === '/api/v1/auth/me') {
          const uid = role === 'admin' ? adminUid : saleUid;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { user: { id: uid, fullName: role }, roles: [role], permissions: [], csrfToken: 'test-csrf' } }) });
        }
        if (url.pathname === '/api/v1/vehicle-models') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                { id: modelId, code: 'TERR', name: 'Ford Territory', catalogStatus: 'active', isActive: true },
                { id: explorerModelId, code: 'EXP', name: 'Ford Explorer', catalogStatus: 'active', isActive: true },
              ],
              meta: { total: 2, page: 1, totalPages: 1 },
            }),
          });
        }
        if (url.pathname === '/api/v1/vehicle-variants') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                { id: varProcId, modelId, modelCode: 'TERR-PROC', modelName: 'Ford Territory', name: 'Territory Sport (Procurement)', catalogStatus: 'procurement_only', isActive: false },
                { id: varExhId, modelId, modelCode: 'TERR-EXH', modelName: 'Ford Territory', name: 'Territory Trend (Exhausted)', catalogStatus: 'active', approvedRetailPrice: '820000000.00', isActive: true },
                { id: varExpId, modelId: explorerModelId, modelCode: 'EXP-LTD', modelName: 'Ford Explorer', name: 'Explorer Limited', catalogStatus: 'active', approvedRetailPrice: '2099000000.00', isActive: true },
              ],
              meta: { total: 3, page: 1, totalPages: 1 },
            }),
          });
        }
        if (url.pathname === '/api/v1/colors') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [{ id: colorId, code: 'WHT', name: 'Trắng', isActive: true }], meta: { total: 1, page: 1, totalPages: 1 } }) });
        }
        if (url.pathname === '/api/v1/variant-colors') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              data: [
                { id: randomUUID(), variantId: varProcId, colorId, catalogStatus: 'procurement_only', approvedRetailPrice: null, isActive: true },
                { id: randomUUID(), variantId: varExhId, colorId, catalogStatus: 'active', approvedRetailPrice: '820000000.00', isActive: true },
                { id: randomUUID(), variantId: varExpId, colorId, catalogStatus: 'active', approvedRetailPrice: '2099000000.00', isActive: true },
              ],
              meta: { total: 3, page: 1, totalPages: 1 },
            }),
          });
        }
        if (url.pathname === '/api/v1/stock') {
          return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ data: { asOf: '2026-12-07T00:00:00Z', summary: { available: 0, sourceReady: 0, held: 0, onHand: 0, incoming: 3, unknown: 0 }, items: [] } }),
          });
        }
        if (url.pathname === '/api/v1/sales-stock/vehicles') {
          uiState.salesVehiclesQueries.push(url.searchParams.get('modelId') || '');
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, totalPages: 1 } }) });
        }
        if (url.pathname === '/api/v1/ford-order-requests/incoming-summary') {
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: buildFilteredAdminSummary(url) }) });
        }
        if (url.pathname === `/api/v1/ford-order-requests/items/${incomingItemId}/close` && req.method() === 'POST') {
          const payload = req.postDataJSON() || {};
          uiState.closedRequests.push(payload);
          uiState.allAdminItems[0].closedAt = '2026-12-07T01:00:00.000Z';
          uiState.allAdminItems[0].closeReason = payload.reason || null;
          uiState.allAdminItems[0].slotStatus = 'closed';
          uiState.allAdminItems[0].remainingSlots = 0;
          uiState.allAdminItems[0].pendingArrivalQuantity = 0;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: uiState.allAdminItems[0] }) });
        }
        if (url.pathname === '/api/v1/sales-stock/incoming') {
          const qModel = url.searchParams.get('modelId') || '';
          uiState.salesIncomingQueries.push(qModel);
          const rows = qModel ? uiState.salesIncoming.filter(x => x.modelId === qModel) : uiState.salesIncoming;
          return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: rows, meta: { total: rows.length } }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: [], meta: { total: 0, page: 1, totalPages: 1 } }) });
      });
    };

    // 1. Admin /stock checks
    const adminCtx = await browser.newContext();
    await adminCtx.addCookies([{ name: 'pmf_session', value: adminToken, url: base }]);
    const adminPage = await adminCtx.newPage();
    await installRoute(adminPage, 'admin');
    await adminPage.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });
    await adminPage.waitForSelector('#btn-open-create-vehicle', { timeout: 10000 });

    // 5th KPI panel for Admin + pmf-kpi-grid--5 + no OK2S aux pill
    assert.equal(await adminPage.locator('#kpi-card-overview-incoming').count(), 1);
    assert.equal(await adminPage.locator('#stock-overview-kpi-grid.pmf-kpi-grid--5').count(), 1);
    await adminPage.waitForFunction(() => document.getElementById('kpi-overview-incoming')?.textContent?.includes('3 Xe'), null, { timeout: 10000 });
    const adminIncomingOverviewBeforeFilter = await adminPage.locator('#kpi-card-overview-incoming').innerText();
    assert.match(adminIncomingOverviewBeforeFilter, /3 Xe/);
    assert.match(adminIncomingOverviewBeforeFilter, /1 suất còn trống/);
    assert.equal((await adminPage.locator('#stock-overview-aux').innerText()).includes('OK2S'), false);

    // Prominent model card badge ONLY on Ford Territory, NOT on Ford Explorer; stock chart lives in outer #sales-overview & #stock-page-tabs is visible
    assert.equal(await adminPage.locator('#stock-page-tabs').isVisible(), true);
    assert.equal(await adminPage.locator('#sales-overview #stock-structure-chart-card #chart-stock-by-model').isVisible(), true);
    assert.equal(await adminPage.locator('#sales-detail #chart-stock-by-model').count(), 0);
    await adminPage.waitForSelector(`.sales-model-tile[data-line-id="${modelId}"] .sales-model-incoming-pill`, { timeout: 10000 });
    assert.match(await adminPage.locator(`.sales-model-tile[data-line-id="${modelId}"] .sales-model-incoming-pill`).innerText(), /Đang về:\s*3 xe/);
    assert.equal(await adminPage.locator(`.sales-model-tile[data-line-id="${explorerModelId}"] .sales-model-incoming-pill`).count(), 0);

    // Clicking Territory opens #sales-detail on #tab-line-vehicles, hides outer #stock-page-tabs, and LAZILY does NOT call incoming-summary?modelId=... yet
    uiState.adminIncomingQueries.length = 0;
    uiState.salesVehiclesQueries.length = 0;
    await adminPage.locator(`.sales-model-tile[data-line-id="${modelId}"]`).click();
    await adminPage.waitForSelector('#sales-detail:not([hidden])', { timeout: 5000 });
    assert.equal(await adminPage.locator('#stock-page-tabs').isHidden(), true, 'Outer tabs must be hidden inside model detail');
    assert.equal(await adminPage.locator('#panel-line-vehicles').isVisible(), true);
    assert.equal(await adminPage.locator('#panel-line-incoming').isHidden(), true);
    assert.equal(uiState.adminIncomingQueries.some(q => q.modelId === modelId), false, 'Admin line incoming tab must be strictly lazy-loaded');

    // Switch to #tab-line-incoming -> NO period filter, NO Tiến độ lô, shows variant/color filters + 3 individual active incoming vehicles for Territory
    await adminPage.locator('#tab-line-incoming').click();
    await adminPage.waitForSelector('#panel-line-incoming:not([hidden])', { timeout: 5000 });
    assert.equal(await adminPage.locator('#panel-line-vehicles').isHidden(), true);
    assert.equal(await adminPage.locator('#line-incoming-period-type').count(), 0, 'Line incoming tab must not show month/quarter order filter');
    assert.equal(await adminPage.locator('#line-incoming-variant-filter').isVisible(), true);
    assert.equal(await adminPage.locator('#line-incoming-color-filter').isVisible(), true);
    await adminPage.waitForFunction(() => document.getElementById('line-incoming-content')?.innerText?.includes('Xe đang về #2/2'), null, { timeout: 5000 });
    assert.equal(uiState.adminIncomingQueries.some(q => q.modelId === modelId), true);
    assert.equal(await adminPage.locator('#line-incoming-content tbody tr').count(), 3);
    const adminLineText = await adminPage.locator('#line-incoming-content').innerText();
    assert.equal(/Tiến độ lô/i.test(adminLineText), false, 'Tiến độ lô column must be removed');
    assert.match(adminLineText, /Xe đang về #1\/2/);
    assert.match(adminLineText, /Xe đang về #2\/2/);
    assert.match(adminLineText, /Xe đang về #1\/1/);
    assert.match(adminLineText, /Đã có cọc chờ/);
    assert.match(adminLineText, /Còn suất trống/);

    // Filter inside Admin line incoming by variant -> narrows to 2 Territory Sport units
    await adminPage.locator('#line-incoming-variant-filter').selectOption(varProcId);
    await adminPage.waitForFunction(() => document.querySelectorAll('#line-incoming-content tbody tr').length === 2, null, { timeout: 5000 });
    await adminPage.locator('#line-incoming-variant-filter').selectOption('');
    await adminPage.waitForFunction(() => document.querySelectorAll('#line-incoming-content tbody tr').length === 3, null, { timeout: 5000 });

    // Switch back to #tab-line-vehicles -> hides incoming and fetches vehicle list; silent realtime refresh keeps position without flashing loading row
    uiState.salesVehiclesQueries.length = 0;
    await adminPage.locator('#tab-line-vehicles').click();
    await adminPage.waitForSelector('#panel-line-vehicles:not([hidden])', { timeout: 5000 });
    assert.equal(await adminPage.locator('#panel-line-incoming').isHidden(), true);
    assert.equal(uiState.salesVehiclesQueries.includes(modelId), true);

    await adminPage.setViewportSize({ width: 1280, height: 480 });
    const yBeforeSync = await adminPage.evaluate(() => {
      window.scrollTo(0, 220);
      return window.scrollY;
    });
    assert.ok(yBeforeSync > 100, 'Page must be scrolled down before silent sync check');
    const silentVehiclesPromise = adminPage.waitForResponse(r => new URL(r.url()).pathname === '/api/v1/sales-stock/vehicles' && r.request().method() === 'GET');
    await adminPage.evaluate(() => {
      window.__sawLoadingFlash = false;
      const tb = document.getElementById('sales-vehicle-body');
      const obs = new MutationObserver(() => {
        if (tb && tb.innerText.includes('Đang tải danh sách xe')) window.__sawLoadingFlash = true;
      });
      if (tb) obs.observe(tb, { childList: true, subtree: true });
      window.__pmfSyncObs = obs;
      window.pmfRealtime.dispatch({ id: 'quiet-sync-1', eventType: 'vehicles.updated', resourceType: 'vehicle' });
    });
    await silentVehiclesPromise;
    await adminPage.waitForTimeout(80);
    const syncState = await adminPage.evaluate(() => {
      window.__pmfSyncObs?.disconnect();
      return { sawFlash: Boolean(window.__sawLoadingFlash), y: window.scrollY };
    });
    assert.equal(syncState.sawFlash, false, 'Background refresh must be silent and not collapse table with loading flash');
    assert.ok(Math.abs(syncState.y - yBeforeSync) <= 5, 'Silent background refresh must preserve scrollY without jumping');

    await adminPage.locator('#sales-back').click();
    assert.equal(await adminPage.locator('#stock-page-tabs').isVisible(), true, 'Outer tabs must reappear on overview');
    await adminPage.waitForFunction(() => window.scrollY <= 5, null, { timeout: 5000 });

    // OK2S / incoming removed from Create Vehicle modal
    await adminPage.locator('#btn-open-create-vehicle').click();
    await adminPage.waitForSelector('#modal-vehicle-create.is-open', { timeout: 5000 });
    const sourceValues = await adminPage.locator('#create-veh-source').evaluate(el => Array.from(el.options).map(o => o.value));
    const statusValues = await adminPage.locator('#create-veh-status').evaluate(el => Array.from(el.options).map(o => o.value));
    assert.equal(sourceValues.includes('OK2S'), false, '#create-veh-source must NOT include OK2S');
    assert.equal(statusValues.includes('incoming'), false, '#create-veh-status must NOT include incoming');
    await adminPage.locator('#btn-close-create-vehicle').click();

    // Scroll down then switch to Admin top-level incoming tab -> smoothly scrolls back to top
    await adminPage.evaluate(() => window.scrollTo(0, 320));
    await adminPage.locator('#tab-stock-incoming-orders').click();
    await adminPage.waitForSelector('#panel-stock-incoming-orders:not([hidden])', { timeout: 5000 });
    await adminPage.waitForFunction(() => window.scrollY <= 5, null, { timeout: 5000 });
    await adminPage.waitForSelector('#incoming-orders-tbody .btn-close-incoming-item', { timeout: 5000 });

    await adminPage.locator('#incoming-orders-period-type').selectOption('month');
    await adminPage.waitForSelector('#incoming-orders-month:not([hidden])', { timeout: 5000 });
    await adminPage.locator('#incoming-orders-year').selectOption('2026');
    await adminPage.locator('#incoming-orders-month').selectOption('12');
    await adminPage.waitForFunction(() => {
      const txt = document.getElementById('incoming-orders-tbody')?.innerText || '';
      return txt.includes('FORD-20261207-001') && !txt.includes('FORD-20260215-002');
    }, null, { timeout: 5000 });
    assert.equal(await adminPage.locator('#kpi-card-overview-incoming').innerText(), adminIncomingOverviewBeforeFilter, 'Period filtering must NOT change global overview incoming KPI card');

    await adminPage.locator('#incoming-orders-period-type').selectOption('quarter');
    await adminPage.waitForSelector('#incoming-orders-quarter:not([hidden])', { timeout: 5000 });
    await adminPage.locator('#incoming-orders-quarter').selectOption('1');
    await adminPage.waitForFunction(() => document.getElementById('incoming-orders-tbody')?.innerText?.includes('FORD-20260215-002'), null, { timeout: 5000 });

    await adminPage.locator('#incoming-orders-period-type').selectOption('all');
    await adminPage.waitForSelector('#incoming-orders-tbody .btn-close-incoming-item', { timeout: 5000 });
    await adminPage.locator('.btn-close-incoming-item').first().click();
    await adminPage.waitForSelector('#close-incoming-item-reason', { timeout: 5000 });
    await adminPage.locator('#close-incoming-item-reason').fill('Hết suất từ hãng');
    await adminPage.locator('#pmf-modal-confirm-btn').click();
    await adminPage.waitForFunction(() => document.querySelector('#incoming-orders-tbody')?.innerText?.includes('Đã đóng'), null, { timeout: 5000 });
    assert.equal(uiState.closedRequests.length, 1);
    assert.equal(uiState.closedRequests[0].reason, 'Hết suất từ hãng');

    for (const vw of [375, 1280]) {
      await adminPage.setViewportSize({ width: vw, height: 812 });
      const overflowOk = await adminPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 2);
      assert.equal(overflowOk, true, `No horizontal overflow at ${vw}px`);
    }
    await adminCtx.close();

    // 2. Sale /stock checks
    uiState.salesIncomingQueries.length = 0;
    uiState.salesVehiclesQueries.length = 0;
    const saleCtx = await browser.newContext();
    await saleCtx.addCookies([{ name: 'pmf_session', value: saleToken, url: base }]);
    const salePage = await saleCtx.newPage();
    await installRoute(salePage, 'sale');
    await salePage.goto(`${base}/stock`, { waitUntil: 'domcontentloaded' });

    // Overview incoming KPI card, bottom section & stock structure chart MUST NOT be visible for Sale
    assert.equal(await salePage.locator('#sales-incoming-section').count(), 0);
    assert.equal(await salePage.locator('#kpi-card-overview-incoming').count(), 0, 'Sale must NOT see overview incoming KPI card');
    assert.equal(await salePage.locator('#stock-overview-kpi-grid.pmf-kpi-grid--5').count(), 0);
    assert.equal(await salePage.locator('#stock-structure-chart-card').isHidden(), true, 'Sale must NOT see numeric stock structure chart');

    // Prominent badge on Ford Territory ONLY (ZERO numbers)
    await salePage.waitForSelector(`.sales-model-tile[data-line-id="${modelId}"] .sales-model-incoming-pill`, { timeout: 10000 });
    const salePillText = await salePage.locator(`.sales-model-tile[data-line-id="${modelId}"] .sales-model-incoming-pill`).innerText();
    assert.match(salePillText, /Có xe đang về/);
    assert.equal(/\d/.test(salePillText), false, 'Sale model pill must NOT leak counts');
    assert.equal(await salePage.locator(`.sales-model-tile[data-line-id="${explorerModelId}"] .sales-model-incoming-pill`).count(), 0);

    // Click Territory -> opens #tab-line-vehicles, does NOT call /sales-stock/incoming?modelId=... yet
    uiState.salesIncomingQueries.length = 0;
    await salePage.locator(`.sales-model-tile[data-line-id="${modelId}"]`).click();
    await salePage.waitForSelector('#sales-detail:not([hidden])', { timeout: 5000 });
    assert.equal(await salePage.locator('#panel-line-vehicles').isVisible(), true);
    assert.equal(uiState.salesIncomingQueries.includes(modelId), false, 'Sale line incoming tab must be strictly lazy-loaded');

    // Click #tab-line-incoming -> fetches /sales-stock/incoming?modelId=..., lists incoming colors by variant, filter works, and NEVER leaks numbers/secrets
    await salePage.locator('#tab-line-incoming').click();
    await salePage.waitForSelector('#panel-line-incoming:not([hidden])', { timeout: 5000 });
    await salePage.waitForFunction(() => document.getElementById('line-incoming-content')?.innerText?.includes('Còn xe đang về'), null, { timeout: 5000 });
    assert.equal(uiState.salesIncomingQueries.includes(modelId), true);
    assert.equal(await salePage.locator('#line-incoming-period-type').count(), 0);
    assert.equal(await salePage.locator('#line-incoming-variant-filter').isVisible(), true);
    const saleIncText = await salePage.locator('#line-incoming-content').innerText();
    assert.match(saleIncText, /Territory Sport \(Procurement\)/);
    assert.match(saleIncText, /Trắng/);
    assert.match(saleIncText, /Còn xe đang về/);
    assert.match(saleIncText, /Không còn xe đang về/);
    assert.match(saleIncText, /Đặt cọc chờ/);
    assert.equal(/Ford Explorer|FORD-20261207-001|800\.000\.000|wsPrice|remainingSlots|receivedQuantity/i.test(saleIncText), false);
    await salePage.locator('#line-incoming-variant-filter').selectOption(varProcId);
    await salePage.waitForFunction(() => !document.getElementById('line-incoming-content')?.innerText?.includes('Territory Trend'), null, { timeout: 5000 });

    // Switch back to #tab-line-vehicles -> fetches vehicle list again
    uiState.salesVehiclesQueries.length = 0;
    await salePage.locator('#tab-line-vehicles').click();
    await salePage.waitForSelector('#panel-line-vehicles:not([hidden])', { timeout: 5000 });
    assert.equal(await salePage.locator('#panel-line-incoming').isHidden(), true);
    assert.equal(uiState.salesVehiclesQueries.includes(modelId), true);

    // 3a. Sale /orders/create?mode=waiting for available procurement_only item (min 50M validation)
    await salePage.goto(`${base}/orders/create?mode=waiting&variantId=${varProcId}&colorId=${colorId}`, { waitUntil: 'domcontentloaded' });
    await salePage.waitForFunction(
      id => document.getElementById('vehicle-model-select')?.value === id && document.getElementById('vehicle-color-select')?.value !== '',
      varProcId,
      { timeout: 10000 }
    );
    await salePage.locator('#cust-name').fill('Nguyen Van A');
    await salePage.locator('#cust-phone').fill('0901112233');
    await salePage.locator('#cust-idcard').fill('079090001234');
    await salePage.locator('#cust-address').fill('123 Nguyen Thi Thap, Q7');
    await salePage.locator('#wizard-btn-next').click();
    await salePage.waitForSelector('#wizard-step-2', { state: 'visible', timeout: 5000 });
    await salePage.locator('#vehicle-color-select').selectOption(colorId);
    await salePage.waitForFunction(() => document.getElementById('badge-stock-status')?.textContent?.includes('Còn xe đang về'), null, { timeout: 5000 });
    assert.equal(await salePage.locator('#wizard-btn-next').isDisabled(), false);

    await salePage.locator('#wizard-btn-next').click();
    await salePage.waitForSelector('#wizard-step-3', { state: 'visible', timeout: 5000 });
    await salePage.locator('#order-sale-price').fill('40000000');
    await salePage.locator('#wizard-btn-next').click();
    assert.equal(await salePage.locator('#wizard-step-3').isVisible(), true);
    assert.match(await salePage.locator('#err-salePrice').innerText(), /50\.000\.000/);

    await salePage.locator('#order-sale-price').fill('50000000');
    await salePage.locator('#wizard-btn-next').click();
    await salePage.waitForSelector('#wizard-step-4', { state: 'visible', timeout: 5000 });

    // 3b. Sale /orders/create?mode=waiting for exhausted item blocks progression
    await salePage.goto(`${base}/orders/create?mode=waiting&variantId=${varExhId}&colorId=${colorId}`, { waitUntil: 'domcontentloaded' });
    await salePage.waitForFunction(
      id => document.getElementById('vehicle-model-select')?.value === id && document.getElementById('vehicle-color-select')?.value !== '',
      varExhId,
      { timeout: 10000 }
    );
    await salePage.locator('#cust-name').fill('Nguyen Van B');
    await salePage.locator('#cust-phone').fill('0902223344');
    await salePage.locator('#cust-idcard').fill('079090005678');
    await salePage.locator('#cust-address').fill('456 Nguyen Van Linh, Q7');
    await salePage.locator('#wizard-btn-next').click();
    await salePage.waitForSelector('#wizard-step-2', { state: 'visible', timeout: 5000 });
    await salePage.locator('#vehicle-color-select').selectOption(colorId);
    await salePage.waitForFunction(() => document.getElementById('badge-stock-status')?.textContent?.includes('Hết suất đang về'), null, { timeout: 5000 });
    assert.equal(await salePage.locator('#wizard-btn-next').isDisabled(), true);

    await saleCtx.close();
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
});
