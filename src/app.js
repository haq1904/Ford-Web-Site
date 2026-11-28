const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createAuthRouter } = require('./modules/auth/router');
const { createApiRouter } = require('./api');
const { ApiError } = require('./shared/errors');

function createApp({ config, store, db, apiRouter }) {
  const app = express();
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

  app.use(express.json({ limit: '32kb' }));

  // Page routes (Frontend - Phú Mỹ Ford 20+ Pages & Print Views)
  app.get('/', (_req, res) => res.render('index', { title: 'Bàn Làm Việc - Phú Mỹ Ford' }));
  app.get('/login', (_req, res) => res.render('login', { title: 'Đăng Nhập - Phú Mỹ Ford' }));
  app.get('/change-password', (_req, res) => res.render('change-password', { title: 'Đổi Mật Khẩu - Phú Mỹ Ford' }));

  // Phân hệ 1: Xe & Kho
  app.get('/vehicles', (_req, res) => res.render('vehicles/inventory', { title: 'Kho Xe & Quản Lý VIN - Phú Mỹ Ford' }));
  app.get('/stock', (_req, res) => res.render('vehicles/stock', { title: 'Tra Cứu Stock Bán Hàng - Phú Mỹ Ford' }));
  app.get('/ford-orders', (_req, res) => res.render('vehicles/ford-orders', { title: 'Đề Nghị Đặt Xe Ford - Phú Mỹ Ford' }));

  // Phân hệ 2: Khách hàng & Chống trùng LMS
  app.get('/customers', (_req, res) => res.render('customers/index', { title: 'Quản Lý Khách Hàng - Phú Mỹ Ford' }));
  app.get('/customers/check-deal', (_req, res) => res.render('customers/check-deal', { title: 'Kiểm Tra Chống Trùng Deal LMS - Phú Mỹ Ford' }));

  // Phân hệ 3: Đơn hàng & Tiến trình
  app.get('/orders', (_req, res) => res.render('orders/index', { title: 'Danh Sách Đơn Hàng - Phú Mỹ Ford' }));
  app.get('/orders/create', (_req, res) => res.render('orders/create', { title: 'Tạo Đơn Hàng Mới - Phú Mỹ Ford' }));
  app.get('/orders/detail', (_req, res) => res.render('orders/detail', { title: 'Chi Tiết Đơn Hàng - Phú Mỹ Ford', orderId: 'ORD-2026-0312' }));
  app.get('/orders/:id', (req, res) => res.render('orders/detail', { title: `Chi Tiết Đơn Hàng ${req.params.id} - Phú Mỹ Ford`, orderId: req.params.id }));

  // Phân hệ 4: Kế toán & Dòng tiền
  app.get('/finance/receipts', (_req, res) => res.render('finance/receipts', { title: 'Hàng Chờ Duyệt Cọc & Thu Tiền - Phú Mỹ Ford' }));
  app.get('/finance/loans', (_req, res) => res.render('finance/loans', { title: 'Theo Dõi Vay & Giải Ngân Ngân Hàng - Phú Mỹ Ford' }));
  app.get('/finance/invoices', (_req, res) => res.render('finance/invoices', { title: 'Đề Nghị Xuất Hóa Đơn VAT - Phú Mỹ Ford' }));

  // Phân hệ 5: Đăng ký & Bàn giao
  app.get('/registration', (_req, res) => res.render('registration/index', { title: 'Tiến Độ Đăng Ký Biển Số - Phú Mỹ Ford' }));
  app.get('/registration/checklist', (_req, res) => res.render('registration/checklist', { title: 'Checklist Hồ Sơ Đăng Ký - Phú Mỹ Ford' }));
  app.get('/handover', (_req, res) => res.render('handover/index', { title: 'Hàng Chờ Bàn Giao Xe - Phú Mỹ Ford' }));
  app.get('/handover/checklist', (_req, res) => res.render('handover/checklist', { title: 'Checklist Kiểm Tra PDI Bàn Giao - Phú Mỹ Ford' }));

  // Phân hệ 6: Quản trị & Điều hành
  app.get('/approvals', (_req, res) => res.render('management/approvals', { title: 'Trung Tâm Duyệt Ngoại Lệ - Phú Mỹ Ford' }));
  app.get('/reports/sales', (_req, res) => res.render('management/reports-sales', { title: 'Báo Cáo Doanh Số & Hoa Hồng - Phú Mỹ Ford' }));
  app.get('/admin/users', (_req, res) => res.render('admin/users', { title: 'Quản Trị Người Dùng & Phân Quyền - Phú Mỹ Ford' }));
  app.get('/admin/profile', (_req, res) => res.render('admin/profile', { title: 'Hồ Sơ Cá Nhân & Phiên Làm Việc - Phú Mỹ Ford' }));

  // Phân hệ 7: Biểu mẫu in chuẩn (Print Views)
  app.get(['/print/receipt', '/print/receipt/:id'], (req, res) => res.render('print/receipt', { title: 'In Biên Nhận Đặt Cọc - Phú Mỹ Ford', id: req.params.id || 'PMF-DH-260312' }));
  app.get(['/print/contract', '/print/contract/:id'], (req, res) => res.render('print/contract', { title: 'In Hợp Đồng Mua Bán Xe - Phú Mỹ Ford', id: req.params.id || 'PMF-DH-260312' }));
  app.get(['/print/handover', '/print/handover/:id'], (req, res) => res.render('print/handover', { title: 'In Biên Bản Bàn Giao Xe - Phú Mỹ Ford', id: req.params.id || 'PMF-DH-260298' }));
  app.get(['/print/ford-order', '/print/ford-order/:id'], (req, res) => res.render('print/ford-export', { title: 'Mẫu Đặt Xe Dealer Payment Request - Phú Mỹ Ford', id: req.params.id || 'DPR-2026-0045' }));

  // API endpoints
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/v1/auth', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); }, createAuthRouter({ store, config }));

  const mountedApiRouter = apiRouter || (db ? createApiRouter({ db, authStore: store, config }) : null);
  if (mountedApiRouter) {
    app.use('/api/v1', mountedApiRouter);
  }

  // 404 for APIs
  app.use('/api', (_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Khong tim thay API.')));

  // Fallback 404 for pages
  app.use((req, res, next) => {
    if (req.accepts('html')) return res.status(404).render('login', { title: '404 - Không tìm thấy trang' });
    next(new ApiError(404, 'NOT_FOUND', 'Khong tim thay tai nguyen.'));
  });

  // Error handler
  app.use((err, req, res, _next) => {
    let error = err;
    if (err.type === 'entity.parse.failed') error = new ApiError(400, 'INVALID_JSON', 'Du lieu JSON khong hop le.');
    else if (err.type === 'entity.too.large') error = new ApiError(413, 'BODY_TOO_LARGE', 'Du lieu gui len qua lon.');
    else if (!(err instanceof ApiError)) {
      console.error(`Request ${req.requestId}: server error`);
      const unavailable = ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNRESET', '57P01', '53300'].includes(err.code);
      error = new ApiError(unavailable ? 503 : 500, unavailable ? 'SERVICE_UNAVAILABLE' : 'INTERNAL_ERROR', 'Da xay ra loi may chu.');
    }
    if (error.retryAfter) res.set('Retry-After', String(error.retryAfter));
    res.status(error.status).json({ error: { code: error.code, message: error.message, details: error.details, requestId: req.requestId } });
  });

  return app;
}

module.exports = { createApp };
