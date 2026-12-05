const express = require('express');
const { ApiError } = require('../../shared/errors');
const { definitions } = require('./service');

// Authorization is supplied by the application; no role/permission codes are assumed here.
function createCatalogRouter({ service, authenticate, authorizeRead, authorizeWrite, verifyCsrf, canViewWholesale, authorizeWholesaleWrite }) {
  for (const dependency of [authenticate, authorizeRead, authorizeWrite, verifyCsrf]) if (typeof dependency !== 'function') throw new TypeError('Catalog security middleware is required');
  if (canViewWholesale !== undefined && typeof canViewWholesale !== 'function') throw new TypeError('canViewWholesale must be a function');
  if (authorizeWholesaleWrite !== undefined && typeof authorizeWholesaleWrite !== 'function') throw new TypeError('authorizeWholesaleWrite must be a function');
  const router = express.Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.use(authenticate);
  const visibility = async req => canViewWholesale ? (await canViewWholesale(req)) === true : false;
  const priceWrite = async req => {
    const body = req.body || {};
    const hasWholesale = Object.hasOwn(body, 'wsPrice') && body.wsPrice !== null && body.wsPrice !== '';
    const hasRetail = Object.hasOwn(body, 'approvedRetailPrice') && body.approvedRetailPrice !== null && body.approvedRetailPrice !== '';
    if (hasWholesale || hasRetail) {
      if (!authorizeWholesaleWrite) throw new ApiError(422, 'BUSINESS_RULE_UNCONFIGURED', 'Quyen cap nhat gia si chua duoc cau hinh.');
      if (await authorizeWholesaleWrite(req) !== true) throw new ApiError(403, 'FORBIDDEN', 'Khong du quyen cap nhat gia si.');
    }
  };

  router.post('/vehicle-catalog/procurement-configs', authorizeWrite, verifyCsrf, async (req, res) => {
    await priceWrite(req);
    const data = await service.createProcurementConfig(req.auth?.user, req.body, await visibility(req));
    res.status(201).json({ data });
  });

  router.post('/vehicle-catalog/configs', authorizeWrite, verifyCsrf, async (req, res) => {
    await priceWrite(req);
    const data = await service.createCatalogConfig(req.auth?.user, req.body, await visibility(req));
    res.status(201).json({ data });
  });

  for (const resource of Object.keys(definitions)) {
    router.get(`/${resource}`, authorizeRead, async (req, res) => {
      const showPrice = await visibility(req);
      const excludeProcurementOnly = Boolean(canViewWholesale && !showPrice);
      res.json(await service.list(resource, req.query, showPrice, { excludeProcurementOnly }));
    });
    router.get(`/${resource}/:id`, authorizeRead, async (req, res) => {
      const showPrice = await visibility(req);
      const excludeProcurementOnly = Boolean(canViewWholesale && !showPrice);
      const result = await service.get(resource, req.params.id, showPrice, { excludeProcurementOnly });
      res.set('ETag', result.etag).json({ data: result.data });
    });
    router.post(`/${resource}`, authorizeWrite, verifyCsrf, async (req, res) => {
      await priceWrite(req);
      const result = await service.create(resource, req.body, await visibility(req));
      res.set('ETag', result.etag).location(`/api/v1/${resource}/${result.data.id}`).status(201).json({ data: result.data });
    });
    router.patch(`/${resource}/:id`, authorizeWrite, verifyCsrf, async (req, res) => {
      await priceWrite(req);
      const result = await service.update(resource, req.params.id, req.body, req.get('If-Match'), await visibility(req), req.auth?.user);
      res.set('ETag', result.etag).json({ data: result.data });
    });
  }
  return router;
}

module.exports = { createCatalogRouter };
