const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { createAuthRouter } = require('./modules/auth/router');
const { createApiRouter } = require('./api');
const { ApiError } = require('./shared/errors');

function createApp({ config, store, db, apiRouter }) {
  const app = express();
  app.disable('x-powered-by');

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

  // Page routes (Frontend)
  app.get('/', (_req, res) => res.render('index', { title: 'Hệ Thống Quản Lý Phú Mỹ Ford' }));
  app.get('/login', (_req, res) => res.render('login', { title: 'Đăng Nhập - Phú Mỹ Ford' }));
  app.get('/change-password', (_req, res) => res.render('change-password', { title: 'Đổi Mật Khẩu - Phú Mỹ Ford' }));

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
