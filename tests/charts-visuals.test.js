const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createApp } = require('../src/app');

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function makeMockStore(token, info) {
  const tokenHash = digest(token);
  return {
    async getSession(hash) {
      if (hash !== tokenHash) return null;
      return {
        id: info.id,
        username: info.username,
        full_name: info.fullName,
        is_active: true,
        must_change_password: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        last_login_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    },
    async getRolesAndPermissions(userId) {
      return userId === info.id
        ? { roles: info.roles, permissions: [] }
        : { roles: [], permissions: [] };
    },
  };
}

test('Visual chart library, styles, and all 5 chart groups render across 7 views', async () => {
  const token = 'c'.repeat(43);
  const store = makeMockStore(token, {
    id: 'user-admin-charts',
    username: 'admin',
    fullName: 'Quản Trị Viên',
    roles: ['manager'],
  });
  const config = {
    secure: false,
    origins: ['http://127.0.0.1'],
    csrfSecret: 'test-csrf-secret-for-charts-suite',
    ttl: 3600,
    limit: 100,
    windowSeconds: 60,
  };

  const app = createApp({ config, store });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Static assets: /js/charts.js and /css/components.css
    const jsRes = await fetch(`${baseUrl}/js/charts.js`);
    assert.equal(jsRes.status, 200);
    const jsText = await jsRes.text();
    for (const sym of ['pmfCharts', 'renderDonut', 'renderStackedBars', 'renderBarChart', 'renderFunnel']) {
      assert.ok(jsText.includes(sym), `Missing symbol "${sym}" in /js/charts.js`);
    }

    const cssRes = await fetch(`${baseUrl}/css/components.css`);
    assert.equal(cssRes.status, 200);
    const cssText = await cssRes.text();
    for (const cls of ['.pmf-charts-grid', '.pmf-donut-svg', '.pmf-funnel-list']) {
      assert.ok(cssText.includes(cls), `Missing CSS selector "${cls}" in /css/components.css`);
    }

    // 2. All 7 pages load /js/charts.js and include expected chart containers
    const checks = [
      { route: '/', ids: ['chart-dashboard-orders', 'chart-dashboard-stock'] },
      { route: '/stock', ids: ['chart-stock-by-model'] },
      { route: '/reports/sales', ids: ['chart-sales-by-rep', 'chart-sales-mix'] },
      { route: '/finance/receipts', ids: ['chart-receipts-flow', 'chart-receipts-types'] },
      { route: '/finance/loans', ids: ['chart-loans-purchase-mix', 'chart-loans-status'] },
      { route: '/registration', ids: ['chart-registration-funnel'] },
      { route: '/handover', ids: ['chart-handover-funnel'] },
    ];

    for (const chk of checks) {
      const res = await fetch(`${baseUrl}${chk.route}`, {
        headers: { Cookie: `pmf_session=${token}` },
      });
      assert.equal(res.status, 200, `Expected 200 on ${chk.route}`);
      const html = await res.text();
      assert.ok(html.includes('/js/charts.js'), `Missing /js/charts.js script tag on ${chk.route}`);
      for (const id of chk.ids) {
        assert.ok(html.includes(`id="${id}"`), `Missing chart container #${id} on ${chk.route}`);
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
