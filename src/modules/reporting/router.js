const express = require('express');
const { ApiError } = require('../../shared/errors');

const REQUIRED_SERVICE_METHODS = [
  'dashboard',
  'search',
  'salesReport',
  'personalSalesStats',
  'operationsReport',
  'exportReport',
];

function createReportingRouter({ service, authenticate }) {
  if (
    !service ||
    REQUIRED_SERVICE_METHODS.some((m) => typeof service[m] !== 'function') ||
    typeof authenticate !== 'function'
  ) {
    throw new TypeError('Reporting service and authenticate middleware are required');
  }

  const router = express.Router();

  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);
  router.use((req, _res, next) => {
    if (!req.auth?.user) {
      return next(new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.'));
    }
    return next();
  });

  router.get('/dashboard', async (req, res) => {
    res.json({ data: await service.dashboard(req.auth.user, req.query) });
  });

  router.get('/search', async (req, res) => {
    res.json(await service.search(req.auth.user, req.query));
  });

  router.get('/reports/sales', async (req, res) => {
    res.json({ data: await service.salesReport(req.auth.user, req.query) });
  });

  router.get('/reports/sales/personal', async (req, res) => {
    res.json({ data: await service.personalSalesStats(req.auth.user, req.query) });
  });

  router.get('/reports/operations', async (req, res) => {
    res.json({ data: await service.operationsReport(req.auth.user, req.query) });
  });

  router.get('/reports/:type/export', async (req, res) => {
    const result = await service.exportReport(req.auth.user, req.params.type, req.query);
    res.set('Content-Type', result.contentType);
    res.set('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.buffer);
  });

  return router;
}

module.exports = { createReportingRouter };
