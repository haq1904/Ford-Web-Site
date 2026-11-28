const test = require('node:test');
const assert = require('node:assert/strict');
const { makeETag, assertIfMatch } = require('../src/shared/etag');
const { createIdempotency } = require('../src/shared/idempotency');

function memoryDb() {
  let records = new Map();
  let queue = Promise.resolve();
  return {
    transaction(fn) {
      const run = async () => {
        const draft = new Map([...records].map(([key, value]) => [key, { ...value }]));
        const client = { async query(sql, params) {
          const key = `${params[0]}:${params[1]}`;
          if (sql.includes('INSERT INTO')) {
            if (!draft.has(key)) draft.set(key, { request_hash: params[2], completed_at: null });
            return { rows: [] };
          }
          if (sql.includes('SELECT request_hash')) return { rows: [draft.get(key)] };
          if (sql.includes('UPDATE public.api_idempotency')) {
            Object.assign(draft.get(key), { response_status: params[2], response_body: JSON.parse(params[3]), response_headers: JSON.parse(params[4]), completed_at: 'now' });
            return { rows: [] };
          }
          throw new Error('Unexpected query');
        } };
        const result = await fn(client); records = draft; return result;
      };
      const result = queue.then(run); queue = result.catch(() => {}); return result;
    },
  };
}
const req = { actorId: '25f16916-fd73-4db5-b2d9-d12d400ed7e1', key: '25f16916-fd73-4db5-b2d9-d12d400ed7e2', method: 'POST', path: '/api/v1/example', body: { a: 1, b: 2 } };

test('ETags include resource and authorized representation', () => {
  const input = { resource: 'users', id: 'abc', revision: '1', representation: 'public' };
  const first = makeETag(input);
  assert.notEqual(first, makeETag({ ...input, representation: 'private' }));
  assert.notEqual(first, makeETag({ ...input, revision: '2' }));
  assertIfMatch(first, first);
  assert.throws(() => assertIfMatch(undefined, first), e => e.status === 428);
  assert.throws(() => assertIfMatch('W/'+first, first), e => e.status === 412);
});

test('retries and concurrent identical requests execute the operation once', async () => {
  const execute = createIdempotency({ db: memoryDb(), secret: 'x'.repeat(32) });
  let executions = 0;
  const work = async () => { executions++; return { status: 201, body: { id: '1' }, headers: { Location: '/api/v1/example/1' } }; };
  const [a, b] = await Promise.all([execute(req, work), execute({ ...req, body: { b: 2, a: 1 } }, work)]);
  assert.equal(executions, 1); assert.equal(a.replayed, false); assert.equal(b.replayed, true);
  assert.deepEqual(b.body, a.body); assert.equal(b.headers.location, '/api/v1/example/1');
  await assert.rejects(execute({ ...req, body: { a: 3 } }, work), e => e.status === 409 && e.code === 'IDEMPOTENCY_CONFLICT');
});

test('errors roll back the idempotency reservation', async () => {
  const execute = createIdempotency({ db: memoryDb(), secret: 'x'.repeat(32) });
  await assert.rejects(execute(req, async () => { throw new Error('failed'); }), /failed/);
  const result = await execute(req, async () => ({ status: 200, body: null }));
  assert.equal(result.replayed, false);
  await assert.rejects(execute({ ...req, key: 'bad' }, async () => {}), e => e.status === 422);
});
