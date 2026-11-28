const test = require('node:test');
const assert = require('node:assert/strict');
const { parseListQuery, pageMeta } = require('../src/shared/query');
const { versionTag, requireVersion, versionConflict } = require('../src/shared/version');

test('list parsing applies defaults, allowlists and safe limits', () => {
  assert.deepEqual(parseListQuery({}, {}), { page: 1, pageSize: 20, offset: 0, sortColumn: 'created_at', sortDirection: 'DESC', filters: {} });
  const result = parseListQuery({ page: '2', pageSize: '100', sort: 'name', q: 'Ford' }, { sorts: { name: 'name' }, filters: { q: true } });
  assert.equal(result.offset, 100); assert.equal(result.sortDirection, 'ASC'); assert.equal(result.filters.q, 'Ford');
  for (const query of [{ pageSize: '101' }, { page: '0' }, { sort: 'name;drop' }, { unknown: 'x' }, { page: ['1', '2'] }]) {
    assert.throws(() => parseListQuery(query), error => error.status === 422);
  }
  assert.deepEqual(pageMeta(1, 20, 0), { page: 1, pageSize: 20, total: 0, totalPages: 0 });
});

test('ETag preconditions reject missing and malformed versions', () => {
  assert.equal(versionTag('123'), '"v123"');
  assert.equal(requireVersion('"v123"'), '123');
  assert.throws(() => requireVersion(), error => error.status === 428);
  assert.throws(() => requireVersion('W/"v123"'), error => error.status === 412);
  assert.equal(versionConflict().code, 'VERSION_CONFLICT');
});
