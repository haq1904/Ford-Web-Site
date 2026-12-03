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

test('CSS spinner styles and zero fake KPI/sidebar flashes across main pages', async () => {
  const token = 's'.repeat(43);
  const store = makeMockStore(token, {
    id: 'user-admin-1',
    username: 'admin',
    fullName: 'Quản Trị Viên',
    roles: ['admin'],
  });
  const config = {
    secure: false,
    origins: ['http://127.0.0.1'],
    csrfSecret: 'test-csrf-secret-for-loading-state',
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
    const cssRes = await fetch(`${baseUrl}/css/components.css`);
    assert.equal(cssRes.status, 200);
    const cssText = await cssRes.text();
    assert.match(cssText, /@keyframes pmf-spin/);
    assert.match(cssText, /\.pmf-spinner\s*\{/);
    assert.match(cssText, /\.pmf-loading-state\s*\{/);
    assert.match(cssText, /prefers-reduced-motion:\s*reduce/);

    const routes = [
      '/',
      '/customers',
      '/vehicles',
      '/stock',
      '/ford-orders',
      '/orders',
      '/finance/receipts',
      '/finance/loans',
      '/finance/invoices',
      '/registration',
      '/handover',
      '/approvals',
      '/reports/sales',
      '/admin/users',
    ];

    const forbiddenHardcodedValues = [
      '128 Khách',
      '52 Xe',
      '68.5 Tỷ',
      '2.363 Tỷ',
      '5.8 Tỷ',
      '45 Users',
      '4.95 / 5★',
      '28 Đề Xuất',
      '6 Đợt',
      '3 việc',
      '<span class="pmf-nav-count">14</span>',
      '<span class="pmf-nav-count">5</span>',
      '<span class="pmf-nav-count">7</span>',
    ];

    for (const route of routes) {
      const res = await fetch(`${baseUrl}${route}`, {
        headers: { Cookie: `pmf_session=${token}` },
      });
      const restricted = ['/finance/receipts', '/finance/loans', '/finance/invoices', '/registration', '/reports/sales', '/admin/users'];
      if (restricted.includes(route)) {
        assert.equal(res.status, 403, `Expected role-based denial on ${route}`);
        continue;
      }
      assert.equal(res.status, 200, `Expected 200 on ${route}`);
      const html = await res.text();
      assert.ok(html.includes('pmf-spinner'), `Missing .pmf-spinner loading indicator in ${route}`);

      if (route === '/') {
        assert.equal(html.includes('Chế độ xem theo vai trò'), false, 'Logged-in dashboard must not render role switcher');
        assert.equal(html.includes('id="pmf-role-switcher-box"'), false, 'Logged-in dashboard must not render role switcher element');
        assert.equal(html.includes('Thông Tin Phiên Làm Việc & An Ninh'), false, 'Dashboard must not render security/session info card');
        assert.equal(html.includes('toggle-security-card'), false, 'Dashboard must not include security card toggle');
        assert.equal(html.includes('meta-csrf-preview'), false, 'Dashboard must not include security card fields');
        assert.equal(html.includes('pmf-card pmf-loading-state'), false, 'Dashboard KPI container must not use a full-panel loading card');
        assert.match(html, /class="pmf-kpi-value"><span class="pmf-spinner pmf-spinner-sm"/, 'Dashboard KPI numbers must show small inline spinners');
      }

      for (const bad of forbiddenHardcodedValues) {
        assert.equal(html.includes(bad), false, `Found hardcoded mock value "${bad}" in ${route}`);
      }
    }

    const extendedRoutes = [
      '/orders/create',
      '/orders/00000000-0000-4000-8000-000000000001',
      '/registration/checklist',
      '/handover/checklist',
    ];

    const forbiddenExtendedMockStrings = [
      'PMF-DH-260312',
      'Nguyễn Thành Long',
      'VNPMF2026WT00189',
      'REG-001',
      'ĐẠT 100%',
      'Ford Ranger Wildtrak',
      'Trần Quốc Bảo',
    ];

    for (const route of extendedRoutes) {
      const res = await fetch(`${baseUrl}${route}`, {
        headers: { Cookie: `pmf_session=${token}` },
      });
      if (route === '/orders/create' || route === '/registration/checklist') {
        assert.equal(res.status, 403, `Admin cannot access ${route}`);
        continue;
      }
      assert.equal(res.status, 200, `Expected 200 on ${route}`);
      const html = await res.text();
      assert.ok(html.includes('pmf-spinner'), `Missing .pmf-spinner loading indicator in ${route}`);

      for (const bad of forbiddenExtendedMockStrings) {
        assert.equal(html.includes(bad), false, `Found hardcoded mock string "${bad}" in ${route}`);
      }
    }

    const profileRes = await fetch(`${baseUrl}/admin/profile`, {
      headers: { Cookie: `pmf_session=${token}` },
    });
    assert.equal(profileRes.status, 200);
    const profileHtml = await profileRes.text();
    assert.equal(profileHtml.includes('Nguyễn Văn Hùng'), false, 'Profile must not flash fake Sale name');
    assert.equal(profileHtml.includes('badge-sale'), false, 'Admin profile SSR must not flash Sale role badge');
    assert.ok(profileHtml.includes('Quản Trị Viên'), 'Profile SSR should display authenticated user displayName');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
