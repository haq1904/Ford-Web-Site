const { ApiError } = require('../../shared/errors');
const v = require('./validation');
const { TASK_KINDS } = require('./store');

const XLSX_CONTENT_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const REQUIRED_POLICY_METHODS = [
  'dashboardCapabilities',
  'searchScopes',
  'salesReportScope',
  'personalSalesStatsScope',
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
  'personalSalesStats',
  'stockByStatus',
];

const forbidden = (message = 'Khong du quyen.') => new ApiError(403, 'FORBIDDEN', message);

const PERSONAL_SALES_METRIC_DEFINITIONS = Object.freeze([
  Object.freeze({
    key: 'ordersCreated',
    label: 'Đơn tạo trong kỳ',
    description:
      'Đếm mọi sales_orders có sale_id là tài khoản Sale đang đăng nhập và created_at thuộc kỳ; không lọc theo trạng thái đơn.',
  }),
  Object.freeze({
    key: 'listedOrderAmount',
    label: 'Tổng giá trị giá bán của đơn tạo',
    description:
      'Tổng sale_price của các đơn tạo trong kỳ. Đây không phải doanh thu, tiền thực nhận hoặc hoa hồng.',
  }),
  Object.freeze({
    key: 'netReceipts',
    label: 'Thực thu ròng trong kỳ',
    description: 'Tiền được Kế toán xác nhận trong kỳ trừ tiền hoàn đã chi trong kỳ; bao gồm khoản dịch vụ đã thu, không bao gồm khoản vay chưa giải ngân.',
  }),
  Object.freeze({
    key: 'handoversDelivered',
    label: 'Bàn giao đã ghi nhận trong kỳ',
    description:
      "Đếm handovers của Sale có status = 'delivered' và handover_at thuộc kỳ.",
  }),
]);

const PERSONAL_SALES_UNCONFIGURED_METRICS = Object.freeze([
  Object.freeze({
    key: 'cancellations',
    label: 'Hủy đơn',
    status: 'not_configured',
    reason: 'Chưa có định nghĩa KPI hủy đơn được phê duyệt; báo cáo không suy diễn từ trạng thái đơn.',
  }),
  Object.freeze({
    key: 'transfers',
    label: 'Chuyển đơn hoặc chuyển Sale',
    status: 'not_configured',
    reason: 'Chưa có quy tắc nghiệp vụ được phê duyệt để phân bổ số liệu khi chuyển đơn hoặc chuyển Sale.',
  }),
  Object.freeze({
    key: 'refunds',
    label: 'Hoàn tiền hoặc điều chỉnh thanh toán',
    status: 'not_configured',
    reason: 'Chưa có định nghĩa KPI được phê duyệt cho hoàn tiền hoặc điều chỉnh thanh toán.',
  }),
]);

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
      (entry === 'createdBy' || (isPlainObject(entry) && entry.kind === 'createdBy'))
    ) {
      if (isPlainObject(entry) && entry.userId !== undefined && entry.userId !== actorId) {
        throw forbidden();
      }
      allowedTypes.push(type);
      scopes[type] = { kind: 'createdBy', userId: actorId };
      continue;
    }
    if (
      type === 'vehicle' &&
      (entry === 'saleAvailable' || entry === 'assignedRegistration'
        || (isPlainObject(entry) && ['saleAvailable', 'assignedRegistration'].includes(entry.kind)))
    ) {
      const kind = typeof entry === 'string' ? entry : entry.kind;
      if (isPlainObject(entry) && entry.userId !== undefined && entry.userId !== actorId) {
        throw forbidden();
      }
      allowedTypes.push(type);
      scopes[type] = { kind, userId: actorId };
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

function sumMoneyStrings(valuesList) {
  let total = 0n;
  for (const raw of valuesList) {
    const match = /^(-)?(\d+)(?:\.(\d{1,2}))?$/.exec(String(raw ?? '0.00').trim());
    if (!match) continue;
    const sign = match[1] ? -1n : 1n;
    total += sign * (BigInt(match[2]) * 100n + BigInt((match[3] || '').padEnd(2, '0')));
  }
  const neg = total < 0n;
  const abs = neg ? -total : total;
  return `${neg ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}

function createReportingService({
  db,
  store,
  policy,
  stockCalculator = null,
  computeCommission = null,
  exportXlsx = null,
  clock = () => new Date(),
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
    ['clock', clock],
  ]) {
    if (name === 'clock' && typeof fn !== 'function') {
      throw new TypeError(`${name} must be a function`);
    }
    if (name !== 'clock' && fn !== null && fn !== undefined && typeof fn !== 'function') {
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

    const rawResult = await store.salesReport(db, {
      scope: effectiveScope,
      from,
      to,
      saleId: effectiveSaleId,
    });
    const rawRows = Array.isArray(rawResult) ? rawResult : (Array.isArray(rawResult?.rows) ? rawResult.rows : []);
    const byModel = !Array.isArray(rawResult) && Array.isArray(rawResult?.byModel) ? rawResult.byModel : [];
    const byVariant = !Array.isArray(rawResult) && Array.isArray(rawResult?.byVariant) ? rawResult.byVariant : [];

    const rows = [];
    for (const row of rawRows) {
      const base = {
        saleId: row.saleId,
        saleName: row.saleName ?? null,
        orderCount: row.orderCount,
        completedVehicles: row.completedVehicles,
        salesAmount: row.salesAmount,
      };
      rows.push({
        ...base,
        commissionAmount: typeof computeCommission === 'function' ? await computeCommission(base) : null,
      });
    }

    const storeSummary = !Array.isArray(rawResult) && rawResult?.summary ? rawResult.summary : null;
    const deliveredVehicles = storeSummary
      ? Number(storeSummary.deliveredVehicles ?? 0)
      : rows.reduce((sum, r) => sum + Number(r.completedVehicles || 0), 0);
    const deliveredSalesAmount = storeSummary?.deliveredSalesAmount
      ? String(storeSummary.deliveredSalesAmount)
      : sumMoneyStrings(rows.map((r) => r.salesAmount));
    const missingCompletedAtCount = Number(storeSummary?.missingCompletedAtCount ?? 0);

    return {
      period: {
        from: from ?? null,
        to: to ?? null,
        timeZone: 'Asia/Ho_Chi_Minh',
      },
      summary: {
        deliveredVehicles,
        deliveredSalesAmount,
        missingCompletedAtCount,
        metricLabel: 'Tổng giá bán xe đã bàn giao',
        metricDisclaimer:
          'Tổng sale_price của các xe đã được Sale xác nhận bàn giao trong kỳ (giờ Việt Nam); không phải tiền thực thu, doanh thu kế toán hay hoa hồng.',
      },
      rows,
      byModel,
      byVariant,
      generatedAt: new Date().toISOString(),
    };
  }

  async function personalSalesStats(actor, query = {}) {
    const actorId = v.uuid(actor?.id, 'actor');
    // This is intentionally separate from the dealer-wide sales-report scope.
    // An account can be both a manager and a Sale: it keeps manager access to
    // the general report, while this endpoint must remain self-only.
    const scope = await policy.personalSalesStatsScope(actor);
    if (
      scope?.kind !== 'sale' ||
      typeof scope.userId !== 'string' ||
      scope.userId.toLowerCase() !== actorId.toLowerCase()
    ) {
      throw forbidden('Chi Sale duoc xem thong ke ca nhan cua minh.');
    }

    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.valueOf())) {
      throw new TypeError('clock must return a valid Date');
    }
    const period = v.validatePersonalSalesStatsQuery(query, now);
    const metrics = await store.personalSalesStats(db, {
      saleId: actorId,
      from: period.from,
      toExclusive: period.toExclusive,
    });

    return {
      period,
      scope: {
        kind: 'current_sale',
        saleId: actorId,
        description: 'Chỉ bao gồm dữ liệu thuộc tài khoản Sale đang đăng nhập.',
      },
      metrics,
      definitions: PERSONAL_SALES_METRIC_DEFINITIONS.map((definition) => ({ ...definition })),
      unconfiguredMetrics: PERSONAL_SALES_UNCONFIGURED_METRICS.map((metric) => ({ ...metric })),
      generatedAt: now.toISOString(),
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

    if (type === 'sales' && (await policy.salesReportScope(actor))?.kind !== 'all') {
      throw forbidden('Chi Admin va Giam doc duoc xuat bao cao doanh so.');
    }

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
    personalSalesStats,
    operationsReport,
    exportReport,
  };
}

module.exports = { createReportingService };
