'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { parseHoldSweepConfig, startHoldSweeper } = require('../src/modules/order-workflow/hold-sweeper');
const { createPolicies } = require('../src/api/policies');

test('parseHoldSweepConfig parses defaults, disabled flags, and interval validation', () => {
  assert.deepEqual(parseHoldSweepConfig({}), { enabled: true, intervalMs: 30000 });
  assert.deepEqual(parseHoldSweepConfig({ HOLD_SWEEP_ENABLED: 'true', HOLD_SWEEP_INTERVAL_MS: '15000' }), {
    enabled: true,
    intervalMs: 15000,
  });

  for (const val of ['false', 'FALSE', '0', 'off', 'no', ' No ']) {
    assert.deepEqual(parseHoldSweepConfig({ HOLD_SWEEP_ENABLED: val }), { enabled: false, intervalMs: 30000 });
  }

  for (const bad of ['999', '300001', '1500.5', 'abc']) {
    assert.throws(() => parseHoldSweepConfig({ HOLD_SWEEP_INTERVAL_MS: bad }), /HOLD_SWEEP_INTERVAL_MS is invalid/);
  }
});

test('startHoldSweeper validates sweep function, runs periodically, prevents overlap, logs errors without throwing, and stops cleanly', async () => {
  assert.throws(() => startHoldSweeper({}), TypeError);

  // Periodic execution + stop()
  let count = 0;
  const sweeper = startHoldSweeper({
    sweep: async limit => {
      assert.equal(limit, 25);
      count += 1;
    },
    intervalMs: 15,
    limit: 25,
    runOnStart: false,
  });
  await new Promise(resolve => setTimeout(resolve, 65));
  sweeper.stop();
  const countAtStop = count;
  assert.ok(countAtStop >= 2, `Expected at least 2 periodic sweeps, got ${countAtStop}`);
  await new Promise(resolve => setTimeout(resolve, 45));
  assert.equal(count, countAtStop);

  // inFlight overlap prevention
  let concurrent = 0;
  let maxConcurrent = 0;
  let invocations = 0;
  let releaseFirst;
  const firstPending = new Promise(resolve => {
    releaseFirst = resolve;
  });
  const overlapSweeper = startHoldSweeper({
    sweep: async () => {
      invocations += 1;
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await firstPending;
      concurrent -= 1;
    },
    intervalMs: 60000,
    runOnStart: false,
  });
  const p1 = overlapSweeper.runOnce();
  const p2 = overlapSweeper.runOnce();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(invocations, 1);
  assert.equal(maxConcurrent, 1);
  releaseFirst();
  await Promise.all([p1, p2]);
  overlapSweeper.stop();

  // Error logging without leaking details or throwing
  const errorLogs = [];
  const errSweeper = startHoldSweeper({
    sweep: async () => {
      throw new Error('sensitive db connection string');
    },
    intervalMs: 60000,
    logger: { error: msg => errorLogs.push(msg) },
    runOnStart: false,
  });
  await errSweeper.runOnce();
  errSweeper.stop();
  assert.deepEqual(errorLogs, ['Hold expiration sweep failed']);
});

test('policies.handovers.assertHandoverEditable enforces 3 approved steps for create action', async () => {
  function makePolicies(steps) {
    const queries = [];
    const client = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: steps };
      },
    };
    const policies = createPolicies({
      db: { query: async () => ({ rows: [] }) },
      authStore: { getRolesAndPermissions: async () => ({ roles: ['sale'], permissions: [] }) },
    });
    return { policies, client, queries };
  }

  const order = { id: 'order-1', status: 'pending_approval' };

  // 0 steps -> 422
  {
    const { policies, client, queries } = makePolicies([]);
    await assert.rejects(
      () => policies.handovers.assertHandoverEditable(client, { order, action: 'create' }),
      err => err.status === 422 && err.code === 'BUSINESS_RULE_UNMET'
    );
    assert.equal(queries[0].sql, 'SELECT * FROM public.order_approval_steps WHERE order_id=$1 ORDER BY step_no');
    assert.deepEqual(queries[0].params, ['order-1']);
  }

  // 2 approved steps -> 422
  {
    const { policies, client } = makePolicies([
      { step_no: 1, status: 'approved' },
      { step_no: 2, status: 'approved' },
    ]);
    await assert.rejects(
      () => policies.handovers.assertHandoverEditable(client, { order, action: 'create' }),
      err => err.status === 422 && err.code === 'BUSINESS_RULE_UNMET'
    );
  }

  // 1 rejected step out of 3 -> 422
  {
    const { policies, client } = makePolicies([
      { step_no: 1, status: 'approved' },
      { step_no: 2, status: 'rejected' },
      { step_no: 3, status: 'pending' },
    ]);
    await assert.rejects(
      () => policies.handovers.assertHandoverEditable(client, { order, action: 'create' }),
      err => err.status === 422 && err.code === 'BUSINESS_RULE_UNMET'
    );
  }

  // 3 approved steps -> true
  {
    const { policies, client } = makePolicies([
      { step_no: 1, status: 'approved' },
      { step_no: 2, status: 'approved' },
      { step_no: 3, status: 'approved' },
    ]);
    const ok = await policies.handovers.assertHandoverEditable(client, { order, action: 'create' });
    assert.equal(ok, true);
  }

  // Locked order -> 409 before checking approval steps
  {
    const { policies, client, queries } = makePolicies([]);
    await assert.rejects(
      () => policies.handovers.assertHandoverEditable(client, { order: { id: 'order-1', status: 'cancelled' }, action: 'create' }),
      err => err.status === 409 && err.code === 'ORDER_LOCKED'
    );
    assert.equal(queries.length, 0);
  }
});
