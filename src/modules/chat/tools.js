'use strict';

const { ApiError, invalid } = require('../../shared/errors');
const { searchKnowledge } = require('./knowledge');
const { isPlainObject } = require('./validation');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_TOOL_RESULT_CHARS = 4000;
const NOISY_TOOL_KEYS = new Set([
  'updatedAt',
  'updatedBy',
  'createdBy',
  'deletedAt',
  'version',
  'storagePath',
  'fileHash',
  'checksum',
  'mimeType',
]);

function makeSyntheticReq(actor) {
  return { auth: { user: actor } };
}

function clampPageSize(raw, def = 5, max = 10) {
  if (raw === undefined || raw === null) return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) {
    throw invalid('pageSize', `pageSize phải là số nguyên từ 1 đến ${max}.`);
  }
  return n;
}

function requireUuid(value, field = 'id') {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    throw invalid(field, 'UUID không hợp lệ.');
  }
  return value;
}

function optionalUuid(value, field = 'id') {
  if (value === undefined || value === null || value === '') return undefined;
  return requireUuid(value, field);
}

function optionalString(value, field, maxLen = 120) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.includes('\0') || value.trim().length === 0 || value.trim().length > maxLen) {
    throw invalid(field, `Tham số ${field} không hợp lệ.`);
  }
  return value.trim();
}

function optionalIsoDate(value, field) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !DATE_RE.test(value)) {
    throw invalid(field, `Ngày ${field} phải có định dạng YYYY-MM-DD.`);
  }
  const d = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(d.valueOf()) || d.toISOString().slice(0, 10) !== value) {
    throw invalid(field, `Ngày ${field} không tồn tại.`);
  }
  return value;
}

function rejectUnknownArgs(args, allowedKeys) {
  if (args === undefined || args === null) return {};
  if (!isPlainObject(args)) {
    throw invalid(null, 'Tham số công cụ phải là đối tượng JSON.');
  }
  for (const key of Object.keys(args)) {
    if (!allowedKeys.includes(key)) {
      throw invalid(key, `Tham số ${key} không được hỗ trợ.`);
    }
  }
  return args;
}

function compactToolPayload(value) {
  if (value === null || value === undefined || value === '') return undefined;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map(item => compactToolPayload(item)).filter(item => item !== undefined);
  }
  if (typeof value === 'object') {
    const out = {};
    for (const [key, val] of Object.entries(value)) {
      if (NOISY_TOOL_KEYS.has(key)) continue;
      if (
        key === 'meta' &&
        val &&
        typeof val === 'object' &&
        !Array.isArray(val) &&
        Object.hasOwn(val, 'total') &&
        val.total !== undefined &&
        val.total !== null
      ) {
        out.meta = { total: val.total };
        continue;
      }
      const compacted = compactToolPayload(val);
      if (compacted !== undefined) {
        out[key] = compacted;
      }
    }
    return out;
  }
  return value;
}

function truncateToolData(data) {
  const cleaned = compactToolPayload(data);
  const safeData = cleaned === undefined ? null : cleaned;
  const serialized = JSON.stringify(safeData);
  if (serialized.length <= MAX_TOOL_RESULT_CHARS) return safeData;
  return {
    truncated: true,
    note: 'Kết quả quá dài nên đã được rút gọn bớt. Hãy lọc cụ thể hơn nếu cần.',
    preview: serialized.slice(0, MAX_TOOL_RESULT_CHARS - 200),
  };
}

function requireService(svc, name) {
  if (!svc) {
    throw new ApiError(503, 'SERVICE_UNAVAILABLE', `Dịch vụ ${name} hiện chưa sẵn sàng.`);
  }
  return svc;
}

function createChatTools({ policies, services }) {
  if (!policies || !services) {
    throw new TypeError('policies and services are required for createChatTools');
  }
  const {
    reportingService,
    orderService,
    vehicleService,
    customerService,
    registrationService,
    paymentService,
    refundService,
    financeService,
    approvalWorkflow,
    deletionService,
    proposalService,
    fordOrderService,
    documentService,
    handoverService,
    dealService,
    approvalService,
  } = services;

  const hasAnyRole = (actorCtx, roles) => roles.some(r => actorCtx.roleSet.has(r));

  const definitions = [
    {
      name: 'search_business_guides',
      description: 'Workflow guides.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
        },
        required: ['query'],
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['query'],
      async run({ args, actorCtx }) {
        const query = optionalString(args.query, 'query', 200);
        if (!query) throw invalid('query', 'Cần từ khóa tra cứu hướng dẫn.');
        const guides = searchKnowledge(actorCtx.roleSet, query, { limit: 3 });
        return {
          data: {
            found: guides.length > 0,
            count: guides.length,
            guides: guides.map(g => ({ title: g.title, content: g.content })),
          },
          sources: guides.map(g => ({ title: g.title, reference: g.reference })),
        };
      },
    },
    {
      name: 'get_dashboard_summary',
      description: 'Dashboard.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['from', 'to'],
      async run({ args, actor }) {
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        const q = {};
        if (from) q.from = from;
        if (to) q.to = to;
        const data = await requireService(reportingService, 'reporting').dashboard(actor, q);
        return {
          data,
          sources: [{ title: 'Tổng quan bàn làm việc theo quyền', reference: 'GET /api/v1/dashboard' }],
        };
      },
    },
    {
      name: 'search_records',
      description: 'Search.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          types: { type: 'string', description: 'order,customer,vehicle,model' },
          pageSize: { type: 'integer' },
        },
        required: ['q'],
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['q', 'types', 'pageSize'],
      async run({ args, actor }) {
        const q = optionalString(args.q, 'q', 100);
        if (!q) throw invalid('q', 'Cần từ khóa tìm kiếm.');
        const pageSize = clampPageSize(args.pageSize, 5, 10);
        const types = optionalString(args.types, 'types', 80);
        const res = await requireService(reportingService, 'reporting').search(actor, {
          q,
          ...(types ? { types } : {}),
          page: '1',
          pageSize: String(pageSize),
        });
        return {
          data: res,
          sources: [{ title: 'Tìm kiếm dữ liệu theo quyền', reference: 'GET /api/v1/search' }],
        };
      },
    },
    {
      name: 'get_personal_sales_stats',
      description: 'Own Sale monthly/quarterly stats.',
      parameters: {
        type: 'object',
        properties: {
          period: { type: 'string', description: 'month|quarter' },
          year: { type: 'integer' },
          month: { type: 'integer' },
          quarter: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.has('sale'),
      allowedArgs: ['period', 'year', 'month', 'quarter'],
      async run({ args, actor }) {
        const q = {};
        if (args.period !== undefined) q.period = String(args.period);
        if (args.year !== undefined) q.year = String(args.year);
        if (args.month !== undefined) q.month = String(args.month);
        if (args.quarter !== undefined) q.quarter = String(args.quarter);
        const data = await requireService(reportingService, 'reporting').personalSalesStats(actor, q);
        return {
          data,
          sources: [{ title: 'Thống kê cá nhân Sale', reference: 'GET /api/v1/reports/sales/personal' }],
        };
      },
    },
    {
      name: 'get_sales_report',
      description: 'Delivered sales.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'admin', 'sale']),
      allowedArgs: ['from', 'to'],
      async run({ args, actor }) {
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        const q = {};
        if (from) q.from = from;
        if (to) q.to = to;
        const data = await requireService(reportingService, 'reporting').salesReport(actor, q);
        return {
          data,
          sources: [{ title: 'Báo cáo giá bán xe đã giao', reference: 'GET /api/v1/reports/sales' }],
        };
      },
    },
    {
      name: 'get_operations_report',
      description: 'Ops report.',
      parameters: {
        type: 'object',
        properties: {
          from: { type: 'string' },
          to: { type: 'string' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.has('manager'),
      allowedArgs: ['from', 'to'],
      async run({ args, actor }) {
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        const q = {};
        if (from) q.from = from;
        if (to) q.to = to;
        const data = await requireService(reportingService, 'reporting').operationsReport(actor, q);
        return {
          data,
          sources: [{ title: 'Báo cáo vận hành đại lý', reference: 'GET /api/v1/reports/operations' }],
        };
      },
    },
    {
      name: 'list_orders',
      description: 'List orders.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          status: { type: 'string' },
          purchaseType: { type: 'string', description: 'cash|bank_loan' },
          from: { type: 'string' },
          to: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['q', 'status', 'purchaseType', 'from', 'to', 'pageSize'],
      async run({ args, actor }) {
        const p = await policies.orders.resolvePolicy(makeSyntheticReq(actor), 'list');
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const kw = optionalString(args.q, 'q', 100);
        const status = optionalString(args.status, 'status', 50);
        const purchaseType = optionalString(args.purchaseType, 'purchaseType', 20);
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        if (kw) q.q = kw;
        if (status) q.status = status;
        if (purchaseType) q.purchaseType = purchaseType;
        if (from) q.from = from;
        if (to) q.to = to;

        const res = await requireService(orderService, 'orders').list(p, q);
        const rows = (res.data || []).map(row => ({
          id: row.id,
          orderCode: row.orderCode,
          status: row.status,
          purchaseType: row.purchaseType,
          customerName: row.customerName ?? null,
          variantName: row.variantName ?? null,
          colorName: row.colorName ?? null,
          saleName: row.saleName ?? null,
          estimatedDeliveryDate: row.estimatedDeliveryDate ?? null,
          createdAt: row.createdAt,
          ...(p.canViewPrice && row.salePrice !== undefined ? { salePrice: row.salePrice } : {}),
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách đơn hàng theo quyền', reference: 'GET /api/v1/orders' }],
        };
      },
    },
    {
      name: 'get_order_summary',
      description: 'Order summary.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
        },
        required: ['orderId'],
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['orderId'],
      async run({ args, actor }) {
        const orderId = requireUuid(args.orderId, 'orderId');
        const p = await policies.orders.resolvePolicy(makeSyntheticReq(actor), 'summary');
        const summary = await requireService(orderService, 'orders').summary(p, orderId);
        return {
          data: summary,
          sources: [{
            title: `Tổng hợp đơn hàng ${summary?.order?.orderCode || orderId}`,
            reference: `GET /api/v1/orders/${orderId}/summary`,
          }],
        };
      },
    },
    {
      name: 'get_order_payment_summary',
      description: 'Order payments.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
        },
        required: ['orderId'],
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'accountant', 'sale']),
      allowedArgs: ['orderId'],
      async run({ args, actor }) {
        const orderId = requireUuid(args.orderId, 'orderId');
        const p = await policies.orders.resolvePolicy(makeSyntheticReq(actor), 'paymentSummary');
        const data = await requireService(orderService, 'orders').paymentSummary(p, orderId);
        return {
          data,
          sources: [{ title: 'Tổng hợp thanh toán & công nợ đơn hàng', reference: `GET /api/v1/orders/${orderId}/payment-summary` }],
        };
      },
    },
    {
      name: 'get_vehicle_stock',
      description: 'Stock.',
      parameters: {
        type: 'object',
        properties: {},
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: [],
      async run({ actor }) {
        const stock = await requireService(vehicleService, 'vehicles').stock(actor, {});
        return {
          data: {
            asOf: stock?.asOf ?? null,
            summary: stock?.summary ?? stock,
            ...(Array.isArray(stock?.items) ? { itemCount: stock.items.length } : {}),
          },
          sources: [{ title: 'Tổng hợp tồn kho xe', reference: 'GET /api/v1/vehicles/stock' }],
        };
      },
    },
    {
      name: 'list_vehicles',
      description: 'List vehicles.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          availabilityStatus: { type: 'string', description: 'available|held|incoming|sold' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['q', 'availabilityStatus', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const kw = optionalString(args.q, 'q', 100);
        const avail = optionalString(args.availabilityStatus, 'availabilityStatus', 40);
        if (kw) q.q = kw;
        if (avail) q.availabilityStatus = avail;
        const res = await requireService(vehicleService, 'vehicles').list(actor, 'vehicles', q);
        const rows = (res.data || []).map(v => ({
          id: v.id,
          internalCode: v.internalCode ?? null,
          vin: v.vin ?? null,
          modelYear: v.modelYear ?? null,
          sourceStatus: v.sourceStatus ?? null,
          availabilityStatus: v.availabilityStatus ?? null,
          hasActiveClaim: v.hasActiveClaim ?? null,
          estimatedArrivalDate: v.estimatedArrivalDate ?? null,
          location: v.location ?? null,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách xe theo quyền', reference: 'GET /api/v1/vehicles' }],
        };
      },
    },
    {
      name: 'list_customers',
      description: 'Customers.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          customerType: { type: 'string', description: 'individual|company' },
          careStatus: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['sale', 'manager', 'accountant', 'admin', 'registration']),
      allowedArgs: ['q', 'customerType', 'careStatus', 'pageSize'],
      async run({ args, actor }) {
        const p = await policies.customers.resolvePolicy(makeSyntheticReq(actor), 'list');
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const kw = optionalString(args.q, 'q', 100);
        const customerType = optionalString(args.customerType, 'customerType', 20);
        const careStatus = optionalString(args.careStatus, 'careStatus', 32);
        if (kw) q.q = kw;
        if (customerType) q.customerType = customerType;
        if (careStatus) q.careStatus = careStatus;

        const res = await requireService(customerService, 'customers').list(p, q);
        // Strip high-sensitivity identifiers (CCCD/MST) before sending to LLM provider.
        const rows = (res.data || []).map(c => ({
          id: c.id,
          customerType: c.customerType,
          legalName: c.legalName,
          careStatus: c.careStatus ?? null,
          ...(c.phone !== undefined ? { phone: c.phone } : {}),
          ...(c.address !== undefined ? { address: c.address } : {}),
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách khách hàng theo quyền', reference: 'GET /api/v1/customers' }],
        };
      },
    },
    {
      name: 'list_deals',
      description: 'Deals.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          status: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'admin', 'sale']),
      allowedArgs: ['q', 'status', 'from', 'to', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const kw = optionalString(args.q, 'q', 30);
        const status = optionalString(args.status, 'status', 50);
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        if (kw) q.q = kw;
        if (status) q.status = status;
        if (from) q.from = from;
        if (to) q.to = to;

        const res = await requireService(dealService, 'deals').list(actor.id, q);
        const rows = (res.data || []).map(d => ({
          id: d.id,
          status: d.status,
          customerId: d.customerId,
          assignedSaleId: d.assignedSaleId,
          interestedVariantId: d.interestedVariantId ?? null,
          closedReason: d.closedReason ?? null,
          createdAt: d.createdAt,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách giao dịch (Deals) theo quyền', reference: 'GET /api/v1/deals' }],
        };
      },
    },
    {
      name: 'list_registration_cases',
      description: 'Registrations.',
      parameters: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          status: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx =>
        !actorCtx.roleSet.has('admin') &&
        hasAnyRole(actorCtx, ['manager', 'registration', 'sale']),
      allowedArgs: ['q', 'status', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const kw = optionalString(args.q, 'q', 100);
        const status = optionalString(args.status, 'status', 50);
        if (kw) q.q = kw;
        if (status) q.status = status;

        const res = await requireService(registrationService, 'registration').list(actor, q);
        const rows = (res.data || []).map(r => ({
          id: r.id,
          orderId: r.orderId,
          orderCode: r.orderCode ?? null,
          customerName: r.customerName ?? null,
          vin: r.vin ?? null,
          vehicleInternalCode: r.vehicleInternalCode ?? null,
          status: r.status,
          estimatedCompletionDate: r.estimatedCompletionDate ?? null,
          licensePlate: r.licensePlate ?? null,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Hồ sơ đăng ký biển số theo quyền', reference: 'GET /api/v1/registration-cases' }],
        };
      },
    },
    {
      name: 'list_payment_requests',
      description: 'Payments.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending|confirmed|rejected' },
          paymentType: { type: 'string', description: 'deposit|full|installment|customer_equity|bank_disbursement' },
          orderId: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['accountant', 'manager', 'sale']),
      allowedArgs: ['status', 'paymentType', 'orderId', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 40);
        const paymentType = optionalString(args.paymentType, 'paymentType', 50);
        const orderId = optionalUuid(args.orderId, 'orderId');
        if (status) q.status = status;
        if (paymentType) q.paymentType = paymentType;
        if (orderId) q.orderId = orderId;

        const res = await requireService(paymentService, 'payments').list(actor.id, q);
        const rows = (res.data || []).map(r => ({
          id: r.id,
          orderId: r.orderId,
          paymentType: r.paymentType,
          amount: r.amount,
          paymentDate: r.paymentDate ?? null,
          method: r.method ?? null,
          status: r.status,
          note: r.note ?? null,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách yêu cầu thanh toán theo quyền', reference: 'GET /api/v1/payment-requests' }],
        };
      },
    },
    {
      name: 'list_refund_requests',
      description: 'Refunds.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending|approved|rejected|completed' },
          q: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'accountant', 'sale']),
      allowedArgs: ['status', 'q', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 30);
        const kw = optionalString(args.q, 'q', 100);
        if (status) q.status = status;
        if (kw) q.q = kw;

        const res = await requireService(refundService, 'refunds').listQueue(actor.id, q);
        const rows = (res.data || []).map(r => ({
          id: r.id,
          orderId: r.orderId,
          orderCode: r.orderCode ?? null,
          saleName: r.saleName ?? null,
          amount: r.amount,
          status: r.status,
          reason: r.reason ?? null,
          decisionReason: r.decisionReason ?? null,
          decidedAt: r.decidedAt ?? null,
          completedAt: r.completedAt ?? null,
          createdAt: r.createdAt ?? null,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Hàng chờ hoàn tiền theo quyền', reference: 'GET /api/v1/refund-requests' }],
        };
      },
    },
    {
      name: 'get_order_loan',
      description: 'Order loan.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
        },
        required: ['orderId'],
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['accountant', 'manager', 'sale']),
      allowedArgs: ['orderId'],
      async run({ args, actor }) {
        const orderId = requireUuid(args.orderId, 'orderId');
        const res = await requireService(financeService, 'finance').getLoan(actor.id, orderId);
        const loan = res?.data
          ? {
              id: res.data.id,
              orderId: res.data.orderId,
              bankName: res.data.bankName ?? null,
              status: res.data.status,
              approvalNoticeDate: res.data.approvalNoticeDate ?? null,
              expectedFinancedAmount: res.data.expectedFinancedAmount ?? null,
              note: res.data.note ?? null,
            }
          : null;
        return {
          data: { loan },
          sources: [{ title: 'Hồ sơ vay ngân hàng theo đơn', reference: `GET /api/v1/orders/${orderId}/loan` }],
        };
      },
    },
    {
      name: 'list_invoice_requests',
      description: 'Invoices.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
          status: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['accountant', 'manager', 'sale']),
      allowedArgs: ['orderId', 'status', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const orderId = optionalUuid(args.orderId, 'orderId');
        const status = optionalString(args.status, 'status', 40);
        if (orderId) q.orderId = orderId;
        if (status) q.status = status;

        const res = await requireService(financeService, 'finance').listRequests(actor.id, q);
        return {
          data: res,
          sources: [{ title: 'Danh sách yêu cầu xuất hóa đơn GTGT', reference: 'GET /api/v1/invoice-requests' }],
        };
      },
    },
    {
      name: 'list_order_approval_queue',
      description: 'Approvals (1Acc,2Adm,3Mgr).',
      parameters: {
        type: 'object',
        properties: {
          step: { type: 'string', description: '1|2|3' },
          q: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['accountant', 'admin', 'manager']),
      allowedArgs: ['step', 'q', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        if (args.step !== undefined && args.step !== null && args.step !== '') {
          const stepStr = String(args.step).trim();
          if (!['1', '2', '3'].includes(stepStr)) {
            throw invalid('step', 'Bước duyệt phải là 1, 2 hoặc 3.');
          }
          q.step = stepStr;
        }
        const kw = optionalString(args.q, 'q', 100);
        if (kw) q.q = kw;

        const res = await requireService(approvalWorkflow, 'order-workflow').listQueue(actor.id, q);
        return {
          data: res,
          sources: [{ title: 'Hàng chờ duyệt đơn 3 bước', reference: 'GET /api/v1/orders/approval-queue' }],
        };
      },
    },
    {
      name: 'list_order_deletions',
      description: 'Deletions.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending|approved|rejected' },
          q: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'sale']),
      allowedArgs: ['status', 'q', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 30);
        const kw = optionalString(args.q, 'q', 100);
        if (status) q.status = status;
        if (kw) q.q = kw;

        const res = await requireService(deletionService, 'order-deletions').listQueue(actor.id, q);
        return {
          data: res,
          sources: [{ title: 'Hàng chờ yêu cầu xóa đơn', reference: 'GET /api/v1/order-deletion-requests' }],
        };
      },
    },
    {
      name: 'list_vehicle_proposals',
      description: 'Proposals.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending|exception_pending|approved|rejected|cancelled' },
          q: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['admin', 'manager']),
      allowedArgs: ['status', 'q', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 30);
        const kw = optionalString(args.q, 'q', 100);
        if (status) q.status = status;
        if (kw) q.q = kw;

        const res = await requireService(proposalService, 'vehicle-proposals').list(actor.id, q);
        return {
          data: res,
          sources: [{ title: 'Đề xuất phân bổ xe FIFO', reference: 'GET /api/v1/vehicle-proposals' }],
        };
      },
    },
    {
      name: 'list_ford_orders',
      description: 'List Ford orders.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string' },
          q: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['admin', 'manager', 'accountant']),
      allowedArgs: ['status', 'q', 'from', 'to', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 40);
        const kw = optionalString(args.q, 'q', 100);
        const from = optionalIsoDate(args.from, 'from');
        const to = optionalIsoDate(args.to, 'to');
        if (status) q.status = status;
        if (kw) q.q = kw;
        if (from) q.from = from;
        if (to) q.to = to;

        const res = await requireService(fordOrderService, 'ford-orders').list(actor, q);
        const rows = (res.data || []).map(r => ({
          id: r.id,
          requestNumber: r.requestNumber,
          requestDate: r.requestDate,
          status: r.status,
          exportedAt: r.exportedAt ?? null,
          note: r.note ?? null,
        }));
        return {
          data: { data: rows, meta: res.meta },
          sources: [{ title: 'Danh sách phiếu đặt xe Ford', reference: 'GET /api/v1/ford-order-requests' }],
        };
      },
    },
    {
      name: 'list_order_documents',
      description: 'Order docs.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
        },
        required: ['orderId'],
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'accountant', 'admin', 'sale']),
      allowedArgs: ['orderId'],
      async run({ args, actor }) {
        const orderId = requireUuid(args.orderId, 'orderId');
        const p = await policies.documents.resolvePolicy(makeSyntheticReq(actor), 'listDocuments');
        const rows = await requireService(documentService, 'documents').listDocuments(p, orderId);
        return {
          data: { documents: rows },
          sources: [{ title: 'Danh sách hợp đồng & chứng từ đơn hàng', reference: `GET /api/v1/orders/${orderId}/documents` }],
        };
      },
    },
    {
      name: 'get_order_handover',
      description: 'Handover.',
      parameters: {
        type: 'object',
        properties: {
          orderId: { type: 'string' },
        },
        required: ['orderId'],
      },
      isAllowed: actorCtx => hasAnyRole(actorCtx, ['manager', 'admin', 'sale']),
      allowedArgs: ['orderId'],
      async run({ args, actor }) {
        const orderId = requireUuid(args.orderId, 'orderId');
        const svc = requireService(handoverService, 'handovers');
        const pGet = await policies.handovers.resolvePolicy(makeSyntheticReq(actor), 'get');
        const res = await svc.byOrder(pGet, orderId);
        const handover = res?.data || null;
        let readiness = null;
        if (handover && handover.id) {
          try {
            const pReadiness = await policies.handovers.resolvePolicy(makeSyntheticReq(actor), 'readiness');
            readiness = await svc.readiness(pReadiness, actor.id, handover.id);
          } catch (err) {
            if (err instanceof ApiError) {
              readiness = { ready: false, errorCode: err.code, message: err.message };
            } else {
              readiness = null;
            }
          }
        }
        return {
          data: { handover, readiness },
          sources: [{ title: 'Trạng thái & điều kiện bàn giao xe', reference: `GET /api/v1/orders/${orderId}/handover` }],
        };
      },
    },
    {
      name: 'list_exception_approvals',
      description: 'Exceptions.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', description: 'pending|approved|rejected' },
          requestType: { type: 'string' },
          orderId: { type: 'string' },
          pageSize: { type: 'integer' },
        },
      },
      isAllowed: actorCtx => actorCtx.roleSet.size > 0,
      allowedArgs: ['status', 'requestType', 'orderId', 'pageSize'],
      async run({ args, actor }) {
        const q = {
          page: '1',
          pageSize: String(clampPageSize(args.pageSize, 5, 10)),
        };
        const status = optionalString(args.status, 'status', 40);
        const requestType = optionalString(args.requestType, 'requestType', 50);
        const orderId = optionalUuid(args.orderId, 'orderId');
        if (status) q.status = status;
        if (requestType) q.requestType = requestType;
        if (orderId) q.orderId = orderId;

        const res = await requireService(approvalService, 'approvals').list(actor.id, q);
        return {
          data: res,
          sources: [{ title: 'Danh sách yêu cầu duyệt ngoại lệ', reference: 'GET /api/v1/approvals' }],
        };
      },
    },
  ];

  const byName = new Map(definitions.map(d => [d.name, d]));

  function getDeclarationsForActor(actorCtx) {
    if (!actorCtx || !(actorCtx.roleSet instanceof Set) || actorCtx.roleSet.size === 0) {
      return [];
    }
    return definitions
      .filter(def => def.isAllowed(actorCtx))
      .map(def => ({
        name: def.name,
        description: def.description,
        parameters: def.parameters,
      }));
  }

  function listMetadata() {
    return definitions.map(def => ({
      name: def.name,
      readOnly: true,
      description: def.description,
      allowedArgs: [...def.allowedArgs],
    }));
  }

  async function execute({ toolName, args, actor, actorCtx }) {
    const def = byName.get(toolName);
    if (!def || !def.isAllowed(actorCtx)) {
      return {
        ok: false,
        errorCode: 'TOOL_NOT_ALLOWED',
        message: 'Công cụ không tồn tại, không thuộc chế độ chỉ đọc hoặc không nằm trong quyền của tài khoản.',
      };
    }
    try {
      const cleanArgs = rejectUnknownArgs(args, def.allowedArgs);
      const result = await def.run({ args: cleanArgs, actor, actorCtx });
      return {
        ok: true,
        data: truncateToolData(result.data),
        sources: Array.isArray(result.sources) ? result.sources : [],
      };
    } catch (err) {
      if (err instanceof ApiError) {
        return {
          ok: false,
          errorCode: err.code || 'TOOL_ERROR',
          message: err.status === 403
            ? 'Tài khoản không đủ quyền truy cập dữ liệu này.'
            : (err.status === 404 ? 'Không tìm thấy dữ liệu phù hợp trong phạm vi quyền.' : err.message),
        };
      }
      return {
        ok: false,
        errorCode: 'TOOL_EXECUTION_FAILED',
        message: 'Không thể tra cứu dữ liệu từ công cụ lúc này.',
      };
    }
  }

  return {
    getDeclarationsForActor,
    listMetadata,
    execute,
  };
}

module.exports = { createChatTools };
