const express = require('express');
const { ApiError } = require('../../shared/errors');
const { validateEmptyObjectBody } = require('./validation');

const REQUIRED_SERVICE_METHODS = ['list', 'get', 'create', 'update', 'exportXlsx'];

function createFordOrderRouter({
  service,
  authenticate,
  verifyCsrf,
  incomingSlots = null,
  authorizeIncomingAdmin = null,
  authorizeIncomingClose = null,
  authorizeSalesIncoming = null,
}) {
  if (!service || REQUIRED_SERVICE_METHODS.some(m => typeof service[m] !== 'function')) {
    throw new TypeError('FordOrder service is required');
  }
  if (typeof authenticate !== 'function' || typeof verifyCsrf !== 'function') {
    throw new TypeError('FordOrder security middleware is required');
  }

  const router = express.Router();
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.use(authenticate);

  router.get('/ford-order-requests', async (req, res) => {
    const out = await service.list(req.auth?.user, req.query);
    res.json(out);
  });

  if (incomingSlots) {
    router.get('/ford-order-requests/incoming-summary', async (req, res) => {
      if (typeof authorizeIncomingAdmin !== 'function' || (await authorizeIncomingAdmin(req.auth?.user)) !== true) {
        throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
      }
      res.json({
        data: await incomingSlots.listAdminIncomingSummary({
          modelId: req.query.modelId,
          periodType: req.query.periodType,
          year: req.query.year,
          month: req.query.month,
          quarter: req.query.quarter,
        }),
      });
    });

    router.post('/ford-order-requests/items/:itemId/close', verifyCsrf, async (req, res) => {
      if (typeof authorizeIncomingClose !== 'function' || (await authorizeIncomingClose(req.auth?.user)) !== true) {
        throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
      }
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
      const out = await incomingSlots.closeIncomingItem(req.auth?.user, req.params.itemId, { reason: body.reason ?? null });
      res.json({ data: out });
    });

    router.get('/sales-stock/incoming', async (req, res) => {
      if (typeof authorizeSalesIncoming !== 'function' || (await authorizeSalesIncoming(req.auth?.user)) !== true) {
        throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen.');
      }
      const items = await incomingSlots.listSalesIncomingAvailability({
        modelId: req.query.modelId,
      });
      res.json({ data: items, meta: { total: items.length } });
    });
  }

  router.post('/ford-order-requests', verifyCsrf, async (req, res) => {
    const out = await service.create(req.auth?.user, req.get('Idempotency-Key'), req.body);
    res
      .location(`/api/v1/ford-order-requests/${out.data.id}`)
      .set('ETag', out.etag)
      .status(201)
      .json({ data: out.data });
  });

  router.get('/ford-order-requests/:id', async (req, res) => {
    const out = await service.get(req.auth?.user, req.params.id);
    res.set('ETag', out.etag).json({ data: out.data });
  });

  router.patch('/ford-order-requests/:id', verifyCsrf, async (req, res) => {
    const out = await service.update(
      req.auth?.user,
      req.params.id,
      req.get('If-Match'),
      req.body
    );
    res.set('ETag', out.etag).json({ data: out.data });
  });

  router.post('/ford-order-requests/:id/export', verifyCsrf, async (req, res) => {
    validateEmptyObjectBody(req.body);
    const out = await service.exportXlsx(
      req.auth?.user,
      req.get('Idempotency-Key'),
      req.params.id,
      req.get('If-Match')
    );
    const safeFilename = String(out.filename || 'ford-order-request.xlsx').replace(/[\r\n"\\/]/g, '_');
    res
      .set('Content-Type', out.contentType || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .set('Content-Disposition', `attachment; filename="${safeFilename}"`)
      .status(200)
      .send(out.buffer);
  });

  return router;
}

module.exports = { createFordOrderRouter };
