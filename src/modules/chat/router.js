'use strict';

const express = require('express');
const { ApiError } = require('../../shared/errors');

function createChatRouter({ service, authenticate, verifyCsrf }) {
  if (!service || typeof service.status !== 'function' || typeof service.reply !== 'function') {
    throw new TypeError('Chat service is required');
  }
  if (typeof authenticate !== 'function' || typeof verifyCsrf !== 'function') {
    throw new TypeError('authenticate and verifyCsrf middleware are required');
  }

  const router = express.Router();

  router.use('/chat', (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/chat/status', authenticate, async (req, res) => {
    if (!req.auth?.user) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.');
    }
    const status = await service.status({ actor: req.auth.user });
    res.json({ data: status });
  });

  router.post('/chat', authenticate, verifyCsrf, async (req, res) => {
    if (!req.auth?.user) {
      throw new ApiError(401, 'UNAUTHENTICATED', 'Can dang nhap.');
    }
    const result = await service.reply({
      actor: req.auth.user,
      message: req.body?.message,
      context: req.body?.context,
      requestId: req.requestId || null,
    });
    res.json(result);
  });

  return router;
}

module.exports = { createChatRouter };
