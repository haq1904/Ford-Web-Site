'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAccountStore } = require('../src/modules/accounts/store');

test('account search applies all displayed fields before server pagination', async () => {
  const queries = [];
  const db = { query: async (sql, args) => {
    queries.push({ sql, args });
    return { rows: sql.includes('count(*)') ? [{ total: 11 }] : [] };
  } };
  const result = await createAccountStore(db).listUsers({ query:'customer@example.com', sort:'-createdAt', pageSize:10, offset:10 });
  assert.equal(result.total, 11);
  for (const { sql, args } of queries) {
    assert.match(sql, /u\.username/);
    assert.match(sql, /u\.full_name/);
    assert.match(sql, /u\.email/);
    assert.match(sql, /u\.phone/);
    assert.match(sql, /u\.id::text/);
    assert.equal(args[0], 'customer@example.com');
  }
  assert.deepEqual(queries[1].args.slice(-2), [10, 10]);
});
