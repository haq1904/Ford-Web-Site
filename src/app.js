const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createAuthRouter, createAuthMiddleware } = require('./modules/auth/router');
const { createAuthService } = require('./modules/auth/service');
const { createApiRouter } = require('./api');
const { ApiError } = require('./shared/errors');
const { normalizeUiRole, normalizeUiRoles, computeCapabilities } = require('./shared/ui-capabilities');
const { getSellerProfile, formatSellerRepresentative, formatSellerBankInfo } = require('./modules/contracts/seller-profile');

const PRINT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeSidebarRole(role) {
  return normalizeUiRole(role);
}

function createOrderPrintLoader({ db }) {
  async function canAccessOrderPrint(auth, orderId) {
    if (!db || !auth?.authenticated) return { allowed: false, status: 401 };
    const roles = Array.isArray(auth.roles) ? auth.roles : [];
    const { rows } = await db.query('SELECT * FROM public.sales_orders WHERE id = $1', [orderId]);
    const order = rows[0];
    if (!order) return { allowed: false, status: 404 };
    if (roles.some(r => ['admin', 'ketoan', 'quanly'].includes(r))) {
      return { allowed: true, order, roles };
    }
    if (roles.includes('sale') && order.sale_id === auth.userId) {
      return { allowed: true, order, roles };
    }
    if (roles.includes('dangky')) {
      const reg = await db.query(
        'SELECT 1 FROM public.registration_cases WHERE order_id = $1 LIMIT 1',
        [orderId]
      );
      if (reg.rowCount > 0) return { allowed: true, order, roles };
    }
    return { allowed: false, status: 404 };
  }

  return async function loadPrintData(kind, rawId, ssrAuth) {
    if (!db || !rawId || !PRINT_UUID_RE.test(rawId)) return { status: 200, data: null };

    if (kind === 'ford-order') {
      const { rows } = await db.query(
        `SELECT r.*, u.full_name AS requested_by_name
         FROM public.ford_order_requests r
         LEFT JOIN public.users u ON u.id = r.created_by
         WHERE r.id = $1`,
        [rawId]
      );
      const fr = rows[0];
      if (!fr) return { status: 404, data: null };
      if (fr.status !== 'approved') return { status: 409, data: null };
      const itemsRes = await db.query(
        `SELECT i.*, vv.model_code AS variant_code, vv.name AS variant_name, c.name AS color_name
         FROM public.ford_order_request_items i
         LEFT JOIN public.vehicle_variants vv ON vv.id = i.variant_id
         LEFT JOIN public.colors c ON c.id = i.color_id
         WHERE i.request_id = $1
         ORDER BY i.created_at, i.id`,
        [rawId]
      );
      return {
        status: 200,
        data: {
          fordOrder: {
            id: fr.id,
            requestCode: fr.request_number,
            requestedDate: fr.request_date ? String(fr.request_date).slice(0, 10) : null,
            createdAt: fr.created_at instanceof Date ? fr.created_at.toISOString() : fr.created_at,
            exportedAt: fr.exported_at ? (fr.exported_at instanceof Date ? fr.exported_at.toISOString() : fr.exported_at) : null,
            status: fr.status,
            bankName: fr.bank_details || null,
            requestedByName: fr.requested_by_name || null,
          },
          items: itemsRes.rows.map(it => ({
            variantId: it.variant_id,
            variantCode: it.variant_code || it.model_code_snapshot,
            variantName: it.variant_name || it.model_description_snapshot,
            colorCode: it.color_code_snapshot,
            colorName: it.color_name || it.color_description_snapshot,
            quantity: it.quantity,
            wsPrice: it.ws_price !== null && it.ws_price !== undefined ? String(it.ws_price) : null,
            totalAmount: it.line_total !== null && it.line_total !== undefined ? String(it.line_total) : null,
            note: it.note || null,
          })),
        },
      };
    }

    const access = await canAccessOrderPrint(ssrAuth, rawId);
    if (!access.allowed) return { status: access.status, data: null };
    const { order, roles } = access;
    const perms = Array.isArray(ssrAuth.permissions) ? ssrAuth.permissions : [];
    const isSaleOwner = roles.includes('sale') && order.sale_id === ssrAuth.userId;
    const isStaffWithOrderScope = roles.some(r => ['admin', 'ketoan', 'quanly'].includes(r));
    // A registration assignment does not grant another Sale's financial fields,
    // even when the same account also holds the Sale role.
    const canViewPrice = isSaleOwner || isStaffWithOrderScope;
    const canViewFinance = isSaleOwner || roles.some(r => ['ketoan', 'quanly'].includes(r));
    const canViewCustomerContact = isSaleOwner || isStaffWithOrderScope;
    const canViewSensitiveId = isSaleOwner || (isStaffWithOrderScope && perms.includes('customers.view_sensitive'));

    const [custRes, varRes, colRes, allocRes, holdVehRes, saleRes, loanRes, payRes, docRes, itemsRes, regRes, hoRes] = await Promise.all([
      db.query('SELECT * FROM public.customers WHERE id = $1', [order.customer_id]),
      db.query('SELECT * FROM public.vehicle_variants WHERE id = $1', [order.variant_id]),
      db.query('SELECT * FROM public.colors WHERE id = $1', [order.color_id]),
      db.query(
        `SELECT v.* FROM public.vehicle_allocations va
         JOIN public.vehicles v ON v.id = va.vehicle_id
         WHERE va.order_id = $1 AND va.released_at IS NULL
         ORDER BY va.allocated_at DESC NULLS LAST, va.created_at DESC LIMIT 1`,
        [order.id]
      ),
      db.query(
        `SELECT v.* FROM public.vehicle_holds vh
         JOIN public.vehicles v ON v.id = vh.vehicle_id
         WHERE vh.order_id = $1 AND vh.ended_at IS NULL
         ORDER BY vh.started_at DESC LIMIT 1`,
        [order.id]
      ),
      db.query('SELECT id, username, full_name FROM public.users WHERE id = $1', [order.sale_id]),
      canViewFinance
        ? db.query('SELECT bank_name, status, expected_financed_amount::numeric(18,2)::text AS expected_financed_amount FROM public.bank_loans WHERE order_id = $1 LIMIT 1', [order.id])
        : Promise.resolve({ rows: [] }),
      canViewFinance
        ? db.query(
            `SELECT id, payment_type, amount::numeric(18,2)::text AS amount, payment_date, method, status, note
             FROM public.payment_requests
             WHERE order_id = $1 AND status IN ('confirmed', 'pending')
             ORDER BY CASE WHEN status = 'confirmed' THEN 0 ELSE 1 END,
                      CASE WHEN payment_type = 'deposit' THEN 0 ELSE 1 END,
                      created_at ASC
             LIMIT 1`,
            [order.id]
          )
        : Promise.resolve({ rows: [] }),
      db.query(
        `SELECT d.id, d.document_number, d.document_type, d.status,
                dv.version_number, dv.template_code, dv.is_signed, dv.data_snapshot
         FROM public.documents d
         LEFT JOIN LATERAL (
           SELECT version_number, template_code, is_signed, data_snapshot
           FROM public.document_versions
           WHERE document_id = d.id
           ORDER BY version_number DESC
           LIMIT 1
         ) dv ON true
         WHERE d.order_id = $1 AND d.document_type = 'contract'
         ORDER BY d.created_at DESC LIMIT 1`,
        [order.id]
      ),
      canViewPrice
        ? db.query(
            `SELECT item_type, description, quantity::text, unit_price::numeric(18,2)::text AS unit_price, amount::numeric(18,2)::text AS amount
             FROM public.order_items
             WHERE order_id = $1
             ORDER BY created_at, id`,
            [order.id]
          )
        : Promise.resolve({ rows: [] }),
      !roles.includes('admin')
        ? db.query('SELECT license_plate, status FROM public.registration_cases WHERE order_id = $1 LIMIT 1', [order.id])
        : Promise.resolve({ rows: [] }),
      db.query('SELECT id, status, handover_at, note FROM public.handovers WHERE order_id = $1 LIMIT 1', [order.id]),
    ]);

    const c = custRes.rows[0] || null;
    const v = varRes.rows[0] || null;
    const col = colRes.rows[0] || null;
    const veh = allocRes.rows[0] || holdVehRes.rows[0] || null;
    const sUser = saleRes.rows[0] || null;
    const loan = loanRes.rows[0] || null;
    const pay = payRes.rows[0] || null;
    const doc = docRes.rows[0] || null;
    const items = itemsRes.rows || [];
    const reg = regRes.rows[0] || null;
    const ho = hoRes.rows[0] || null;
    const snapshotSeller = (doc && doc.data_snapshot && typeof doc.data_snapshot === 'object' && doc.data_snapshot.seller && typeof doc.data_snapshot.seller === 'object')
      ? doc.data_snapshot.seller
      : null;
    const seller = snapshotSeller || getSellerProfile();

    return {
      status: 200,
      data: {
        lockedTemplate: Boolean(c && order),
        seller,
        sellerRepresentative: formatSellerRepresentative(seller),
        sellerBankInfo: formatSellerBankInfo(seller),
        order: {
          id: order.id,
          orderCode: order.order_code,
          purchaseType: order.purchase_type,
          salePrice: canViewPrice && order.sale_price !== null ? String(order.sale_price) : null,
          vin: veh ? veh.vin : null,
        },
        customer: c ? {
          customerType: c.customer_type,
          legalName: c.legal_name,
          phone: c.phone,
          email: canViewCustomerContact ? c.email : null,
          address: c.address,
          identityNumber: canViewSensitiveId ? c.identity_number : null,
          taxCode: canViewSensitiveId ? c.tax_code : null,
          representativeName: canViewCustomerContact ? c.representative_name : null,
          representativeTitle: canViewCustomerContact ? c.representative_title : null,
        } : null,
        variant: v ? { id: v.id, name: v.name } : null,
        color: col ? { id: col.id, name: col.name } : null,
        vehicle: veh ? { id: veh.id, internalCode: veh.internal_code || null, vin: veh.vin, engineNumber: veh.engine_number } : null,
        sale: sUser ? { id: sUser.id, username: sUser.username, fullName: sUser.full_name } : null,
        bankLoan: loan ? { bankName: loan.bank_name, status: loan.status, expectedFinancedAmount: loan.expected_financed_amount } : null,
        payment: pay ? {
          id: pay.id,
          paymentType: pay.payment_type,
          amount: pay.amount,
          status: pay.status || 'pending',
          paymentDate: pay.payment_date ? String(pay.payment_date).slice(0, 10) : null,
          method: pay.method,
          note: pay.note,
        } : null,
        items: items.map(it => ({
          itemType: it.item_type,
          description: it.description,
          quantity: it.quantity,
          unitPrice: it.unit_price,
          amount: it.amount,
        })),
        contract: doc ? {
          documentNumber: doc.document_number,
          documentType: doc.document_type,
          status: doc.status,
          versionNumber: doc.version_number ?? null,
          templateCode: doc.template_code ?? null,
          isSigned: Boolean(doc.is_signed),
        } : null,
        registration: reg ? { plateNumber: reg.license_plate, status: reg.status } : null,
        handover: ho ? {
          handoverNumber: order.order_code,
          handoverDate: ho.handover_at ? String(ho.handover_at).slice(0, 10) : null,
        } : null,
      },
    };
  };
}

function createApp({ config, store, db, apiRouter }) {
  const app = express();
  const ssrAuthService = store ? createAuthService({ store, config }) : null;
  const ssrAuthMw = ssrAuthService ? createAuthMiddleware({ service: ssrAuthService, config }) : null;
  app.disable('x-powered-by');
  if (config.secure) app.set('trust proxy', 1);

  // Configure view engine and static folder
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));
  app.use(express.static(path.join(__dirname, '..', 'public')));

  app.use((req, res, next) => {
    req.requestId = randomUUID();
    res.set('X-Request-Id', req.requestId);
    res.set('X-Content-Type-Options', 'nosniff');
    const origin = req.get('origin');
    if (origin && config.origins.includes(origin)) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      res.vary('Origin');
      if (req.method === 'OPTIONS') {
        res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, If-Match, Idempotency-Key');
        return res.status(204).end();
      }
    }
    next();
  });

  app.use('/api/v1/dealer-vehicle-imports', express.json({ limit: '256kb' }));
  app.use(express.json({ limit: '32kb' }));

  app.use(async (req, res, next) => {
    res.locals.ssrAuth = {
      authenticated: false,
      userId: null,
      role: null,
      roles: [],
      permissions: [],
      canManageUsers: false,
      mustChangePassword: false,
      displayName: null,
      capabilities: computeCapabilities([], []),
    };

    if (req.method !== 'GET' || req.path.startsWith('/api') || !ssrAuthMw) {
      return next();
    }

    const token = ssrAuthMw.readToken(req);
    if (!token) {
      return next();
    }

    res.set('Cache-Control', 'private, no-store');
    try {
      const auth = await ssrAuthService.authenticate(token);
      const authz = await store.getRolesAndPermissions(auth.user.id);
      const normalizedRoles = normalizeUiRoles(authz.roles || []);
      const permissions = Array.isArray(authz.permissions) ? authz.permissions : [];
      const primaryRole = normalizedRoles[0] || null;
      const mustChangePassword = Boolean(auth.user.must_change_password);
      const capabilities = computeCapabilities(normalizedRoles, permissions, { mustChangePassword });
      res.locals.ssrAuth = {
        authenticated: true,
        userId: auth.user.id,
        role: primaryRole,
        roles: normalizedRoles,
        permissions,
        canManageUsers: !mustChangePassword && permissions.includes('user.manage'),
        mustChangePassword,
        displayName: auth.user.full_name || auth.user.username,
        capabilities,
      };
    } catch (_err) {
      // Ignore invalid or expired session cookies on page routes
    }
    return next();
  });

  const loadPrintData = createOrderPrintLoader({ db });
  function requirePrintAuth(allowedRoles = null) {
    return (req, res, next) => {
      res.set('Cache-Control', 'private, no-store');
      if (!res.locals.ssrAuth?.authenticated) {
        if (req.accepts('html')) {
          return res.redirect(302, `/login?next=${encodeURIComponent(req.originalUrl || '/orders')}`);
        }
        return next(new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.'));
      }
      if (res.locals.ssrAuth.mustChangePassword) {
        return next(new ApiError(403, 'FORBIDDEN', 'Cần đổi mật khẩu trước khi tiếp tục.'));
      }
      if (Array.isArray(allowedRoles)) {
        const roles = res.locals.ssrAuth.roles || [];
        if (!allowedRoles.some(r => roles.includes(r))) {
          return next(new ApiError(403, 'FORBIDDEN', 'Không đủ quyền xem biểu mẫu này.'));
        }
      }
      return next();
    };
  }

  // Page-level UI gating complements the API's record-level authorization.
  function requirePasswordChanged(req, res, next) {
    const auth = res.locals.ssrAuth;
    if (auth?.authenticated && auth.mustChangePassword) {
      return res.redirect('/change-password?first=true');
    }
    return next();
  }

  function requireUiCapability(capability) {
    return (req, res, next) => {
      const auth = res.locals.ssrAuth;
      // Preserve the existing unauthenticated preview; it never grants API access.
      if (!auth?.authenticated) return next();
      if (auth.mustChangePassword) return res.redirect('/change-password?first=true');
      if (auth.capabilities?.[capability]) return next();
      res.status(403).type('html').send('<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Không có quyền truy cập</title></head><body><main><h1>Không có quyền truy cập</h1><p>Tài khoản của bạn không có quyền mở trang này.</p><a href="/">Quay về bàn làm việc</a></main></body></html>');
    };
  }

  // Page routes (Frontend - Phú Mỹ Ford 20+ Pages & Print Views)
  app.get('/', requirePasswordChanged, (_req, res) => {
    if (!res.locals.ssrAuth?.authenticated) return res.redirect('/login');
    return res.render('index', { title: 'Bàn Làm Việc - Phú Mỹ Ford' });
  });
  app.get('/login', (_req, res) => res.render('login', { title: 'Đăng Nhập - Phú Mỹ Ford' }));
  app.get('/change-password', (_req, res) => res.render('change-password', { title: 'Đổi Mật Khẩu - Phú Mỹ Ford' }));

  // Phân hệ 1: Xe & Kho
  app.get('/vehicles', requireUiCapability('canViewInternalInventory'), (_req, res) => res.render('vehicles/inventory', { title: 'Kho Xe & Quản Lý VIN - Phú Mỹ Ford' }));
  app.get('/stock', requirePasswordChanged, (_req, res) => res.render('vehicles/stock', { title: 'Tồn Kho Bán Hàng - Phú Mỹ Ford' }));
  app.get('/ford-orders', requireUiCapability('canViewFordOrders'), (_req, res) => res.render('vehicles/ford-orders', { title: 'Đề Nghị Đặt Xe Ford - Phú Mỹ Ford' }));

  // Phân hệ 2: Khách hàng & Chống trùng LMS
  app.get('/customers', requirePasswordChanged, (_req, res) => res.render('customers/index', { title: 'Quản Lý Khách Hàng - Phú Mỹ Ford' }));
  app.get('/customers/check-deal', requireUiCapability('canCheckDeal'), (_req, res) => res.render('customers/check-deal', { title: 'Chống Trùng Khách Hàng - Phú Mỹ Ford' }));

  // Phân hệ 3: Đơn hàng & Tiến trình
  app.get('/orders', requirePasswordChanged, (_req, res) => res.render('orders/index', { title: 'Danh Sách Đơn Hàng - Phú Mỹ Ford' }));
  app.get('/orders/create', requireUiCapability('canCreateOrder'), (_req, res) => res.render('orders/create', { title: 'Tạo Đơn Hàng Mới - Phú Mỹ Ford' }));
  app.get('/orders/detail', requirePasswordChanged, (_req, res) => res.render('orders/detail', { title: 'Chi Tiết Đơn Hàng - Phú Mỹ Ford', orderId: 'ORD-2026-0312' }));
  app.get('/orders/:id', requirePasswordChanged, (req, res) => res.render('orders/detail', { title: `Chi Tiết Đơn Hàng ${req.params.id} - Phú Mỹ Ford`, orderId: req.params.id }));

  // Phân hệ 4: Kế toán & Dòng tiền
  app.get('/finance/receipts', requireUiCapability('canReadPayments'), (_req, res) => res.render('finance/receipts', { title: 'Hàng Chờ Duyệt Cọc & Thu Tiền - Phú Mỹ Ford' }));
  app.get('/finance/loans', requireUiCapability('canReadLoans'), (_req, res) => res.render('finance/loans', { title: 'Theo Dõi Vay & Giải Ngân Ngân Hàng - Phú Mỹ Ford' }));
  app.get('/finance/invoices', requireUiCapability('canReadInvoices'), (_req, res) => res.render('finance/invoices', { title: 'Hóa Đơn GTGT - Phú Mỹ Ford' }));

  // Phân hệ 5: Đăng ký & Bàn giao
  app.get('/registration', requireUiCapability('canReadRegistration'), (_req, res) => res.render('registration/index', { title: 'Tiến Độ Đăng Ký Biển Số - Phú Mỹ Ford' }));
  app.get('/registration/checklist', requireUiCapability('canReadRegistration'), (_req, res) => res.render('registration/checklist', { title: 'Hồ Sơ Đăng Ký Xe - Phú Mỹ Ford' }));
  app.get('/handover', requireUiCapability('canReadHandover'), (_req, res) => res.render('handover/index', { title: 'Hàng Chờ Bàn Giao Xe - Phú Mỹ Ford' }));
  app.get('/handover/checklist', requireUiCapability('canReadHandover'), (_req, res) => res.render('handover/checklist', { title: 'Kiểm Tra Xe Trước Giao - Phú Mỹ Ford' }));

  // Phân hệ 6: Quản trị & Điều hành
  app.get('/approvals', requirePasswordChanged, (_req, res) => res.render('management/approvals', { title: 'Trung Tâm Duyệt Ngoại Lệ - Phú Mỹ Ford' }));
  app.get('/reports/sales', requireUiCapability('canViewSalesReport'), (_req, res) => res.render('management/reports-sales', { title: 'Báo Cáo Giá Bán Xe Đã Giao - Phú Mỹ Ford' }));
  app.get('/reports/personal-sales', (_req, res) => res.redirect('/admin/profile'));
  app.get('/reports/personal-sales/:userId', async (req, res, next) => {
    try {
      if (!ssrAuthMw || !ssrAuthService) throw new ApiError(401, 'UNAUTHENTICATED', 'Cần đăng nhập.');
      const auth = await ssrAuthService.authenticate(ssrAuthMw.readToken(req));
      if (String(auth.user.id).toLowerCase() !== req.params.userId.toLowerCase()) {
        throw new ApiError(403, 'FORBIDDEN', 'Không đủ quyền xem báo cáo.');
      }
      const authz = await store.getRolesAndPermissions(auth.user.id);
      if (!authz.roles.some(role => String(role).toLowerCase() === 'sale')) throw new ApiError(403, 'FORBIDDEN', 'Không đủ quyền xem báo cáo.');
      res.set('Cache-Control', 'private, no-store');
      return res.redirect('/admin/profile');
    } catch (error) { return next(error); }
  });
  app.get('/admin/users', requireUiCapability('canManageUsers'), (_req, res) => res.render('admin/users', { title: 'Quản Trị Người Dùng & Phân Quyền - Phú Mỹ Ford' }));
  app.get('/admin/profile', requirePasswordChanged, (_req, res) => res.render('admin/profile', { title: 'Hồ Sơ Cá Nhân - Phú Mỹ Ford' }));

  // Phân hệ 7: Biểu mẫu in chuẩn (Print Views - yêu cầu phiên đăng nhập, dữ liệu từ DB theo quyền)
  app.get(['/print/receipt', '/print/receipt/:id'], requirePrintAuth(), async (req, res, next) => {
    try {
      const loaded = await loadPrintData('receipt', req.params.id, res.locals.ssrAuth);
      if (loaded.status !== 200) return next(new ApiError(loaded.status, loaded.status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', 'Không tìm thấy hồ sơ in.'));
      return res.render('print/receipt', { title: 'In Biên Nhận Đặt Cọc - Phú Mỹ Ford', id: req.params.id || '', printData: loaded.data });
    } catch (err) { return next(err); }
  });
  app.get(['/print/contract', '/print/contract/:id'], requirePrintAuth(), async (req, res, next) => {
    try {
      const loaded = await loadPrintData('contract', req.params.id, res.locals.ssrAuth);
      if (loaded.status !== 200) return next(new ApiError(loaded.status, loaded.status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', 'Không tìm thấy hồ sơ in.'));
      return res.render('print/contract', {
        title: 'In Hợp Đồng Mua Bán Xe - Phú Mỹ Ford',
        id: req.params.id || '',
        printData: loaded.data,
        sellerProfile: (loaded.data && loaded.data.seller) || getSellerProfile(),
      });
    } catch (err) { return next(err); }
  });
  app.get(['/print/handover', '/print/handover/:id'], requirePrintAuth(), async (req, res, next) => {
    try {
      const loaded = await loadPrintData('handover', req.params.id, res.locals.ssrAuth);
      if (loaded.status !== 200) return next(new ApiError(loaded.status, loaded.status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', 'Không tìm thấy hồ sơ in.'));
      return res.render('print/handover', { title: 'In Biên Bản Bàn Giao Xe - Phú Mỹ Ford', id: req.params.id || '', printData: loaded.data });
    } catch (err) { return next(err); }
  });
  app.get(['/print/ford-order', '/print/ford-order/:id'], requirePrintAuth(['admin']), async (req, res, next) => {
    try {
      const loaded = await loadPrintData('ford-order', req.params.id, res.locals.ssrAuth);
      if (loaded.status !== 200) return next(new ApiError(loaded.status, loaded.status === 409 ? 'INVALID_TRANSITION' : loaded.status === 403 ? 'FORBIDDEN' : 'NOT_FOUND', loaded.status === 409 ? 'Phiếu chưa được duyệt đầy đủ.' : 'Không tìm thấy phiếu đặt xe Ford.'));
      return res.render('print/ford-export', { title: 'Phiếu Đề Nghị Đặt Xe - Phú Mỹ Ford', id: req.params.id || '', printData: loaded.data });
    } catch (err) { return next(err); }
  });

  // API endpoints
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/v1/auth', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, createAuthRouter({ store, config }));

  const mountedApiRouter = apiRouter || (db ? createApiRouter({ db, authStore: store, config }) : null);
  if (mountedApiRouter) {
    app.use('/api/v1', mountedApiRouter);
  }

  // 404 for APIs
  app.use('/api', (_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn API.')));

  // Fallback 404 for pages
  app.use((req, res, next) => {
    if (req.accepts('html')) return res.status(404).render('login', { title: '404 - Không tìm thấy trang' });
    next(new ApiError(404, 'NOT_FOUND', 'Không tìm thấy tài nguyên.'));
  });

  // Error handler
  app.use((err, req, res, _next) => {
    let error = err;
    if (err.type === 'entity.parse.failed') error = new ApiError(400, 'INVALID_JSON', 'Dữ liệu JSON không hợp lệ.');
    else if (err.type === 'entity.too.large') error = new ApiError(413, 'BODY_TOO_LARGE', 'Dữ liệu gửi lên quá lớn.');
    else if (!(err instanceof ApiError)) {
      const transientPoolCodes = ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', '57P01', '57P03', '53300', '57014', '08001', '08006'];
      const isTimeoutMessage = typeof err.message === 'string' && /timeout exceeded when trying to connect|Connection terminated unexpectedly/i.test(err.message);
      const unavailable = transientPoolCodes.includes(err.code) || isTimeoutMessage;
      console.error(`Request ${req.requestId}: server error`, {
        name: err.name || 'Error',
        code: err.code || null,
        status: unavailable ? 503 : 500,
      });
      error = new ApiError(
        unavailable ? 503 : 500,
        unavailable ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR',
        unavailable ? 'Cơ sở dữ liệu tạm thời quá tải, vui lòng thử lại.' : 'Đã xảy ra lỗi máy chủ.'
      );
    }
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details, requestId: req.requestId } });
  });

  return app;
}

module.exports = { createApp, createOrderPrintLoader };
