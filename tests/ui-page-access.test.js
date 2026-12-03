'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createApp } = require('../src/app');

test('authenticated page access follows role and separate user.manage permission', async () => {
  const tokens = { sale: 'a'.repeat(43), admin: 'b'.repeat(43), accountant: 'c'.repeat(43), manager: 'd'.repeat(43), delegated: 'e'.repeat(43) };
  const records = Object.fromEntries(Object.entries(tokens).map(([role, token]) => [createHash('sha256').update(token).digest('hex'), role]));
  const store = {
    async getSession(hash) {
      const id = records[hash];
      return id ? { id, username: id, full_name: id, is_active: true, must_change_password: false, expires_at: new Date(Date.now() + 3600000).toISOString() } : null;
    },
    async getRolesAndPermissions(id) {
      return { roles: id === 'delegated' ? ['sale'] : [id], permissions: id === 'delegated' ? ['user.manage'] : [] };
    },
  };
  const config = { secure: false, origins: [], csrfSecret: 'test-only', ttl: 3600, limit: 100, windowSeconds: 60 };
  const server = createApp({ config, store }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    for (const [role, path, expected] of [
      ['sale', '/orders/create', 200], ['accountant', '/orders/create', 403],
      ['sale', '/ford-orders', 403], ['admin', '/ford-orders', 200],
      ['sale', '/vehicles', 403], ['admin', '/vehicles', 200], ['manager', '/vehicles', 200],
      ['sale', '/stock', 200],
      ['admin', '/admin/users', 403], ['delegated', '/admin/users', 200],
      ['manager', '/finance/receipts', 200], ['admin', '/finance/receipts', 403],
    ]) {
      const response = await fetch(base + path, { headers: { Cookie: `pmf_session=${tokens[role]}` }, redirect: 'manual' });
      assert.equal(response.status, expected, `${role} ${path}`);
    }
    const stockResponse = await fetch(`${base}/stock`, { headers: { Cookie: `pmf_session=${tokens.sale}` } });
    const html = await stockResponse.text();
    const saleMenu = html.match(/<div class="pmf-nav-group pmf-role-section[^>]*data-role="sale">([\s\S]*?)<\/ul>/)?.[1];
    assert.ok(saleMenu, 'sale sidebar is rendered');
    assert.match(saleMenu, /href="\/stock"/);
    assert.doesNotMatch(saleMenu, /href="\/vehicles"/);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
