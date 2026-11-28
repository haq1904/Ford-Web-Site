const { ApiError } = require('../../shared/errors');
const v = require('./validation');
const { TASK_KINDS } = require('./store');

const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const REQUIRED_POLICY_METHODS = [
  'dashboardCapabilities',
  'searchScopes',
  'salesReportScope',
  'canViewOperationsReport',
];
const REQUIRED_STORE_METHODS = [
  'stockSummary',
  'ordersByStatus',
  'pendingPayments',
  'overdueRegistrations',
  'myTasks',
  'search',
  'salesReport',
  'stockByStatus',
];

const forbidden = (message = 'Khong du quyen.') => new ApiError(403, 'FORBIDDEN', message);

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateCapabilities(caps) {
  if (!isPlainObject(caps)) throw forbidden();
  if (typeof caps.stock !== 'boolean') throw forbidden();
  if (!['all', 'sale', false].includes(caps.orders)) throw forbidden();
  if (!['all', 'sale', false].includes(caps.pendingPayments)) throw forbidden();
  if (!['all', 'sale', 'assigned', false].includes(caps.overdueRegistrations)) throw forbidden();
  if (
    !Array.isArray(caps.taskKinds) ||
    caps.taskKinds.some((kind) => typeof kind !== 'string' || !TASK_KINDS.includes(kind))
  ) {
    throw forbidden();
  }
  return caps;
}

function normalizeSearchScopes(actorId, requestedTypes, policyScopes) {
  if (!isPlainObject(policyScopes)) throw forbidden();

  const allowedTypes = [];
  const scopes = {};

  for (const type of requestedTypes) {
    const entry = policyScopes[type];
    if (entry === false || entry === null || entry === undefined) {
      continue;
    }
    if (entry === 'all' || (isPlainObject(entry) && entry.kind === 'all')) {
      allowedTypes.push(type);
      scopes[type] = { kind: 'all' };
      continue;
    }
    if (
      (type === 'order' || type === 'customer') &&
      (entry === 'sale' || (isPlainObject(entry) && entry.kind === 'sale'))
    ) {
      if (isPlainObject(entry) && entry.userId !== undefined && entry.userId !== actorId) {
        throw forbidden();
      }
      allowedTypes.push(type);
      scopes[type] = { kind: 'sale', userId: actorId };
      continue;
    }
    if (
      type === 'customer' &&
      isPlainObject(entry) &&
      entry.kind === 'createdBy'
    ) {
      if (entry.userId !== undefined && entry.userId !== actorId) {
        throw forbidden();
      }
      allowedTypes.push(type);
      scopes[type] = { kind: 'createdBy', userId: actorId };
      continue;
    }
    throw forbidden();
  }

  return { allowedTypes, scopes };
}

function sanitizeFilename(name, fallback) {
  if (typeof name !== 'string' || !name.trim()) return fallback;
  const cleaned = name.replace(/[\r\n"\\/]+/g, '_').trim();
  return cleaned || fallback;
}

function createReportingService({
  db,
  store,
  policy,
  stockCalculator = null,
  computeCommission = null,
  exportXlsx = null,
}) {
  if (
    !db ||
    typeof db.query !== 'function' ||
    !store ||
    REQUIRED_STORE_METHODS.some((m) => typeof store[m] !== 'function') ||
    !policy ||
    REQUIRED_POLICY_METHODS.some((m) => typeof policy[m] !== 'function')
  ) {
    throw new TypeError('Reporting db, store, and explicit policy callbacks are required');
  }
  for (const [name, fn] of [
    ['stockCalculator', stockCalculator],
    ['computeCommission', computeCommission],
    ['exportXlsx', exportXlsx],
  ]) {
    if (fn !== null && fn !== undefined && typeof fn !== 'function') {
      throw new TypeError(`${name} must be a function when provided`);
    }
  }

  async function dashboard(actor, query = {}) {
    const actorId = v.uuid(actor?.id, 'actor');
    const { from, to } = v.validateDashboardQuery(query);
    const caps = validateCapabilities(await policy.dashboardCapabilities(actor));

    const result = {};

    if (caps.stock) {
      if (typeof stockCalculator === 'function') {
        result.stock = await stockCalculator(db, { actor });
      } else {
        const summary = await store.stockSummary(db);
        result.stock = {
          available: null,
          incoming: null,
          held: null,
          delivered: summary.delivered,
          asOf: summary.asOf,
        };
      }
    }

    if (caps.orders !== false) {
      const scope = caps.orders === 'all' ? { kind: 'all' } : { kind: 'sale', userId: actorId };
      result.ordersByStatus = await store.ordersByStatus(db, { scope, from, to });
    }

    if (caps.pendingPayments !== false) {
      const scope =
        caps.pendingPayments === 'all' ? { kind: 'all' } : { kind: 'sale', userId: actorId };
      result.pendingPayments = await store.pendingPayments(db, { scope, from, to });
    }

    if (caps.overdueRegistrations !== false) {
      const scope =
        caps.overdueRegistrations === 'all'
          ? { kind: 'all' }
          : { kind: caps.overdueRegistrations, userId: actorId };
      result.overdueRegistrations = await store.overdueRegistrations(db, { scope });
    }

    result.myTasks = await store.myTasks(db, {
      actorId,
      taskKinds: caps.taskKinds,
      limit: 20,
    });

    return result;
  }

  async function search(actor, query = {}) {
    const actorId = v.uuid(actor?.id, 'actor');
    const params = v.validateSearchParams(query);
    const policyScopes = await policy.searchScopes(actor);
    const { allowedTypes, scopes } = normalizeSearchScopes(actorId, params.types, policyScopes);

    if (!allowedTypes.length) {
      return {
        data: [],
        meta: {
          page: params.page,
          pageSize: params.pageSize,
          total: 0,
          totalPages: 0,
        },
      };
    }

    const { rows, total } = await store.search(db, {
      q: params.q,
      allowedTypes,
      scopes,
      page: params.page,
      pageSize: params.pageSize,
    });

    return {
      data: rows,
      meta: {
        page: params.page,
        pageSize: params.pageSize,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / params.pageSize),
      },
    };
  }

  async function salesReport(actor, query = {}) {
    const actorId = v.uuid(actor?.id, 'actor');
    const { from, to, saleId } = v.validateSalesReportQuery(query);
    const scope = await policy.salesReportScope(actor);

    let effectiveScope;
    let effectiveSaleId = saleId ?? null;

    if (scope?.kind === 'sale') {
      if (typeof scope.userId !== 'string' || scope.userId.toLowerCase() !== actorId.toLowerCase()) {
        throw forbidden();
      }
      if (saleId !== undefined && saleId.toLowerCase() !== scope.userId.toLowerCase()) {
        throw forbidden('Khong du quyen xem bao cao cua nhan vien khac.');
      }
      effectiveScope = { kind: 'sale', userId: scope.userId };
      effectiveSaleId = scope.userId;
    } else if (scope?.kind === 'all') {
      effectiveScope = { kind: 'all' };
    } else {
      throw forbidden();
    }

    const rawRows = await store.salesReport(db, {
      scope: effectiveScope,
      from,
      to,
      saleId: effectiveSaleId,
    });

    const rows = [];
    for (const row of rawRows) {
      const base = {
        saleId: row.saleId,
        orderCount: row.orderCount,
        completedVehicles: row.completedVehicles,
        salesAmount: row.salesAmount,
      };
      rows.push({
        ...base,
        commissionAmount: typeof computeCommission === 'function' ? await computeCommission(base) : null,
      });
    }

    return {
      rows,
      generatedAt: new Date().toISOString(),
    };
  }

  async function operationsReport(actor, query = {}) {
    v.uuid(actor?.id, 'actor');
    const { from, to } = v.validateOperationsReportQuery(query);
    if ((await policy.canViewOperationsReport(actor)) !== true) {
      throw forbidden();
    }

    const allScope = { kind: 'all' };
    const [stockByStatus, ordersByStatus, pendingPayments, overdueRegistrations] = await Promise.all([
      store.stockByStatus(db),
      store.ordersByStatus(db, { scope: allScope, from, to }),
      store.pendingPayments(db, { scope: allScope, from, to }),
      store.overdueRegistrations(db, { scope: allScope }),
    ]);

    return {
      stockByStatus,
      ordersByStatus,
      pendingPayments,
      overdueRegistrations,
      generatedAt: new Date().toISOString(),
    };
  }

  async function exportReport(actor, type, query = {}) {
    v.uuid(actor?.id, 'actor');
    v.requireExportReportType(type);

    const data =
      type === 'sales' ? await salesReport(actor, query) : await operationsReport(actor, query);

    if (typeof exportXlsx !== 'function') {
      throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Chua cau hinh xuat bao cao XLSX.');
    }

    const exported = await exportXlsx({ type, data, query, actor });
    const defaultFilename = `${type}-report.xlsx`;
    if (Buffer.isBuffer(exported)) {
      return {
        buffer: exported,
        filename: defaultFilename,
        contentType: XLSX_CONTENT_TYPE,
      };
    }
    if (!exported || !Buffer.isBuffer(exported.buffer)) {
      throw new TypeError('exportXlsx must return a Buffer or { buffer, filename, contentType }');
    }

    return {
      buffer: exported.buffer,
      filename: sanitizeFilename(exported.filename, defaultFilename),
      contentType:
        typeof exported.contentType === 'string' && exported.contentType.trim()
          ? exported.contentType
          : XLSX_CONTENT_TYPE,
    };
  }

  return {
    dashboard,
    search,
    salesReport,
    operationsReport,
    exportReport,
  };
}

module.exports = { createReportingService };
