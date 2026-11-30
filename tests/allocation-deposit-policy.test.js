const test = require('node:test');
const assert = require('node:assert/strict');
const { createPolicies } = require('../src/api/policies');

test('VIN allocation only accepts verified sufficient and unambiguous deposit for an unallocated order', async () => {
  const policy = createPolicies({ db: {}, authStore: {} }).allocations;
  const order = { id: '11111111-1111-4111-8111-111111111111', status: 'pending' };
  function client(summary, active = false) {
    return { async query(sql, params) {
      assert.deepEqual(params, [order.id]);
      if (sql.includes('payment_confirmations')) {
        assert.match(sql, /pa\.status IS DISTINCT FROM 'rejected'/);
        assert.match(sql, /c\.amount <= 0 OR c\.amount <> pr\.amount/);
        return { rows: [summary] };
      }
      if (sql.includes('vehicle_allocations')) return { rows: active ? [{}] : [], rowCount: active ? 1 : 0 };
      throw new Error('Unexpected query');
    } };
  }
  const good = { sufficient: true, ambiguous: false, has_adjustments: false };
  assert.equal(await policy.assertOrderEligible(client(good), { order, action: 'approve' }), true);
  await assert.rejects(policy.assertOrderEligible(client({ ...good, sufficient: false }), { order, action: 'approve' }), { code: 'BUSINESS_RULE_UNMET' });
  await assert.rejects(policy.assertOrderEligible(client({ ...good, ambiguous: true }), { order, action: 'approve' }), { code: 'BUSINESS_RULE_UNCONFIGURED' });
  await assert.rejects(policy.assertOrderEligible(client({ ...good, has_adjustments: true }), { order, action: 'approve' }), { code: 'BUSINESS_RULE_UNCONFIGURED' });
  await assert.rejects(policy.assertOrderEligible(client(good, true), { order, action: 'approve' }), { status: 409 });
  await assert.rejects(policy.assertOrderEligible(client(good), { order: { ...order, status: 'cancelled' }, action: 'approve' }), { status: 409 });
  await assert.rejects(policy.assertOrderEligible(client(good), { order: { ...order, status: 'delivered' }, action: 'approve' }), { status: 409 });
});
