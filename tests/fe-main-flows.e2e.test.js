'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID, webcrypto } = require('node:crypto');
const { createApp } = require('../src/app');
const { createApiRouter } = require('../src/api');
const { loadConfig } = require('../src/config');
const { hashPassword } = require('../src/modules/auth/password');
const { buildXlsxFromRows, TEMPLATE_HEADERS } = require('../src/modules/vehicles/import-xlsx');

const API_JS_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'api.js'), 'utf8');

const PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const JPG_BYTES = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

const IDS = {
  sale: '11111111-1111-4111-8111-111111111111',
  sale2: '11111111-1111-4111-8111-111111111112',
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
  variantId: 'dddd1111-1111-4111-8111-111111111111',
  colorId: 'eeee1111-1111-4111-8111-111111111111',
  v1: 'ffff1111-1111-4111-8111-111111111111',
  v2: 'ffff1111-1111-4111-8111-111111111112',
  v3: 'ffff1111-1111-4111-8111-111111111113',
  v4: 'ffff1111-1111-4111-8111-111111111114',
  v5: 'ffff1111-1111-4111-8111-111111111115',
  v6: 'ffff1111-1111-4111-8111-111111111116',
  v7: 'ffff1111-1111-4111-8111-111111111117',
};

function nowIso() { return new Date().toISOString(); }
function centsFromMoney(value) {
  if (value === null || value === undefined) return 0n;
  const s = String(value);
  const neg = s.startsWith('-');
  const unsigned = neg ? s.slice(1) : s;
  const [whole, frac = ''] = unsigned.split('.');
  const c = BigInt(whole) * 100n + BigInt(frac.padEnd(2, '0').slice(0, 2));
  return neg ? -c : c;
}
function moneyFromCents(cents) {
  const neg = cents < 0n ? '-' : '';
  const abs = cents < 0n ? -cents : cents;
  return `${neg}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function createWorkflowState(passwordHash) {
  const ts = '2026-12-01T00:00:00.000Z';
  const makeVehicle = (id, idx) => ({
    id,
    created_at: ts,
    updated_at: ts,
    variant_id: IDS.variantId,
    color_id: IDS.colorId,
    internal_code: `PMF-IC-00${idx}`,
    vin: `RL0FXXPMF2600000${idx}`,
    engine_number: `ENG2600000${idx}`,
    model_year: 2026,
    source_status: 'Sẵn',
    availability_status: 'available',
    estimated_arrival_date: null,
    actual_arrival_date: '2026-11-25',
    location: 'Kho Phu My Q7',
    note: null,
    version: 1,
  });

  return {
    users: [
      { id: IDS.sale, username: 'sale', full_name: 'Sale 1', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.sale2, username: 'sale2', full_name: 'Sale 2', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.admin, username: 'admin', full_name: 'Admin Ops', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.accountant, username: 'ketoan', full_name: 'Ke Toan', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.manager, username: 'quanly', full_name: 'Giam Doc', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
      { id: IDS.dangky, username: 'dangky', full_name: 'Nhan Vien Dang Ky', is_active: true, must_change_password: false, password_hash: passwordHash, last_login_at: null, created_at: ts, updated_at: ts, version: 1 },
    ],
    roles: [
      { id: IDS.roleSale, code: 'sale', name: 'Sale' },
      { id: IDS.roleAdmin, code: 'admin', name: 'Admin' },
      { id: IDS.roleAccountant, code: 'ketoan', name: 'Ke toan' },
      { id: IDS.roleManager, code: 'quanly', name: 'Quan ly' },
      { id: IDS.roleDangky, code: 'dangky', name: 'Dang ky' },
    ],
    permissions: [],
    user_roles: [
      { user_id: IDS.sale, role_id: IDS.roleSale },
      { user_id: IDS.sale2, role_id: IDS.roleSale },
      { user_id: IDS.admin, role_id: IDS.roleAdmin },
      { user_id: IDS.accountant, role_id: IDS.roleAccountant },
      { user_id: IDS.manager, role_id: IDS.roleManager },
      { user_id: IDS.dangky, role_id: IDS.roleDangky },
    ],
    user_extra_permissions: [],
    auth_sessions: [],
    auth_login_limits: new Map(),
    api_idempotency: new Map(),
    vehicle_models: [{ id: IDS.modelId, code: 'TERR', name: 'Ford Territory', is_active: true, catalog_status: 'active' }],
    vehicle_variants: [{ id: IDS.variantId, model_id: IDS.modelId, model_code: 'TERR-TIT-26', name: 'Territory Titanium', description: 'Territory Titanium 1.5L', ws_price: '820000000.00', approved_retail_price:'850000000.00',retail_price_approved_by:IDS.admin,retail_price_approved_at:'2026-12-01T00:00:00Z', is_active: true, catalog_status: 'active' }],
    colors: [{ id: IDS.colorId, code: 'WHT', name: 'Trang Kim Cuong', is_active: true }],
    variant_colors: [{ id: randomUUID(), variant_id: IDS.variantId, color_id: IDS.colorId, is_active: true, catalog_status: 'active', approved_retail_price: '850000000.00', retail_price_approved_by: IDS.admin, retail_price_approved_at: '2026-12-01T00:00:00Z' }],
    vehicles: [
      makeVehicle(IDS.v1, 1),
      makeVehicle(IDS.v2, 2),
      makeVehicle(IDS.v3, 3),
      makeVehicle(IDS.v4, 4),
      makeVehicle(IDS.v5, 5),
      makeVehicle(IDS.v6, 6),
      makeVehicle(IDS.v7, 7),
    ],
    vehicle_status_history: [],
    vehicle_imports: [],
    vehicle_import_rows: [],
    vehicle_holds: [],
    vehicle_proposals: [],
    vehicle_proposal_exceptions: [],
    customers: [],
    deals: [],
    sales_orders: [],
    order_approval_steps: [],
    order_items: [],
    allocation_requests: [],
    vehicle_allocations: [],
    payment_requests: [],
    payment_confirmations: [],
    payment_adjustments: [],
    bank_loans: [],
    invoice_requests: [],
    invoices: [],
    documents: [],
    document_versions: [],
    registration_cases: [],
    registration_checklist_items: [],
    handovers: [],
    handover_checklist_items: [],
    approval_requests: [],
    refund_requests: [],
    refund_items: [],
    ford_order_requests: [],
    ford_order_request_items: [],
    stored_files: [],
    notifications: [],
    audit_logs: [],
  };
}

function createInMemoryDbAndAuthStore(passwordHash) {
  let state = createWorkflowState(passwordHash);
  let clockCounter = 0;
  function nextIso() {
    clockCounter += 1;
    return new Date(Date.UTC(2026, 11, 1, 10, 0, 0, clockCounter)).toISOString();
  }

  function activePairExists(variantId, colorId) {
    const vc = state.variant_colors.find(x => x.variant_id === variantId && x.color_id === colorId && x.is_active);
    if (!vc) return null;
    const vv = state.vehicle_variants.find(x => x.id === variantId && x.is_active);
    const vm = vv && state.vehicle_models.find(x => x.id === vv.model_id && x.is_active);
    const c = state.colors.find(x => x.id === colorId && x.is_active);
    return vv && vm && c ? { vc, vv, vm, c } : null;
  }

  function isOrderOpen(o) {
    return Boolean(o && !o.cancelled_at && !o.deleted_at && !o.completed_at && !o.locked_at && !['cancelled', 'closed', 'completed', 'delivered'].includes(o.status));
  }

  function paymentMetrics(orderId) {
    const prs = state.payment_requests.filter(p => p.order_id === orderId);
    let confirmedPaidCents = 0n;
    let customerPaidCents = 0n;
    let bankPaidCents = 0n;
    let ambiguous = false;
    for (const p of prs) {
      const confirms = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
      if (!['confirmed', 'rejected'].includes(p.status)) {
        ambiguous = true;
      } else if (p.status === 'confirmed') {
        if (!['deposit', 'full', 'installment', 'customer_equity', 'bank_disbursement'].includes(p.payment_type) ||
            confirms.length !== 1 ||
            confirms[0].confirmed_amount === null ||
            centsFromMoney(confirms[0].confirmed_amount) <= 0n ||
            centsFromMoney(confirms[0].confirmed_amount) !== centsFromMoney(p.amount)) {
          ambiguous = true;
        } else {
          const amt = centsFromMoney(confirms[0].confirmed_amount);
          confirmedPaidCents += amt;
          if (p.payment_type === 'bank_disbursement') bankPaidCents += amt;
          else customerPaidCents += amt;
        }
      } else if (confirms.length !== 0) {
        ambiguous = true;
      }
    }
    const order = state.sales_orders.find(o => o.id === orderId);
    const itemsCents = state.order_items.filter(i => i.order_id === orderId).reduce((acc, i) => acc + centsFromMoney(i.amount), 0n);
    const saleCents = order ? centsFromMoney(order.sale_price) : 0n;
    const totalDueCents = saleCents + itemsCents;
    return { prs, confirmedPaidCents, customerPaidCents, bankPaidCents, totalDueCents, itemsCents, saleCents, ambiguous };
  }

  function findFifoCandidate(variantId, colorId, excludeProposalId = null) {
    const eligible = [];
    for (const o of state.sales_orders) {
      if (o.variant_id !== variantId || o.color_id !== colorId || !isOrderOpen(o)) continue;
      const hasRejected = state.order_approval_steps.some(s => s.order_id === o.id && s.status === 'rejected');
      if (hasRejected) continue;
      const step1Row = state.order_approval_steps.find(s => s.order_id === o.id && s.step_no === 1);
      const step2Row = state.order_approval_steps.find(s => s.order_id === o.id && s.step_no === 2);
      if (step1Row && !['pending', 'approved'].includes(step1Row.status)) continue;
      if (step2Row && step2Row.status !== 'pending') continue;
      if (state.vehicle_allocations.some(a => a.order_id === o.id && a.released_at === null)) continue;
      if (state.vehicle_holds.some(h => h.order_id === o.id && h.ended_at === null)) continue;
      if (state.vehicle_proposals.some(vp => vp.order_id === o.id && ['pending', 'exception_pending'].includes(vp.status) && vp.id !== excludeProposalId)) continue;
      const depOrFull = state.payment_requests.filter(p => p.order_id === o.id && ['deposit', 'full'].includes(p.payment_type) && p.status === 'confirmed');
      let minDecided = null;
      for (const p of depOrFull) {
        const confs = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
        if (confs.length === 1 && centsFromMoney(confs[0].confirmed_amount) === centsFromMoney(p.amount) && centsFromMoney(p.amount) > 0n) {
          if (!minDecided || confs[0].decided_at < minDecided) minDecided = confs[0].decided_at;
        }
      }
      if (minDecided) {
        const s1 = step1Row?.status || 'not_submitted';
        const s2 = step2Row?.status || 'not_submitted';
        eligible.push({
          id: o.id,
          order_code: o.order_code,
          variant_id: o.variant_id,
          color_id: o.color_id,
          submitted_at: o.submitted_at,
          step1_status: s1,
          step2_status: s2,
          ready_for_allocation: s1 === 'approved' && s2 === 'pending',
          priority_at: minDecided,
        });
      }
    }
    eligible.sort((a, b) => a.priority_at.localeCompare(b.priority_at) || a.id.localeCompare(b.id));
    return eligible;
  }

  function vehicleHasClaims(vehicleId, excludeProposalId = null) {
    return state.vehicle_holds.some(h => h.vehicle_id === vehicleId && h.ended_at === null) ||
      state.vehicle_proposals.some(p => p.vehicle_id === vehicleId && ['pending', 'exception_pending'].includes(p.status) && p.id !== excludeProposalId) ||
      state.vehicle_allocations.some(a => a.vehicle_id === vehicleId && a.released_at === null);
  }

  async function runQuery(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    if (/^SELECT pg_advisory_xact_lock\(/i.test(sql)) return { rows: [{}], rowCount: 1 };

    // 1. api_idempotency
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

    // 2. stored_files
    if (/^INSERT INTO public\.stored_files/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, bucket: params[0], object_key: params[1], original_name: params[2], mime_type: params[3], size_bytes: String(params[4]), uploaded_by: params[5], access_scope: params[6] };
      state.stored_files.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT \* FROM public\.stored_files WHERE id\s*=\s*\$1$/i.test(sql)) {
      const row = state.stored_files.find(f => f.id === params[0]);
      return { rows: row ? [structuredClone(row)] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT id, uploaded_by, access_scope FROM public\.stored_files WHERE id = \$1$/i.test(sql)) {
      const row = state.stored_files.find(f => f.id === params[0]);
      return { rows: row ? [{ id: row.id, uploaded_by: row.uploaded_by, access_scope: row.access_scope }] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.stored_files WHERE id=\$1 AND uploaded_by=\$2 AND lower\(mime_type\) IN/i.test(sql)) {
      const row = state.stored_files.find(f => f.id === params[0] && f.uploaded_by === params[1]);
      return { rows: row ? [{}] : [], rowCount: row ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.stored_files f WHERE f\.id=\$1 AND f\.uploaded_by=\$2 AND f\.access_scope=\$4/i.test(sql)) {
      const f = state.stored_files.find(x => x.id === params[0] && x.uploaded_by === params[1] && x.access_scope === params[3] && Number(x.size_bytes) > 0);
      if (!f) return { rows: [], rowCount: 0 };
      const usedElsewhere = state.document_versions.some(v => {
        if (v.file_id !== f.id) return false;
        const doc = state.documents.find(d => d.id === v.document_id);
        return doc && doc.order_id !== params[2];
      });
      return { rows: usedElsewhere ? [] : [{}], rowCount: usedElsewhere ? 0 : 1 };
    }
    if (/^SELECT f\.id FROM public\.stored_files f WHERE f\.id=\$1 AND f\.uploaded_by=\$2 AND f\.access_scope=\$3/i.test(sql)) {
      const f = state.stored_files.find(x => x.id === params[0] && x.uploaded_by === params[1] && x.access_scope === params[2] && Number(x.size_bytes) > 0);
      return { rows: f ? [{ id: f.id }] : [], rowCount: f ? 1 : 0 };
    }
    if (/^SELECT EXISTS \( SELECT 1 FROM public\.registration_cases r WHERE r\.result_file_id=\$1/i.test(sql)) {
      const fileId = params[0], kind = params[1], caseId = params[2], itemId = params[3];
      const used = state.registration_cases.some(r => r.result_file_id === fileId && !(kind === 'case' && r.id === caseId)) ||
        state.registration_checklist_items.some(i => i.file_id === fileId && !(kind === 'item' && i.id === itemId && i.case_id === caseId)) ||
        state.document_versions.some(v => v.file_id === fileId) ||
        state.payment_requests.some(p => p.evidence_file_id === fileId) ||
        state.refund_requests.some(r => r.evidence_file_id === fileId) ||
        state.bank_loans.some(b => b.approval_notice_file_id === fileId) ||
        state.invoices.some(i => i.file_id === fileId) ||
        state.handovers.some(h => h.inspection_photo_file_id === fileId);
      return { rows: [{ used }], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.stored_files f WHERE f\.id=\$1 AND f\.access_scope=\$2/i.test(sql)) {
      const f = state.stored_files.find(x => x.id === params[0] && x.access_scope === params[1]);
      if (!f) return { rows: [], rowCount: 0 };
      const ok = params[2] === 'case' ? state.registration_cases.some(r => r.id === params[3] && r.result_file_id === f.id)
        : state.registration_checklist_items.some(i => i.id === params[4] && i.case_id === params[3] && i.file_id === f.id);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }

    // 3. customers, users & catalog
    if (/^INSERT INTO public\.customers/i.test(sql)) {
      const cols = /^INSERT INTO public\.customers \(([^)]+)\)/i.exec(sql)[1].split(',').map(c => c.trim());
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, created_by: null, customer_type: null, legal_name: null, phone: null, email: null, address: null, identity_number: null, tax_code: null, representative_name: null, representative_title: null, version: 1 };
      cols.forEach((col, i) => { row[col] = params[i]; });
      state.customers.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT \* FROM public\.customers WHERE id\s*=\s*\$1$/i.test(sql)) {
      const r = state.customers.find(c => c.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, created_by FROM public\.customers WHERE id = \$1$/i.test(sql)) {
      const r = state.customers.find(c => c.id === params[0]);
      return { rows: r ? [{ id: r.id, created_by: r.created_by }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT customer_type FROM public\.customers WHERE id=\$1$/i.test(sql)) {
      const r = state.customers.find(c => c.id === params[0]);
      return { rows: r ? [{ customer_type: r.customer_type }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, username, full_name FROM public\.users WHERE id = \$1$/i.test(sql)) {
      const u = state.users.find(x => x.id === params[0]);
      return { rows: u ? [{ id: u.id, username: u.username, full_name: u.full_name }] : [], rowCount: u ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.vehicle_variants WHERE id = \$1$/i.test(sql)) {
      const vv = state.vehicle_variants.find(x => x.id === params[0]);
      return { rows: vv ? [structuredClone(vv)] : [], rowCount: vv ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.colors WHERE id = \$1$/i.test(sql)) {
      const c = state.colors.find(x => x.id === params[0]);
      return { rows: c ? [structuredClone(c)] : [], rowCount: c ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.variant_colors vc/i.test(sql)) {
      const f = activePairExists(params[0], params[1]);
      return { rows: f ? [{}] : [], rowCount: f ? 1 : 0 };
    }
    if (/^SELECT vc\.variant_id AS "variantId"/i.test(sql)) {
      const f = activePairExists(params[0], params[1]);
      if (!f) return { rows: [], rowCount: 0 };
      return { rows: [{ variantId: f.vv.id, colorId: f.c.id, modelCode: f.vv.model_code, modelDescription: f.vv.description || f.vv.name, colorCode: f.c.code, colorDescription: f.c.name }], rowCount: 1 };
    }

    // 4. vehicle_holds
    if (/^SELECT h\.id,h\.vehicle_id,h\.order_id,v\.variant_id,v\.color_id FROM public\.vehicle_holds h/i.test(sql) || /^SELECT id,vehicle_id,order_id FROM public\.vehicle_holds WHERE id=\$1$/i.test(sql)) {
      const h = state.vehicle_holds.find(x => x.id === params[0]);
      const v = h ? state.vehicles.find(x => x.id === h.vehicle_id) : null;
      return { rows: h ? [{ id: h.id, vehicle_id: h.vehicle_id, order_id: h.order_id, variant_id: v?.variant_id ?? null, color_id: v?.color_id ?? null }] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT id,vehicle_id,order_id FROM public\.vehicle_holds WHERE vehicle_id=\$1 AND ended_at IS NULL$/i.test(sql)) {
      const h = state.vehicle_holds.find(x => x.vehicle_id === params[0] && x.ended_at === null);
      return { rows: h ? [{ id: h.id, vehicle_id: h.vehicle_id, order_id: h.order_id }] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.vehicle_holds WHERE id=\$1 FOR UPDATE$/i.test(sql)) {
      const h = state.vehicle_holds.find(x => x.id === params[0]);
      return { rows: h ? [structuredClone(h)] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT clock_timestamp\(\) AS checked_at, expires_at <= clock_timestamp\(\) AS expired FROM public\.vehicle_holds WHERE id=\$1$/i.test(sql)) {
      const h = state.vehicle_holds.find(x => x.id === params[0]);
      const now = Date.now();
      return { rows: h ? [{ checked_at: new Date(now).toISOString(), expired: new Date(h.expires_at).getTime() <= now }] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT EXISTS\(SELECT 1 FROM public\.vehicle_holds WHERE vehicle_id=\$1/i.test(sql)) {
      return { rows: [{ claimed: vehicleHasClaims(params[0]) }], rowCount: 1 };
    }
    if (/^INSERT INTO public\.vehicle_holds/i.test(sql)) {
      if (state.vehicle_holds.some(h => h.vehicle_id === params[0] && h.ended_at === null)) {
        const err = new Error('duplicate'); err.code = '23505'; err.constraint = 'vehicle_holds_one_open_per_vehicle'; throw err;
      }
      const start = Date.now();
      const row = { id: randomUUID(), vehicle_id: params[0], sale_id: params[1], order_id: null, started_at: new Date(start).toISOString(), expires_at: new Date(start + 30 * 60 * 1000).toISOString(), ended_at: null, end_reason: null };
      state.vehicle_holds.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT \*, clock_timestamp\(\) AS checked_at FROM public\.vehicle_holds WHERE id=\$1 AND sale_id=\$2$/i.test(sql)) {
      const h = state.vehicle_holds.find(x => x.id === params[0] && x.sale_id === params[1]);
      return { rows: h ? [{ ...structuredClone(h), checked_at: nowIso() }] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT id FROM public\.vehicle_holds WHERE sale_id=\$1 AND ended_at IS NULL AND expires_at<=clock_timestamp\(\)/i.test(sql)) {
      const now = Date.now();
      const ids = state.vehicle_holds.filter(h => h.sale_id === params[0] && h.ended_at === null && new Date(h.expires_at).getTime() <= now).map(h => ({ id: h.id }));
      return { rows: ids, rowCount: ids.length };
    }
    if (/^SELECT h\.\*, v\.internal_code AS vehicle_internal_code/i.test(sql)) {
      const now = Date.now();
      const rows = state.vehicle_holds.filter(h => h.sale_id === params[0] && h.ended_at === null && new Date(h.expires_at).getTime() > now).map(h => {
        const v = state.vehicles.find(x => x.id === h.vehicle_id);
        return { ...structuredClone(h), vehicle_internal_code: v?.internal_code ?? null, variant_id: v?.variant_id ?? null, color_id: v?.color_id ?? null, checked_at: nowIso() };
      });
      return { rows, rowCount: rows.length };
    }
    if (/^UPDATE public\.vehicle_holds SET order_id=\$2 WHERE id=\$1/i.test(sql)) {
      const now = Date.now();
      const h = state.vehicle_holds.find(x => x.id === params[0] && x.order_id === null && x.ended_at === null && new Date(x.expires_at).getTime() > now);
      if (!h) return { rows: [], rowCount: 0 };
      h.order_id = params[1];
      return { rows: [structuredClone(h)], rowCount: 1 };
    }
    if (/^SELECT id, expires_at <= clock_timestamp\(\) AS expired FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL/i.test(sql)) {
      const now = Date.now();
      const rows = state.vehicle_holds.filter(h => h.order_id === params[0] && h.ended_at === null).map(h => ({ id: h.id, expired: new Date(h.expires_at).getTime() <= now }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT h\.\*, h\.expires_at<=clock_timestamp\(\) AS expired FROM public\.vehicle_holds h WHERE h\.order_id=\$1 AND h\.ended_at IS NULL/i.test(sql)) {
      const now = Date.now();
      const rows = state.vehicle_holds.filter(h => h.order_id === params[0] && h.ended_at === null).map(h => ({ ...structuredClone(h), expired: new Date(h.expires_at).getTime() <= now }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL LIMIT 1$/i.test(sql)) {
      const ok = state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE order_id=\$1 LIMIT 1$/i.test(sql)) {
      const ok = state.vehicle_holds.some(h => h.order_id === params[0]);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^UPDATE public\.vehicle_holds SET ended_at=clock_timestamp\(\),end_reason='approved' WHERE id=\$1/i.test(sql)) {
      const now = Date.now();
      const h = state.vehicle_holds.find(x => x.id === params[0] && x.ended_at === null && new Date(x.expires_at).getTime() > now);
      if (!h) return { rows: [], rowCount: 0 };
      h.ended_at = new Date(now).toISOString(); h.end_reason = 'approved';
      return { rows: [{ id: h.id }], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_holds SET ended_at=clock_timestamp\(\),end_reason='expired' WHERE id=\$1/i.test(sql)) {
      const now = Date.now();
      const h = state.vehicle_holds.find(x => x.id === params[0] && x.ended_at === null && new Date(x.expires_at).getTime() <= now);
      if (!h) return { rows: [], rowCount: 0 };
      h.ended_at = new Date(now).toISOString(); h.end_reason = 'expired';
      return { rows: [structuredClone(h)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_holds SET ended_at=clock_timestamp\(\),end_reason='order_rejected' WHERE order_id=\$1 AND ended_at IS NULL$/i.test(sql)) {
      for (const h of state.vehicle_holds) {
        if (h.order_id === params[0] && h.ended_at === null) { h.ended_at = nextIso(); h.end_reason = 'order_rejected'; }
      }
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL AND expires_at<=clock_timestamp\(\) LIMIT 1$/i.test(sql)) {
      const ok = state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null && new Date(h.expires_at).getTime() <= Date.now());
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT vehicle_id FROM public\.vehicle_holds WHERE order_id=\$1 AND ended_at IS NULL UNION SELECT vehicle_id FROM public\.vehicle_allocations/i.test(sql)) {
      const vids = new Set();
      state.vehicle_holds.filter(h => h.order_id === params[0] && h.ended_at === null).forEach(h => vids.add(h.vehicle_id));
      state.vehicle_allocations.filter(a => a.order_id === params[0] && a.released_at === null).forEach(a => vids.add(a.vehicle_id));
      state.vehicle_proposals.filter(p => p.order_id === params[0] && ['pending', 'exception_pending'].includes(p.status)).forEach(p => vids.add(p.vehicle_id));
      const rows = [...vids].sort().map(vehicle_id => ({ vehicle_id }));
      return { rows, rowCount: rows.length };
    }

    // 5. vehicles & vehicle_imports & print vehicle joins
    if (/^SELECT v\.\* FROM public\.vehicle_allocations va JOIN public\.vehicles v ON v\.id = va\.vehicle_id WHERE va\.order_id = \$1 AND va\.released_at IS NULL/i.test(sql)) {
      const allocs = state.vehicle_allocations.filter(a => a.order_id === params[0] && a.released_at === null).sort((a, b) => (b.allocated_at || '').localeCompare(a.allocated_at || ''));
      const v = allocs[0] ? state.vehicles.find(x => x.id === allocs[0].vehicle_id) : null;
      return { rows: v ? [structuredClone(v)] : [], rowCount: v ? 1 : 0 };
    }
    if (/^SELECT v\.\* FROM public\.vehicle_holds vh JOIN public\.vehicles v ON v\.id = vh\.vehicle_id WHERE vh\.order_id = \$1 AND vh\.ended_at IS NULL/i.test(sql)) {
      const holds = state.vehicle_holds.filter(h => h.order_id === params[0] && h.ended_at === null).sort((a, b) => (b.started_at || '').localeCompare(a.started_at || ''));
      const v = holds[0] ? state.vehicles.find(x => x.id === holds[0].vehicle_id) : null;
      return { rows: v ? [structuredClone(v)] : [], rowCount: v ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.vehicles WHERE id=\$1/i.test(sql) || /^SELECT id FROM public\.vehicles WHERE id=\$1 FOR UPDATE$/i.test(sql) || /^SELECT availability_status FROM public\.vehicles WHERE id=\$1$/i.test(sql)) {
      const v = state.vehicles.find(x => x.id === params[0]);
      return { rows: v ? [structuredClone(v)] : [], rowCount: v ? 1 : 0 };
    }
    if (/^UPDATE public\.vehicles SET availability_status\s*=\s*'(held|available)' WHERE id\s*=\s*\$1/i.test(sql)) {
      const status = /'(held|available)'/i.exec(sql)[1];
      const v = state.vehicles.find(x => x.id === params[0]);
      if (!v) return { rows: [], rowCount: 0 };
      v.availability_status = status; v.version += 1; v.updated_at = nextIso();
      return { rows: [structuredClone(v)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.vehicle_status_history/i.test(sql)) {
      state.vehicle_status_history.push({ id: randomUUID(), vehicle_id: params[0], old_status: params[1], new_status: params[2], changed_by: params[3], reason: params[4], changed_at: nextIso() });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT vv\.id, vv\.model_id, vv\.model_code/i.test(sql) && !/WHERE vv\.id = \$1/i.test(sql)) {
      const rows = state.vehicle_variants.map(vv => ({ ...vv, model_is_active: state.vehicle_models.find(m => m.id === vv.model_id)?.is_active ?? true }));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT id, code, name, is_active FROM public\.colors$/i.test(sql)) {
      return { rows: structuredClone(state.colors), rowCount: state.colors.length };
    }
    if (/^SELECT variant_id, color_id, is_active FROM public\.variant_colors$/i.test(sql)) {
      return { rows: structuredClone(state.variant_colors), rowCount: state.variant_colors.length };
    }
    if (/^SELECT vin FROM public\.vehicles WHERE vin = ANY/i.test(sql)) {
      const set = new Set(params[0] || []);
      const rows = state.vehicles.filter(v => set.has(v.vin)).map(v => ({ vin: v.vin }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT internal_code FROM public\.vehicles WHERE internal_code = ANY/i.test(sql)) {
      const set = new Set(params[0] || []);
      const rows = state.vehicles.filter(v => v.internal_code && set.has(v.internal_code)).map(v => ({ internal_code: v.internal_code }));
      return { rows, rowCount: rows.length };
    }
    if (/^INSERT INTO public\.vehicle_imports/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), uploaded_by: params[0], source_file_id: params[1], status: 'preview', confirmed_by: null, confirmed_at: null, created_at: ts, updated_at: ts };
      state.vehicle_imports.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.vehicle_import_rows/i.test(sql)) {
      const [importId, rowNums, parsedPayloads, valErrors] = params;
      const inserted = rowNums.map((rn, idx) => {
        const r = { id: randomUUID(), import_id: importId, row_number: rn, parsed_data: JSON.parse(parsedPayloads[idx]), validation_errors: JSON.parse(valErrors[idx]), vehicle_id: null };
        state.vehicle_import_rows.push(r);
        return structuredClone(r);
      });
      return { rows: inserted, rowCount: inserted.length };
    }
    if (/^SELECT \* FROM public\.vehicle_imports WHERE id = \$1/i.test(sql)) {
      const r = state.vehicle_imports.find(x => x.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.vehicle_import_rows WHERE import_id = \$1/i.test(sql)) {
      const rows = state.vehicle_import_rows.filter(r => r.import_id === params[0]).sort((a, b) => a.row_number - b.row_number);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^INSERT INTO public\.vehicles \(/i.test(sql)) {
      const ts = nextIso();
      const row = {
        id: randomUUID(), created_at: ts, updated_at: ts,
        variant_id: params[0], color_id: params[1], internal_code: params[2], vin: params[3], engine_number: params[4],
        model_year: params[5], source_status: params[6], availability_status: params[7], estimated_arrival_date: null,
        actual_arrival_date: params[8], location: params[9], note: params[10], version: 1,
      };
      state.vehicles.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_import_rows SET vehicle_id = \$2 WHERE id = \$1/i.test(sql)) {
      const r = state.vehicle_import_rows.find(x => x.id === params[0]);
      if (r) r.vehicle_id = params[1];
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^UPDATE public\.vehicle_imports SET status = 'confirmed'/i.test(sql)) {
      const r = state.vehicle_imports.find(x => x.id === params[0]);
      if (r) { r.status = 'confirmed'; r.confirmed_by = params[1]; r.confirmed_at = nextIso(); r.updated_at = r.confirmed_at; }
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }

    // 6. sales_orders, order_items, order_approval_steps
    if (/^SELECT vc\.catalog_status AS pair_status/i.test(sql)) {
      const vc = state.variant_colors.find(v => v.variant_id === params[0] && v.color_id === params[1]);
      const vv = state.vehicle_variants.find(v => v.id === params[0]);
      const vm = vv && state.vehicle_models.find(m => m.id === vv.model_id);
      const c = state.colors.find(x => x.id === params[1] && x.is_active);
      const allowed = new Set(params[2] || []);
      if (!vc || !vv || !vm || !c) return { rows: [], rowCount: 0 };
      const pairStatus = vc.catalog_status || (vc.is_active ? 'active' : 'discontinued');
      const variantStatus = vv.catalog_status || (vv.is_active ? 'active' : 'discontinued');
      const modelStatus = vm.catalog_status || (vm.is_active ? 'active' : 'discontinued');
      if (!allowed.has(pairStatus) || !allowed.has(variantStatus) || !allowed.has(modelStatus)) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [{ pair_status: pairStatus, variant_status: variantStatus, model_status: modelStatus }], rowCount: 1 };
    }
    if (/^SELECT (?:vc\.)?id,(?:vc\.)?approved_retail_price,(?:vc\.)?retail_price_approved_by,(?:vc\.)?retail_price_approved_at/i.test(sql)) {
      const pair = state.variant_colors.find(v => v.variant_id === params[0] && v.color_id === params[1]);
      const variant = state.vehicle_variants.find(v => v.id === params[0]);
      const model = variant && state.vehicle_models.find(m => m.id === variant.model_id);
      const color = state.colors.find(c => c.id === params[1] && c.is_active);
      if (!pair || !variant || !model || !color) return { rows: [], rowCount: 0 };
      const pairStatus = pair.catalog_status || (pair.is_active ? 'active' : 'discontinued');
      const variantStatus = variant.catalog_status || (variant.is_active ? 'active' : 'discontinued');
      const modelStatus = model.catalog_status || (model.is_active ? 'active' : 'discontinued');
      const allowed = new Set(['active', 'discontinued', 'procurement_only']);
      if (!allowed.has(pairStatus) || !allowed.has(variantStatus) || !allowed.has(modelStatus)) return { rows: [], rowCount: 0 };
      return {
        rows: [structuredClone({
          ...variant,
          ...pair,
          pair_catalog_status: pairStatus,
          variant_catalog_status: variantStatus,
          model_catalog_status: modelStatus,
        })],
        rowCount: 1,
      };
    }
    if (/^SELECT count\(DISTINCT v\.id\)::int AS available_count FROM public\.vehicles v/i.test(sql)) {
      const available_count = state.vehicles.filter(v => {
        if (v.variant_id !== params[0] || v.color_id !== params[1]) return false;
        if (v.source_status !== params[2] || v.availability_status !== 'available' || !v.vin || !String(v.vin).trim()) return false;
        if (vehicleHasClaims(v.id)) return false;
        const pair = state.variant_colors.find(vc => vc.variant_id === v.variant_id && vc.color_id === v.color_id);
        const vv = state.vehicle_variants.find(x => x.id === v.variant_id);
        const vm = vv && state.vehicle_models.find(m => m.id === vv.model_id);
        const c = state.colors.find(x => x.id === v.color_id && x.is_active);
        return Boolean(pair && vv && vm && c &&
          ['active', 'discontinued'].includes(pair.catalog_status || (pair.is_active ? 'active' : 'discontinued')) &&
          ['active', 'discontinued'].includes(vv.catalog_status || (vv.is_active ? 'active' : 'discontinued')) &&
          ['active', 'discontinued'].includes(vm.catalog_status || (vm.is_active ? 'active' : 'discontinued')));
      }).length;
      return { rows: [{ available_count }], rowCount: 1 };
    }
    if (/^SELECT COALESCE\(SUM\(GREATEST\(i\.quantity - i\.received_quantity, 0\)\), 0\)::int AS incoming_ordered/i.test(sql)) {
      let incoming_ordered = 0;
      for (const i of state.ford_order_request_items) {
        if (i.variant_id !== params[0] || i.color_id !== params[1] || i.closed_at != null) continue;
        const r = state.ford_order_requests.find(req => req.id === i.request_id && req.status === 'approved');
        if (!r) continue;
        const pair = state.variant_colors.find(vc => vc.variant_id === i.variant_id && vc.color_id === i.color_id);
        const vv = state.vehicle_variants.find(x => x.id === i.variant_id);
        const vm = vv && state.vehicle_models.find(m => m.id === vv.model_id);
        const c = state.colors.find(x => x.id === i.color_id && x.is_active);
        if (!pair || !vv || !vm || !c) continue;
        if (!['active', 'procurement_only'].includes(pair.catalog_status || 'active') ||
            !['active', 'procurement_only'].includes(vv.catalog_status || 'active') ||
            !['active', 'procurement_only'].includes(vm.catalog_status || 'active')) continue;
        incoming_ordered += Math.max(Number(i.quantity || 0) - Number(i.received_quantity || 0), 0);
      }
      return { rows: [{ incoming_ordered }], rowCount: 1 };
    }
    if (/^SELECT count\(DISTINCT o2\.id\)::int AS confirmed_waiting_deposits FROM public\.sales_orders o2/i.test(sql)) {
      const excludeId = sql.includes('o2.id <> $3') ? params[2] : null;
      const count = state.sales_orders.filter(o2 => {
        if (o2.variant_id !== params[0] || o2.color_id !== params[1]) return false;
        if (excludeId && o2.id === excludeId) return false;
        if (!isOrderOpen(o2)) return false;
        if (state.order_approval_steps.some(s => s.order_id === o2.id && s.status === 'rejected')) return false;
        if (state.vehicle_allocations.some(a => a.order_id === o2.id && a.released_at === null)) return false;
        if (state.vehicle_holds.some(h => h.order_id === o2.id && h.ended_at === null)) return false;
        return state.payment_requests.some(pr => {
          if (pr.order_id !== o2.id || !['deposit', 'full'].includes(pr.payment_type) || pr.status !== 'confirmed') return false;
          const confs = state.payment_confirmations.filter(c => c.payment_request_id === pr.id && c.decision === 'confirmed');
          return confs.length === 1 && centsFromMoney(confs[0].confirmed_amount) === centsFromMoney(pr.amount) && centsFromMoney(pr.amount) > 0n;
        });
      }).length;
      return { rows: [{ confirmed_waiting_deposits: count }], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE order_id = \$1 AND released_at IS NULL UNION ALL SELECT 1 FROM public\.vehicle_holds WHERE order_id = \$1 AND ended_at IS NULL/i.test(sql)) {
      const ok = state.vehicle_allocations.some(a => a.order_id === params[0] && a.released_at === null) ||
        state.vehicle_holds.some(h => h.order_id === params[0] && h.ended_at === null);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^INSERT INTO public\.sales_orders/i.test(sql)) {
      const ts = nextIso();
      const row = {
        id: randomUUID(), created_at: ts, updated_at: ts,
        order_code: params[0], customer_id: params[1], deal_id: params[2], sale_id: params[3],
        purchase_type: params[4], variant_id: params[5], color_id: params[6],
        sale_price: moneyFromCents(centsFromMoney(params[7])), status: 'new',
        approved_retail_price_snapshot: params[10],retail_price_approved_by_snapshot:params[11],retail_price_approved_at_snapshot:params[12],sale_price_adjusted_at:params[13]?ts:null,sale_price_adjusted_by:params[13]?params[3]:null,
        estimated_delivery_date: params[8], note: params[9],
        submitted_at: null, cancelled_at: null, cancel_reason: null,
        deleted_at: null, deleted_by: null, completed_at: null, locked_at: null, version: 1,
      };
      state.sales_orders.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.order_items/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], item_type: params[1], description: params[2], quantity: String(params[3]), unit_price: String(params[4]), amount: String(params[5]), note: params[6], version: 1 };
      state.order_items.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT id, item_type, description, quantity::text/i.test(sql) || /^SELECT id,item_type,description,quantity::text/i.test(sql)) {
      const rows = state.order_items.filter(i => i.order_id === params[0]).sort((a, b) => a.id.localeCompare(b.id));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT item_type, description, quantity::text, unit_price::numeric\(18,2\)::text AS unit_price, amount::numeric\(18,2\)::text AS amount FROM public\.order_items WHERE order_id = \$1/i.test(sql)) {
      const rows = state.order_items.filter(i => i.order_id === params[0]).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return { rows: rows.map(i => ({ item_type: i.item_type, description: i.description, quantity: String(i.quantity), unit_price: moneyFromCents(centsFromMoney(i.unit_price)), amount: moneyFromCents(centsFromMoney(i.amount)) })), rowCount: rows.length };
    }
    if (/^SELECT id, order_code, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, order_code: r.order_code, sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT sale_id FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ sale_id: r.sale_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT variant_id,color_id FROM public\.sales_orders WHERE id=\$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ variant_id: r.variant_id, color_id: r.color_id }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT id, variant_id, color_id, approved_retail_price_snapshot FROM public\.sales_orders WHERE id = \$1$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [{ id: r.id, variant_id: r.variant_id, color_id: r.color_id, approved_retail_price_snapshot: r.approved_retail_price_snapshot }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.sales_orders WHERE id\s*=\s*\$1/i.test(sql) || /^SELECT id(?:,variant_id,color_id)? FROM public\.sales_orders WHERE id=\$1(?: FOR UPDATE)?$/i.test(sql)) {
      const r = state.sales_orders.find(o => o.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (sql.includes('AS total_due') && sql.includes('AS pending_requested') && sql.includes('FROM public.sales_orders o')) {
      const order = state.sales_orders.find(o => o.id === params[0]);
      if (!order) return { rows: [], rowCount: 0 };
      const sum = paymentMetrics(order.id);
      const pendC = state.payment_requests
        .filter(p => p.order_id === order.id && p.status === 'pending' && (!params[1] || p.id !== params[1]))
        .reduce((s, p) => s + centsFromMoney(p.amount), 0n);
      return { rows: [{ total_due: moneyFromCents(sum.totalDueCents), confirmed_paid: moneyFromCents(sum.confirmedPaidCents), pending_requested: moneyFromCents(pendC) }], rowCount: 1 };
    }
    if (/^SELECT o\.\*(?:, _c\.legal_name.*)? FROM public\.sales_orders o/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const r = state.sales_orders.find(o => o.id === params[0] && (!saleMatch || o.sale_id === params[Number(saleMatch[1]) - 1]));
      if (!r) return { rows: [], rowCount: 0 };
      const c = state.customers.find(x => x.id === r.customer_id);
      const vv = state.vehicle_variants.find(x => x.id === r.variant_id);
      const col = state.colors.find(x => x.id === r.color_id);
      const u = state.users.find(x => x.id === r.sale_id);
      return {
        rows: [{
          ...structuredClone(r),
          customer_name: c?.legal_name ?? null,
          customer_type: c?.customer_type ?? null,
          variant_name: vv?.name ?? null,
          color_name: col?.name ?? null,
          sale_name: u?.full_name ?? null,
        }],
        rowCount: 1,
      };
    }
    if (/^SELECT o\.id,o\.order_code,o\.customer_id,o\.deal_id,o\.sale_id/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      const c = o && state.customers.find(x => x.id === o.customer_id);
      if (!o || !c) return { rows: [], rowCount: 0 };
      return {
        rows: [{
          id: o.id, order_code: o.order_code, customer_id: o.customer_id, deal_id: o.deal_id, sale_id: o.sale_id,
          purchase_type: o.purchase_type, variant_id: o.variant_id, color_id: o.color_id, sale_price: o.sale_price,
          estimated_delivery_date: o.estimated_delivery_date, note: o.note,
          customer_type: c.customer_type, legal_name: c.legal_name, phone: c.phone, email: c.email,
          address: c.address, identity_number: c.identity_number, tax_code: c.tax_code,
          representative_name: c.representative_name, representative_title: c.representative_title,
        }],
        rowCount: 1,
      };
    }
    if (/^UPDATE public\.sales_orders o SET/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const o = state.sales_orders.find(x => x.id === params[0] && String(x.version) === String(params[1]) && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
      if (!o) return { rows: [], rowCount: 0 };
      const setPart = /SET (.+) WHERE/i.exec(sql)[1];
      for (const assign of setPart.split(',')) {
        const m = /^(\w+)\s*=\s*\$(\d+)$/.exec(assign.trim());
        if (m) o[m[1]] = params[Number(m[2]) - 1];
      }
      o.version += 1; o.updated_at = nextIso();
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.order_approval_steps WHERE order_id\s*=\s*\$1 AND status\s*=\s*'approved' LIMIT 1$/i.test(sql)) {
      const ok = state.order_approval_steps.some(s => s.order_id === params[0] && s.status === 'approved');
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.order_approval_steps WHERE order_id=\$1 AND step_no=3 AND status='approved' LIMIT 1$/i.test(sql)) {
      const ok = state.order_approval_steps.some(s => s.order_id === params[0] && s.step_no === 3 && s.status === 'approved');
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.order_approval_steps WHERE order_id=\$1 ORDER BY step_no$/i.test(sql)) {
      const rows = state.order_approval_steps.filter(s => s.order_id === params[0]).sort((a, b) => a.step_no - b.step_no);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^INSERT INTO public\.order_approval_steps/i.test(sql)) {
      const created = [1, 2, 3].map(n => {
        const row = { id: randomUUID(), order_id: params[0], step_no: n, status: 'pending', decided_by: null, decided_at: null, reason: null, created_at: nextIso() };
        state.order_approval_steps.push(row);
        return structuredClone(row);
      });
      return { rows: created, rowCount: 3 };
    }
    if (/^UPDATE public\.sales_orders SET submitted_at=clock_timestamp\(\) WHERE id=\$1/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && x.submitted_at === null);
      if (!o) return { rows: [], rowCount: 0 };
      o.submitted_at = nextIso(); o.version += 1; o.updated_at = o.submitted_at;
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^UPDATE public\.order_approval_steps SET status=\$3,decided_by=\$4,decided_at=clock_timestamp\(\),reason=\$5 WHERE order_id=\$1 AND step_no=\$2 AND status='pending'/i.test(sql)) {
      const s = state.order_approval_steps.find(x => x.order_id === params[0] && x.step_no === params[1] && x.status === 'pending');
      if (!s) return { rows: [], rowCount: 0 };
      s.status = params[2]; s.decided_by = params[3]; s.decided_at = nextIso(); s.reason = params[4];
      return { rows: [structuredClone(s)], rowCount: 1 };
    }
    if (/^UPDATE public\.order_approval_steps SET status='approved',decided_by=\$2,decided_at=clock_timestamp\(\) WHERE order_id=\$1 AND step_no=2 AND status='pending'/i.test(sql)) {
      const s = state.order_approval_steps.find(x => x.order_id === params[0] && x.step_no === 2 && x.status === 'pending');
      if (!s) return { rows: [], rowCount: 0 };
      s.status = 'approved'; s.decided_by = params[1]; s.decided_at = nextIso();
      return { rows: [structuredClone(s)], rowCount: 1 };
    }
    if (/^UPDATE public\.sales_orders SET updated_at=clock_timestamp\(\) WHERE id=\$1/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      if (!o) return { rows: [], rowCount: 0 };
      o.version += 1; o.updated_at = nextIso();
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^UPDATE public\.sales_orders SET status='cancelled',cancelled_at=clock_timestamp\(\),cancel_reason='Het thoi han giu xe'/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && isOrderOpen(x));
      if (!o) return { rows: [], rowCount: 0 };
      o.status = 'cancelled'; o.cancelled_at = nextIso(); o.cancel_reason = 'Het thoi han giu xe'; o.version += 1; o.updated_at = o.cancelled_at;
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^UPDATE public\.sales_orders SET status='cancelled',cancelled_at=clock_timestamp\(\),cancel_reason=\$2 WHERE id=\$1/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && isOrderOpen(x));
      if (!o) return { rows: [], rowCount: 0 };
      o.status = 'cancelled'; o.cancelled_at = nextIso(); o.cancel_reason = params[1]; o.version += 1; o.updated_at = o.cancelled_at;
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^UPDATE public\.sales_orders SET status='cancelled',cancelled_at=clock_timestamp\(\),cancel_reason=\$3,deleted_at=clock_timestamp\(\),deleted_by=\$2/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && isOrderOpen(x));
      if (!o) return { rows: [], rowCount: 0 };
      const ts = nextIso();
      o.status = 'cancelled'; o.cancelled_at = ts; o.cancel_reason = params[2]; o.deleted_at = ts; o.deleted_by = params[1]; o.version += 1; o.updated_at = ts;
      return { rows: [structuredClone(o)], rowCount: 1 };
    }
    if (/^UPDATE public\.sales_orders SET status='delivered',completed_at=clock_timestamp\(\),locked_at=clock_timestamp\(\) WHERE id=\$1/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && isOrderOpen(x));
      if (!o) return { rows: [], rowCount: 0 };
      const ts = nextIso();
      o.status = 'delivered'; o.completed_at = ts; o.locked_at = ts; o.version += 1; o.updated_at = ts;
      return { rows: [{ id: o.id }], rowCount: 1 };
    }
    if (/FROM public\.sales_orders o JOIN public\.order_approval_steps s ON s\.order_id=o\.id AND s\.step_no=\$1 AND s\.status='pending'/i.test(sql)) {
      const stepNo = params[0];
      const matches = state.sales_orders.filter(o => {
        if (!o.submitted_at || !isOrderOpen(o)) return false;
        const step = state.order_approval_steps.find(s => s.order_id === o.id && s.step_no === stepNo && s.status === 'pending');
        if (!step) return false;
        const prevApproved = state.order_approval_steps.filter(s => s.order_id === o.id && s.step_no < stepNo && s.status === 'approved').length;
        return prevApproved === stepNo - 1;
      });
      if (/COUNT\(\*\)::int AS total/i.test(sql)) return { rows: [{ total: matches.length }], rowCount: 1 };
      const limit = params[1] ?? 20, offset = params[2] ?? 0;
      const rows = matches.slice(offset, offset + limit).map(o => ({
        id: o.id, order_code: o.order_code, customer_id: o.customer_id, sale_id: o.sale_id, purchase_type: o.purchase_type,
        variant_id: o.variant_id, color_id: o.color_id, status: o.status, submitted_at: o.submitted_at, version: String(o.version),
        step_no: stepNo, customer_name: state.customers.find(c => c.id === o.customer_id)?.legal_name ?? null,
        variant_name: state.vehicle_variants.find(v => v.id === o.variant_id)?.name ?? null,
        color_name: state.colors.find(c => c.id === o.color_id)?.name ?? null,
        sale_name: state.users.find(u => u.id === o.sale_id)?.full_name ?? null,
      }));
      return { rows, rowCount: rows.length };
    }

    // 7. documents & document_versions
    if (/^SELECT d\.id, d\.document_number, d\.document_type, d\.status, dv\.version_number, dv\.template_code, dv\.is_signed(?:, dv\.data_snapshot)? FROM public\.documents d LEFT JOIN LATERAL/i.test(sql)) {
      const docs = state.documents.filter(d => d.order_id === params[0] && d.document_type === 'contract').sort((a, b) => b.created_at.localeCompare(a.created_at));
      if (!docs[0]) return { rows: [], rowCount: 0 };
      const d = docs[0];
      const dv = state.document_versions.filter(v => v.document_id === d.id).sort((a, b) => b.version_number - a.version_number)[0] || null;
      return {
        rows: [{
          id: d.id, document_number: d.document_number, document_type: d.document_type, status: d.status,
          version_number: dv?.version_number ?? null, template_code: dv?.template_code ?? null, is_signed: dv?.is_signed ?? null,
          data_snapshot: dv?.data_snapshot ?? null,
        }],
        rowCount: 1,
      };
    }
    if (/^SELECT d\.\* FROM public\.documents d JOIN public\.sales_orders o ON o\.id=d\.order_id WHERE d\.order_id=\$1/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const o = state.sales_orders.find(x => x.id === params[0] && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
      if (!o) return { rows: [], rowCount: 0 };
      const rows = state.documents.filter(d => d.order_id === o.id);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT d\.\* FROM public\.documents d JOIN public\.sales_orders o ON o\.id=d\.order_id WHERE d\.id=\$1/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const d = state.documents.find(x => x.id === params[0]);
      const o = d && state.sales_orders.find(x => x.id === d.order_id && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
      return { rows: d && o ? [structuredClone(d)] : [], rowCount: d && o ? 1 : 0 };
    }
    if (/^INSERT INTO public\.documents/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], document_type: params[1], document_number: params[2], status: 'draft', created_by: params[3], version: 1 };
      state.documents.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT COALESCE\(MAX\(version_number\),0\)\+1 AS next FROM public\.document_versions WHERE document_id=\$1$/i.test(sql)) {
      const max = state.document_versions.filter(v => v.document_id === params[0]).reduce((m, v) => Math.max(m, v.version_number), 0);
      return { rows: [{ next: max + 1 }], rowCount: 1 };
    }
    if (/^INSERT INTO public\.document_versions \(document_id,version_number,template_code,data_snapshot,file_id,is_signed,created_by\)/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, document_id: params[0], version_number: params[1], template_code: params[2], data_snapshot: structuredClone(params[3]), file_id: params[4], is_signed: false, signed_at: null, created_by: params[5], version: 1 };
      state.document_versions.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.document_versions \(document_id,version_number,template_code,data_snapshot,file_id,is_signed,signed_at,created_by\)/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, document_id: params[0], version_number: params[1], template_code: params[2], data_snapshot: structuredClone(params[3]), file_id: params[4], is_signed: true, signed_at: params[5], created_by: params[6], version: 1 };
      state.document_versions.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT dv\.\* FROM public\.document_versions dv JOIN public\.documents d ON d\.id=dv\.document_id/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      if (/WHERE dv\.id=\$1/.test(sql)) {
        const dv = state.document_versions.find(v => v.id === params[0]);
        const d = dv && state.documents.find(x => x.id === dv.document_id);
        const o = d && state.sales_orders.find(x => x.id === d.order_id && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
        return { rows: dv && o ? [structuredClone(dv)] : [], rowCount: dv && o ? 1 : 0 };
      }
      const d = state.documents.find(x => x.id === params[0]);
      const o = d && state.sales_orders.find(x => x.id === d.order_id && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
      if (!o) return { rows: [], rowCount: 0 };
      const rows = state.document_versions.filter(v => v.document_id === d.id);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT \* FROM public\.document_versions WHERE id=\$1 AND document_id=\$2/i.test(sql)) {
      const dv = state.document_versions.find(v => v.id === params[0] && v.document_id === params[1]);
      return { rows: dv ? [structuredClone(dv)] : [], rowCount: dv ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.documents d JOIN public\.document_versions v ON v\.document_id=d\.id JOIN public\.stored_files f ON f\.id=v\.file_id WHERE d\.order_id=\$1 AND d\.document_type='contract' AND v\.is_signed=true/i.test(sql)) {
      const ok = state.documents.some(d => d.order_id === params[0] && d.document_type === 'contract' && state.document_versions.some(v => v.document_id === d.id && v.is_signed && state.stored_files.some(f => f.id === v.file_id)));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT v\.data_snapshot FROM public\.documents d JOIN public\.document_versions v ON v\.document_id=d\.id JOIN public\.stored_files f ON f\.id=v\.file_id WHERE d\.order_id=\$1/i.test(sql)) {
      const signed = [];
      for (const d of state.documents) {
        if (d.order_id === params[0] && d.document_type === 'contract') {
          for (const v of state.document_versions) {
            if (v.document_id === d.id && v.is_signed && state.stored_files.some(f => f.id === v.file_id)) signed.push(v);
          }
        }
      }
      signed.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      return { rows: signed[0] ? [{ data_snapshot: structuredClone(signed[0].data_snapshot) }] : [], rowCount: signed[0] ? 1 : 0 };
    }
    if (/^SELECT vv\.id, vv\.model_id, vv\.model_code, vv\.name, vv\.description/i.test(sql)) {
      const vv = state.vehicle_variants.find(x => x.id === params[0]);
      const vm = vv && state.vehicle_models.find(x => x.id === vv.model_id);
      return { rows: vv ? [{ id: vv.id, model_id: vv.model_id, model_code: vv.model_code, name: vv.name, description: vv.description, model_family_code: vm?.code ?? null, model_name: vm?.name ?? null }] : [], rowCount: vv ? 1 : 0 };
    }
    if (/^SELECT id, code, name FROM public\.colors WHERE id = \$1$/i.test(sql)) {
      const c = state.colors.find(x => x.id === params[0]);
      return { rows: c ? [structuredClone(c)] : [], rowCount: c ? 1 : 0 };
    }
    if (/^SELECT v\.id, v\.vin, v\.engine_number, v\.model_year, v\.internal_code, v\.location FROM public\.vehicles v/i.test(sql)) {
      const alloc = state.vehicle_allocations.find(a => a.order_id === params[0] && a.released_at === null);
      const hold = state.vehicle_holds.find(h => h.order_id === params[0] && h.ended_at === null);
      const vid = alloc?.vehicle_id || hold?.vehicle_id || null;
      const v = vid ? state.vehicles.find(x => x.id === vid) : null;
      return { rows: v ? [{ id: v.id, vin: v.vin, engine_number: v.engine_number, model_year: v.model_year, internal_code: v.internal_code, location: v.location }] : [], rowCount: v ? 1 : 0 };
    }

    // 8. vehicle_allocations & vehicle_proposals & exceptions
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE order_id\s*=\s*\$1 AND released_at IS NULL LIMIT 1$/i.test(sql)) {
      const ok = state.vehicle_allocations.some(a => a.order_id === params[0] && a.released_at === null);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_allocations WHERE \(vehicle_id=\$1 OR order_id=\$2\) AND released_at IS NULL/i.test(sql)) {
      const ok = state.vehicle_allocations.some(a => (a.vehicle_id === params[0] || a.order_id === params[1]) && a.released_at === null) ||
        state.vehicle_proposals.some(p => p.vehicle_id === params[0] && ['pending', 'exception_pending'].includes(p.status));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^INSERT INTO public\.vehicle_allocations\(order_id,vehicle_id,status,allocated_by,allocated_at\)/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, request_id: null, order_id: params[0], vehicle_id: params[1], status: 'held', allocated_by: params[2], allocated_at: ts, released_at: null, release_reason: null };
      state.vehicle_allocations.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_allocations SET released_at=clock_timestamp\(\),release_reason=\$2 WHERE order_id=\$1 AND released_at IS NULL/i.test(sql)) {
      const released = [];
      for (const a of state.vehicle_allocations) {
        if (a.order_id === params[0] && a.released_at === null) {
          a.released_at = nextIso(); a.release_reason = params[1];
          released.push({ vehicle_id: a.vehicle_id });
        }
      }
      return { rows: released, rowCount: released.length };
    }
    if (/^SELECT (?:va|a)\.\* FROM public\.vehicle_allocations (?:va|a) JOIN public\.sales_orders o ON o\.id=(?:va|a)\.order_id WHERE (?:va\.order_id|o\.id)=\$1/i.test(sql)) {
      const saleMatch = /o\.sale_id = \$(\d+)::uuid/.exec(sql);
      const o = state.sales_orders.find(x => x.id === params[0] && (!saleMatch || x.sale_id === params[Number(saleMatch[1]) - 1]));
      if (!o) return { rows: [], rowCount: 0 };
      const rows = state.vehicle_allocations.filter(a => a.order_id === o.id);
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT \* FROM public\.vehicle_proposals WHERE id=\$1/i.test(sql)) {
      const p = state.vehicle_proposals.find(x => x.id === params[0]);
      return { rows: p ? [structuredClone(p)] : [], rowCount: p ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_holds WHERE vehicle_id=\$1 AND ended_at IS NULL UNION ALL SELECT 1 FROM public\.vehicle_proposals WHERE vehicle_id=\$1/i.test(sql)) {
      const excludeId = sql.includes('id<>$2') ? params[1] : null;
      const ok = vehicleHasClaims(params[0], excludeId);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT \* FROM \(SELECT o\.id, (?:o\.order_code, )?o\.variant_id/i.test(sql)) {
      const list = findFifoCandidate(params[0], params[1], params[2]);
      const found = list.find(x => x.id === params[3]);
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }
    if (/^SELECT o\.id, (?:o\.order_code, )?o\.variant_id, o\.color_id,/i.test(sql)) {
      const list = findFifoCandidate(params[0], params[1], params[2]);
      if (/LIMIT 1$/i.test(sql)) return { rows: list.slice(0, 1), rowCount: list.length ? 1 : 0 };
      const limit = params[3] ?? 20, offset = params[4] ?? 0;
      const sliced = list.slice(offset, offset + limit);
      return { rows: sliced, rowCount: sliced.length };
    }
    if (/^SELECT v\.id FROM public\.vehicles v WHERE v\.variant_id=\$1 AND v\.color_id=\$2 AND v\.source_status='Sẵn'/i.test(sql)) {
      const rows = state.vehicles.filter(v => v.variant_id === params[0] && v.color_id === params[1] && v.source_status === 'Sẵn' && v.availability_status === 'available' && v.vin && !vehicleHasClaims(v.id)).map(v => ({ id: v.id }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT vp\.id, vp\.vehicle_id, vp\.order_id, vp\.status/i.test(sql)) {
      const vp = state.vehicle_proposals.find(p => ['pending', 'exception_pending'].includes(p.status) && (p.order_id === params[0] || state.vehicle_proposal_exceptions.some(e => e.proposal_id === p.id && e.target_order_id === params[0] && ['pending', 'approved'].includes(e.status))));
      if (!vp) return { rows: [], rowCount: 0 };
      const veh = state.vehicles.find(v => v.id === vp.vehicle_id);
      const s1 = state.order_approval_steps.find(s => s.order_id === params[0] && s.step_no === 1);
      return { rows: [{ ...structuredClone(vp), vehicle_internal_code: veh?.internal_code ?? null, vehicle_vin: veh?.vin ?? null, step1_status: s1?.status ?? 'not_submitted' }], rowCount: 1 };
    }
    if (/^SELECT o\.id, o\.variant_id, o\.color_id, o\.status, o\.cancelled_at/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      if (!o) return { rows: [], rowCount: 0 };
      const s1 = state.order_approval_steps.find(s => s.order_id === o.id && s.step_no === 1);
      const s2 = state.order_approval_steps.find(s => s.order_id === o.id && s.step_no === 2);
      return { rows: [{ id: o.id, variant_id: o.variant_id, color_id: o.color_id, status: o.status, cancelled_at: o.cancelled_at, deleted_at: o.deleted_at, completed_at: o.completed_at, locked_at: o.locked_at, step1_status: s1?.status ?? 'not_submitted', step2_status: s2?.status ?? 'not_submitted', has_rejected_step: false, has_allocation: state.vehicle_allocations.some(a => a.order_id === o.id && a.released_at === null), has_hold: state.vehicle_holds.some(h => h.order_id === o.id && h.ended_at === null), priority_at: null }], rowCount: 1 };
    }
    if (/^WITH eligible AS/i.test(sql)) {
      const list = findFifoCandidate(params[0], params[1]);
      const idx = list.findIndex(x => x.id === params[3]);
      return { rows: [{ total_in_queue: list.length, position: idx >= 0 ? idx + 1 : 0, self_eligible: idx >= 0 }], rowCount: 1 };
    }
    if (/^INSERT INTO public\.vehicle_proposals/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), vehicle_id: params[0], order_id: params[1], status: 'pending', proposed_at: ts, processed_by: null, processed_at: null, reason: null, created_at: ts, updated_at: ts };
      state.vehicle_proposals.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_proposals SET status=\$2,processed_by=\$3,processed_at=clock_timestamp\(\),reason=\$4 WHERE id=\$1/i.test(sql)) {
      const p = state.vehicle_proposals.find(x => x.id === params[0]);
      if (!p) return { rows: [], rowCount: 0 };
      p.status = params[1]; p.processed_by = params[2]; p.processed_at = nextIso(); p.reason = params[3]; p.updated_at = nextIso();
      return { rows: [structuredClone(p)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_proposals SET status='cancelled',processed_by=\$2/i.test(sql)) {
      for (const p of state.vehicle_proposals) {
        if (p.order_id === params[0] && ['pending', 'exception_pending'].includes(p.status)) {
          p.status = 'cancelled'; p.processed_by = params[1]; p.processed_at = nextIso(); p.reason = params[2]; p.updated_at = p.processed_at;
        }
      }
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT \* FROM public\.vehicle_proposal_exceptions WHERE id=\$1/i.test(sql)) {
      const e = state.vehicle_proposal_exceptions.find(x => x.id === params[0]);
      return { rows: e ? [structuredClone(e)] : [], rowCount: e ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.vehicle_proposal_exceptions WHERE proposal_id=\$1 ORDER BY created_at DESC/i.test(sql)) {
      const list = state.vehicle_proposal_exceptions.filter(e => e.proposal_id === params[0]).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
      return { rows: list[0] ? [structuredClone(list[0])] : [], rowCount: list[0] ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.vehicle_proposal_exceptions e JOIN public\.vehicle_proposals p ON p\.id=e\.proposal_id/i.test(sql)) {
      const ok = state.vehicle_proposal_exceptions.some(e => {
        const p = state.vehicle_proposals.find(x => x.id === e.proposal_id);
        return p && ['pending', 'exception_pending'].includes(p.status) && ['pending', 'approved'].includes(e.status) && (p.order_id === params[0] || e.target_order_id === params[0]);
      });
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^INSERT INTO public\.vehicle_proposal_exceptions/i.test(sql)) {
      const row = { id: randomUUID(), proposal_id: params[0], target_order_id: params[1], requested_by: params[2], reason: params[3], status: 'pending', decided_by: null, decided_at: null, decision_reason: null, created_at: nextIso() };
      state.vehicle_proposal_exceptions.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.vehicle_proposal_exceptions SET status=\$2,decided_by=\$3/i.test(sql)) {
      const e = state.vehicle_proposal_exceptions.find(x => x.id === params[0] && x.status === 'pending');
      if (!e) return { rows: [], rowCount: 0 };
      e.status = params[1]; e.decided_by = params[2]; e.decided_at = nextIso(); e.decision_reason = params[3];
      return { rows: [structuredClone(e)], rowCount: 1 };
    }
    if (/FROM public\.vehicle_proposals vp WHERE/i.test(sql) || /FROM public\.vehicle_proposals vp JOIN public\.vehicles v/i.test(sql)) {
      const statusFilter = params[0];
      const filtered = state.vehicle_proposals.filter(vp => !statusFilter || vp.status === statusFilter).sort((a, b) => b.proposed_at.localeCompare(a.proposed_at));
      if (/COUNT\(\*\)::int AS total/i.test(sql)) return { rows: [{ total: filtered.length }], rowCount: 1 };
      const limit = params[1] ?? 20, offset = params[2] ?? 0;
      const rows = filtered.slice(offset, offset + limit).map(vp => {
        const v = state.vehicles.find(x => x.id === vp.vehicle_id);
        const o = state.sales_orders.find(x => x.id === vp.order_id);
        const ex = state.vehicle_proposal_exceptions.filter(e => e.proposal_id === vp.id).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
        const to = ex && state.sales_orders.find(x => x.id === ex.target_order_id);
        return {
          ...structuredClone(vp),
          vehicle_internal_code: v?.internal_code ?? null, vehicle_vin: v?.vin ?? null, vehicle_variant_id: v?.variant_id ?? null, vehicle_color_id: v?.color_id ?? null,
          order_code: o?.order_code ?? null,
          exception_id: ex?.id ?? null, exception_target_order_id: ex?.target_order_id ?? null, exception_target_order_code: to?.order_code ?? null,
          exception_status: ex?.status ?? null, exception_reason: ex?.reason ?? null,
        };
      });
      return { rows, rowCount: rows.length };
    }

    // 9. payment_requests & payment_confirmations
    if (/^INSERT INTO public\.payment_requests/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], payment_type: params[1], amount: String(params[2]), payment_date: params[3], method: params[4], evidence_file_id: params[5], requested_by: params[6], status: 'pending', note: params[7], version: 1 };
      state.payment_requests.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/^SELECT id, payment_type, amount::numeric\(18,2\)::text AS amount, payment_date, method, status, note FROM public\.payment_requests WHERE order_id = \$1/i.test(sql)) {
      const rows = state.payment_requests.filter(p => p.order_id === params[0] && ['confirmed', 'pending'].includes(p.status))
        .sort((a, b) => {
          const sa = a.status === 'confirmed' ? 0 : 1;
          const sb = b.status === 'confirmed' ? 0 : 1;
          if (sa !== sb) return sa - sb;
          const pa = a.payment_type === 'deposit' ? 0 : 1;
          const pb = b.payment_type === 'deposit' ? 0 : 1;
          if (pa !== pb) return pa - pb;
          return a.created_at.localeCompare(b.created_at);
        });
      return {
        rows: rows[0] ? [{
          id: rows[0].id, payment_type: rows[0].payment_type, amount: moneyFromCents(centsFromMoney(rows[0].amount)),
          payment_date: rows[0].payment_date, method: rows[0].method, status: rows[0].status, note: rows[0].note,
        }] : [],
        rowCount: rows[0] ? 1 : 0,
      };
    }
    if (/^SELECT 1 FROM public\.payment_requests WHERE order_id = \$1 AND status IN \('pending', 'confirmed'\) LIMIT 1$/i.test(sql)) {
      const ok = state.payment_requests.some(p => p.order_id === params[0] && ['pending', 'confirmed'].includes(p.status));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.payment_requests p JOIN public\.payment_confirmations c/i.test(sql)) {
      const ok = state.payment_requests.some(p => {
        if (p.order_id !== params[0] || !['deposit', 'full'].includes(p.payment_type) || p.status !== 'confirmed') return false;
        const confs = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
        return confs.length === 1 && centsFromMoney(confs[0].confirmed_amount) === centsFromMoney(p.amount) && centsFromMoney(p.amount) > 0n;
      });
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.payment_requests p WHERE p\.order_id=\$1 AND p\.id<>\$2 AND p\.payment_type='deposit'/i.test(sql)) {
      const ok = state.payment_requests.some(p => p.order_id === params[0] && p.id !== params[1] && p.payment_type === 'deposit' && (p.status === 'confirmed' || state.payment_confirmations.some(c => c.payment_request_id === p.id && c.decision === 'confirmed')));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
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

    // 10. bank_loans, invoice_requests, invoices
    if (/^SELECT 1 FROM public\.bank_loans WHERE order_id=\$1 AND status IN \('reviewing','approved'\) LIMIT 1$/i.test(sql)) {
      const ok = state.bank_loans.some(l => l.order_id === params[0] && ['reviewing', 'approved'].includes(l.status));
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.bank_loans l JOIN public\.sales_orders o ON o\.id=l\.order_id WHERE o\.id=\$1 AND o\.purchase_type='bank_loan' AND l\.status='approved'/i.test(sql)) {
      const l = state.bank_loans.find(x => x.order_id === params[0] && x.status === 'approved' && x.approval_notice_file_id && centsFromMoney(x.expected_financed_amount) > 0n);
      const o = l && state.sales_orders.find(x => x.id === l.order_id && isOrderOpen(x));
      return { rows: o ? [{}] : [], rowCount: o ? 1 : 0 };
    }
    if (/^SELECT bank_name, status, expected_financed_amount::numeric\(18,2\)::text AS expected_financed_amount FROM public\.bank_loans WHERE order_id = \$1 LIMIT 1$/i.test(sql)) {
      const l = state.bank_loans.find(x => x.order_id === params[0]);
      return { rows: l ? [{ bank_name: l.bank_name, status: l.status, expected_financed_amount: l.expected_financed_amount == null ? null : moneyFromCents(centsFromMoney(l.expected_financed_amount)) }] : [], rowCount: l ? 1 : 0 };
    }
    if (/^SELECT .* FROM public\.bank_loans l WHERE l\.order_id=\$1/i.test(sql)) {
      const l = state.bank_loans.find(x => x.order_id === params[0]);
      return { rows: l ? [structuredClone(l)] : [], rowCount: l ? 1 : 0 };
    }
    if (/^INSERT INTO public\.bank_loans/i.test(sql)) {
      if (state.bank_loans.some(x => x.order_id === params[0])) return { rows: [], rowCount: 0 };
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], bank_name: params[1], status: params[2], approval_notice_file_id: params[3], approval_notice_date: params[4], expected_financed_amount: params[5], note: params[6], version: 1 };
      state.bank_loans.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/^UPDATE public\.bank_loans SET/i.test(sql)) {
      const l = state.bank_loans.find(x => x.order_id === params[0]);
      if (!l) return { rows: [], rowCount: 0 };
      const setPart = /SET (.+) WHERE/i.exec(sql)[1];
      for (const assign of setPart.split(',')) {
        const m = /^(\w+)\s*=\s*\$(\d+)$/.exec(assign.trim());
        if (m) l[m[1]] = params[Number(m[2]) - 1];
      }
      l.version += 1; l.updated_at = nextIso();
      return { rows: [], rowCount: 1 };
    }
    if (/^INSERT INTO public\.invoice_requests/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], requested_by: params[1], status: params[2], requested_at: ts, processed_by: null, note: params[3], version: 1 };
      state.invoice_requests.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/^SELECT note FROM public\.invoice_requests WHERE id = \$1$/i.test(sql)) {
      const r = state.invoice_requests.find(x => x.id === params[0]);
      return { rows: r ? [{ note: r.note }] : [], rowCount: r ? 1 : 0 };
    }
    if (/FROM public\.invoice_requests r WHERE r\.id=\$1/i.test(sql)) {
      const r = state.invoice_requests.find(x => x.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.invoices WHERE request_id=\$1 LIMIT 1$/i.test(sql)) {
      const ok = state.invoices.some(i => i.request_id === params[0]);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^WITH payment AS \( SELECT p\.id,p\.status,p\.payment_type,p\.amount.*FROM public\.sales_orders o CROSS JOIN totals t/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0]);
      if (!o) return { rows: [], rowCount: 0 };
      const approved = state.order_approval_steps.filter(s => s.order_id === o.id).length === 3 &&
        state.order_approval_steps.filter(s => s.order_id === o.id).every(s => s.status === 'approved');
      const noInvoice = !state.invoices.some(i => i.order_id === o.id && i.status === 'issued');
      const pm = paymentMetrics(o.id);
      const hasOpenRef = state.refund_requests.some(r => r.order_id === o.id && r.status !== 'rejected');
      let typePaid = false;
      if (o.purchase_type === 'cash') typePaid = pm.bankPaidCents === 0n;
      else if (o.purchase_type === 'bank_loan') {
        const l = state.bank_loans.find(x => x.order_id === o.id);
        const exp = l ? centsFromMoney(l.expected_financed_amount) : 0n;
        const equityNeeded = pm.totalDueCents > exp ? pm.totalDueCents - exp : 0n;
        typePaid = Boolean(l && exp > 0n && pm.bankPaidCents >= exp && pm.customerPaidCents >= equityNeeded);
      }
      const paid = !pm.ambiguous && !hasOpenRef && pm.confirmedPaidCents >= pm.totalDueCents && typePaid;
      return { rows: [{ approved, no_invoice: noInvoice, paid }], rowCount: 1 };
    }
    if (/^UPDATE public\.invoice_requests SET status=\$2,processed_by=\$3,note=\$4 WHERE id=\$1$/i.test(sql)) {
      const r = state.invoice_requests.find(x => x.id === params[0]);
      if (r) { r.status = params[1]; r.processed_by = params[2]; r.note = params[3]; r.version += 1; r.updated_at = nextIso(); }
      return { rows: [], rowCount: r ? 1 : 0 };
    }
    if (/^INSERT INTO public\.invoices\(/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], request_id: params[1], invoice_number: params[2], issued_date: params[3], status: params[4], file_id: params[5], confirmed_by: params[6] };
      state.invoices.push(row);
      return { rows: [{ id: row.id }], rowCount: 1 };
    }
    if (/FROM public\.invoices i WHERE i\.id=\$1$/i.test(sql)) {
      const i = state.invoices.find(x => x.id === params[0]);
      return { rows: i ? [structuredClone(i)] : [], rowCount: i ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.invoices WHERE order_id=\$1 AND status='issued'/i.test(sql)) {
      const ok = state.invoices.some(i => i.order_id === params[0] && i.status === 'issued' && i.confirmed_by && i.issued_date && i.invoice_number?.trim());
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }

    // 11. registration_cases & handovers
    if (/^SELECT EXISTS \( SELECT 1 FROM public\.sales_orders o JOIN public\.handovers h/i.test(sql)) {
      const o = state.sales_orders.find(x => x.id === params[0] && isOrderOpen(x));
      const h = o && state.handovers.find(x => x.order_id === o.id && x.sale_id === o.sale_id && x.inspection_confirmed_by === o.sale_id && x.inspection_confirmed_at && x.inspection_photo_file_id);
      const alloc = h && state.vehicle_allocations.some(a => a.order_id === o.id && a.released_at === null && a.vehicle_id === h.vehicle_id);
      const inv = o && state.invoices.some(i => i.order_id === o.id && i.status === 'issued' && i.confirmed_by && i.issued_date && i.invoice_number?.trim());
      return { rows: [{ ready: Boolean(o && h && alloc && inv) }], rowCount: 1 };
    }
    if (/^INSERT INTO public\.registration_cases/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], assigned_to: null, status: params[1], estimated_completion_date: null, license_plate: null, result_file_id: null, note: params[2], version: 1 };
      state.registration_cases.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT license_plate, status FROM public\.registration_cases WHERE order_id = \$1 LIMIT 1$/i.test(sql)) {
      const r = state.registration_cases.find(x => x.order_id === params[0]);
      return { rows: r ? [{ license_plate: r.license_plate, status: r.status }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT \* FROM public\.registration_cases WHERE id=\$1/i.test(sql)) {
      const r = state.registration_cases.find(x => x.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^UPDATE public\.registration_cases SET/i.test(sql)) {
      const r = state.registration_cases.find(x => x.id === params[0]);
      if (!r) return { rows: [], rowCount: 0 };
      const setPart = /SET (.+) WHERE/i.exec(sql)[1];
      for (const assign of setPart.split(',')) {
        const m = /^(\w+)\s*=\s*\$(\d+)$/.exec(assign.trim());
        if (m) r[m[1]] = params[Number(m[2]) - 1];
      }
      r.version += 1; r.updated_at = nextIso();
      return { rows: [structuredClone(r)], rowCount: 1 };
    }
    if (/^SELECT 1 FROM public\.registration_cases WHERE order_id = \$1 AND assigned_to = \$2 LIMIT 1$/i.test(sql)) {
      const ok = state.registration_cases.some(r => r.order_id === params[0] && r.assigned_to === params[1]);
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^SELECT id, status, handover_at, note FROM public\.handovers WHERE order_id = \$1 LIMIT 1$/i.test(sql)) {
      const h = state.handovers.find(x => x.order_id === params[0]);
      return { rows: h ? [{ id: h.id, status: h.status, handover_at: h.handover_at, note: h.note }] : [], rowCount: h ? 1 : 0 };
    }
    if (/^SELECT h\.\*(?:, v\.vin AS vehicle_vin.*)? FROM public\.handovers h JOIN public\.sales_orders o ON o\.id=h\.order_id/i.test(sql) && /WHERE h\.(id|order_id)=\$1/i.test(sql)) {
      const byOrder = /WHERE h\.order_id=\$1/i.test(sql);
      const saleMatch = /o\.sale_id=\$2::uuid/.test(sql);
      const h = state.handovers.find(x => (byOrder ? x.order_id === params[0] : x.id === params[0]) && (!saleMatch || state.sales_orders.find(o => o.id === x.order_id)?.sale_id === params[1]));
      if (!h) return { rows: [], rowCount: 0 };
      const v = h.vehicle_id ? state.vehicles.find(x => x.id === h.vehicle_id) : null;
      return { rows: [{ ...structuredClone(h), vehicle_vin: v?.vin ?? null, vehicle_internal_code: v?.internal_code ?? null }], rowCount: 1 };
    }
    if (/^INSERT INTO public\.handovers/i.test(sql)) {
      const ts = nextIso();
      const alloc = state.vehicle_allocations.find(a => a.order_id === params[0] && a.released_at === null);
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], vehicle_id: alloc?.vehicle_id ?? null, sale_id: params[1], status: 'not_prepared', handover_at: null, signed_document_id: null, inspection_confirmed_by: null, inspection_confirmed_at: null, inspection_photo_file_id: null, note: params[2], version: 1 };
      state.handovers.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^UPDATE public\.handovers h SET inspection_confirmed_by=\$3/i.test(sql)) {
      const h = state.handovers.find(x => x.id === params[0] && String(x.version) === String(params[1]));
      const alloc = h && state.vehicle_allocations.find(a => a.order_id === h.order_id && a.released_at === null);
      if (!h || !alloc) return { rows: [], rowCount: 0 };
      h.inspection_confirmed_by = params[2]; h.inspection_confirmed_at = nextIso(); h.inspection_photo_file_id = params[3]; h.vehicle_id = alloc.vehicle_id; h.version += 1; h.updated_at = h.inspection_confirmed_at;
      return { rows: [structuredClone(h)], rowCount: 1 };
    }
    if (/^SELECT i\.\* FROM public\.handover_checklist_items i/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^SELECT id FROM public\.vehicle_allocations WHERE order_id=\$1 AND released_at IS NULL FOR SHARE$/i.test(sql)) {
      const rows = state.vehicle_allocations.filter(a => a.order_id === params[0] && a.released_at === null).map(a => ({ id: a.id }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT id FROM public\.(payment_requests|order_items|order_approval_steps|vehicle_allocations|invoices|registration_cases|documents|document_versions)/i.test(sql)) {
      return { rows: [], rowCount: 0 };
    }
    if (/^WITH payment AS \( SELECT p\.id,p\.status,p\.payment_type,p\.amount.*AS signed_document$/i.test(sql)) {
      const orderId = params[0], signedDocId = params[1], vehicleId = params[2];
      const o = state.sales_orders.find(x => x.id === orderId);
      const approved = state.order_approval_steps.filter(s => s.order_id === orderId).length === 3 && state.order_approval_steps.filter(s => s.order_id === orderId).every(s => s.status === 'approved');
      const pm = paymentMetrics(orderId);
      const hasOpenRef = state.refund_requests.some(r => r.order_id === orderId && r.status !== 'rejected');
      let typePaid = false;
      if (o?.purchase_type === 'cash') typePaid = pm.bankPaidCents === 0n;
      else if (o?.purchase_type === 'bank_loan') {
        const l = state.bank_loans.find(x => x.order_id === orderId);
        const exp = l ? centsFromMoney(l.expected_financed_amount) : 0n;
        typePaid = Boolean(l && exp > 0n && pm.bankPaidCents >= exp);
      }
      const payment = !pm.ambiguous && !hasOpenRef && pm.confirmedPaidCents >= pm.totalDueCents && typePaid;
      const hasInv = state.invoices.some(i => i.order_id === orderId && i.status === 'issued' && i.confirmed_by && i.issued_date && i.invoice_number?.trim());
      const hasReg = state.registration_cases.some(r => r.order_id === orderId && r.status === 'completed' && r.license_plate?.trim() && state.stored_files.some(f => f.id === r.result_file_id));
      const hasVeh = state.vehicle_allocations.some(a => a.order_id === orderId && a.released_at === null && a.vehicle_id === vehicleId && (() => { const v = state.vehicles.find(x => x.id === a.vehicle_id); return v && v.variant_id === o?.variant_id && v.color_id === o?.color_id; })());
      const hasSigned = state.documents.some(d => (!signedDocId || d.id === signedDocId) && d.order_id === orderId && d.document_type === 'handover' && state.document_versions.some(dv => dv.document_id === d.id && dv.is_signed && state.stored_files.some(f => f.id === dv.file_id)));
      return { rows: [{ approved, payment, documents: hasInv && hasReg, vehicle: hasVeh, signed_document: hasSigned }], rowCount: 1 };
    }
    if (/^UPDATE public\.handovers SET status='delivered'/i.test(sql)) {
      const h = state.handovers.find(x => x.id === params[0] && String(x.version) === String(params[1]));
      if (!h) return { rows: [], rowCount: 0 };
      h.status = 'delivered'; h.handover_at = params[2]; h.signed_document_id = params[3]; h.note = params[4]; h.version += 1; h.updated_at = nextIso();
      return { rows: [structuredClone(h)], rowCount: 1 };
    }

    // 12. ford_order_requests & procurement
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
    if (/^SELECT i\.id, i\.quantity, i\.received_quantity FROM public\.ford_order_request_items i/i.test(sql)) {
      const rows = state.ford_order_request_items
        .filter(i => {
          if (i.variant_id !== params[0] || i.color_id !== params[1] || i.closed_at !== null) return false;
          if (Number(i.received_quantity || 0) >= Number(i.quantity || 0)) return false;
          const r = state.ford_order_requests.find(req => req.id === i.request_id);
          return Boolean(r && r.status === 'approved');
        })
        .map(i => ({ i, r: state.ford_order_requests.find(req => req.id === i.request_id) }))
        .sort((a, b) => a.r.request_date.localeCompare(b.r.request_date) || a.r.created_at.localeCompare(b.r.created_at) || a.i.created_at.localeCompare(b.i.created_at) || a.i.id.localeCompare(b.i.id))
        .map(({ i }) => ({ id: i.id, quantity: i.quantity, received_quantity: i.received_quantity || 0 }));
      return { rows, rowCount: rows.length };
    }
    if (/^UPDATE public\.ford_order_request_items SET received_quantity = received_quantity \+ \$2 WHERE id = \$1$/i.test(sql)) {
      const item = state.ford_order_request_items.find(i => i.id === params[0]);
      if (!item) return { rows: [], rowCount: 0 };
      item.received_quantity = Number(item.received_quantity || 0) + Number(params[1]);
      item.updated_at = nextIso();
      return { rows: [structuredClone(item)], rowCount: 1 };
    }
    if (/FROM public\.ford_order_request_items i JOIN public\.ford_order_requests r ON r\.id = i\.request_id LEFT JOIN public\.vehicle_variants vv/i.test(sql)) {
      const rows = state.ford_order_request_items
        .filter(i => state.ford_order_requests.some(r => r.id === i.request_id && r.status === 'approved'))
        .map(i => {
          const r = state.ford_order_requests.find(req => req.id === i.request_id);
          const vv = state.vehicle_variants.find(v => v.id === i.variant_id);
          const vm = vv && state.vehicle_models.find(m => m.id === vv.model_id);
          const c = state.colors.find(col => col.id === i.color_id);
          const vc = state.variant_colors.find(p => p.variant_id === i.variant_id && p.color_id === i.color_id);
          return {
            ...structuredClone(i),
            request_number: r.request_number,
            request_date: r.request_date,
            request_created_at: r.created_at,
            request_note: r.note,
            model_id: vm?.id ?? null,
            model_code: vm?.code ?? null,
            model_name: vm?.name ?? null,
            model_catalog_status: vm?.catalog_status ?? 'active',
            variant_code: vv?.model_code ?? null,
            variant_name: vv?.name ?? null,
            variant_catalog_status: vv?.catalog_status ?? 'active',
            color_code: c?.code ?? null,
            color_name: c?.name ?? null,
            color_is_active: c?.is_active ?? true,
            pair_catalog_status: vc?.catalog_status ?? 'active',
            approved_retail_price: vc?.approved_retail_price ?? null,
          };
        })
        .sort((a, b) => a.request_date.localeCompare(b.request_date) || a.request_created_at.localeCompare(b.request_created_at) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT o2\.variant_id, o2\.color_id, count\(DISTINCT o2\.id\)::int AS confirmed_waiting_deposits FROM public\.sales_orders o2/i.test(sql)) {
      const byPair = new Map();
      for (const o2 of state.sales_orders) {
        if (!isOrderOpen(o2)) continue;
        if (state.order_approval_steps.some(s => s.order_id === o2.id && s.status === 'rejected')) continue;
        if (state.vehicle_allocations.some(a => a.order_id === o2.id && a.released_at === null)) continue;
        if (state.vehicle_holds.some(h => h.order_id === o2.id && h.ended_at === null)) continue;
        const hasDep = state.payment_requests.some(pr => {
          if (pr.order_id !== o2.id || !['deposit', 'full'].includes(pr.payment_type) || pr.status !== 'confirmed') return false;
          const confs = state.payment_confirmations.filter(c => c.payment_request_id === pr.id && c.decision === 'confirmed');
          return confs.length === 1 && centsFromMoney(confs[0].confirmed_amount) === centsFromMoney(pr.amount) && centsFromMoney(pr.amount) > 0n;
        });
        if (!hasDep) continue;
        const key = `${o2.variant_id}:${o2.color_id}`;
        byPair.set(key, (byPair.get(key) || 0) + 1);
      }
      const rows = [...byPair.entries()].map(([k, confirmed_waiting_deposits]) => {
        const [variant_id, color_id] = k.split(':');
        return { variant_id, color_id, confirmed_waiting_deposits };
      });
      return { rows, rowCount: rows.length };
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
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, request_type: 'ford_procurement', order_id: null, deal_id: null, requested_by: params[0], status: 'pending', reason: 'Trinh duyet tong hop dat xe', decision_by: null, decision_reason: null, decided_at: null, version: 1 };
      state.approval_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.ford_procurement_approval_steps/i.test(sql)) return {rows:[],rowCount:1};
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
    if (/^UPDATE public\.approval_requests SET status=\$2,decision_by=\$3,decided_at=clock_timestamp\(\),decision_reason=\$4 WHERE id=\$1 AND request_type='ford_procurement'/i.test(sql)) {
      const r = state.approval_requests.find(x => x.id === params[0] && x.request_type === 'ford_procurement' && x.status === 'pending');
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

    // 13. order_deletions & refunds
    if (/^SELECT a\.\*,a\.version::text AS version FROM public\.approval_requests a WHERE a\.id=\$1 AND a\.request_type='order_deletion'/i.test(sql)) {
      const r = state.approval_requests.find(x => x.id === params[0] && x.request_type === 'order_deletion');
      return { rows: r ? [{ ...structuredClone(r), version: String(r.version) }] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT 1 FROM public\.approval_requests WHERE order_id=\$1 AND request_type='order_deletion' AND status='pending' LIMIT 1$/i.test(sql)) {
      const ok = state.approval_requests.some(x => x.order_id === params[0] && x.request_type === 'order_deletion' && x.status === 'pending');
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/^INSERT INTO public\.approval_requests\(order_id,request_type,requested_by,status,reason\) VALUES\(\$1,'order_deletion'/i.test(sql)) {
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, order_id: params[0], deal_id: null, request_type: 'order_deletion', requested_by: params[1], status: 'pending', reason: params[2], decision_by: null, decision_reason: null, decided_at: null, version: 1 };
      state.approval_requests.push(row);
      return { rows: [{ ...structuredClone(row), version: '1' }], rowCount: 1 };
    }
    if (/^UPDATE public\.approval_requests SET status=\$2,decision_by=\$3,decision_reason=\$4,decided_at=clock_timestamp\(\) WHERE id=\$1 AND request_type='order_deletion'/i.test(sql)) {
      const r = state.approval_requests.find(x => x.id === params[0] && x.request_type === 'order_deletion' && x.status === 'pending');
      if (!r) return { rows: [], rowCount: 0 };
      r.status = params[1]; r.decision_by = params[2]; r.decision_reason = params[3]; r.decided_at = nextIso(); r.version += 1;
      return { rows: [{ ...structuredClone(r), version: String(r.version) }], rowCount: 1 };
    }
    if (/FROM public\.approval_requests a JOIN public\.sales_orders o ON o\.id=a\.order_id.*WHERE a\.request_type='order_deletion'/i.test(sql)) {
      const saleId = params[0], status = params[1];
      const matches = state.approval_requests.filter(a => {
        if (a.request_type !== 'order_deletion') return false;
        const o = state.sales_orders.find(x => x.id === a.order_id);
        return (!saleId || o?.sale_id === saleId) && (!status || a.status === status);
      });
      if (/COUNT\(\*\)::int AS total/i.test(sql)) return { rows: [{ total: matches.length }], rowCount: 1 };
      const rows = matches.slice(params[3] ?? 0, (params[3] ?? 0) + (params[2] ?? 20)).map(a => ({ ...structuredClone(a), version: String(a.version), order_code: state.sales_orders.find(o => o.id === a.order_id)?.order_code ?? null, sale_name: null }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT r\.\*,r\.amount::text AS amount FROM public\.refund_requests r WHERE r\.id=\$1/i.test(sql)) {
      const r = state.refund_requests.find(x => x.id === params[0]);
      return { rows: r ? [structuredClone(r)] : [], rowCount: r ? 1 : 0 };
    }
    if (/^SELECT (?:count\(\*\)::integer AS total|r\.\*, r\.amount::text AS amount).*FROM public\.refund_requests r JOIN public\.sales_orders o ON o\.id=r\.order_id.*WHERE/i.test(sql)) {
      const saleId = params[0], status = params[1];
      const matches = state.refund_requests.filter(r => {
        const o = state.sales_orders.find(x => x.id === r.order_id);
        return (!saleId || o?.sale_id === saleId) && (!status || r.status === status);
      });
      if (/count\(\*\)::integer AS total/i.test(sql)) return { rows: [{ total: matches.length }], rowCount: 1 };
      const rows = matches.slice(params[3] ?? 0, (params[3] ?? 0) + (params[2] ?? 20)).map(r => ({ ...structuredClone(r), order_code: state.sales_orders.find(o => o.id === r.order_id)?.order_code ?? null, sale_name: null }));
      return { rows, rowCount: rows.length };
    }
    if (/^SELECT p\.id,p\.status,p\.payment_type,p\.amount::text AS amount FROM public\.payment_requests p WHERE p\.order_id=\$1/i.test(sql)) {
      const rows = state.payment_requests.filter(p => p.order_id === params[0]).sort((a, b) => a.id.localeCompare(b.id));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^SELECT EXISTS \( SELECT 1 FROM public\.refund_requests r WHERE r\.order_id=\$1 AND r\.status='completed'/i.test(sql)) {
      return { rows: [{ invalid: false }], rowCount: 1 };
    }
    if (/^SELECT p\.id, COUNT\(c\.id\) FILTER/i.test(sql)) {
      const rows = state.payment_requests.filter(p => p.order_id === params[0]).map(p => {
        const confs = state.payment_confirmations.filter(c => c.payment_request_id === p.id && c.decision === 'confirmed');
        const refundedCents = state.refund_items.filter(ri => ri.payment_request_id === p.id && state.refund_requests.some(rr => rr.id === ri.refund_request_id && rr.status === 'completed')).reduce((s, ri) => s + centsFromMoney(ri.amount), 0n);
        return { id: p.id, confirmations: confs.length, confirmed_amount: confs[0]?.confirmed_amount ?? null, has_adjustments: false, refunded: moneyFromCents(refundedCents) };
      });
      return { rows, rowCount: rows.length };
    }
    if (/^INSERT INTO public\.refund_requests/i.test(sql)) {
      if (state.refund_requests.some(r => r.order_id === params[0] && ['pending', 'approved'].includes(r.status))) {
        const err = new Error('duplicate'); err.code = '23505'; err.constraint = 'refund_requests_one_open_order'; throw err;
      }
      const ts = nextIso();
      const row = { id: randomUUID(), order_id: params[0], requested_by: params[1], reason: params[2], amount: String(params[3]), status: 'pending', decided_by: null, decided_at: null, decision_reason: null, completed_by: null, completed_at: null, evidence_file_id: null, created_at: ts, updated_at: ts };
      state.refund_requests.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^INSERT INTO public\.refund_items/i.test(sql)) {
      state.refund_items.push({ id: randomUUID(), refund_request_id: params[0], payment_request_id: params[1], amount: String(params[2]) });
      return { rows: [], rowCount: 1 };
    }
    if (/^SELECT payment_request_id,amount::text AS amount FROM public\.refund_items WHERE refund_request_id=\$1/i.test(sql)) {
      const rows = state.refund_items.filter(x => x.refund_request_id === params[0]).sort((a, b) => a.payment_request_id.localeCompare(b.payment_request_id));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^UPDATE public\.refund_requests SET status=\$2,decided_by=\$3/i.test(sql)) {
      const r = state.refund_requests.find(x => x.id === params[0] && x.status === 'pending');
      if (!r) return { rows: [], rowCount: 0 };
      r.status = params[1]; r.decided_by = params[2]; r.decided_at = nextIso(); r.decision_reason = params[3]; r.updated_at = r.decided_at;
      return { rows: [structuredClone(r)], rowCount: 1 };
    }
    if (/^UPDATE public\.refund_requests SET status='completed',completed_by=\$2/i.test(sql)) {
      const r = state.refund_requests.find(x => x.id === params[0] && x.status === 'approved');
      if (!r) return { rows: [], rowCount: 0 };
      r.status = 'completed'; r.completed_by = params[1]; r.completed_at = nextIso(); r.evidence_file_id = params[2]; r.updated_at = r.completed_at;
      return { rows: [structuredClone(r)], rowCount: 1 };
    }

    // 14. notifications & audit_logs
    if (/^SELECT DISTINCT u\.id FROM public\.users u JOIN public\.user_roles ur/i.test(sql)) {
      const codes = (params[0] || []).map(c => String(c).toLowerCase());
      const rIds = new Set(state.roles.filter(r => codes.includes(r.code.toLowerCase())).map(r => r.id));
      const uIds = [...new Set(state.user_roles.filter(ur => rIds.has(ur.role_id)).map(ur => ur.user_id))].filter(id => state.users.some(u => u.id === id && u.is_active));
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
      const dup = state.notifications.some(n => n.recipient_id === params[0] && n.event_type === params[1] && n.event_key === params[2]);
      if (dup) return { rows: [], rowCount: 0 };
      const ts = nextIso();
      const row = { id: randomUUID(), created_at: ts, updated_at: ts, recipient_id: params[0], event_type: params[1], event_key: params[2], title: params[3], body: params[4], target_type: params[5], target_id: params[6], read_at: null };
      state.notifications.push(row);
      return { rows: [structuredClone(row)], rowCount: 1 };
    }
    if (/^SELECT count\(\*\)::integer AS count FROM public\.notifications WHERE recipient_id=\$1 AND read_at IS NULL$/i.test(sql)) {
      const count = state.notifications.filter(n => n.recipient_id === params[0] && n.read_at === null).length;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (/^SELECT count\(\*\)::integer AS total FROM public\.notifications WHERE recipient_id=\$1/i.test(sql)) {
      const unread = /read_at IS NULL/.test(sql);
      const total = state.notifications.filter(n => n.recipient_id === params[0] && (!unread || n.read_at === null)).length;
      return { rows: [{ total }], rowCount: 1 };
    }
    if (/^UPDATE public\.notifications SET read_at=now\(\) WHERE id=\$1 AND recipient_id=\$2 AND read_at IS NULL/i.test(sql)) {
      const n = state.notifications.find(x => x.id === params[0] && x.recipient_id === params[1] && x.read_at === null);
      if (!n) return { rows: [], rowCount: 0 };
      n.read_at = nextIso(); n.updated_at = n.read_at;
      return { rows: [structuredClone(n)], rowCount: 1 };
    }
    if (/^UPDATE public\.notifications SET read_at=now\(\) WHERE recipient_id=\$1 AND read_at IS NULL$/i.test(sql)) {
      let count = 0;
      const ts = nextIso();
      for (const n of state.notifications) {
        if (n.recipient_id === params[0] && n.read_at === null) { n.read_at = ts; n.updated_at = ts; count += 1; }
      }
      return { rows: [], rowCount: count };
    }
    if (/^SELECT .* FROM public\.notifications WHERE id=\$1 AND recipient_id=\$2$/i.test(sql)) {
      const n = state.notifications.find(x => x.id === params[0] && x.recipient_id === params[1]);
      return { rows: n ? [structuredClone(n)] : [], rowCount: n ? 1 : 0 };
    }
    if (/FROM public\.notifications WHERE recipient_id=\$1/i.test(sql)) {
      const unread = /read_at IS NULL/.test(sql);
      const desc = /ORDER BY created_at DESC/i.test(sql);
      const filtered = state.notifications.filter(n => n.recipient_id === params[0] && (!unread || n.read_at === null)).sort((a, b) => (desc ? b.created_at.localeCompare(a.created_at) : a.created_at.localeCompare(b.created_at)));
      const rows = filtered.slice(params[2] ?? 0, (params[2] ?? 0) + (params[1] ?? 20));
      return { rows: structuredClone(rows), rowCount: rows.length };
    }
    if (/^INSERT INTO public\.audit_logs/i.test(sql)) {
      state.audit_logs.push({ id: randomUUID(), actor_id: params[0], action: params[1], entity_type: params[2], entity_id: params[3], reason: params[6], occurred_at: nextIso() });
      return { rows: [{ id: randomUUID() }], rowCount: 1 };
    }

    throw new Error(`Unhandled SQL in fe-main-flows.e2e.test.js: ${sql}`);
  }

  const db = {
    query: (sql, params) => runQuery(sql, params),
    async transaction(fn) {
      const snapshot = structuredClone(state);
      const commitHooks = [];
      const client = {
        query: (sql, params) => runQuery(sql, params),
        onCommit: fnHook => { if (typeof fnHook === 'function') commitHooks.push(fnHook); },
      };
      try {
        const result = await fn(client);
        for (const h of commitHooks) await h();
        return result;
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
      state.auth_sessions.push({ user_id: userId, token_hash: tokenHash, expires_at: new Date(Date.now() + 3600 * 1000).toISOString(), revoked_at: null });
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

  return { db, authStore, getState: () => state };
}

function createVmActorClient(baseUrl) {
  const cookieJar = new Map();

  async function fetchWithCookies(inputUrl, init = {}) {
    const resolvedUrl = inputUrl.startsWith('http://') || inputUrl.startsWith('https://')
      ? inputUrl
      : `${baseUrl}${inputUrl.startsWith('/') ? inputUrl : `/${inputUrl}`}`;
    const headers = new Headers(init.headers || {});
    if (!headers.has('Origin')) headers.set('Origin', baseUrl);
    if (!headers.has('Cookie') && cookieJar.size > 0) {
      headers.set('Cookie', Array.from(cookieJar.entries()).map(([k, v]) => `${k}=${v}`).join('; '));
    }
    const response = await fetch(resolvedUrl, { ...init, headers });
    const setCookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : (response.headers.get('set-cookie') ? [response.headers.get('set-cookie')] : []);
    for (const rawCookie of setCookies) {
      const pair = String(rawCookie).split(';')[0];
      const eqIdx = pair.indexOf('=');
      if (eqIdx > 0) {
        const name = pair.slice(0, eqIdx).trim();
        const val = pair.slice(eqIdx + 1).trim();
        if (val) cookieJar.set(name, val);
        else cookieJar.delete(name);
      }
    }
    return response;
  }

  const sandbox = {
    fetch: fetchWithCookies,
    Headers,
    Request,
    Response,
    FormData,
    Blob,
    File,
    URL,
    URLSearchParams,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    console,
    setTimeout,
    clearTimeout,
    Promise,
    Error,
    TypeError,
    RangeError,
    Map,
    Set,
    WeakMap,
    BigInt,
    Date,
    Math,
    JSON,
    Object,
    Array,
    String,
    Number,
    Boolean,
    RegExp,
    parseInt,
    parseFloat,
    encodeURIComponent,
    decodeURIComponent,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const context = vm.createContext(sandbox);
  vm.runInContext(API_JS_SOURCE, context, { filename: 'public/js/api.js' });

  return {
    authClient: context.authClient,
    pmfApi: context.pmfApi,
    cookieJar,
    fetchWithCookies,
  };
}

async function expectApiError(promise, expectedStatus, expectedCode = null) {
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected API error with status ${expectedStatus}, but succeeded`);
  assert.equal(caught.status, expectedStatus, `Expected status ${expectedStatus}, got ${caught.status} (${caught.code}: ${caught.message})`);
  if (expectedCode) {
    if (Array.isArray(expectedCode)) {
      assert.ok(expectedCode.includes(caught.code), `Expected code in [${expectedCode.join(', ')}], got ${caught.code}`);
    } else {
      assert.equal(caught.code, expectedCode, `Expected code ${expectedCode}, got ${caught.code}`);
    }
  }
  return caught;
}

test('FE Main Flows E2E: Real pmfApi (VM) -> HTTP -> createApp + createApiRouter', async (t) => {
  const pwHash = await hashPassword('E2eSecret123!');
  const { db, authStore, getState } = createInMemoryDbAndAuthStore(pwHash);
  const storageMem = new Map();
  const memoryStorage = {
    async upload(bucket, key, buf, mime) { storageMem.set(`${bucket}/${key}`, { buf: Buffer.from(buf), mime }); },
    async download(bucket, key) { return storageMem.get(`${bucket}/${key}`)?.buf || null; },
    async remove(bucket, key) { storageMem.delete(`${bucket}/${key}`); },
  };
  const config = loadConfig({
    DATABASE_URL: 'postgres://localhost:5432/test',
    CSRF_SECRET: 'c'.repeat(32),
    IDEMPOTENCY_SECRET: 'd'.repeat(32),
    ALLOWED_ORIGINS: 'http://localhost:3000',
    COOKIE_SECURE: 'false',
  });
  const apiRouter = createApiRouter({ db, authStore, config, overrides: { storage: memoryStorage, disableRealtime: true } });
  const app = createApp({ config, store: authStore, db, apiRouter });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  config.origins.push(baseUrl);

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    apiRouter.close();
  });

  const actors = {};
  for (const username of ['sale', 'sale2', 'admin', 'ketoan', 'quanly', 'dangky']) {
    const client = createVmActorClient(baseUrl);
    const loginData = await client.authClient.login(username, 'E2eSecret123!');
    assert.ok(loginData.csrfToken);
    assert.ok(client.cookieJar.has('pmf_session'), `Expected pmf_session cookie for ${username}`);
    actors[username] = client;
  }

  const custInd = (await actors.sale.pmfApi.createCustomer({
    customerType: 'individual',
    legalName: 'Nguyen Van A',
    phone: '0901000011',
    identityNumber: '079099000011',
  })).data.id;

  const custComp = (await actors.sale.pmfApi.createCustomer({
    customerType: 'company',
    legalName: 'Cong Ty ABC',
    phone: '0901000022',
    taxCode: '0310000022',
    representativeName: 'Le B',
    representativeTitle: 'GD',
  })).data.id;

  async function generateAndSignContract(actorClient, orderId, orderEtag, expectedTemplate, filename) {
    const doc = await actorClient.pmfApi.createOrderDocument(orderId, { documentType: 'contract' }, orderEtag);
    assert.equal(doc.status, 201);
    const ver = await actorClient.pmfApi.createDocumentVersion(doc.data.id, {}, doc.etag);
    assert.equal(ver.status, 201);
    assert.equal(ver.data.templateCode, expectedTemplate);
    const prev = await actorClient.pmfApi.previewDocumentVersion(ver.data.id);
    assert.equal(prev.status, 200);
    assert.equal(prev.data.templateCode, expectedTemplate);
    const pdfFile = new File([PDF_BYTES], filename, { type: 'application/pdf' });
    const uploaded = await actorClient.pmfApi.uploadFile(pdfFile, 'contract');
    assert.equal(uploaded.status, 201);
    const signed = await actorClient.pmfApi.attachSignedDocumentVersion(doc.data.id, {
      fileId: uploaded.data.id,
      sourceVersionId: ver.data.id,
      signedAt: '2026-12-01T10:00:00.000Z',
    }, doc.etag);
    assert.equal(signed.status, 201);
    return { docId: doc.data.id, versionId: ver.data.id, preview: prev.data, pdfId: uploaded.data.id };
  }

  // =========================================================================
  // E2E-01: Available Vehicle 30-min Hold -> 4 Templates -> Signed Contract
  // -> 3-Step Approval -> Full Payment -> VAT Invoice -> SSR Print
  // -> Inspection -> Registration -> Signed Handover -> Complete & Lock
  // =========================================================================
  await t.test('E2E-01: Available vehicle full lifecycle to locked delivery + 4 contract templates + SSR print', async () => {
    // 1. Verify the other 3 contract templates generate soft versions + preview cleanly
    for (const [cid, pt, tpl] of [
      [custInd, 'bank_loan', 'individual_bank_loan'],
      [custComp, 'cash', 'company_cash'],
      [custComp, 'bank_loan', 'company_bank_loan'],
    ]) {
      const ord = await actors.sale.pmfApi.createOrder({
        customerId: cid, purchaseType: pt, variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '850000000.00',
      });
      assert.equal(ord.status, 201);
      await generateAndSignContract(actors.sale, ord.data.id, ord.etag, tpl, `${tpl}.pdf`);
    }

    // 2. Sale 1 starts 30-min hold on v1 -> Sale 2 conflict 409
    const h1 = await actors.sale.pmfApi.startVehicleHold(IDS.v1);
    assert.equal(h1.status, 201);
    await expectApiError(actors.sale2.pmfApi.startVehicleHold(IDS.v1), 409, ['VEHICLE_CLAIMED', 'VEHICLE_NOT_AVAILABLE']);

    // 3. Verify getActiveVehicleHolds returns Sale 1's active hold with vehicleInternalCode & serverTime
    const activeHolds = await actors.sale.pmfApi.getActiveVehicleHolds();
    assert.equal(activeHolds.status, 200);
    const heldV1 = activeHolds.data.find(h => h.id === h1.data.id);
    assert.ok(heldV1);
    assert.equal(heldV1.vehicleInternalCode, 'PMF-IC-001');
    assert.ok(heldV1.serverTime);

    // 4. Sale 1 creates draft order with holdId + accessory item
    const ord1 = await actors.sale.pmfApi.createOrder({
      customerId: custInd,
      purchaseType: 'cash',
      variantId: IDS.variantId,
      colorId: IDS.colorId,
      salePrice: '900000000.00',
      holdId: h1.data.id,
      items: [{ itemType: 'accessory', description: 'Phim cach nhiet 3M', quantity: '1', unitPrice: '15000000.00' }],
    });
    assert.equal(ord1.status, 201);
    const o1Id = ord1.data.id;
    let o1Etag = ord1.etag;

    // 5. Generate individual_cash contract + preview + signed PDF
    const contractInfo = await generateAndSignContract(actors.sale, o1Id, o1Etag, 'individual_cash', 'flow1-contract.pdf');
    assert.equal(contractInfo.preview.snapshot.items.length, 1);
    assert.equal(contractInfo.preview.snapshot.vehicle.internal_code, 'PMF-IC-001');

    // 6. Deposit + Accountant confirm + Submit
    const dep = await actors.sale.pmfApi.createPaymentRequest(o1Id, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    assert.equal(dep.status, 201);
    const depConf = await actors.ketoan.pmfApi.confirmPaymentRequest(dep.data.id, { confirmedAmount: '50000000.00' }, dep.etag);
    assert.equal(depConf.status, 200);

    const sub = await actors.sale.pmfApi.submitOrderForApproval(o1Id, o1Etag);
    assert.equal(sub.status, 200);
    o1Etag = sub.etag;

    // 7. Step 1 Accountant approves; edit blocked 409 ORDER_LOCKED
    const s1 = await actors.ketoan.pmfApi.decideOrderApprovalStep(o1Id, 1, 'approve', {}, o1Etag);
    assert.equal(s1.status, 200);
    o1Etag = s1.etag;

    await expectApiError(
      actors.sale.pmfApi.updateOrder(o1Id, { note: 'Blocked after step 1' }, o1Etag),
      409,
      'ORDER_LOCKED'
    );

    // 8. Step 2 Admin & Step 3 Manager approve
    const s2 = await actors.admin.pmfApi.decideOrderApprovalStep(o1Id, 2, 'approve', {}, o1Etag);
    assert.equal(s2.status, 200);
    o1Etag = s2.etag;

    const s3 = await actors.quanly.pmfApi.decideOrderApprovalStep(o1Id, 3, 'approve', {}, o1Etag);
    assert.equal(s3.status, 200);
    o1Etag = s3.etag;

    // 9. Remaining balance (900M + 15M - 50M = 865M) + VAT invoice
    const rem = await actors.sale.pmfApi.createPaymentRequest(o1Id, {
      paymentType: 'installment', amount: '865000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    assert.equal(rem.status, 201);
    const remConf = await actors.ketoan.pmfApi.confirmPaymentRequest(rem.data.id, { confirmedAmount: '865000000.00' }, rem.etag);
    assert.equal(remConf.status, 200);

    const invReq = await actors.sale.pmfApi.createInvoiceRequest(o1Id, { note: 'Xuat HD VAT' });
    assert.equal(invReq.status, 201);
    const invDone = await actors.ketoan.pmfApi.decideInvoiceRequest(invReq.data.id, 'complete', {
      invoiceNumber: 'HD-F1-001', issuedDate: '2026-12-01',
    }, invReq.etag);
    assert.equal(invDone.status, 200);

    // 10. Verify SSR /print/contract/:orderId and /print/handover/:orderId
    const printContractRes = await actors.sale.fetchWithCookies(`/print/contract/${o1Id}`);
    assert.equal(printContractRes.status, 200);
    const printContractHtml = await printContractRes.text();
    assert.match(printContractHtml, /individual_cash/);
    assert.match(printContractHtml, /Phim cach nhiet 3M/);
    assert.match(printContractHtml, /PMF-IC-001/);

    // 11. Handover + inspection PNG + confirm
    const ho = await actors.sale.pmfApi.createHandover(o1Id, { note: 'Giao xe F1' }, o1Etag);
    assert.equal(ho.status, 201);
    const hoId = ho.data.id;
    let hoEtag = ho.etag;

    const inspFile = new File([PNG_BYTES], 'insp.png', { type: 'image/png' });
    const inspUp = await actors.sale.pmfApi.uploadFile(inspFile, 'handover-inspection');
    assert.equal(inspUp.status, 201);
    const insp = await actors.sale.pmfApi.confirmHandoverInspection(hoId, { fileId: inspUp.data.id }, hoEtag);
    assert.equal(insp.status, 200);
    hoEtag = insp.etag;

    // 12. Registration case (shared queue: Admin blocked; dangky claims and completes directly)
    const reg = await actors.sale.pmfApi.createRegistrationCase(o1Id, { note: 'DK bien so' });
    assert.equal(reg.status, 201);
    const regId = reg.data.id;
    await expectApiError(actors.admin.pmfApi.getRegistrationCase(regId), 404);
    let regEtag = (await actors.dangky.pmfApi.getRegistrationCase(regId)).etag;
    regEtag = (await actors.dangky.pmfApi.acceptRegistrationCase(regId, regEtag)).etag;

    const regFile = new File([JPG_BYTES], 'plate.jpg', { type: 'image/jpeg' });
    const regUp = await actors.dangky.pmfApi.uploadFile(regFile, 'registration-result');
    assert.equal(regUp.status, 201);
    const regDone = await actors.dangky.pmfApi.updateRegistrationCase(regId, {
      licensePlate: '51K-12345', resultFileId: regUp.data.id, status: 'completed',
    }, regEtag);
    assert.equal(regDone.status, 200);

    // Verify SSR /print/handover/:orderId includes items, internalCode & license plate
    const printHandoverRes = await actors.sale.fetchWithCookies(`/print/handover/${o1Id}`);
    assert.equal(printHandoverRes.status, 200);
    const printHandoverHtml = await printHandoverRes.text();
    assert.match(printHandoverHtml, /Phim cach nhiet 3M/);
    assert.match(printHandoverHtml, /PMF-IC-001/);
    assert.match(printHandoverHtml, /51K-12345/);

    // 13. Signed handover document + readiness + complete & lock
    const hoDoc = await actors.sale.pmfApi.createOrderDocument(o1Id, { documentType: 'handover' }, o1Etag);
    assert.equal(hoDoc.status, 201);
    const hoPdfFile = new File([PDF_BYTES], 'ho-signed.pdf', { type: 'application/pdf' });
    const hoPdfUp = await actors.sale.pmfApi.uploadFile(hoPdfFile, 'handover');
    assert.equal(hoPdfUp.status, 201);
    const hoSigned = await actors.sale.pmfApi.attachSignedDocumentVersion(hoDoc.data.id, {
      fileId: hoPdfUp.data.id, signedAt: '2026-12-01T12:00:00.000Z',
    }, hoDoc.etag);
    assert.equal(hoSigned.status, 201);

    // Readiness check: all non-signedDocument blockers (payment, documents, vehicle, checklist) are cleared
    const readiness = await actors.sale.pmfApi.getHandoverReadiness(hoId);
    assert.equal(readiness.status, 200);
    assert.ok(readiness.data.blockers.every(b => b.code === 'HANDOVER_SIGNED_DOCUMENT_UNMET'), JSON.stringify(readiness.data.blockers));

    const hoComplete = await actors.sale.pmfApi.completeHandover(hoId, {
      handoverAt: '2026-12-01T12:30:00.000Z', signedDocumentId: hoDoc.data.id,
    }, hoEtag);
    assert.equal(hoComplete.status, 200);
    assert.equal(hoComplete.data.status, 'delivered');

    // 14. Locked order/handover subsequent edit/complete -> 409
    const o1Locked = await actors.sale.pmfApi.getOrder(o1Id);
    await expectApiError(actors.sale.pmfApi.updateOrder(o1Id, { note: 'After lock' }, o1Locked.etag), 409);
    await expectApiError(
      actors.sale.pmfApi.completeHandover(hoId, { handoverAt: '2026-12-01T13:00:00.000Z', signedDocumentId: hoDoc.data.id }, hoComplete.etag),
      409
    );
  });

  // =========================================================================
  // E2E-02: Hold Expiry -> 3-Step Rejections with Mandatory Reason
  // -> Pending Cash Reconciliation -> Refund Reject/Resubmit/Approve/Complete
  // -> Notifications
  // =========================================================================
  await t.test('E2E-02: Hold expiry, 3-step rejections, refund lifecycle & notifications via pmfApi', async () => {
    // Hold expiry on v2 cancels order and unlocks vehicle for Sale 2
    const hExp = await actors.sale.pmfApi.startVehicleHold(IDS.v2);
    assert.equal(hExp.status, 201);
    const oExp = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '880000000.00', holdId: hExp.data.id,
    });
    assert.equal(oExp.status, 201);
    const holdRow = getState().vehicle_holds.find(h => h.id === hExp.data.id);
    holdRow.started_at = new Date(Date.now() - 35 * 60 * 1000).toISOString();
    holdRow.expires_at = new Date(Date.now() - 5 * 60 * 1000).toISOString();

    const checkExp = await actors.sale.pmfApi.getVehicleHold(hExp.data.id);
    assert.equal(checkExp.status, 200);
    assert.equal(checkExp.data.endReason, 'expired');
    assert.equal((await actors.sale.pmfApi.getOrder(oExp.data.id)).data.status, 'cancelled');
    assert.ok(getState().notifications.some(n => n.recipient_id === IDS.sale && n.event_type === 'vehicle_hold.expired'));

    // Sale 2 can now hold v2 -> submit -> Step 1 rejection (422 blank reason, 200 with reason)
    const hRehold = await actors.sale2.pmfApi.startVehicleHold(IDS.v2);
    assert.equal(hRehold.status, 201);
    const custS2 = (await actors.sale2.pmfApi.createCustomer({
      customerType: 'individual', legalName: 'Khach S2', phone: '0902000002',
    })).data.id;
    const oS2 = await actors.sale2.pmfApi.createOrder({
      customerId: custS2, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '880000000.00', holdId: hRehold.data.id,
    });
    await generateAndSignContract(actors.sale2, oS2.data.id, oS2.etag, 'individual_cash', 's2.pdf');
    const s2Sub = await actors.sale2.pmfApi.submitOrderForApproval(oS2.data.id, oS2.etag);

    await expectApiError(actors.ketoan.pmfApi.decideOrderApprovalStep(oS2.data.id, 1, 'reject', {}, s2Sub.etag), 422);
    const accReject = await actors.ketoan.pmfApi.decideOrderApprovalStep(oS2.data.id, 1, 'reject', { reason: 'Chua du ho so coc' }, s2Sub.etag);
    assert.equal(accReject.status, 200);
    assert.equal(accReject.data.status, 'cancelled');

    // Step 2 rejection with pending cash on v2 -> Accountant verifies pending cash -> refund reject/resubmit/approve/complete
    const h2b = await actors.sale.pmfApi.startVehicleHold(IDS.v2);
    assert.equal(h2b.status, 201);
    const o2b = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '890000000.00', holdId: h2b.data.id,
    });
    await generateAndSignContract(actors.sale, o2b.data.id, o2b.etag, 'individual_cash', 'o2b.pdf');
    const dep2b = await actors.sale.pmfApi.createPaymentRequest(o2b.data.id, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'cash',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(dep2b.data.id, { confirmedAmount: '50000000.00' }, dep2b.etag);
    const extraPending = await actors.sale.pmfApi.createPaymentRequest(o2b.data.id, {
      paymentType: 'installment', amount: '20000000.00', paymentDate: '2026-12-01', method: 'cash',
    });
    const sub2b = await actors.sale.pmfApi.submitOrderForApproval(o2b.data.id, o2b.etag);
    const step1_2b = await actors.ketoan.pmfApi.decideOrderApprovalStep(o2b.data.id, 1, 'approve', {}, sub2b.etag);

    await expectApiError(actors.admin.pmfApi.decideOrderApprovalStep(o2b.data.id, 2, 'reject', {}, step1_2b.etag), 422);
    const admRej = await actors.admin.pmfApi.decideOrderApprovalStep(o2b.data.id, 2, 'reject', { reason: 'Admin tu choi don 2b' }, step1_2b.etag);
    assert.equal(admRej.status, 200);
    assert.equal(admRej.data.status, 'cancelled');
    assert.equal(getState().vehicles.find(v => v.id === IDS.v2).availability_status, 'available');

    // Step 3 rejection without reason 422 / with reason 200
    const h2c = await actors.sale.pmfApi.startVehicleHold(IDS.v2);
    const o2c = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '890000000.00', holdId: h2c.data.id,
    });
    await generateAndSignContract(actors.sale, o2c.data.id, o2c.etag, 'individual_cash', 'o2c.pdf');
    const dep2c = await actors.sale.pmfApi.createPaymentRequest(o2c.data.id, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'cash',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(dep2c.data.id, { confirmedAmount: '50000000.00' }, dep2c.etag);
    const sub2c = await actors.sale.pmfApi.submitOrderForApproval(o2c.data.id, o2c.etag);
    const st1c = await actors.ketoan.pmfApi.decideOrderApprovalStep(o2c.data.id, 1, 'approve', {}, sub2c.etag);
    const st2c = await actors.admin.pmfApi.decideOrderApprovalStep(o2c.data.id, 2, 'approve', {}, st1c.etag);
    await expectApiError(actors.quanly.pmfApi.decideOrderApprovalStep(o2c.data.id, 3, 'reject', {}, st2c.etag), 422);
    const mgrRej = await actors.quanly.pmfApi.decideOrderApprovalStep(o2c.data.id, 3, 'reject', { reason: 'Giam doc tu choi' }, st2c.etag);
    assert.equal(mgrRej.status, 200);
    assert.equal(getState().vehicles.find(v => v.id === IDS.v2).availability_status, 'available');

    // Accountant verifies pending 20M cash on cancelled o2b -> Sale creates full 70M refund
    const verifyPending = await actors.ketoan.pmfApi.confirmPaymentRequest(extraPending.data.id, { confirmedAmount: '20000000.00' }, extraPending.etag);
    assert.equal(verifyPending.status, 200);

    const ref1 = await actors.sale.pmfApi.createOrderRefund(o2b.data.id, { reason: 'Hoan coc va tien mat' });
    assert.equal(ref1.status, 201);
    assert.equal(ref1.data.amount, '70000000.00');
    assert.equal(ref1.etag, `"${ref1.data.id}:pending"`);

    await expectApiError(actors.quanly.pmfApi.decideRefund(ref1.data.id, 'reject', {}, ref1.etag), 422, 'VALIDATION_ERROR');
    const ref1Rej = await actors.quanly.pmfApi.decideRefund(ref1.data.id, 'reject', { reason: 'Bo sung so tai khoan khach' }, ref1.etag);
    assert.equal(ref1Rej.status, 200);

    // Sale resubmits -> Manager approves (If-Match: "<id>:pending") -> Accountant uploads proof ('refund-evidence') & completes (If-Match: "<id>:approved")
    const ref2 = await actors.sale.pmfApi.createOrderRefund(o2b.data.id, { reason: 'Hoan coc + tien mat - TK VCB 00112233' });
    assert.equal(ref2.status, 201);
    assert.equal(ref2.etag, `"${ref2.data.id}:pending"`);

    const ref2App = await actors.quanly.pmfApi.decideRefund(ref2.data.id, 'approve', {}, `"${ref2.data.id}:pending"`);
    assert.equal(ref2App.status, 200);
    assert.equal(ref2App.etag, `"${ref2.data.id}:approved"`);

    const refProof = await actors.ketoan.pmfApi.uploadFile(new File([PDF_BYTES], 'refund-proof.pdf', { type: 'application/pdf' }), 'refund-evidence');
    assert.equal(refProof.status, 201);
    const ref2Done = await actors.ketoan.pmfApi.completeRefund(ref2.data.id, { evidenceFileId: refProof.data.id }, `"${ref2.data.id}:approved"`);
    assert.equal(ref2Done.status, 200);
    assert.equal(ref2Done.data.status, 'completed');

    // Notifications list, unread count & mark read via pmfApi
    const unreadBefore = await actors.sale.pmfApi.getUnreadNotificationCount();
    assert.equal(unreadBefore.status, 200);
    assert.ok(unreadBefore.data.count > 0);
    const notifList = await actors.sale.pmfApi.getNotifications({ pageSize: 50 });
    assert.equal(notifList.status, 200);
    assert.ok(notifList.data.length > 0);
    const targetNotif = notifList.data.find(n => n.readAt === null);
    assert.ok(targetNotif);
    const marked = await actors.sale.pmfApi.markNotificationRead(targetNotif.id);
    assert.equal(marked.status, 200);
    assert.ok(marked.data.readAt);
    const unreadAfter = await actors.sale.pmfApi.getUnreadNotificationCount();
    assert.equal(unreadAfter.data.count, unreadBefore.data.count - 1);
  });

  // =========================================================================
  // E2E-03: Waiting Order -> Ford Procurement Summary -> XLSX Import Preview/Commit
  // -> Auto-FIFO Proposal -> Admin & Director Approvals
  // =========================================================================
  await t.test('E2E-03: Waiting order, Ford procurement, XLSX import & auto-FIFO allocation', async () => {
    for (const vid of [IDS.v2, IDS.v3, IDS.v4, IDS.v5, IDS.v6, IDS.v7]) {
      const vObj = getState().vehicles.find(x => x.id === vid);
      if (vObj && vObj.availability_status === 'available') {
        vObj.availability_status = 'incoming';
        vObj.source_status = 'OK2S';
      }
    }
    // Admin creates Ford order request, submits with SHA-256 ETag, Manager & Accountant approve before waiting order
    const fordCreate = await actors.admin.pmfApi.createFordOrderRequest({
      requestDate: '2026-12-01',
      shipTo: 'Phu My Ford Q7',
      items: [{ variantId: IDS.variantId, colorId: IDS.colorId, quantity: 1, wsPrice: '820000000.00' }],
    });
    assert.equal(fordCreate.status, 201);
    assert.match(fordCreate.etag, /^"[A-Za-z0-9_-]{43}"$/);
    const fordSubmit = await actors.admin.pmfApi.submitFordOrderRequest(fordCreate.data.id, fordCreate.etag);
    assert.equal(fordSubmit.status, 200);
    assert.equal(fordSubmit.data.status, 'submitted');
    const fordApprove = await actors.quanly.pmfApi.decideFordOrderRequest(fordCreate.data.id, 'approve', {}, fordSubmit.etag);
    assert.equal(fordApprove.status, 200);
    assert.equal(fordApprove.data.status, 'submitted_accounting');
    const accountingApprove = await actors.ketoan.pmfApi.decideFordOrderRequest(fordCreate.data.id, 'approve', {}, fordApprove.etag);
    assert.equal(accountingApprove.data.status, 'approved');

    const wOrd = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '890000000.00',
    });
    assert.equal(wOrd.status, 201);
    const wId = wOrd.data.id;
    await generateAndSignContract(actors.sale, wId, wOrd.etag, 'individual_cash', 'w1.pdf');
    const wDep = await actors.sale.pmfApi.createPaymentRequest(wId, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(wDep.data.id, { confirmedAmount: '50000000.00' }, wDep.etag);
    const wSub = await actors.sale.pmfApi.submitOrderForApproval(wId, wOrd.etag);
    const wS1 = await actors.ketoan.pmfApi.decideOrderApprovalStep(wId, 1, 'approve', {}, wSub.etag);
    assert.equal(wS1.status, 200);

    // Bad XLSX via previewVehicleImportFile -> canCommit: false, commit blocked 422
    const badXlsxBuf = buildXlsxFromRows([
      TEMPLATE_HEADERS,
      ['PMF-BAD-01', 'RL0BAD0000000001', 'ENGBAD01', 'TERR-TIT-26', '', 'WHT', '', 'OK', 2026, '2026-12-01', 'Kho Q7', 'Bad source'],
    ]);
    const badPrev = await actors.admin.pmfApi.previewVehicleImportFile(
      new File([badXlsxBuf], 'bad.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    );
    assert.equal(badPrev.status, 200);
    assert.equal(badPrev.data.canCommit, false);
    await expectApiError(actors.admin.pmfApi.commitVehicleImport(badPrev.data.importId, {}), 422);

    // Valid XLSX via previewVehicleImportFile -> canCommit: true -> commitVehicleImport consumes incoming slot
    const goodXlsxBuf = buildXlsxFromRows([
      TEMPLATE_HEADERS,
      ['PMF-IMP-001', 'RL0IMP0000000001', 'ENGIMP01', 'TERR-TIT-26', '', 'WHT', '', 'Sẵn', 2026, '2026-12-01', 'Kho Q7', 'Valid row'],
    ]);
    const goodPrev = await actors.admin.pmfApi.previewVehicleImportFile(
      new File([goodXlsxBuf], 'good.xlsx', { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    );
    assert.equal(goodPrev.status, 200);
    assert.equal(goodPrev.data.canCommit, true);
    const importIntentKey = actors.admin.pmfApi.createIntentKey('vehicle-import-commit', { importId: goodPrev.data.importId });
    const goodCommit = await actors.admin.pmfApi.commitVehicleImport(goodPrev.data.importId, {}, importIntentKey);
    assert.equal(goodCommit.status, 200);
    assert.equal(goodCommit.data.createdCount, 1);

    const incomingSummary = await actors.admin.pmfApi.getAdminIncomingOrders();
    assert.equal(incomingSummary.status, 200);
    const consumedItem = incomingSummary.data.items.find(x => x.requestId === fordCreate.data.id);
    assert.ok(consumedItem);
    assert.equal(consumedItem.receivedQuantity, 1);
    assert.equal(consumedItem.remainingSlots, 0);

    // Auto-generated FIFO proposal -> Admin approves (approves step 2) -> Manager approves step 3
    const props = await actors.admin.pmfApi.getVehicleProposals({ status: 'pending' });
    assert.equal(props.status, 200);
    const prop = props.data.find(p => p.orderId === wId);
    assert.ok(prop);

    const pApp = await actors.admin.pmfApi.approveVehicleProposal(prop.id, prop.etag);
    assert.equal(pApp.status, 200);
    const stepsAfterAdmin = await actors.admin.pmfApi.getOrderApprovalSteps(wId);
    assert.equal(stepsAfterAdmin.data.steps.find(s => s.stepNo === 2).status, 'approved');

    const wFresh = await actors.quanly.pmfApi.getOrder(wId);
    const wS3 = await actors.quanly.pmfApi.decideOrderApprovalStep(wId, 3, 'approve', {}, wFresh.etag);
    assert.equal(wS3.status, 200);
  });

  // =========================================================================
  // E2E-04: Out-of-Order FIFO Exception
  // =========================================================================
  await t.test('E2E-04: Out-of-order exception proposal reject/approve & explicit admin allocation', async () => {
    const fordF4 = await actors.admin.pmfApi.createFordOrderRequest({
      requestDate: '2026-12-01',
      shipTo: 'Phu My Ford Q7',
      items: [{ variantId: IDS.variantId, colorId: IDS.colorId, quantity: 2, wsPrice: '820000000.00' }],
    });
    assert.equal(fordF4.status, 201);
    const fordF4Sub = await actors.admin.pmfApi.submitFordOrderRequest(fordF4.data.id, fordF4.etag);
    const fordF4Mgr = await actors.quanly.pmfApi.decideFordOrderRequest(fordF4.data.id, 'approve', {}, fordF4Sub.etag);
    const fordF4Acc = await actors.ketoan.pmfApi.decideFordOrderRequest(fordF4.data.id, 'approve', {}, fordF4Mgr.etag);
    assert.equal(fordF4Acc.data.status, 'approved');

    async function mkWaiting(name) {
      const o = await actors.sale.pmfApi.createOrder({
        customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '895000000.00', note: name,
      });
      await generateAndSignContract(actors.sale, o.data.id, o.etag, 'individual_cash', `${name}.pdf`);
      const p = await actors.sale.pmfApi.createPaymentRequest(o.data.id, {
        paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'cash',
      });
      await actors.ketoan.pmfApi.confirmPaymentRequest(p.data.id, { confirmedAmount: '50000000.00' }, p.etag);
      const sub = await actors.sale.pmfApi.submitOrderForApproval(o.data.id, o.etag);
      await actors.ketoan.pmfApi.decideOrderApprovalStep(o.data.id, 1, 'approve', {}, sub.etag);
      return o.data.id;
    }

    const topId = await mkWaiting('F4-TOP');
    await new Promise(r => setTimeout(r, 10));
    const vipId = await mkWaiting('F4-VIP');

    const v3Obj = getState().vehicles.find(x => x.id === IDS.v3);
    if (v3Obj) { v3Obj.source_status = 'Sẵn'; v3Obj.availability_status = 'available'; }
    const propRes = await actors.admin.pmfApi.createVehicleProposal(IDS.v3);
    assert.equal(propRes.status, 201);
    const propId = propRes.data.id;
    let propEtag = propRes.etag;
    assert.equal(propRes.data.order_id, topId);

    // Blank reason -> 422
    await expectApiError(
      actors.admin.pmfApi.requestProposalException(propId, { targetOrderId: vipId, reason: '   ' }, propEtag),
      422
    );

    // Valid exception request -> 201
    const exc1 = await actors.admin.pmfApi.requestProposalException(propId, { targetOrderId: vipId, reason: 'Khach VIP nhan som' }, propEtag);
    assert.equal(exc1.status, 201);
    assert.equal(exc1.data.proposal.status, 'exception_pending');
    propEtag = exc1.etag;

    // Manager rejects -> reverts to TOP
    const excRej = await actors.quanly.pmfApi.decideProposalException(propId, exc1.data.exception.id, 'rejected', { reason: 'Giu dung thu tu FIFO' }, propEtag);
    assert.equal(excRej.status, 200);
    assert.equal(excRej.data.proposal.status, 'pending');
    assert.equal(excRej.data.proposal.order_id, topId);
    propEtag = excRej.etag;

    // Admin requests again -> Manager approves (NO auto-allocation yet)
    const exc2 = await actors.admin.pmfApi.requestProposalException(propId, { targetOrderId: vipId, reason: 'Bo sung duyet VIP' }, propEtag);
    assert.equal(exc2.status, 201);
    propEtag = exc2.etag;
    const excApp = await actors.quanly.pmfApi.decideProposalException(propId, exc2.data.exception.id, 'approved', { reason: 'Dong y ngoai le' }, propEtag);
    assert.equal(excApp.status, 200);
    assert.equal(excApp.data.proposal.status, 'pending');
    propEtag = excApp.etag;
    assert.equal((await actors.admin.pmfApi.getOrderAllocations(vipId)).data.length, 0);

    // Admin explicitly calls approveVehicleProposal -> Manager approves step 3
    const expAlloc = await actors.admin.pmfApi.approveVehicleProposal(propId, propEtag);
    assert.equal(expAlloc.status, 200);
    assert.equal(expAlloc.data.allocation.order_id, vipId);
    const vipFresh = await actors.quanly.pmfApi.getOrder(vipId);
    const vipS3 = await actors.quanly.pmfApi.decideOrderApprovalStep(vipId, 3, 'approve', {}, vipFresh.etag);
    assert.equal(vipS3.status, 200);
    const topOrderRow = getState().sales_orders.find(o => o.id === topId);
    if (topOrderRow) topOrderRow.status = 'cancelled';
    for (const vid of [IDS.v4, IDS.v5, IDS.v6, IDS.v7]) {
      const vObj = getState().vehicles.find(x => x.id === vid);
      if (vObj) { vObj.source_status = 'Sẵn'; vObj.availability_status = 'available'; }
    }
  });

  // =========================================================================
  // E2E-05: Bank Loan Gates
  // =========================================================================
  await t.test('E2E-05: Bank loan gates (absent etag, step 3 block, rejection refund, disbursement before invoice)', async () => {
    async function mkLoanOrder(vehicleId, tag) {
      const h = await actors.sale.pmfApi.startVehicleHold(vehicleId);
      const o = await actors.sale.pmfApi.createOrder({
        customerId: custInd, purchaseType: 'bank_loan', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '800000000.00', holdId: h.data.id,
      });
      await generateAndSignContract(actors.sale, o.data.id, o.etag, 'individual_bank_loan', `${tag}.pdf`);
      const d = await actors.sale.pmfApi.createPaymentRequest(o.data.id, {
        paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer',
      });
      await actors.ketoan.pmfApi.confirmPaymentRequest(d.data.id, { confirmedAmount: '50000000.00' }, d.etag);
      const sub = await actors.sale.pmfApi.submitOrderForApproval(o.data.id, o.etag);
      const s1 = await actors.ketoan.pmfApi.decideOrderApprovalStep(o.data.id, 1, 'approve', {}, sub.etag);
      const s2 = await actors.admin.pmfApi.decideOrderApprovalStep(o.data.id, 2, 'approve', {}, s1.etag);
      return { id: o.data.id, etag: s2.etag };
    }

    // Branch A: Step 3 blocked 422 before loan dossier -> absent ETag starts with "loan- -> reviewing -> rejected -> cancelled & refundable
    const l1 = await mkLoanOrder(IDS.v4, 'loan-rej');
    await expectApiError(actors.quanly.pmfApi.decideOrderApprovalStep(l1.id, 3, 'approve', {}, l1.etag), 422);

    const l1Get = await actors.sale.pmfApi.getBankLoan(l1.id);
    assert.equal(l1Get.status, 200);
    assert.equal(l1Get.data, null);
    assert.match(l1Get.etag, /^"loan-/);

    const l1Rev = await actors.sale.pmfApi.putBankLoan(l1.id, { bankName: 'ACB', status: 'reviewing' }, l1Get.etag);
    assert.equal(l1Rev.status, 200);
    const l1Rej = await actors.ketoan.pmfApi.putBankLoan(l1.id, { status: 'rejected', note: 'Ngan hang tu choi ho so' }, l1Rev.etag);
    assert.equal(l1Rej.status, 200);
    assert.equal((await actors.sale.pmfApi.getOrder(l1.id)).data.status, 'cancelled');
    assert.equal(getState().vehicles.find(v => v.id === IDS.v4).availability_status, 'available');
    const l1Ref = await actors.sale.pmfApi.createOrderRefund(l1.id, { reason: 'Hoan coc do ngan hang tu choi vay' });
    assert.equal(l1Ref.status, 201);

    // Branch B: reviewing -> Manager approves step 3 -> Sale updates loan approved with notice file + expectedFinancedAmount
    // -> equity paid -> invoice complete blocked 422 until bank_disbursement confirmed -> invoice 200
    const l2 = await mkLoanOrder(IDS.v5, 'loan-ok');
    const l2Get = await actors.sale.pmfApi.getBankLoan(l2.id);
    assert.equal(l2Get.data, null);
    assert.match(l2Get.etag, /^"loan-/);
    const l2Rev = await actors.sale.pmfApi.putBankLoan(l2.id, { bankName: 'Techcombank', status: 'reviewing' }, l2Get.etag);
    assert.equal(l2Rev.status, 200);

    const l2S3 = await actors.quanly.pmfApi.decideOrderApprovalStep(l2.id, 3, 'approve', {}, l2.etag);
    assert.equal(l2S3.status, 200);

    const noticeUp = await actors.sale.pmfApi.uploadFile(new File([PDF_BYTES], 'loan-notice.pdf', { type: 'application/pdf' }), 'loan');
    assert.equal(noticeUp.status, 201);
    const l2App = await actors.sale.pmfApi.putBankLoan(l2.id, {
      status: 'approved',
      approvalNoticeFileId: noticeUp.data.id,
      approvalNoticeDate: '2026-12-01',
      expectedFinancedAmount: '550000000.00',
    }, l2Rev.etag);
    assert.equal(l2App.status, 200);

    const eq = await actors.sale.pmfApi.createPaymentRequest(l2.id, {
      paymentType: 'customer_equity', amount: '200000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(eq.data.id, { confirmedAmount: '200000000.00' }, eq.etag);
    const invReq = await actors.sale.pmfApi.createInvoiceRequest(l2.id, { note: 'Thu xuat HD truoc giai ngan' });
    await expectApiError(
      actors.ketoan.pmfApi.decideInvoiceRequest(invReq.data.id, 'complete', { invoiceNumber: 'HD-BLOCKED', issuedDate: '2026-12-01' }, invReq.etag),
      422
    );

    const disb = await actors.sale.pmfApi.createPaymentRequest(l2.id, {
      paymentType: 'bank_disbursement', amount: '550000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(disb.data.id, { confirmedAmount: '550000000.00' }, disb.etag);
    const invAllowed = await actors.ketoan.pmfApi.decideInvoiceRequest(invReq.data.id, 'complete', {
      invoiceNumber: 'HD-L2-001', issuedDate: '2026-12-01',
    }, invReq.etag);
    assert.equal(invAllowed.status, 200);
  });

  // =========================================================================
  // E2E-06: Soft Deletion After Approval + Separate Refund Approval
  // =========================================================================
  await t.test('E2E-06: Soft deletion after approval releases vehicle, keeps history, separate refund approval', async () => {
    const h6 = await actors.sale.pmfApi.startVehicleHold(IDS.v6);
    const o6 = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '870000000.00', holdId: h6.data.id,
    });
    const o6Id = o6.data.id;
    await generateAndSignContract(actors.sale, o6Id, o6.etag, 'individual_cash', 'f6.pdf');
    const dep6 = await actors.sale.pmfApi.createPaymentRequest(o6Id, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'cash',
    });
    await actors.ketoan.pmfApi.confirmPaymentRequest(dep6.data.id, { confirmedAmount: '50000000.00' }, dep6.etag);
    const sub6 = await actors.sale.pmfApi.submitOrderForApproval(o6Id, o6.etag);
    const s1_6 = await actors.ketoan.pmfApi.decideOrderApprovalStep(o6Id, 1, 'approve', {}, sub6.etag);

    // Mandatory reason check + creation
    await expectApiError(actors.sale.pmfApi.createOrderDeletionRequest(o6Id, { reason: '   ' }, s1_6.etag), 422, 'VALIDATION_ERROR');
    const delReq = await actors.sale.pmfApi.createOrderDeletionRequest(o6Id, { reason: 'Khach hang huy hop dong' }, s1_6.etag);
    assert.equal(delReq.status, 201);

    const delQueue = await actors.quanly.pmfApi.getOrderDeletionQueue({ status: 'pending' });
    assert.ok(delQueue.data.some(r => r.orderId === o6Id));
    const delApp = await actors.quanly.pmfApi.decideOrderDeletionRequest(delReq.data.id, 'approve', {}, delReq.etag);
    assert.equal(delApp.status, 200);

    // Vehicle released, order soft-deleted keeping approval history
    assert.equal(getState().vehicles.find(v => v.id === IDS.v6).availability_status, 'available');
    const o6History = await actors.sale.pmfApi.getOrder(o6Id);
    assert.equal(o6History.status, 200);
    assert.equal(o6History.data.status, 'cancelled');
    assert.equal((await actors.sale.pmfApi.getOrderApprovalSteps(o6Id)).data.steps[0].status, 'approved');

    // Separate refund approval & completion
    const ref6 = await actors.sale.pmfApi.createOrderRefund(o6Id, { reason: 'Hoan coc sau xoa don' });
    assert.equal(ref6.status, 201);
    const refQueue = await actors.quanly.pmfApi.getRefundQueue({ status: 'pending' });
    assert.ok(refQueue.data.some(r => r.orderId === o6Id));
    const refApp = await actors.quanly.pmfApi.decideRefund(ref6.data.id, 'approve', {}, ref6.etag);
    assert.equal(refApp.status, 200);
    const refEv = await actors.ketoan.pmfApi.uploadFile(new File([PDF_BYTES], 'f6-refund.pdf', { type: 'application/pdf' }), 'refund-evidence');
    const refDone = await actors.ketoan.pmfApi.completeRefund(ref6.data.id, { evidenceFileId: refEv.data.id }, refApp.etag);
    assert.equal(refDone.status, 200);
    assert.equal(refDone.data.status, 'completed');
  });

  // =========================================================================
  // E2E-07: RBAC, Idempotency Replay/Conflict & ETag 412
  // =========================================================================
  await t.test('E2E-07: RBAC (403), Stale ETag (412) & Idempotency Replay / Conflict (409)', async () => {
    const h7 = await actors.sale.pmfApi.startVehicleHold(IDS.v7);
    const o7 = await actors.sale.pmfApi.createOrder({
      customerId: custInd, purchaseType: 'cash', variantId: IDS.variantId, colorId: IDS.colorId, salePrice: '860000000.00', holdId: h7.data.id,
    });
    const staleEtag = o7.etag;

    // Update order once to bump version -> stale ETag returns 412 VERSION_CONFLICT
    const o7Updated = await actors.sale.pmfApi.updateOrder(o7.data.id, { note: 'Updated note v2' }, staleEtag);
    assert.equal(o7Updated.status, 200);
    await expectApiError(
      actors.sale.pmfApi.updateOrder(o7.data.id, { note: 'Stale write' }, staleEtag),
      412,
      'VERSION_CONFLICT'
    );

    // Sale cannot confirm payment (403)
    const p7 = await actors.sale.pmfApi.createPaymentRequest(o7.data.id, {
      paymentType: 'deposit', amount: '50000000.00', paymentDate: '2026-12-01', method: 'transfer',
    });
    await expectApiError(
      actors.sale.pmfApi.confirmPaymentRequest(p7.data.id, { confirmedAmount: '50000000.00' }, p7.etag),
      403,
      'FORBIDDEN'
    );

    // Accountant confirms deposit, Sale signs contract & submits, Accountant approves step 1
    await actors.ketoan.pmfApi.confirmPaymentRequest(p7.data.id, { confirmedAmount: '50000000.00' }, p7.etag);
    await generateAndSignContract(actors.sale, o7.data.id, o7Updated.etag, 'individual_cash', 'f7.pdf');
    const sub7 = await actors.sale.pmfApi.submitOrderForApproval(o7.data.id, o7Updated.etag);
    const s1_7 = await actors.ketoan.pmfApi.decideOrderApprovalStep(o7.data.id, 1, 'approve', {}, sub7.etag);

    // Accountant cannot approve step 2 or step 3 (403)
    await expectApiError(
      actors.ketoan.pmfApi.decideOrderApprovalStep(o7.data.id, 2, 'approve', {}, s1_7.etag),
      403,
      'FORBIDDEN'
    );
    await expectApiError(
      actors.ketoan.pmfApi.decideOrderApprovalStep(o7.data.id, 3, 'approve', {}, s1_7.etag),
      403,
      'FORBIDDEN'
    );

    // Idempotency replay with same createIntentKey vs modified payload conflict 409 IDEMPOTENCY_CONFLICT
    const payloadA = { customerType: 'individual', legalName: 'Idem Khach A', phone: '0909888777' };
    const intentKey = actors.sale.pmfApi.createIntentKey('cust-create-e2e07', payloadA);
    const first = await actors.sale.pmfApi.createCustomer(payloadA, intentKey);
    assert.equal(first.status, 201);
    const replay = await actors.sale.pmfApi.createCustomer(payloadA, intentKey);
    assert.equal(replay.status, 201);
    assert.equal(replay.data.id, first.data.id);

    const payloadB = { customerType: 'individual', legalName: 'Idem Khach B', phone: '0909888778' };
    await expectApiError(
      actors.sale.pmfApi.createCustomer(payloadB, intentKey),
      409,
      'IDEMPOTENCY_CONFLICT'
    );
  });
});
