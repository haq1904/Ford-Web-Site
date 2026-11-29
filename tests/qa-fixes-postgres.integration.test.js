require('dotenv').config({ quiet: true });
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createDatabase } = require('../src/db');
const { createAuthStore } = require('../src/modules/auth/store');
const { createApiRouter } = require('../src/api');

const PREFIX = 'QA-FIX-20261129';

test(
  'QA Fixes Live PostgreSQL + Real HTTP Integration, Concurrency, SSE, Storage & RBAC',
  { skip: process.env.RUN_QA_FIX_PG_TEST !== '1' },
  async (t) => {
    const config = loadConfig({
      ...process.env,
      COOKIE_SECURE: 'false',
    });
    const db = createDatabase(config.databaseUrl, config.db);
    const store = createAuthStore(db);
    const apiRouter = createApiRouter({ db, authStore: store, config });
    const app = createApp({ config, store, db, apiRouter });

    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;
    if (!config.origins.includes(baseUrl)) config.origins.push(baseUrl);

    const password = process.env.QA_TEST_PASSWORD || 'PhuMyFord@2026!';
    const sessions = [];
    const created = {
      customers: [],
      orders: [],
      vehicles: [],
      allocationRequests: [],
      allocations: [],
      paymentRequests: [],
      fordOrders: [],
      bankLoans: [],
      idempotencyKeys: [],
      notifications: [],
    };
    const cleanupReport = [];

    async function loginAs(username) {
      const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: baseUrl },
        body: JSON.stringify({ username, password }),
      });
      const json = await res.json();
      assert.equal(res.status, 200, `Login failed for ${username}: status=${res.status}`);
      const setCookie = res.headers.get('set-cookie') || '';
      const cookie = setCookie.split(';')[0];
      const sess = { username, userId: json.data.user.id, cookie, csrf: json.data.csrfToken };
      sessions.push(sess);
      return sess;
    }

    async function apiCall(sess, method, path, { body, headers = {} } = {}) {
      const reqHeaders = {
        Origin: baseUrl,
        Cookie: sess.cookie,
        ...headers,
      };
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && !reqHeaders['X-CSRF-Token']) {
        reqHeaders['X-CSRF-Token'] = sess.csrf;
      }
      let rawBody;
      if (body !== undefined) {
        reqHeaders['Content-Type'] = 'application/json';
        rawBody = JSON.stringify(body);
      }
      const res = await fetch(`${baseUrl}${path}`, { method, headers: reqHeaders, body: rawBody });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      return { status: res.status, headers: res.headers, body: json };
    }

    async function safeDelete(label, sql, params) {
      try {
        const r = await db.query(sql, params);
        cleanupReport.push({ label, deleted: r.rowCount, status: 'deleted' });
      } catch (err) {
        cleanupReport.push({ label, deleted: 0, status: 'retained_immutable_trigger', reason: err.code || err.message.slice(0, 80) });
      }
    }

    try {
      await db.query('DELETE FROM public.auth_login_limits');

      const [sale, admin, ketoan, quanly, dangky] = await Promise.all([
        loginAs('sale'),
        loginAs('admin'),
        loginAs('ketoan'),
        loginAs('quanly'),
        loginAs('dangky'),
      ]);

      const pairRow = (
        await db.query(
          `SELECT vc.variant_id, vc.color_id, vv.ws_price::text AS ws_price
           FROM public.variant_colors vc
           JOIN public.vehicle_variants vv ON vv.id = vc.variant_id
           JOIN public.vehicle_models vm ON vm.id = vv.model_id
           JOIN public.colors c ON c.id = vc.color_id
           WHERE vc.is_active AND vv.is_active AND vm.is_active AND c.is_active
           LIMIT 1`
        )
      ).rows[0];
      assert.ok(pairRow, 'Active variant/color pair must exist in seed DB');

      // 1. Customer fixture (synthetic)
      const custKey = randomUUID();
      created.idempotencyKeys.push(custKey);
      const custRes = await apiCall(sale, 'POST', '/api/v1/customers', {
        headers: { 'Idempotency-Key': custKey },
        body: {
          customerType: 'individual',
          legalName: `${PREFIX} Customer`,
          phone: '0999112901',
          identityNumber: '000000112901',
          address: 'QA Synthetic Address',
        },
      });
      assert.equal(custRes.status, 201);
      const customerId = custRes.body.data.id;
      created.customers.push(customerId);

      // 2. BUG-P0-01 + Date normalization + Idempotency (POST /orders cash & bank_loan)
      await t.test('POST /orders succeeds on real PG, preserves YYYY-MM-DD, replays idempotently, rejects conflicts', async () => {
        const orderKey1 = randomUUID();
        created.idempotencyKeys.push(orderKey1);
        const orderPayload1 = {
          customerId,
          purchaseType: 'cash',
          variantId: pairRow.variant_id,
          colorId: pairRow.color_id,
          salePrice: '900000000.50',
          estimatedDeliveryDate: '2026-12-15',
          note: `${PREFIX} Cash Order`,
          items: [{ itemType: 'accessory', description: 'Phim cach nhiet QA', quantity: '2', unitPrice: '1000000.01' }],
        };
        const r1 = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': orderKey1 },
          body: orderPayload1,
        });
        assert.equal(r1.status, 201, `Expected 201 on POST /orders, got ${r1.status}: ${JSON.stringify(r1.body)}`);
        const order1Id = r1.body.data.id;
        created.orders.push(order1Id);
        assert.equal(r1.body.data.estimatedDeliveryDate, '2026-12-15');
        assert.equal(typeof r1.body.data.createdAt, 'string');

        // Replay exact key & body -> identical DTO & no duplicate row
        const rReplay = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': orderKey1 },
          body: orderPayload1,
        });
        assert.equal(rReplay.status, 201);
        assert.equal(rReplay.body.data.id, order1Id);
        assert.equal(rReplay.body.data.estimatedDeliveryDate, '2026-12-15');
        assert.equal(rReplay.headers.get('etag'), r1.headers.get('etag'));

        // Same key with changed body -> 409 IDEMPOTENCY_CONFLICT
        const rConflict = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': orderKey1 },
          body: { ...orderPayload1, salePrice: '900000001.00' },
        });
        assert.equal(rConflict.status, 409);
        assert.equal(rConflict.body.error.code, 'IDEMPOTENCY_CONFLICT');

        // Error inside transaction rolls back idempotency reservation cleanly (invalid customerId -> 404, retry works)
        const rollbackKey = randomUUID();
        created.idempotencyKeys.push(rollbackKey);
        const failOrder = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': rollbackKey },
          body: { ...orderPayload1, customerId: randomUUID() },
        });
        assert.equal(failOrder.status, 404);
        const retryAfterRollback = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': rollbackKey },
          body: { ...orderPayload1, note: `${PREFIX} Retry After Rollback` },
        });
        assert.equal(retryAfterRollback.status, 201);
        created.orders.push(retryAfterRollback.body.data.id);

        // Bank loan order
        const orderKey2 = randomUUID();
        created.idempotencyKeys.push(orderKey2);
        const r2 = await apiCall(sale, 'POST', '/api/v1/orders', {
          headers: { 'Idempotency-Key': orderKey2 },
          body: {
            customerId,
            purchaseType: 'bank_loan',
            variantId: pairRow.variant_id,
            colorId: pairRow.color_id,
            salePrice: '9999999999.99',
            note: `${PREFIX} Loan Order`,
            items: [{ itemType: 'fee', description: 'Phi QA', quantity: '1', unitPrice: '123456.01' }],
          },
        });
        assert.equal(r2.status, 201);
        created.orders.push(r2.body.data.id);
      });

      // 3. BUG-P0-01: POST /ford-order-requests + replay
      await t.test('POST /ford-order-requests succeeds on real PG and replays idempotently', async () => {
        const fk = randomUUID();
        created.idempotencyKeys.push(fk);
        const payload = {
          requestDate: '2026-12-01',
          shipTo: `${PREFIX} Depot`,
          note: `${PREFIX} Ford Test`,
          items: [{ variantId: pairRow.variant_id, colorId: pairRow.color_id, quantity: 2, wsPrice: '850000000.25' }],
        };
        const res1 = await apiCall(admin, 'POST', '/api/v1/ford-order-requests', {
          headers: { 'Idempotency-Key': fk },
          body: payload,
        });
        assert.equal(res1.status, 201);
        created.fordOrders.push(res1.body.data.id);
        assert.equal(res1.body.data.total, '1700000000.50');
        assert.equal(res1.body.data.requestDate, '2026-12-01');

        const resReplay = await apiCall(admin, 'POST', '/api/v1/ford-order-requests', {
          headers: { 'Idempotency-Key': fk },
          body: payload,
        });
        assert.equal(resReplay.status, 201);
        assert.equal(resReplay.body.data.id, res1.body.data.id);
        assert.equal(resReplay.body.data.total, '1700000000.50');
      });

      // 4. Two real concurrent HTTP connections competing for the SAME VIN (TC04 / D03)
      await t.test('Concurrent VIN allocation via two real HTTP connections allows exactly one win and one 409', async () => {
        const vehicleRow = (
          await db.query(
            `INSERT INTO public.vehicles (variant_id, color_id, vin, engine_number, model_year, source_status, availability_status, note)
             VALUES ($1, $2, $3, $4, 2026, 'in_stock', 'available', $5)
             RETURNING id`,
            [pairRow.variant_id, pairRow.color_id, `QAFIX${randomUUID().replace(/-/g, '').slice(0, 12).toUpperCase()}`, 'QAFIXENG001', `${PREFIX} Test Vehicle`]
          )
        ).rows[0];
        created.vehicles.push(vehicleRow.id);

        const orderAId = created.orders[0];
        const orderBId = created.orders[1];
        const ordA = await apiCall(sale, 'GET', `/api/v1/orders/${orderAId}`);
        const ordB = await apiCall(sale, 'GET', `/api/v1/orders/${orderBId}`);

        const reqKeyA = randomUUID();
        const reqKeyB = randomUUID();
        created.idempotencyKeys.push(reqKeyA, reqKeyB);

        const allocReqA = await apiCall(sale, 'POST', `/api/v1/orders/${orderAId}/allocation-requests`, {
          headers: { 'Idempotency-Key': reqKeyA, 'If-Match': ordA.headers.get('etag') },
          body: {},
        });
        const allocReqB = await apiCall(sale, 'POST', `/api/v1/orders/${orderBId}/allocation-requests`, {
          headers: { 'Idempotency-Key': reqKeyB, 'If-Match': ordB.headers.get('etag') },
          body: {},
        });
        assert.equal(allocReqA.status, 201);
        assert.equal(allocReqB.status, 201);
        created.allocationRequests.push(allocReqA.body.data.id, allocReqB.body.data.id);

        const appKeyA = randomUUID();
        const appKeyB = randomUUID();
        created.idempotencyKeys.push(appKeyA, appKeyB);

        const [resA, resB] = await Promise.all([
          apiCall(admin, 'POST', `/api/v1/allocation-requests/${allocReqA.body.data.id}/approve`, {
            headers: { 'Idempotency-Key': appKeyA, 'If-Match': allocReqA.headers.get('etag') },
            body: { vehicleId: vehicleRow.id },
          }),
          apiCall(admin, 'POST', `/api/v1/allocation-requests/${allocReqB.body.data.id}/approve`, {
            headers: { 'Idempotency-Key': appKeyB, 'If-Match': allocReqB.headers.get('etag') },
            body: { vehicleId: vehicleRow.id },
          }),
        ]);
        const statuses = [resA.status, resB.status].sort((a, b) => a - b);
        assert.deepEqual(statuses, [200, 409], `Expected [200, 409] race result, got ${JSON.stringify({ resA: resA.body, resB: resB.body })}`);

        const activeAlloc = await db.query(
          'SELECT id FROM public.vehicle_allocations WHERE vehicle_id = $1 AND released_at IS NULL',
          [vehicleRow.id]
        );
        assert.equal(activeAlloc.rowCount, 1);
        created.allocations.push(activeAlloc.rows[0].id);
      });

      // 5. Persistent Notifications + Live SSE + Last-Event-ID Offline Reconnect + Reject Reason + Rollback + Concurrent Payment Confirm (E06 / BUG-P0-02 / BUG-P0-03)
      await t.test('Payments concurrency (two real connections), Payment Summary decimal/loan rules, and SSE notifications + offline reconnect + rollback', async () => {
        const loanOrderId = created.orders[2];

        // Seed synthetic bank_loans row (notice_received with large expected_financed_amount)
        const loanRow = (
          await db.query(
            `INSERT INTO public.bank_loans (order_id, bank_name, status, expected_financed_amount, note)
             VALUES ($1, 'QA Bank', 'notice_received', '5000000000.00', $2) RETURNING id`,
            [loanOrderId, `${PREFIX} Loan Notice`]
          )
        ).rows[0];
        created.bankLoans.push(loanRow.id);

        // Open SSE connection as ketoan
        const sseAc = new AbortController();
        const sseRes = await fetch(`${baseUrl}/api/v1/notifications/events`, {
          headers: { Cookie: ketoan.cookie },
          signal: sseAc.signal,
        });
        assert.equal(sseRes.status, 200);
        assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/i);
        const sseReader = sseRes.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';

        async function readUntil(substring, timeoutMs = 5000) {
          const deadline = Date.now() + timeoutMs;
          while (!sseBuffer.includes(substring)) {
            if (Date.now() > deadline) throw new Error(`Timed out waiting for SSE chunk containing ${substring}; got: ${sseBuffer}`);
            const chunk = await Promise.race([
              sseReader.read(),
              new Promise((_, rej) => setTimeout(() => rej(new Error('SSE read timeout')), timeoutMs)),
            ]);
            if (chunk.done) break;
            sseBuffer += decoder.decode(chunk.value, { stream: true });
          }
        }

        await readUntil(': connected');

        // Sale creates deposit payment request #1 -> triggers live SSE notification to ketoan
        const payKey1 = randomUUID();
        created.idempotencyKeys.push(payKey1);
        const pay1 = await apiCall(sale, 'POST', `/api/v1/orders/${loanOrderId}/payment-requests`, {
          headers: { 'Idempotency-Key': payKey1 },
          body: {
            paymentType: 'deposit',
            amount: '50000000.00',
            paymentDate: '2026-12-01',
            method: 'bank_transfer',
            note: `${PREFIX} Deposit 1`,
          },
        });
        assert.equal(pay1.status, 201);
        created.paymentRequests.push(pay1.body.data.id);

        await readUntil('event: notification');
        assert.match(sseBuffer, /payment\.requested/);
        const idMatch = /^id:\s*([0-9a-f-]{36})/m.exec(sseBuffer);
        assert.ok(idMatch, 'SSE notification must include UUID id line');
        const ketoanNotifId = idMatch[1];
        created.notifications.push(ketoanNotifId);
        sseAc.abort();

        // Check payment-summary while pay1 is STILL pending: confirmedPaid MUST be 0.00, expectedFinancedAmount (5B) MUST NOT reduce balance!
        const sumPending = await apiCall(sale, 'GET', `/api/v1/orders/${loanOrderId}/payment-summary`);
        assert.equal(sumPending.status, 200);
        assert.equal(sumPending.body.data.vehicleAmount, '9999999999.99');
        assert.equal(sumPending.body.data.itemsAmount, '123456.01');
        assert.equal(sumPending.body.data.totalDue, '10000123456.00');
        assert.equal(sumPending.body.data.confirmedPaid, '0.00');
        assert.equal(sumPending.body.data.balance, '10000123456.00');

        // Two real concurrent HTTP connections trying to confirm pay1 simultaneously -> 1 wins (200), 1 rejected (409 or 412)
        const cKeyA = randomUUID();
        const cKeyB = randomUUID();
        created.idempotencyKeys.push(cKeyA, cKeyB);
        const pay1Etag = pay1.headers.get('etag');
        const [cResA, cResB] = await Promise.all([
          apiCall(ketoan, 'POST', `/api/v1/payment-requests/${pay1.body.data.id}/confirm`, {
            headers: { 'Idempotency-Key': cKeyA, 'If-Match': pay1Etag },
            body: { confirmedAmount: '50000000.00', evidenceNote: `${PREFIX} Confirm A` },
          }),
          apiCall(ketoan, 'POST', `/api/v1/payment-requests/${pay1.body.data.id}/confirm`, {
            headers: { 'Idempotency-Key': cKeyB, 'If-Match': pay1Etag },
            body: { confirmedAmount: '50000000.00', evidenceNote: `${PREFIX} Confirm B` },
          }),
        ]);
        const cStatuses = [cResA.status, cResB.status].sort((a, b) => a - b);
        assert.equal(cStatuses[0], 200, `Expected one 200 confirm winner, got ${JSON.stringify({ cResA: cResA.body, cResB: cResB.body })}`);
        assert.ok([409, 412].includes(cStatuses[1]), `Expected second concurrent confirm 409 or 412, got ${cStatuses[1]}`);

        // Payment summary now counts confirmedPaid ONCE ('50000000.00') and still does NOT subtract 5B expectedFinancedAmount!
        const sumConfirmed = await apiCall(ketoan, 'GET', `/api/v1/orders/${loanOrderId}/payment-summary`);
        assert.equal(sumConfirmed.status, 200);
        assert.equal(sumConfirmed.body.data.confirmedPaid, '50000000.00');
        assert.equal(sumConfirmed.body.data.balance, '9950123456.00');

        // Sale offline when accountant rejects payment request #2 (reason contains fake 12-digit number -> must be masked!)
        const payKey2 = randomUUID();
        created.idempotencyKeys.push(payKey2);
        const pay2 = await apiCall(sale, 'POST', `/api/v1/orders/${loanOrderId}/payment-requests`, {
          headers: { 'Idempotency-Key': payKey2 },
          body: { paymentType: 'installment', amount: '25000000.00', method: 'cash', note: `${PREFIX} Deposit 2` },
        });
        assert.equal(pay2.status, 201);
        created.paymentRequests.push(pay2.body.data.id);

        // Capture sale notification cursor before reject
        const beforeSaleNotifs = await apiCall(sale, 'GET', '/api/v1/notifications?pageSize=5');
        const lastSaleNotifId = beforeSaleNotifs.body.data[0]?.id;

        const rejKey = randomUUID();
        created.idempotencyKeys.push(rejKey);
        const rejRes = await apiCall(ketoan, 'POST', `/api/v1/payment-requests/${pay2.body.data.id}/reject`, {
          headers: { 'Idempotency-Key': rejKey, 'If-Match': pay2.headers.get('etag') },
          body: { reason: 'Thieu chung tu khach 079099123456' },
        });
        assert.equal(rejRes.status, 200);

        // Sale reconnects via Last-Event-ID (offline sync) -> receives payment.reject with masked CCCD '***'
        const saleSseAc = new AbortController();
        const saleSseUrl = `${baseUrl}/api/v1/notifications/events${lastSaleNotifId ? '' : `?since=${encodeURIComponent(new Date(Date.now() - 60000).toISOString())}`}`;
        const saleSseRes = await fetch(saleSseUrl, {
          headers: {
            Cookie: sale.cookie,
            ...(lastSaleNotifId ? { 'Last-Event-ID': lastSaleNotifId } : {}),
          },
          signal: saleSseAc.signal,
        });
        assert.equal(saleSseRes.status, 200);
        const saleReader = saleSseRes.body.getReader();
        let saleBuf = '';
        while (!saleBuf.includes('payment.reject')) {
          const c = await Promise.race([
            saleReader.read(),
            new Promise((_, rej) => setTimeout(() => rej(new Error(`Timeout waiting for offline replay: ${saleBuf}`)), 5000)),
          ]);
          if (c.done) break;
          saleBuf += decoder.decode(c.value, { stream: true });
        }
        assert.match(saleBuf, /payment\.reject/);
        assert.equal(saleBuf.includes('079099123456'), false, 'Notification SSE must mask 12-digit PII');
        assert.match(saleBuf, /\*\*\*/);
        saleSseAc.abort();

        // Rollback negative test: failed payment reject (wrong If-Match -> 412) must not persist a duplicate notification
        const countBeforeRollback = (
          await db.query('SELECT count(*)::int AS c FROM public.notifications WHERE target_id = $1 AND event_type = $2', [loanOrderId, 'payment.confirm'])
        ).rows[0].c;
        const badConfirmKey = randomUUID();
        created.idempotencyKeys.push(badConfirmKey);
        const badConfirm = await apiCall(ketoan, 'POST', `/api/v1/payment-requests/${pay2.body.data.id}/confirm`, {
          headers: { 'Idempotency-Key': badConfirmKey, 'If-Match': `"${pay2.body.data.id}:999"` },
          body: { confirmedAmount: '25000000.00' },
        });
        assert.equal(badConfirm.status, 412);
        const countAfterRollback = (
          await db.query('SELECT count(*)::int AS c FROM public.notifications WHERE target_id = $1 AND event_type = $2', [loanOrderId, 'payment.confirm'])
        ).rows[0].c;
        assert.equal(countAfterRollback, countBeforeRollback);

        // Role visibility checks for /payment-summary and /summary
        const regPaySum = await apiCall(dangky, 'GET', `/api/v1/orders/${loanOrderId}/payment-summary`);
        assert.equal(regPaySum.status, 403);
        const adminPaySum = await apiCall(admin, 'GET', `/api/v1/orders/${loanOrderId}/payment-summary`);
        assert.equal(adminPaySum.status, 403);
        const regSummary = await apiCall(dangky, 'GET', `/api/v1/orders/${loanOrderId}/summary`);
        assert.equal(regSummary.status, 200);
        assert.equal(regSummary.body.data.order.salePrice, undefined);
        assert.equal(regSummary.body.data.paymentSummary, undefined);

        // Add synthetic payment_adjustment -> /payment-summary fails closed 422 BUSINESS_RULE_UNCONFIGURED
        await db.query(
          `INSERT INTO public.payment_adjustments (payment_request_id, amount, adjustment_type, reason, status)
           VALUES ($1, '1000000.00', 'refund', $2, 'pending')`,
          [pay1.body.data.id, `${PREFIX} Adjustment FailClosed`]
        );
        const adjPaySum = await apiCall(ketoan, 'GET', `/api/v1/orders/${loanOrderId}/payment-summary`);
        assert.equal(adjPaySum.status, 422);
        assert.equal(adjPaySum.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');
        const adjOrderSum = await apiCall(ketoan, 'GET', `/api/v1/orders/${loanOrderId}/summary`);
        assert.equal(adjOrderSum.status, 200);
        assert.equal(adjOrderSum.body.data.paymentSummary, null);

        // Track generated notifications on loanOrderId & order[0]/order[1] for cleanup
        const notifRows = await db.query(
          'SELECT id FROM public.notifications WHERE target_id = ANY($1::uuid[])',
          [[loanOrderId, created.orders[0], created.orders[1]]]
        );
        for (const nr of notifRows.rows) created.notifications.push(nr.id);
      });

      // 6. RBAC, new routes, rate limit on valid logins, burst & Storage observation
      await t.test('RBAC fixes, new contract routes, valid-login rate-limit immunity, burst 0x500, and Storage check', async () => {
        // Search for sale -> 200 (BUG-P1-01 fixed)
        const searchSale = await apiCall(sale, 'GET', '/api/v1/search?q=ORD');
        assert.equal(searchSale.status, 200);

        // Order & deal transfer permission (BUG-P1-07 fixed)
        const orderTransferSale = await apiCall(sale, 'POST', `/api/v1/orders/${created.orders[0]}/transfer`, { body: {} });
        assert.equal(orderTransferSale.status, 403);
        const orderTransferMgr = await apiCall(quanly, 'POST', `/api/v1/orders/${created.orders[0]}/transfer`, { body: {} });
        assert.equal(orderTransferMgr.status, 422);
        assert.equal(orderTransferMgr.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

        const dealTransferKey1 = randomUUID();
        const dealTransferKey2 = randomUUID();
        created.idempotencyKeys.push(dealTransferKey1, dealTransferKey2);
        const dealTransferSale = await apiCall(sale, 'POST', `/api/v1/deals/${randomUUID()}/transfer`, {
          headers: { 'Idempotency-Key': dealTransferKey1 },
          body: {},
        });
        assert.equal(dealTransferSale.status, 403);
        const dealTransferMgr = await apiCall(quanly, 'POST', `/api/v1/deals/${randomUUID()}/transfer`, {
          headers: { 'Idempotency-Key': dealTransferKey2 },
          body: {},
        });
        assert.equal(dealTransferMgr.status, 422);
        assert.equal(dealTransferMgr.body.error.code, 'BUSINESS_RULE_UNCONFIGURED');

        // Customer scope & PII masking (BUG-P1-06 fixed)
        const regCusts = await apiCall(dangky, 'GET', '/api/v1/customers');
        assert.equal(regCusts.status, 200);
        assert.equal(regCusts.body.data.some(c => c.id === customerId), false, 'Unassigned customer must not leak to dangky');
        const adminCust = await apiCall(admin, 'GET', `/api/v1/customers/${customerId}`);
        assert.equal(adminCust.status, 200);
        assert.equal(Object.hasOwn(adminCust.body.data, 'identityNumber'), false, 'Admin without customers.view_sensitive must not see CCCD');
        assert.equal(Object.hasOwn(adminCust.body.data, 'taxCode'), false);
        const saleCust = await apiCall(sale, 'GET', `/api/v1/customers/${customerId}`);
        assert.equal(saleCust.status, 200);
        assert.equal(saleCust.body.data.identityNumber, '000000112901');

        // Static routes before :id & adjustments list (BUG-P2-01 & BUG-P2-07)
        assert.equal((await apiCall(admin, 'GET', '/api/v1/vehicles/import-template')).status, 422);
        assert.equal((await apiCall(sale, 'GET', '/api/v1/vehicles/import-template')).status, 403);
        assert.equal((await apiCall(sale, 'GET', '/api/v1/stock/export')).status, 422);
        assert.equal((await apiCall(ketoan, 'GET', '/api/v1/stock/export')).status, 403);
        assert.equal((await apiCall(ketoan, 'GET', '/api/v1/payment-adjustments')).status, 200);
        assert.equal((await apiCall(admin, 'GET', '/api/v1/payment-adjustments')).status, 403);
        assert.equal((await apiCall(sale, 'POST', '/api/v1/vehicles', { body: { invalidField: 1 } })).status, 403);

        // Rate limit: 15 consecutive VALID logins from same IP must all return 200 (BUG-P1-05 fixed)
        for (let i = 0; i < 15; i++) {
          const validRes = await loginAs(i % 2 === 0 ? 'sale' : 'ketoan');
          assert.ok(validRes.csrf);
        }

        // Burst test: 10 concurrent GET requests -> 0 server 500s (BUG-P1-08)
        const burst = await Promise.all([
          apiCall(sale, 'GET', '/api/v1/orders'),
          apiCall(sale, 'GET', '/api/v1/customers'),
          apiCall(sale, 'GET', '/api/v1/stock'),
          apiCall(sale, 'GET', '/api/v1/vehicle-models'),
          apiCall(sale, 'GET', '/api/v1/vehicle-variants'),
          apiCall(sale, 'GET', '/api/v1/colors'),
          apiCall(sale, 'GET', '/api/v1/notifications'),
          apiCall(sale, 'GET', '/api/v1/dashboard'),
          apiCall(admin, 'GET', '/api/v1/vehicles'),
          apiCall(quanly, 'GET', '/api/v1/reports/sales'),
        ]);
        for (const r of burst) {
          assert.equal(r.status, 200, `Burst request returned ${r.status}`);
        }

        // Storage upload probe (private-files bucket check — observe exact behavior without creating buckets)
        const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8');
        const form = new FormData();
        form.append('file', new Blob([pdfBytes], { type: 'application/pdf' }), 'qa-fix-test.pdf');
        form.append('accessScope', 'payment_evidence');
        const uploadRes = await fetch(`${baseUrl}/api/v1/files`, {
          method: 'POST',
          headers: { Origin: baseUrl, Cookie: sale.cookie, 'X-CSRF-Token': sale.csrf },
          body: form,
        });
        const uploadText = await uploadRes.text();
        console.log('STORAGE_PROBE_RESULT:', uploadRes.status, uploadText.slice(0, 200));
        assert.notEqual(uploadRes.status, 201, 'If bucket is missing on Supabase test project, upload will fail rather than succeed silently');
      });
    } finally {
      // Logout all created sessions
      for (const s of sessions) {
        try {
          await apiCall(s, 'POST', '/api/v1/auth/logout', { body: {} });
        } catch {
          // ignore
        }
      }

      // Clean up test rows in strict FK order; any parent constrained by immutable trigger gets clearly archived
      if (created.notifications.length) {
        await safeDelete('notifications', 'DELETE FROM public.notifications WHERE id = ANY($1::uuid[])', [[...new Set(created.notifications)]]);
      }
      if (created.idempotencyKeys.length) {
        await safeDelete('api_idempotency', 'DELETE FROM public.api_idempotency WHERE idempotency_key = ANY($1::uuid[])', [created.idempotencyKeys]);
      }
      if (created.paymentRequests.length) {
        await safeDelete('payment_adjustments', 'DELETE FROM public.payment_adjustments WHERE payment_request_id = ANY($1::uuid[])', [created.paymentRequests]);
        for (const pid of created.paymentRequests) {
          await safeDelete(`payment_request:${pid}`, 'DELETE FROM public.payment_requests WHERE id = $1', [pid]);
        }
      }
      if (created.bankLoans.length) {
        await safeDelete('bank_loans', 'DELETE FROM public.bank_loans WHERE id = ANY($1::uuid[])', [created.bankLoans]);
      }
      if (created.allocations.length) {
        await safeDelete('vehicle_allocations', 'DELETE FROM public.vehicle_allocations WHERE id = ANY($1::uuid[])', [created.allocations]);
      }
      if (created.allocationRequests.length) {
        await safeDelete('allocation_requests', 'DELETE FROM public.allocation_requests WHERE id = ANY($1::uuid[])', [created.allocationRequests]);
      }
      if (created.orders.length) {
        await safeDelete('order_items', 'DELETE FROM public.order_items WHERE order_id = ANY($1::uuid[])', [created.orders]);
        for (const oid of created.orders) {
          await safeDelete(`sales_order:${oid}`, 'DELETE FROM public.sales_orders WHERE id = $1', [oid]);
          await db.query(
            `UPDATE public.sales_orders SET status = 'cancelled', note = $2 WHERE id = $1`,
            [oid, `${PREFIX}-ARCHIVED`]
          ).catch(() => {});
        }
      }
      if (created.vehicles.length) {
        await safeDelete('vehicles', 'DELETE FROM public.vehicles WHERE id = ANY($1::uuid[])', [created.vehicles]);
        await db.query(
          `UPDATE public.vehicles SET note = $2 WHERE id = ANY($1::uuid[])`,
          [created.vehicles, `${PREFIX}-ARCHIVED`]
        ).catch(() => {});
      }
      if (created.customers.length) {
        await safeDelete('customers', 'DELETE FROM public.customers WHERE id = ANY($1::uuid[])', [created.customers]);
      }
      if (created.fordOrders.length) {
        await safeDelete('ford_order_request_items', 'DELETE FROM public.ford_order_request_items WHERE request_id = ANY($1::uuid[])', [created.fordOrders]);
        await safeDelete('ford_order_requests', 'DELETE FROM public.ford_order_requests WHERE id = ANY($1::uuid[])', [created.fordOrders]);
      }

      console.log('QA_FIX_CREATED_IDS:', JSON.stringify(created));
      console.log('QA_FIX_CLEANUP_REPORT:', JSON.stringify(cleanupReport));

      apiRouter.close?.();
      await new Promise(resolve => server.close(resolve));
      await db.close();
    }
  }
);
