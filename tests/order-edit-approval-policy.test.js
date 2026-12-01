const test = require('node:test');
const assert = require('node:assert/strict');
const { createPolicies } = require('../src/api/policies');

test('normal order changes are blocked after any approval or terminal state', async () => {
  let overrideCalls = 0;
  const policy = createPolicies({ db: {}, authStore: {}, overrides: { assertOrderChange: async () => { overrideCalls++; } } }).orders;
  const approved = { query: async () => ({ rowCount: 1 }) };
  await assert.rejects(policy.assertOrderChange(approved, { order: { id: 'o', status: 'new' } }), e => e.code === 'ORDER_LOCKED');
  await assert.rejects(policy.assertOrderChange(approved, { order: { id: 'o', status: 'delivered' } }), e => e.code === 'ORDER_LOCKED');
  assert.equal(overrideCalls, 0);
  await policy.assertOrderChange({ query: async () => ({ rowCount: 0 }) }, { order: { id: 'o', status: 'new' } });
  assert.equal(overrideCalls, 1);
});
