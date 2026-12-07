const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../src/app');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');

const IDS = {
  sale: '11111111-1111-4111-8111-111111111111',
  otherSale: '11111111-1111-4111-8111-111111111112',
  admin: '22222222-2222-4222-8222-222222222222',
  adminManage: '33333333-3333-4333-8333-333333333333',
  manager: '44444444-4444-4444-8444-444444444444',
  accountant: '55555555-5555-4555-8555-555555555555',
  roleSale: 'aaaa1111-1111-4111-8111-111111111111',
  roleAdmin: 'aaaa2222-2222-4222-8222-222222222222',
  roleManager: 'aaaa3333-3333-4333-8333-333333333333',
  roleAccountant: 'aaaa4444-4444-4444-8444-444444444444',
  permUserManage: 'bbbb1111-1111-4111-8111-111111111111',
  modelId: 'cccc1111-1111-4111-8111-111111111111',
  variantId: 'dddd1111-1111-4111-8111-111111111111',
  colorId: 'eeee1111-1111-4111-8111-111111111111',
  vehicleId: 'ffff1111-1111-4111-8111-111111111111',
  notif1: '99991111-1111-4111-8111-111111111111',
  notif2: '99992222-2222-4222-8222-222222222222',
};

function nowIso() {
  return new Date().toISOString();
}

function centsFromMoney(value) {
  if (value === null || value === undefined) return 0n;
  const s = String(value);
  const [whole, frac = ''] = s.split('.');
  return BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
}

function moneyFromCents(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
}

function parseParamIndex(token) {
  const m = /^\$(\d+)/.exec(token.trim());
  return m ? Number(m[1]) - 1 : -1;
}

function createInMemoryState(passwordHash) {
  const ts = '2026-11-28T00:00:00.000Z';
  return {
    users: [
      { id: IDS.sale, username: 'sale', full_name: 'Sale User', phone: '0901000001', email: 'sale@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.otherSale, username: 'sale2', full_name: 'Other Sale', phone: '0901000002', email: 'sale2@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.admin, username: 'admin', full_name: 'Admin Ops', phone: '0901000003', email: 'admin@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.adminManage, username: 'admin_manage', full_name: 'User Manager', phone: '0901000004', email: 'admin.manage@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.manager, username: 'manager', full_name: 'Branch Manager', phone: '0901000005', email: 'manager@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.accountant, username: 'accountant', full_name: 'Accountant User', phone: '0901000006', email: 'accountant@pmf.vn', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
    ],
    roles: [
      { id: IDS.roleSale, code: 'sale', name: 'Sale' },
      { id: IDS.roleAdmin, code: 'admin', name: 'Admin' },
      { id: IDS.roleManager, code: 'manager', name: 'Manager' },
      { id: IDS.roleAccountant, code: 'accountant', name: 'Accountant' },
    ],
    permissions: [
      { id: IDS.permUserManage, code: 'user.manage', name: 'Manage Users' },
    ],
    user_roles: [
      { user_id: IDS.sale, role_id: IDS.roleSale },
      { user_id: IDS.otherSale, role_id: IDS.roleSale },
      { user_id: IDS.admin, role_id: IDS.roleAdmin },
      { user_id: IDS.adminManage, role_id: IDS.roleAdmin },
      { user_id: IDS.manager, role_id: IDS.roleManager },
      { user_id: IDS.accountant, role_id: IDS.roleAccountant },
    ],
    user_extra_permissions: [
      { user_id: IDS.adminManage, permission_id: IDS.permUserManage },
    ],
    auth_sessions: [],
    auth_login_limits: new Map(),
    api_idempotency: new Map(),
    vehicle_models: [
      { id: IDS.modelId, code: 'TERR', name: 'Ford Territory', is_active: true },
    ],
    vehicle_variants: [
      { id: IDS.variantId, model_id: IDS.modelId, model_code: 'TERR-TIT-26', name: 'Territory Titanium', description: 'Territory Titanium 1.5L EcoBoost', approved_retail_price:'1099000000.00',retail_price_approved_by:IDS.adminManage,retail_price_approved_at:'2026-12-01T00:00:00Z',is_active: true },
    ],
    colors: [
      { id: IDS.colorId, code: 'WHT', name: 'Trang Kim Cuong', is_active: true },
    ],
    variant_colors: [
      { variant_id: IDS.variantId, color_id: IDS.colorId, is_active: true },
    ],
    vehicles: [
      {
        id: IDS.vehicleId,
        created_at: ts,
        updated_at: ts,
        variant_id: IDS.variantId,
        color_id: IDS.colorId,
        vin: 'RL0FXXPMF26000001',
        engine_number: 'ENG26000001',
        model_year: 2026,
        source_status: 'Sẵn',
        availability_status: 'available',
        estimated_arrival_date: null,
        actual_arrival_date: '2026-11-20',
        location: 'Kho Phu My Q7',
        note: null,
        version: 1,
      },
    ],
    vehicle_status_history: [],
    customers: [],
    deals: [],
    sales_orders: [],
    order_approval_steps: [],
    order_items: [],
    allocation_requests: [],
    vehicle_allocations: [],
    vehicle_holds: [],
    vehicle_proposals: [],
    payment_requests: [],
    payment_confirmations: [],
    ford_order_requests: [
      { id: '90000000-0000-4000-8000-000000000001', created_at: ts, updated_at: ts, request_number: 'FORD-SEED-001', request_date: '2026-11-28', status: 'approved', created_by: IDS.admin, exported_at: null, note: null, version: 1 },
    ],
    ford_order_request_items: [
      { id: '90000000-0000-4000-8000-000000000002', created_at: ts, updated_at: ts, request_id: '90000000-0000-4000-8000-000000000001', variant_id: IDS.variantId, color_id: IDS.colorId, model_code_snapshot: 'TERR-TIT-26', model_description_snapshot: 'Territory Titanium', color_code_snapshot: 'WHT', color_description_snapshot: 'Trang Kim Cuong', quantity: 1, received_quantity: 0, closed_at: null, ws_price: '900000000.00', line_total: '900000000.00' },
    ],
    registration_cases: [],
    approval_requests: [],
    handovers: [],
    notifications: [
      { id: IDS.notif1, created_at: ts, updated_at: ts, recipient_id: IDS.sale, event_type: 'system.welcome', event_key: 'welcome-1', title: 'Chao mung den voi Phu My Ford', body: 'Tai khoan da san sang.', target_type: null, target_id: null, read_at: null },
      { id: IDS.notif2, created_at: ts, updated_at: ts, recipient_id: IDS.sale, event_type: 'stock.update', event_key: 'stock-1', title: 'Cap nhat xe ve kho', body: 'Territory moi da ve kho Q7.', target_type: null, target_id: null, read_at: null },
    ],
    audit_logs: [],
  };
}

function createInMemoryDbAndAuthStore(passwordHash) {
  let state = createInMemoryState(passwordHash);

  function cloneState(s) {
    return structuredClone(s);
  }

  function resolveUserRolesAndPerms(userId) {
    const roleIds = state.user_roles.filter(ur => ur.user_id === userId).map(ur => ur.role_id);
    const roles = state.roles.filter(r => roleIds.includes(r.id)).map(r => r.code).sort();
    const permIds = state.user_extra_permissions.filter(up => up.user_id === userId).map(up => up.permission_id);
    const permissions = state.permissions.filter(p => permIds.includes(p.id)).map(p => p.code).sort();
    return { roles, permissions };
  }

  function activePairExists(variantId, colorId) {
    const vc = state.variant_colors.find(x => x.variant_id === variantId && x.color_id === colorId && x.is_active);
    if (!vc) return null;
    const vv = state.vehicle_variants.find(x => x.id === variantId && x.is_active);
    if (!vv) return null;
    const vm = state.vehicle_models.find(x => x.id === vv.model_id && x.is_active);
    if (!vm) return null;
    const c = state.colors.find(x => x.id === colorId && x.is_active);
    if (!c) return null;
    return { vc, vv, vm, c };
  }

  async function runQuery(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    // 0. Advisory queue lock
    if (/SELECT pg_advisory_xact_lock/i.test(sql)) {
      return { rows: [{ pg_advisory_xact_lock: '' }], rowCount: 1 };
    }

    // 1. api_idempotency
    if (/^INSERT INTO public\.api_idempotency/i.test(sql)) {
      const key = `${params[0]}:${params[1]}`;
      if (!state.api_idempotency.has(key)) {
        state.api_idempotency.set(key, {
          actor_id: params[0],
          idempotency_key: params[1],
          request_hash: params[2],
          response_status: null,
          response_body: null,
          response_headers: null,
          completed_at: null,
        });
        return { rows: [{ actor_id: params[0] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT request_hash, response_status, response_body, response_headers, completed_at FROM public\.api_idempotency/i.test(sql)) {
      const row = state.api_idempotency.get(`${params[0]}:${params[1]}`);
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/^UPDATE public\.api_idempotency SET response_status\s*=\s*\$3/i.test(sql)) {
      const key = `${params[0]}:${params[1]}`;
      const row = state.api_idempotency.get(key);
      if (row) {
        row.response_status = params[2];
        row.response_body = typeof params[3] === 'string' ? JSON.parse(params[3]) : params[3];
        row.response_headers = typeof params[4] === 'string' ? JSON.parse(params[4]) : params[4];
        row.completed_at = nowIso();
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (/^DELETE FROM public\.api_idempotency/i.test(sql)) {
      const key = `${params[0]}:${params[1]}`;
      const row = state.api_idempotency.get(key);
      if (row && row.completed_at === null) {
        state.api_idempotency.delete(key);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }

    // 2. customers
    if (/^INSERT INTO public\.customers/i.test(sql)) {
      const colMatch = /^INSERT INTO public\.customers \(([^)]+)\)/i.exec(sql);
      const cols = colMatch[1].split(',').map(c => c.trim());
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        created_by: null,
        customer_type: null,
        legal_name: null,
        phone: null,
        email: null,
        address: null,
        identity_number: null,
        tax_code: null,
        representative_name: null,
        representative_title: null,
        version: 1,
      };
      cols.forEach((col, i) => {
        row[col] = params[i];
      });
      state.customers.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT id, created_by FROM public\.customers WHERE id = \$1$/i.test(sql)) {
      const row = state.customers.find(c => c.id === params[0]);
      return { rows: row ? [{ id: row.id, created_by: row.created_by }] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT c\.\* FROM public\.customers c WHERE c\.id = \$1/i.test(sql)) {
      const createdByMatch = /c\.created_by = \$(\d+)::uuid/.exec(sql);
      const row = state.customers.find(c =>
        c.id === params[0] && (!createdByMatch || c.created_by === params[Number(createdByMatch[1]) - 1])
      );
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT EXISTS \(SELECT 1 FROM public\.customers/i.test(sql)) {
      const checkRe = /EXISTS \(SELECT 1 FROM public\.customers c WHERE c\.(\w+) = \$(\d+)\) AS "(\w+)"/g;
      const result = {};
      const checks = [];
      let m;
      while ((m = checkRe.exec(sql)) !== null) {
        const [, col, paramNum, key] = m;
        const val = params[Number(paramNum) - 1];
        checks.push({ col, val });
        result[key] = state.customers.some(c => c[col] === val);
      }
      const scopeMatch = /AND c\.created_by = \$(\d+)::uuid/.exec(sql);
      const scopedUserId = scopeMatch ? params[Number(scopeMatch[1]) - 1] : null;
      const visible = state.customers
        .filter(c => checks.some(chk => c[chk.col] === chk.val) && (!scopedUserId || c.created_by === scopedUserId))
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))[0];
      result.visible_id = visible ? visible.id : null;
      return { rows: [result], rowCount: 1 };
    }

    // 3. variant_colors & catalog
    if (/^SELECT 1 FROM public\.variant_colors vc/i.test(sql) || /^SELECT vc\.catalog_status AS pair_status/i.test(sql)) {
      const found = activePairExists(params[0], params[1]);
      if (!found) return { rows: [], rowCount: 0 };
      const pairStatus = found.vc.catalog_status || (found.vc.is_active === false ? 'discontinued' : 'active');
      const variantStatus = found.vv.catalog_status || (found.vv.is_active === false ? 'discontinued' : 'active');
      const modelStatus = found.vm.catalog_status || (found.vm.is_active === false ? 'discontinued' : 'active');
      const allowed = Array.isArray(params[2]) ? params[2] : ['active'];
      if (!allowed.includes(pairStatus) || !allowed.includes(variantStatus) || !allowed.includes(modelStatus)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ pair_status: pairStatus, variant_status: variantStatus, model_status: modelStatus }], rowCount: 1 };
    }
    if (/SELECT count\(DISTINCT v\.id\)::int AS available_count/i.test(sql)) {
      const [variantId, colorId] = params;
      const count = state.vehicles.filter(v =>
        v.variant_id === variantId &&
        v.color_id === colorId &&
        v.source_status === 'Sẵn' &&
        v.availability_status === 'available' &&
        !state.vehicle_allocations.some(a => a.vehicle_id === v.id && a.released_at === null) &&
        !state.vehicle_holds.some(h => h.vehicle_id === v.id && h.ended_at === null) &&
        !state.vehicle_proposals.some(p => p.vehicle_id === v.id && ['pending', 'exception_pending'].includes(p.status))
      ).length;
      return { rows: [{ available_count: count }], rowCount: 1 };
    }
    if (/AS incoming_ordered FROM public\.ford_order_request_items/i.test(sql)) {
      const [variantId, colorId] = params;
      const total = state.ford_order_request_items
        .filter(i => {
          if (i.variant_id !== variantId || i.color_id !== colorId || i.closed_at) return false;
          const req = state.ford_order_requests.find(r => r.id === i.request_id);
          return req && req.status === 'approved';
        })
        .reduce((s, i) => s + Math.max(Number(i.quantity || 0) - Number(i.received_quantity || 0), 0), 0);
      return { rows: [{ incoming_ordered: total }], rowCount: 1 };
    }
    if (/AS confirmed_waiting_deposits FROM public\.sales_orders o2/i.test(sql)) {
      const [variantId, colorId, excludeOrderId] = params;
      const count = state.sales_orders.filter(o =>
        o.variant_id === variantId &&
        o.color_id === colorId &&
        (!excludeOrderId || o.id !== excludeOrderId) &&
        !o.cancelled_at && !o.deleted_at && !o.completed_at && !o.locked_at &&
        !['cancelled', 'closed', 'completed', 'delivered'].includes(o.status) &&
        !state.vehicle_allocations.some(a => a.order_id === o.id && a.released_at === null) &&
        !state.vehicle_holds.some(h => h.order_id === o.id && h.ended_at === null) &&
        state.payment_requests.some(pr => pr.order_id === o.id && ['deposit', 'full'].includes(pr.payment_type) && pr.status === 'confirmed')
      ).length;
      return { rows: [{ confirmed_waiting_deposits: count }], rowCount: 1 };
    }
    if (/FOR UPDATE OF i/i.test(sql) && /public\.ford_order_request_items/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/SELECT id, variant_id, color_id, approved_retail_price_snapshot FROM public\.sales_orders WHERE id = \$1/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      return { rows: o ? [{ id: o.id, variant_id: o.variant_id, color_id: o.color_id, approved_retail_price_snapshot: o.approved_retail_price_snapshot ?? null }] : [], rowCount: o ? 1 : 0 };
    }
    if (/FROM public\.vehicle_allocations WHERE order_id = \$1 AND released_at IS NULL UNION ALL/i.test(sql)) {
      const hasClaim = state.vehicle_allocations.some(a => a.order_id === params[0] && a.released_at === null) ||
        state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null);
      return { rows: hasClaim ? [{ '?column?': 1 }] : [], rowCount: hasClaim ? 1 : 0 };
    }
    if (/^SELECT vc\.variant_id AS "variantId"/i.test(sql)) {
      const found = activePairExists(params[0], params[1]);
      if (!found) return { rows: [], rowCount: 0 };
      const { vv, c } = found;
      return {
        rows: [{
          variantId: vv.id,
          colorId: c.id,
          modelCode: vv.model_code,
          modelDescription: (vv.description || '').trim() || vv.name,
          colorCode: c.code,
          colorDescription: c.name,
        }],
        rowCount: 1,
      };
    }

    // 4. sales_orders & order_items
    if (/^SELECT (?:vc\.)?id,(?:vc\.)?approved_retail_price,(?:vc\.)?retail_price_approved_by,(?:vc\.)?retail_price_approved_at/i.test(sql)) {
      const pair=state.variant_colors.find(v=>v.variant_id===params[0] && v.color_id===params[1] && v.is_active);
      const variant=state.vehicle_variants.find(v=>v.id===params[0]);
      const row=pair && variant ? {...variant,...pair} : null;
      return {rows:row?[structuredClone(row)]:[],rowCount:row?1:0};
    }
    if (/^INSERT INTO public\.sales_orders/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        order_code: params[0],
        customer_id: params[1],
        deal_id: params[2],
        sale_id: params[3],
        purchase_type: params[4],
        variant_id: params[5],
        color_id: params[6],
        sale_price: moneyFromCents(centsFromMoney(params[7])),
        approved_retail_price_snapshot:params[10],retail_price_approved_by_snapshot:params[11],retail_price_approved_at_snapshot:params[12],sale_price_adjusted_at:params[13]?ts:null,sale_price_adjusted_by:params[13]?params[3]:null,
        status: 'new',
        estimated_delivery_date: params[8],
        note: params[9],
        version: 1,
      };
      state.sales_orders.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.order_items/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        order_id: params[0],
        item_type: params[1],
        description: params[2],
        quantity: String(params[3]),
        unit_price: String(params[4]),
        amount: String(params[5]),
        note: params[6],
        version: 1,
      };
      state.order_items.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT id, order_code, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const row = state.sales_orders.find(o => o.id === params[0]);
      return { rows: row ? [{ id: row.id, order_code: row.order_code, sale_id: row.sale_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT id, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const row = state.sales_orders.find(o => o.id === params[0]);
      return { rows: row ? [{ id: row.id, sale_id: row.sale_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const row = state.sales_orders.find(o => o.id === params[0]);
      return { rows: row ? [{ sale_id: row.sale_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT o\.\* FROM public\.sales_orders o WHERE o\.id=\$1/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const row = state.sales_orders.find(o =>
        o.id === params[0] && (!saleMatch || o.sale_id === params[Number(saleMatch[1]) - 1])
      );
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }

    // 5. vehicles & vehicle_status_history
    if (/^SELECT \* FROM public\.vehicles WHERE id=\$1/i.test(sql)) {
      const row = state.vehicles.find(v => v.id === params[0]);
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/^UPDATE public\.vehicles SET availability_status = 'held' WHERE id = \$1 RETURNING \*$/i.test(sql)) {
      const row = state.vehicles.find(v => v.id === params[0]);
      if (!row) return { rows: [], rowCount: 0 };
      row.availability_status = 'held';
      row.version += 1;
      row.updated_at = nowIso();
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.vehicle_status_history/i.test(sql)) {
      const ts = nowIso();
      state.vehicle_status_history.push({
        id: randomUUID(),
        created_at: ts,
        vehicle_id: params[0],
        old_status: params[1],
        new_status: params[2],
        changed_by: params[3],
        reason: params[4],
        changed_at: ts,
      });
      return { rows: [], rowCount: 1 };
    }

    if (/^SELECT 1 FROM public\.order_approval_steps WHERE order_id = \$1 AND status = 'approved' LIMIT 1$/i.test(sql)) {
      const exists = state.order_approval_steps.some(step => step.order_id === params[0] && step.status === 'approved');
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    // 6. allocation_requests & vehicle_allocations
    if (/^SELECT o\.id AS order_id,o\.variant_id,o\.color_id FROM public\.allocation_requests r JOIN public\.sales_orders o ON o\.id=r\.order_id WHERE r\.id=\$1/i.test(sql)) {
      const request = state.allocation_requests.find(r => r.id === params[0]);
      const order = request && state.sales_orders.find(o => o.id === request.order_id);
      const saleMatch = /o\.sale_id\s*=\s*\$(\d+)/i.exec(sql);
      if (!order || (saleMatch && order.sale_id !== params[Number(saleMatch[1]) - 1])) return { rows: [], rowCount: 0 };
      return { rows: [{ order_id: order.id, variant_id: order.variant_id, color_id: order.color_id }], rowCount: 1 };
    }
    if (/SELECT COALESCE\(SUM\(c\.amount\), 0\) >= 50000000 AS sufficient/i.test(sql)) {
      const payments = state.payment_requests.filter(p => p.order_id === params[0] && p.payment_type === 'deposit' && p.status === 'confirmed');
      let total = 0; let ambiguous = false;
      for (const p of payments) {
        const confirmations = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
        if (confirmations.length !== 1 || confirmations[0].confirmed_amount == null) ambiguous = true;
        else total += Number(confirmations[0].confirmed_amount);
      }
      return { rows: [{ sufficient: total >= 50000000, ambiguous, has_adjustments: false }], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE order_id = \$1 AND released_at IS NULL LIMIT 1$/i.test(sql)) {
      const exists = state.vehicle_allocations.some(a => a.order_id === params[0] && a.released_at === null);
      return { rows: exists ? [{}] : [], rowCount: exists ? 1 : 0 };
    }
    if (/^INSERT INTO public\.allocation_requests/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        order_id: params[0],
        requested_by: params[1],
        status: 'pending',
        requested_at: ts,
        reviewed_by: null,
        reviewed_at: null,
        reason: null,
        version: 1,
      };
      state.allocation_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT r\.\* FROM public\.allocation_requests r JOIN public\.sales_orders o ON o\.id=r\.order_id WHERE r\.id=\$1/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const req = state.allocation_requests.find(r => r.id === params[0]);
      if (!req) return { rows: [], rowCount: 0 };
      const ord = state.sales_orders.find(o => o.id === req.order_id);
      if (!ord || (saleMatch && ord.sale_id !== params[Number(saleMatch[1]) - 1])) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [structuredClone(req)], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE vehicle_id = \$1 AND released_at IS NULL LIMIT 1$/i.test(sql)) {
      const exists = state.vehicle_allocations.some(a => a.vehicle_id === params[0] && a.released_at === null);
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE vehicle_id = \$1 AND ended_at IS NULL\s+UNION ALL\s+SELECT 1 FROM public\.vehicle_proposals/i.test(sql)) {
      const exists = state.vehicle_holds.some(h => h.vehicle_id === params[0] && h.ended_at === null)
        || state.vehicle_proposals.some(p => p.vehicle_id === params[0] && ['pending', 'exception_pending'].includes(p.status));
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (/^INSERT INTO public\.vehicle_allocations/i.test(sql)) {
      if (state.vehicle_allocations.some(a => a.vehicle_id === params[2] && a.released_at === null)) {
        const err = new Error('duplicate key value violates unique constraint');
        err.code = '23505';
        err.constraint = 'vehicle_allocations_one_unreleased_vehicle';
        throw err;
      }
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        request_id: params[0],
        order_id: params[1],
        vehicle_id: params[2],
        status: 'held',
        allocated_by: params[3],
        allocated_at: ts,
        released_at: null,
        release_reason: null,
      };
      state.vehicle_allocations.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.allocation_requests SET status=\$2/i.test(sql)) {
      const req = state.allocation_requests.find(r => r.id === params[0] && r.status === 'pending');
      if (!req) return { rows: [], rowCount: 0 };
      req.status = params[1];
      req.reviewed_by = params[1] === 'cancelled' ? null : params[2];
      req.reviewed_at = params[1] === 'cancelled' ? null : nowIso();
      req.reason = params[3];
      req.version += 1;
      req.updated_at = nowIso();
      return { rows: [structuredClone(req)], rowCount: 1 };
    }

    // 7. payment_requests & payment_confirmations
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL AND expires_at<=clock_timestamp\(\) LIMIT 1$/i.test(sql)) {
      const exists = state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null && new Date(h.expires_at) <= new Date());
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (/^SELECT variant_id,color_id FROM public\.sales_orders WHERE id=\$1$/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      return { rows: o ? [{ variant_id: o.variant_id, color_id: o.color_id }] : [], rowCount: o ? 1 : 0 };
    }
    if (/^SELECT id(?:,variant_id,color_id)? FROM public\.sales_orders WHERE id=\$1(?: FOR UPDATE)?$/i.test(sql)) {
      const order = state.sales_orders.find(o => o.id === params[0]);
      return { rows: order ? [{ id: order.id, variant_id: order.variant_id, color_id: order.color_id }] : [], rowCount: order ? 1 : 0 };
    }
    if (sql.includes('AS total_due') && sql.includes('AS pending_requested') && sql.includes('FROM public.sales_orders o')) {
      const toCentsLocal = v => {
        const m = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(String(v ?? '0.00').trim());
        if (!m) return 0n;
        return (m[1] ? -1n : 1n) * (BigInt(m[2]) * 100n + BigInt((m[3] || '').padEnd(2, '0')));
      };
      const fmtLocal = c => `${c < 0n ? '-' : ''}${(c < 0n ? -c : c) / 100n}.${String((c < 0n ? -c : c) % 100n).padStart(2, '0')}`;
      const order = state.sales_orders.find(o => o.id === params[0]);
      if (!order) return { rows: [], rowCount: 0 };
      const itemsC = state.order_items.filter(i => i.order_id === order.id).reduce((s, i) => s + toCentsLocal(i.amount), 0n);
      const totalC = toCentsLocal(order.sale_price) + itemsC;
      const confC = state.payment_requests
        .filter(p => p.order_id === order.id && p.status === 'confirmed')
        .reduce((s, p) => {
          const pc = state.payment_confirmations.find(c => c.payment_request_id === p.id && c.decision === 'confirmed');
          return pc ? s + toCentsLocal(pc.confirmed_amount) : s;
        }, 0n);
      const pendC = state.payment_requests
        .filter(p => p.order_id === order.id && p.status === 'pending' && (!params[1] || p.id !== params[1]))
        .reduce((s, p) => s + toCentsLocal(p.amount), 0n);
      return { rows: [{ total_due: fmtLocal(totalC), confirmed_paid: fmtLocal(confC), pending_requested: fmtLocal(pendC) }], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.payment_requests p\s+WHERE p\.order_id=\$1 AND p\.id<>\$2 AND p\.payment_type='deposit'/i.test(sql)) {
      const exists = state.payment_requests.some(p => p.order_id === params[0] && p.id !== params[1] && p.payment_type === 'deposit' &&
        (p.status === 'confirmed' || state.payment_confirmations.some(c => c.payment_request_id === p.id && c.decision === 'confirmed')));
      return { rows: exists ? [{ '?column?': 1 }] : [], rowCount: exists ? 1 : 0 };
    }
    if (/^SELECT pg_advisory_xact_lock\(/i.test(sql)) return { rows: [{}], rowCount: 1 };
    if (/^SELECT o\.id AS order_id,o\.variant_id,o\.color_id FROM public\.sales_orders o JOIN public\.payment_requests p ON p\.order_id=o\.id WHERE p\.id=\$1(?: FOR UPDATE OF o)?$/i.test(sql)) {
      const p = state.payment_requests.find(x => x.id === params[0]);
      const order = p && state.sales_orders.find(o => o.id === p.order_id);
      return { rows: order ? [{ order_id: order.id, variant_id:order.variant_id, color_id:order.color_id }] : [], rowCount: order ? 1 : 0 };
    }
    if (/^SELECT .* FROM public\.payment_requests p WHERE p\.id=\$1 FOR UPDATE OF p$/i.test(sql)) {
      const p = state.payment_requests.find(x => x.id === params[0]);
      return { rows: p ? [structuredClone(p)] : [], rowCount: p ? 1 : 0 };
    }
    if (/^INSERT INTO public\.payment_requests/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        order_id: params[0],
        payment_type: params[1],
        amount: String(params[2]),
        payment_date: params[3],
        method: params[4],
        evidence_file_id: params[5],
        requested_by: params[6],
        status: 'pending',
        note: params[7],
        version: 1,
      };
      state.payment_requests.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/FROM public\.payment_requests p JOIN public\.sales_orders o ON o\.id=p\.order_id WHERE p\.id=\$1/i.test(sql)) {
      const pr = state.payment_requests.find(p => p.id === params[0]);
      if (!pr) return { rows: [], rowCount: 0 };
      const ord = state.sales_orders.find(o => o.id === pr.order_id);
      if (!ord) return { rows: [], rowCount: 0 };
      if (/AND o\.sale_id=\$2/.test(sql) && ord.sale_id !== params[1]) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [structuredClone(pr)], rowCount: 1 };
    }
    if (/^UPDATE public\.payment_requests SET status=\$2 WHERE id=\$1$/i.test(sql)) {
      const pr = state.payment_requests.find(p => p.id === params[0]);
      if (!pr) return { rows: [], rowCount: 0 };
      pr.status = params[1];
      pr.version += 1;
      pr.updated_at = nowIso();
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO public\.payment_confirmations/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        payment_request_id: params[0],
        decision: params[1],
        confirmed_amount: params[2] === null || params[2] === undefined ? null : String(params[2]),
        actor_id: params[3],
        reason: params[4],
        evidence_note: params[5],
        decided_at: ts,
      };
      state.payment_confirmations.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/FROM public\.payment_confirmations c JOIN public\.payment_requests p ON p\.id=c\.payment_request_id JOIN public\.sales_orders o ON o\.id=p\.order_id/i.test(sql)) {
      const pr = state.payment_requests.find(p => p.id === params[0]);
      const ord = pr ? state.sales_orders.find(o => o.id === pr.order_id) : null;
      const ownerOk = pr && ord && (!/AND o\.sale_id=\$2/.test(sql) || ord.sale_id === params[1]);
      const matching = ownerOk ? state.payment_confirmations.filter(c => c.payment_request_id === params[0]) : [];
      if (/count\(\*\)::int AS total/i.test(sql)) {
        return { rows: [{ total: matching.length }], rowCount: 1 };
      }
      const limit = params[2] ?? 20;
      const offset = params[3] ?? 0;
      return { rows: structuredClone(matching.slice(offset, offset + limit)), rowCount: matching.slice(offset, offset + limit).length };
    }

    // 8. ford_order_requests & ford_order_request_items
    if (/^INSERT INTO public\.ford_order_requests/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        request_number: params[0],
        ship_to: params[1],
        document_send_to: params[2],
        offset_amount: params[3],
        deduct_amount: params[4],
        actual_paid: params[5],
        bank_details: params[6],
        request_date: params[7],
        status: params[8],
        created_by: params[9],
        exported_at: null,
        note: params[10],
        version: 1,
      };
      state.ford_order_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.ford_order_request_items/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        request_id: params[0],
        variant_id: params[1],
        color_id: params[2],
        model_code_snapshot: params[3],
        model_description_snapshot: params[4],
        color_code_snapshot: params[5],
        color_description_snapshot: params[6],
        quantity: params[7],
        ws_price: String(params[8]),
        line_total: String(params[9]),
      };
      state.ford_order_request_items.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/FROM public\.ford_order_requests WHERE id = \$1/i.test(sql)) {
      const row = state.ford_order_requests.find(r => r.id === params[0]);
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/FROM public\.ford_order_request_items WHERE request_id = \$1/i.test(sql)) {
      const rows = state.ford_order_request_items
        .filter(i => i.request_id === params[0])
        .sort((a, b) => a.id.localeCompare(b.id));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^UPDATE public\.ford_order_requests SET (.+) WHERE id = \$1 AND version = \$2 RETURNING/i.test(sql)) {
      const row = state.ford_order_requests.find(r => r.id === params[0] && String(r.version) === String(params[1]));
      if (!row) return { rows: [], rowCount: 0 };
      const setClause = /^UPDATE public\.ford_order_requests SET (.+) WHERE id = \$1 AND version = \$2/i.exec(sql)[1];
      for (const assign of setClause.split(',')) {
        const trimmed = assign.trim();
        if (/^updated_at\s*=\s*now\(\)$/i.test(trimmed)) continue;
        if (/^exported_at\s*=\s*now\(\)$/i.test(trimmed)) {
          row.exported_at = nowIso();
          continue;
        }
        const m = /^(\w+)\s*=\s*(\$\d+)(?:::\w+)?$/.exec(trimmed);
        if (m) {
          const idx = parseParamIndex(m[2]);
          row[m[1]] = params[idx];
        }
      }
      row.version += 1;
      row.updated_at = nowIso();
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^DELETE FROM public\.ford_order_request_items WHERE request_id = \$1$/i.test(sql)) {
      state.ford_order_request_items = state.ford_order_request_items.filter(i => i.request_id !== params[0]);
      return { rows: [], rowCount: 1 };
    }

    // 9. notifications & audit_logs
    if (/^SELECT DISTINCT u\.id FROM public\.users u JOIN public\.user_roles ur/i.test(sql)) {
      const roleCodes = Array.isArray(params[0]) ? params[0].map(c => String(c).toLowerCase()) : [];
      const matchingRoleIds = new Set(state.roles.filter(r => roleCodes.includes(String(r.code).toLowerCase())).map(r => r.id));
      const userIds = [...new Set(
        state.user_roles.filter(ur => matchingRoleIds.has(ur.role_id)).map(ur => ur.user_id)
      )].filter(uid => state.users.some(u => u.id === uid && u.is_active));
      return { rows: userIds.map(id => ({ id })), rowCount: userIds.length };
    }
    if (/^SELECT u\.is_active, LOWER\(r\.code\) AS role_code FROM public\.users u/i.test(sql)) {
      const user = state.users.find(u => u.id === params[0]);
      if (!user) return { rows: [], rowCount: 0 };
      const urIds = state.user_roles.filter(ur => ur.user_id === user.id).map(ur => ur.role_id);
      const roleRows = state.roles.filter(r => urIds.includes(r.id));
      const rows = roleRows.length
        ? roleRows.map(r => ({ is_active: user.is_active, role_code: r.code.toLowerCase() }))
        : [{ is_active: user.is_active, role_code: null }];
      return { rows, rowCount: rows.length };
    }
    if (/^INSERT INTO public\.notifications\(/i.test(sql)) {
      const exists = state.notifications.some(
        n => n.recipient_id === params[0] && n.event_type === params[1] && n.event_key === params[2]
      );
      if (exists) return { rows: [], rowCount: 0 };
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        updated_at: ts,
        recipient_id: params[0],
        event_type: params[1],
        event_key: params[2],
        title: params[3],
        body: params[4],
        target_type: params[5],
        target_id: params[6],
        read_at: null,
      };
      state.notifications.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT count\(\*\)::integer AS total FROM public\.notifications WHERE recipient_id=\$1/i.test(sql)) {
      const unreadOnly = /AND read_at IS NULL/.test(sql);
      const count = state.notifications.filter(n => n.recipient_id === params[0] && (!unreadOnly || n.read_at === null)).length;
      return { rows: [{ total: count }], rowCount: 1 };
    }
    if (/FROM public\.notifications WHERE recipient_id=\$1/i.test(sql)) {
      const unreadOnly = /AND read_at IS NULL/.test(sql);
      const desc = /ORDER BY created_at DESC/i.test(sql);
      const filtered = state.notifications
        .filter(n => n.recipient_id === params[0] && (!unreadOnly || n.read_at === null))
        .sort((a, b) => (desc ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)) || a.id.localeCompare(b.id));
      const limit = params[1] ?? 20;
      const offset = params[2] ?? 0;
      const rows = filtered.slice(offset, offset + limit);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^UPDATE public\.notifications SET read_at=now\(\) WHERE recipient_id=\$1 AND read_at IS NULL$/i.test(sql)) {
      const ts = nowIso();
      let count = 0;
      for (const n of state.notifications) {
        if (n.recipient_id === params[0] && n.read_at === null) {
          n.read_at = ts;
          n.updated_at = ts;
          count += 1;
        }
      }
      return { rows: [], rowCount: count };
    }
    if (/^INSERT INTO public\.audit_logs/i.test(sql)) {
      const ts = nowIso();
      const row = {
        id: randomUUID(),
        created_at: ts,
        actor_id: params[0],
        action: params[1],
        entity_type: params[2],
        entity_id: params[3],
        before_data: params[4] === null ? null : JSON.parse(params[4]),
        after_data: params[5] === null ? null : JSON.parse(params[5]),
        reason: params[6],
        occurred_at: ts,
      };
      state.audit_logs.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }

    // 10. reporting
    if (/^SELECT COUNT\(\*\)::int AS delivered FROM public\.sales_orders o WHERE o\.completed_at IS NOT NULL/i.test(sql)) {
      const delivered = state.vehicles.filter(v => v.availability_status === 'delivered').length;
      return { rows: [{ delivered }], rowCount: 1 };
    }
    if (/^SELECT o\.status, COUNT\(\*\)::int AS count FROM public\.sales_orders o/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const saleId = saleMatch ? params[Number(saleMatch[1]) - 1] : null;
      const map = new Map();
      for (const o of state.sales_orders) {
        if (saleId && o.sale_id !== saleId) continue;
        map.set(o.status, (map.get(o.status) || 0) + 1);
      }
      const rows = [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([status, count]) => ({ status, count }));
      return { rows, rowCount: rows.length };
    }
    if (/FROM public\.payment_requests pr JOIN public\.sales_orders o ON o\.id = pr\.order_id/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const saleId = saleMatch ? params[Number(saleMatch[1]) - 1] : null;
      let count = 0;
      let totalCents = 0n;
      for (const pr of state.payment_requests) {
        if (pr.status !== 'pending') continue;
        const ord = state.sales_orders.find(o => o.id === pr.order_id);
        if (saleId && ord?.sale_id !== saleId) continue;
        count += 1;
        totalCents += centsFromMoney(pr.amount);
      }
      return { rows: [{ count, total_amount: moneyFromCents(totalCents) }], rowCount: 1 };
    }
    if (/FROM public\.registration_cases rc JOIN public\.sales_orders o ON o\.id = rc\.order_id/i.test(sql)) {
      return { rows: [{ count: 0 }], rowCount: 1 };
    }
    if (/FROM public\.handovers h JOIN public\.sales_orders o ON o\.id = h\.order_id/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM public\.allocation_requests ar JOIN public\.sales_orders o ON o\.id = ar\.order_id/i.test(sql)) {
      const rows = state.allocation_requests
        .filter(r => r.status === 'pending')
        .slice(0, params[0] || 20)
        .map(r => {
          const ord = state.sales_orders.find(o => o.id === r.order_id);
          return { id: r.id, order_code: ord?.order_code || '', status: r.status };
        });
      return { rows, rowCount: rows.length };
    }
    if (/FROM public\.payment_requests pr JOIN public\.sales_orders o ON o\.id = pr\.order_id WHERE pr\.status = 'pending'/i.test(sql)) {
      const rows = state.payment_requests
        .filter(p => p.status === 'pending')
        .slice(0, params[0] || 20)
        .map(p => {
          const ord = state.sales_orders.find(o => o.id === p.order_id);
          return { id: p.id, order_code: ord?.order_code || '', payment_type: p.payment_type, status: p.status };
        });
      return { rows, rowCount: rows.length };
    }
    if (/FROM public\.sales_orders o/i.test(sql) && /o\.status = 'delivered'/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const saleId = saleMatch ? params[Number(saleMatch[1]) - 1] : null;
      const delivered = state.sales_orders.filter(o => {
        if (saleId && o.sale_id !== saleId) return false;
        if (o.cancelled_at || o.deleted_at || o.status !== 'delivered' || !o.completed_at) return false;
        return state.handovers?.some(h => h.order_id === o.id && h.status === 'delivered');
      });
      if (/AS missing_count/i.test(sql)) {
        const missingCount = state.sales_orders.filter(o => (!saleId || o.sale_id === saleId) && !o.cancelled_at && !o.deleted_at && o.status === 'delivered' && !o.completed_at).length;
        return { rows: [{ missing_count: missingCount }], rowCount: 1 };
      }
      if (/GROUP BY o\.sale_id/i.test(sql)) {
        const bySale = new Map();
        for (const o of delivered) {
          const u = state.users.find(x => x.id === o.sale_id);
          const entry = bySale.get(o.sale_id) || { sale_id: o.sale_id, sale_name: u?.full_name || null, order_count: 0, completed_vehicles: 0, cents: 0n };
          entry.order_count += 1;
          entry.completed_vehicles += 1;
          entry.cents += centsFromMoney(o.sale_price);
          bySale.set(o.sale_id, entry);
        }
        const rows = [...bySale.values()].map(e => ({
          sale_id: e.sale_id,
          sale_name: e.sale_name,
          order_count: e.order_count,
          completed_vehicles: e.completed_vehicles,
          sales_amount: moneyFromCents(e.cents),
        }));
        return { rows, rowCount: rows.length };
      }
      return { rows: [], rowCount: 0 };
    }

    // 11. accounts (users list)
    if (/FROM public\.users u/i.test(sql)) {
      const [qParam, isActiveParam, roleParam] = params;
      const matched = state.users.filter(u => {
        if (qParam) {
          const q = qParam.toLowerCase();
          if (!u.username.toLowerCase().includes(q) && !u.full_name.toLowerCase().includes(q)) return false;
        }
        if (isActiveParam !== null && isActiveParam !== undefined && u.is_active !== isActiveParam) return false;
        if (roleParam) {
          const { roles } = resolveUserRolesAndPerms(u.id);
          if (!roles.includes(roleParam)) return false;
        }
        return true;
      });
      if (/^SELECT count\(\*\)::integer AS total FROM public\.users u/i.test(sql)) {
        return { rows: [{ total: matched.length }], rowCount: 1 };
      }
      const limit = params[3] ?? 20;
      const offset = params[4] ?? 0;
      const rows = matched.slice(offset, offset + limit).map(u => {
        const { roles } = resolveUserRolesAndPerms(u.id);
        return {
          id: u.id,
          username: u.username,
          fullName: u.full_name,
          phone: u.phone,
          email: u.email,
          isActive: u.is_active,
          createdAt: u.created_at,
          updatedAt: u.updated_at,
          lastLoginAt: u.last_login_at,
          roles,
        };
      });
      return { rows, rowCount: rows.length };
    }

    if (/^SELECT vp\.id, vp\.vehicle_id, vp\.order_id, vp\.status/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT v\.id FROM public\.vehicles v WHERE v\.variant_id=\$1 AND v\.color_id=\$2 AND v\.source_status='Sẵn'/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^WITH eligible AS/i.test(sql)) {
      return { rows: [{ total_in_queue: 0, position: 0, self_eligible: false }], rowCount: 1 };
    }

    throw new Error(`Unhandled in-memory SQL query: ${sql}`);
  }

  const db = {
    query: runQuery,
    async transaction(fn) {
      const snapshot = cloneState(state);
      const client = { query: runQuery };
      try {
        return await fn(client);
      } catch (err) {
        state = snapshot;
        throw err;
      }
    },
  };

  const authStore = {
    async consumeLimit(keyHash, limit, windowSeconds) {
      const now = Date.now();
      const entry = state.auth_login_limits.get(keyHash);
      if (!entry || now - entry.startedAt > windowSeconds * 1000) {
        state.auth_login_limits.set(keyHash, { startedAt: now, attempts: 1 });
        return { allowed: true, retryAfter: windowSeconds };
      }
      entry.attempts += 1;
      return { allowed: entry.attempts <= limit, retryAfter: windowSeconds };
    },
    async findUser(username) {
      const u = state.users.find(x => x.username === username);
      return u ? structuredClone(u) : null;
    },
    async createSession(userId, expectedHash, tokenHash, ttl) {
      const u = state.users.find(x => x.id === userId);
      if (!u || !u.is_active || u.password_hash !== expectedHash) return false;
      const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
      state.auth_sessions.push({ user_id: userId, token_hash: tokenHash, expires_at: expiresAt, revoked_at: null });
      u.last_login_at = nowIso();
      return true;
    },
    async getSession(tokenHash) {
      const s = state.auth_sessions.find(x => x.token_hash === tokenHash && x.revoked_at === null && Date.parse(x.expires_at) > Date.now());
      if (!s) return null;
      const u = state.users.find(x => x.id === s.user_id && x.is_active);
      if (!u) return null;
      return {
        id: u.id,
        username: u.username,
        full_name: u.full_name,
        is_active: u.is_active,
        last_login_at: u.last_login_at,
        created_at: u.created_at,
        updated_at: u.updated_at,
        must_change_password: u.must_change_password,
        expires_at: s.expires_at,
      };
    },
    async getRolesAndPermissions(userId) {
      return resolveUserRolesAndPerms(userId);
    },
    async revokeSession(tokenHash) {
      const s = state.auth_sessions.find(x => x.token_hash === tokenHash && x.revoked_at === null);
      if (s) s.revoked_at = nowIso();
    },
    async changePassword() {
      return true;
    },
  };

  return { db, authStore, getState: () => state };
}

test('E2E FE + BE full flows over real HTTP without remote Supabase', async (t) => {
  const password = 'PhuMyFord@2026!E2E';
  const passwordHash = await hashPassword(password);
  const { db, authStore, getState } = createInMemoryDbAndAuthStore(passwordHash);

  const config = loadConfig({
    DATABASE_URL: 'postgres://unused:unused@127.0.0.1:5432/inmemory',
    CSRF_SECRET: 'e2e-test-csrf-secret-at-least-32-bytes-long',
    ALLOWED_ORIGINS: 'http://127.0.0.1:3000',
    COOKIE_SECURE: 'false',
  });

  const apiRouter = createApiRouter({ db, authStore, config, overrides: {
    stockCalculator: async () => ({ available: 10, incoming: 2, held: 1, delivered: 0, asOf: new Date().toISOString() }),
  } });
  const app = createApp({ config, store: authStore, db, apiRouter });

  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  config.origins.push(baseUrl);

  async function loginAs(username) {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: baseUrl,
      },
      body: JSON.stringify({ username, password }),
    });
    const setCookie = res.headers.get('set-cookie') || '';
    const json = await res.json();
    assert.equal(res.status, 200, `Login failed for ${username}: ${JSON.stringify(json)}`);
    assert.match(setCookie, /pmf_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.ok(json.data?.csrfToken);
    return {
      cookie: setCookie.split(';')[0],
      csrfToken: json.data.csrfToken,
      data: json.data,
    };
  }

  async function apiFetch(session, method, path, { body, headers = {} } = {}) {
    const reqHeaders = {
      Origin: baseUrl,
      Cookie: session.cookie,
      ...headers,
    };
    if (body !== undefined) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = text;
    }
    return { status: res.status, headers: res.headers, body: json };
  }

  try {
    let sale;
    let admin;
    let order1Id;

    await t.test('Flow 1: Auth -> FE Pages -> Dashboard -> Notifications', async () => {
      const guestHome = await fetch(`${baseUrl}/`, { redirect: 'manual' });
      assert.equal(guestHome.status, 302);
      assert.equal(guestHome.headers.get('location'), '/login');
      const loginPage = await fetch(`${baseUrl}/login`);
      const loginHtml = await loginPage.text();
      assert.doesNotMatch(loginHtml, /ford-demo-chip|Tài khoản thử nghiệm nhanh|Tạo tài khoản/);

      sale = await loginAs('sale');
      assert.equal(sale.data.user.username, 'sale');
      assert.ok(sale.data.roles.includes('sale'));
      const signedInHome = await fetch(`${baseUrl}/`, { headers: { Cookie: sale.cookie }, redirect: 'manual' });
      assert.equal(signedInHome.status, 200);

      const fePages = ['/', '/orders', '/vehicles', '/customers', '/finance/receipts', '/ford-orders', '/admin/users'];
      for (const pagePath of fePages) {
        const pageRes = await fetch(`${baseUrl}${pagePath}`);
        assert.equal(pageRes.status, 200, `Expected 200 for ${pagePath}`);
        const html = await pageRes.text();
        assert.match(html, /<script src="\/js\/api\.js"><\/script>/, `Missing /js/api.js on ${pagePath}`);
      }

      const dashRes = await apiFetch(sale, 'GET', '/api/v1/dashboard');
      assert.equal(dashRes.status, 200);
      assert.equal(dashRes.body.data.stock.available, 10);

      const notifRes = await apiFetch(sale, 'GET', '/api/v1/notifications');
      assert.equal(notifRes.status, 200);
      assert.equal(notifRes.body.data.length, 2);

      const readAllNoCsrf = await apiFetch(sale, 'POST', '/api/v1/notifications/read-all', { body: {} });
      assert.equal(readAllNoCsrf.status, 403);
      assert.equal(readAllNoCsrf.body.error.code, 'CSRF_INVALID');

      const readAllOk = await apiFetch(sale, 'POST', '/api/v1/notifications/read-all', {
        body: {},
        headers: { 'X-CSRF-Token': sale.csrfToken },
      });
      assert.equal(readAllOk.status, 200);
      assert.equal(readAllOk.body.data.updatedCount, 2);

      const sseAc = new AbortController();
      const sseRes = await fetch(`${baseUrl}/api/v1/notifications/events`, {
        headers: { Cookie: sale.cookie },
        signal: sseAc.signal,
      });
      assert.equal(sseRes.status, 200);
      assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/i);
      const reader = sseRes.body.getReader();
      const firstChunk = await reader.read();
      const decoded = new TextDecoder().decode(firstChunk.value || new Uint8Array());
      assert.match(decoded, /: connected/);
      sseAc.abort();
    });

    await t.test('Flow 2: Customer -> Order -> Idempotency Replay -> Allocation -> Duplicate VIN Block', async () => {
      const custKey = randomUUID();
      const custPayload = {
        customerType: 'individual',
        legalName: 'Nguyen Van An',
        phone: '0909123456',
        identityNumber: '079090001234',
        address: '123 Nguyen Van Linh, Q7, TP.HCM',
      };
      const custCreate = await apiFetch(sale, 'POST', '/api/v1/customers', {
        body: custPayload,
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': custKey },
      });
      assert.equal(custCreate.status, 201);
      const custEtag = custCreate.headers.get('etag');
      assert.ok(custEtag);
      const customerId = custCreate.body.data.id;
      assert.equal(custCreate.body.data.legalName, 'Nguyen Van An');

      const dupCheck = await apiFetch(sale, 'GET', `/api/v1/customers/duplicate-check?phone=${encodeURIComponent('0909123456')}`);
      assert.equal(dupCheck.status, 200);
      assert.equal(dupCheck.body.data.hasPossibleDuplicate, true);
      assert.ok(dupCheck.body.data.matchTypes.includes('phone'));
      assert.equal(dupCheck.body.data.canOpenCustomer, true);
      assert.equal(dupCheck.body.data.customerId, customerId);

      const orderKey = randomUUID();
      const orderPayload = {
        customerId,
        purchaseType: 'cash',
        variantId: IDS.variantId,
        colorId: IDS.colorId,
        salePrice: '1099000000',
        items: [
          {
            itemType: 'vehicle',
            description: 'Territory Titanium 1.5L EcoBoost',
            quantity: '1',
            unitPrice: '1099000000',
          },
        ],
      };
      const orderCreate = await apiFetch(sale, 'POST', '/api/v1/orders', {
        body: orderPayload,
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': orderKey },
      });
      assert.equal(orderCreate.status, 201);
      const orderEtag = orderCreate.headers.get('etag');
      assert.ok(orderEtag);
      order1Id = orderCreate.body.data.id;
      assert.equal(orderCreate.body.data.salePrice, '1099000000.00');

      // Replay same Idempotency-Key + same payload -> returns same order without creating a second order
      const orderReplay = await apiFetch(sale, 'POST', '/api/v1/orders', {
        body: orderPayload,
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': orderKey },
      });
      assert.equal(orderReplay.status, 201);
      assert.equal(orderReplay.body.data.id, order1Id);
      assert.equal(getState().sales_orders.length, 1);

      // Retry same Idempotency-Key with different payload -> 409 IDEMPOTENCY_CONFLICT
      const orderConflict = await apiFetch(sale, 'POST', '/api/v1/orders', {
        body: { ...orderPayload, salePrice: '1150000000' },
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': orderKey },
      });
      assert.equal(orderConflict.status, 409);
      assert.equal(orderConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

      // Sale creates allocation request with order If-Match
      const allocReq1 = await apiFetch(sale, 'POST', `/api/v1/orders/${order1Id}/allocation-requests`, {
        body: {},
        headers: {
          'X-CSRF-Token': sale.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': orderEtag,
        },
      });
      assert.equal(allocReq1.status, 201);
      const allocReq1Etag = allocReq1.headers.get('etag');
      assert.ok(allocReq1Etag);
      const allocReq1Id = allocReq1.body.data.id;
      assert.equal(allocReq1.body.data.status, 'pending');

      // Allocation must fail before an accountant confirms a sufficient deposit.
      admin = await loginAs('admin');
      const missingDeposit = await apiFetch(admin, 'POST', `/api/v1/allocation-requests/${allocReq1Id}/approve`, {
        body: { vehicleId: IDS.vehicleId }, headers: { 'X-CSRF-Token': admin.csrfToken, 'Idempotency-Key': randomUUID(), 'If-Match': allocReq1Etag },
      });
      assert.equal(missingDeposit.status, 422);
      const accountant = await loginAs('accountant');
      async function confirmDeposit(orderId) {
        const created = await apiFetch(sale, 'POST', `/api/v1/orders/${orderId}/payment-requests`, {
          body: { paymentType: 'deposit', amount: '50000000', method: 'bank_transfer' },
          headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': randomUUID() },
        });
        assert.equal(created.status, 201);
        const confirmed = await apiFetch(accountant, 'POST', `/api/v1/payment-requests/${created.body.data.id}/confirm`, {
          body: { confirmedAmount: '50000000' },
          headers: { 'X-CSRF-Token': accountant.csrfToken, 'Idempotency-Key': randomUUID(), 'If-Match': created.headers.get('etag') },
        });
        assert.equal(confirmed.status, 200);
      }
      await confirmDeposit(order1Id);
      // Admin approves allocation -> vehicle becomes 'held'
      const approve1 = await apiFetch(admin, 'POST', `/api/v1/allocation-requests/${allocReq1Id}/approve`, {
        body: { vehicleId: IDS.vehicleId },
        headers: {
          'X-CSRF-Token': admin.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': allocReq1Etag,
        },
      });
      assert.equal(approve1.status, 200);
      assert.equal(approve1.body.data.request.status, 'approved');
      assert.equal(approve1.body.data.allocation.status, 'held');
      assert.equal(approve1.body.data.vehicle.availabilityStatus, 'held');

      // Second order attempting to allocate the SAME vehicleId fails (409)
      const order2Create = await apiFetch(sale, 'POST', '/api/v1/orders', {
        body: orderPayload,
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': randomUUID() },
      });
      assert.equal(order2Create.status, 201);
      const order2Id = order2Create.body.data.id;
      const order2Etag = order2Create.headers.get('etag');
      await confirmDeposit(order2Id);

      const allocReq2 = await apiFetch(sale, 'POST', `/api/v1/orders/${order2Id}/allocation-requests`, {
        body: {},
        headers: {
          'X-CSRF-Token': sale.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': order2Etag,
        },
      });
      assert.equal(allocReq2.status, 201);
      const allocReq2Id = allocReq2.body.data.id;
      const allocReq2Etag = allocReq2.headers.get('etag');

      const approveDupVin = await apiFetch(admin, 'POST', `/api/v1/allocation-requests/${allocReq2Id}/approve`, {
        body: { vehicleId: IDS.vehicleId },
        headers: {
          'X-CSRF-Token': admin.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': allocReq2Etag,
        },
      });
      assert.equal(approveDupVin.status, 409);
      assert.ok(['INVALID_TRANSITION', 'VIN_ALREADY_ALLOCATED'].includes(approveDupVin.body.error.code));
      assert.equal(getState().vehicle_allocations.length, 1);
    });

    await t.test('Flow 3: Sale Requests Payment -> Accountant Confirms Receipt (Role Separation)', async () => {
      const duplicate = await apiFetch(sale, 'POST', `/api/v1/orders/${order1Id}/payment-requests`, {
        body: { paymentType: 'deposit', amount: '50000000' },
        headers: { 'X-CSRF-Token': sale.csrfToken, 'Idempotency-Key': randomUUID() },
      });
      assert.equal(duplicate.status, 201);
      const accountantForDuplicate = await loginAs('accountant');
      const duplicateDecision = await apiFetch(accountantForDuplicate, 'POST', `/api/v1/payment-requests/${duplicate.body.data.id}/confirm`, {
        body: { confirmedAmount: '50000000' },
        headers: { 'X-CSRF-Token': accountantForDuplicate.csrfToken, 'Idempotency-Key': randomUUID(), 'If-Match': duplicate.headers.get('etag') },
      });
      assert.equal(duplicateDecision.status, 409);
      assert.equal(duplicateDecision.body.error.code, 'DEPOSIT_ALREADY_CONFIRMED');
      const payCreate = await apiFetch(sale, 'POST', `/api/v1/orders/${order1Id}/payment-requests`, {
        body: {
          paymentType: 'installment',
          amount: '50000000',
          paymentDate: '2026-11-28',
          method: 'bank_transfer',
          note: 'Coc giu xe Territory',
        },
        headers: {
          'X-CSRF-Token': sale.csrfToken,
          'Idempotency-Key': randomUUID(),
        },
      });
      assert.equal(payCreate.status, 201);
      const paymentId = payCreate.body.data.id;
      const paymentEtag = payCreate.headers.get('etag');
      assert.ok(paymentEtag);
      assert.equal(payCreate.body.data.status, 'pending');

      // Sale tries to confirm -> 403 FORBIDDEN
      const saleConfirm = await apiFetch(sale, 'POST', `/api/v1/payment-requests/${paymentId}/confirm`, {
        body: { confirmedAmount: '50000000' },
        headers: {
          'X-CSRF-Token': sale.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': paymentEtag,
        },
      });
      assert.equal(saleConfirm.status, 403);
      assert.equal(saleConfirm.body.error.code, 'FORBIDDEN');

      const accountant = await loginAs('accountant');

      // Accountant confirms with wrong amount -> 422 BUSINESS_RULE_UNMET
      const wrongAmount = await apiFetch(accountant, 'POST', `/api/v1/payment-requests/${paymentId}/confirm`, {
        body: { confirmedAmount: '40000000' },
        headers: {
          'X-CSRF-Token': accountant.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': paymentEtag,
        },
      });
      assert.equal(wrongAmount.status, 422);
      assert.equal(wrongAmount.body.error.code, 'BUSINESS_RULE_UNMET');

      // Accountant confirms with stale If-Match -> 412 VERSION_CONFLICT
      const staleEtag = await apiFetch(accountant, 'POST', `/api/v1/payment-requests/${paymentId}/confirm`, {
        body: { confirmedAmount: '50000000' },
        headers: {
          'X-CSRF-Token': accountant.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': `"${paymentId}:999"`,
        },
      });
      assert.equal(staleEtag.status, 412);
      assert.equal(staleEtag.body.error.code, 'VERSION_CONFLICT');

      // Accountant confirms with valid If-Match and matching confirmedAmount -> 200
      const confirmOk = await apiFetch(accountant, 'POST', `/api/v1/payment-requests/${paymentId}/confirm`, {
        body: { confirmedAmount: '50000000', evidenceNote: 'Da nhan du tien coc' },
        headers: {
          'X-CSRF-Token': accountant.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': paymentEtag,
        },
      });
      assert.equal(confirmOk.status, 200);
      assert.equal(confirmOk.body.data.request.status, 'confirmed');
      assert.equal(confirmOk.body.data.confirmation.decision, 'confirmed');
      assert.equal(confirmOk.body.data.confirmation.confirmedAmount, '50000000.00');

      const confirmationsRes = await apiFetch(accountant, 'GET', `/api/v1/payment-requests/${paymentId}/confirmations`);
      assert.equal(confirmationsRes.status, 200);
      assert.equal(confirmationsRes.body.data.length, 1);
      assert.equal(confirmationsRes.body.data[0].confirmedAmount, '50000000.00');
    });

    await t.test('Flow 4: Admin Creates & Updates Ford Order Request -> Export Blocked Until Template Approved', async () => {
      const fordCreate = await apiFetch(admin, 'POST', '/api/v1/ford-order-requests', {
        body: {
          requestDate: '2026-11-28',
          shipTo: 'Phu My Ford Quan 7',
          documentSendTo: 'Phu My Ford Quan 7',
          bankDetails: 'VCB 0071000123456',
          items: [
            {
              variantId: IDS.variantId,
              colorId: IDS.colorId,
              quantity: 3,
              wsPrice: '900000000.50',
            },
          ],
        },
        headers: {
          'X-CSRF-Token': admin.csrfToken,
          'Idempotency-Key': randomUUID(),
        },
      });
      assert.equal(fordCreate.status, 201);
      const fordEtag1 = fordCreate.headers.get('etag');
      assert.ok(fordEtag1);
      const fordId = fordCreate.body.data.id;
      assert.equal(fordCreate.body.data.items[0].lineTotal, '2700000001.50');
      assert.equal(fordCreate.body.data.total, '2700000001.50');
      assert.equal(fordCreate.body.data.items[0].modelCodeSnapshot, 'TERR-TIT-26');
      assert.equal(fordCreate.body.data.items[0].colorCodeSnapshot, 'WHT');

      const manager = await loginAs('manager');
      const managerReadFord = await apiFetch(manager, 'GET', `/api/v1/ford-order-requests/${fordId}`);
      assert.equal(managerReadFord.status, 200);
      assert.equal(managerReadFord.body.data.total, '2700000001.50');

      const saleReadFord = await apiFetch(sale, 'GET', `/api/v1/ford-order-requests/${fordId}`);
      assert.equal(saleReadFord.status, 403);
      assert.equal(saleReadFord.body.error.code, 'FORBIDDEN');

      const fordPatch = await apiFetch(admin, 'PATCH', `/api/v1/ford-order-requests/${fordId}`, {
        body: { note: 'Uu tien giao dot 1' },
        headers: {
          'X-CSRF-Token': admin.csrfToken,
          'If-Match': fordEtag1,
        },
      });
      assert.equal(fordPatch.status, 200);
      const fordEtag2 = fordPatch.headers.get('etag');
      assert.ok(fordEtag2);
      assert.notEqual(fordEtag2, fordEtag1);
      assert.equal(fordPatch.body.data.note, 'Uu tien giao dot 1');

      const fordExport = await apiFetch(admin, 'POST', `/api/v1/ford-order-requests/${fordId}/export`, {
        body: {},
        headers: {
          'X-CSRF-Token': admin.csrfToken,
          'Idempotency-Key': randomUUID(),
          'If-Match': fordEtag2,
        },
      });
      assert.equal(fordExport.status, 409);
      assert.equal(fordExport.body.error.code, 'INVALID_TRANSITION');
    });

    await t.test('Flow 5: Reports Scope, user.manage Separation & 4 Printable Document Views', async () => {
      const saleOpsReport = await apiFetch(sale, 'GET', '/api/v1/reports/operations');
      assert.equal(saleOpsReport.status, 403);
      assert.equal(saleOpsReport.body.error.code, 'FORBIDDEN');

      const saleOtherReport = await apiFetch(sale, 'GET', `/api/v1/reports/sales?saleId=${IDS.otherSale}`);
      assert.equal(saleOtherReport.status, 403);
      assert.equal(saleOtherReport.body.error.code, 'FORBIDDEN');

      const saleOwnReport = await apiFetch(sale, 'GET', '/api/v1/reports/sales');
      assert.equal(saleOwnReport.status, 200);
      assert.equal(saleOwnReport.body.data.rows.length, 0);
      assert.equal(saleOwnReport.body.data.summary.deliveredVehicles, 0);
      assert.equal(saleOwnReport.body.data.summary.deliveredSalesAmount, '0.00');

      const adminReport = await apiFetch(admin, 'GET', '/api/v1/reports/sales');
      assert.equal(adminReport.status, 200);

      const adminNoManageUsers = await apiFetch(admin, 'GET', '/api/v1/users');
      assert.equal(adminNoManageUsers.status, 403);
      assert.equal(adminNoManageUsers.body.error.code, 'FORBIDDEN');

      const adminManage = await loginAs('admin_manage');
      const adminManageUsers = await apiFetch(adminManage, 'GET', '/api/v1/users');
      assert.equal(adminManageUsers.status, 200);
      assert.ok(Array.isArray(adminManageUsers.body.data));
      assert.equal(adminManageUsers.body.data.length, 6);

      const printPaths = ['/print/receipt', '/print/contract', '/print/handover', '/print/ford-order'];
      for (const printPath of printPaths) {
        const unauthRes = await fetch(`${baseUrl}${printPath}`, { redirect: 'manual' });
        assert.equal(unauthRes.status, 302, `Expected 302 redirect when unauthenticated for ${printPath}`);
        const authRes = await fetch(`${baseUrl}${printPath}`, { headers: { Cookie: admin.cookie } });
        assert.equal(authRes.status, 200, `Expected 200 for authenticated ${printPath}`);
        const html = await authRes.text();
        assert.match(html, /<!DOCTYPE html>/i, `Expected HTML document for ${printPath}`);
      }
    });
  } finally {
    apiRouter.close?.();
    await new Promise(resolve => server.close(resolve));
  }
});
