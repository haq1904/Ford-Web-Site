const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const path = require('node:path');
const ejs = require('ejs');
const { createApp } = require('../src/app');

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

function makeMockStore(sessionsByToken) {
  const byHash = new Map();
  for (const [token, info] of Object.entries(sessionsByToken)) {
    byHash.set(digest(token), info);
  }

  return {
    async getSession(tokenHash) {
      const entry = byHash.get(tokenHash);
      if (!entry) return null;
      return {
        id: entry.id,
        username: entry.username,
        full_name: entry.fullName,
        is_active: true,
        must_change_password: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        last_login_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    },
    async getRolesAndPermissions(userId) {
      for (const entry of byHash.values()) {
        if (entry.id === userId) {
          return { roles: entry.roles, permissions: entry.permissions || [] };
        }
      }
      return { roles: [], permissions: [] };
    },
  };
}

function getSectionVisibility(html, role) {
  const re = new RegExp(`<div\\s+class="([^"]*\\bpmf-role-section\\b[^"]*)"\\s+data-role="${role}"`);
  const match = re.exec(html);
  assert.ok(match, `Missing .pmf-role-section for data-role="${role}"`);
  return match[1].split(/\s+/).includes('is-visible');
}

test('Sidebar SSR Role Rendering prevents FOUC across all 5 roles, guest, and expired cookies', async () => {
  const TOKENS = {
    sale: 'a'.repeat(43),
    accountant: 'b'.repeat(43),
    manager: 'c'.repeat(43),
    registration: 'd'.repeat(43),
    admin: 'e'.repeat(43),
    expired: 'z'.repeat(43),
  };

  const store = makeMockStore({
    [TOKENS.sale]: { id: 'u-sale', username: 'sale1', fullName: 'Nguyễn Văn Sale', roles: ['sale'] },
    [TOKENS.accountant]: { id: 'u-kt', username: 'kt1', fullName: 'Trần Thị Kế Toán', roles: ['accountant'] },
    [TOKENS.manager]: { id: 'u-ql', username: 'ql1', fullName: 'Lê Văn Quản Lý', roles: ['manager'] },
    [TOKENS.registration]: { id: 'u-dk', username: 'dk1', fullName: 'Phạm Đăng Ký', roles: ['registration'] },
    [TOKENS.admin]: { id: 'u-adm', username: 'adm1', fullName: 'Quản Trị Viên', roles: ['admin'] },
    [TOKENS.norole = 'n'.repeat(43)]: { id: 'u-none', username: 'none1', fullName: 'Không Vai Trò', roles: [] },
    [TOKENS.multi = 'm'.repeat(43)]: { id: 'u-multi', username: 'multi1', fullName: 'Sale Kế Toán', roles: ['sale', 'accountant'] },
    [TOKENS.multiRev = 'r'.repeat(43)]: { id: 'u-multirev', username: 'multirev1', fullName: 'Kế Toán Sale', roles: ['accountant', 'sale'] },
    [TOKENS.permOnly = 'u'.repeat(43)]: { id: 'u-permonly', username: 'perm1', fullName: 'Ủy Quyền User', roles: ['sale'], permissions: ['user.manage'] },
  });

  const config = {
    secure: false,
    origins: ['http://127.0.0.1'],
    csrfSecret: 'test-csrf-secret-for-ssr-sidebar',
    ttl: 3600,
    limit: 100,
    windowSeconds: 60,
  };

  const app = createApp({ config, store });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const allRoles = ['sale', 'ketoan', 'quanly', 'admin', 'dangky'];

  try {
    // 1. CSS hides .pmf-role-section by default, reveals .is-visible, and wraps sidebar tab labels
    const cssRes = await fetch(`${baseUrl}/css/components.css`);
    assert.equal(cssRes.status, 200);
    const cssText = await cssRes.text();
    assert.match(cssText, /\.pmf-role-section\s*\{[^}]*display:\s*none\s*;/);
    assert.match(cssText, /\.pmf-role-section\.is-visible\s*\{[^}]*display:\s*block\s*;/);
    assert.match(cssText, /\.pmf-nav-link\s+\.pmf-nav-label\s*\{[^}]*white-space:\s*normal\s*;/);

    // 2. Unauthenticated request: no role section is visible initially
    const guestRes = await fetch(`${baseUrl}/customers`);
    assert.equal(guestRes.status, 200);
    const guestHtml = await guestRes.text();
    for (const r of allRoles) {
      assert.equal(getSectionVisibility(guestHtml, r), false, `Guest should not see role section "${r}" initially`);
    }

    // 3. Non-admin roles: only matching role section is visible, admin is NOT visible
    const nonAdminCases = [
      { token: TOKENS.sale, expectedRole: 'sale', expectedName: 'Nguyễn Văn Sale' },
      { token: TOKENS.accountant, expectedRole: 'ketoan', expectedName: 'Trần Thị Kế Toán' },
      { token: TOKENS.manager, expectedRole: 'quanly', expectedName: 'Lê Văn Quản Lý' },
      { token: TOKENS.registration, expectedRole: 'dangky', expectedName: 'Phạm Đăng Ký' },
    ];

    for (const tc of nonAdminCases) {
      const res = await fetch(`${baseUrl}/customers`, {
        headers: { Cookie: `pmf_session=${tc.token}` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'private, no-store');
      const html = await res.text();

      for (const r of allRoles) {
        assert.equal(
          getSectionVisibility(html, r),
          r === tc.expectedRole,
          `Role "${tc.expectedRole}" should only show "${tc.expectedRole}", got mismatch on "${r}"`
        );
      }

      assert.equal(html.includes('Vai trò hiện tại:'), false, 'Sidebar must not show redundant top role box');
      assert.equal(html.includes('id="pmf-sidebar-role-tag"'), false, 'Sidebar must not include #pmf-sidebar-role-tag');
      assert.equal(html.includes('class="pmf-sidebar-footer"'), false, 'Sidebar must not include bottom role card');

      const sidebarMatch = /<aside class="pmf-sidebar"[\s\S]*?<\/aside>/.exec(html);
      assert.ok(sidebarMatch, 'Missing <aside class="pmf-sidebar">');
      const visibleLabels = [...sidebarMatch[0].matchAll(/class="(?:pmf-nav-label|pmf-nav-title)"[^>]*>([^<]+)</g)]
        .map(m => m[1])
        .join(' | ');
      assert.ok(visibleLabels.length > 0, 'Sidebar visible labels missing');
      for (const eng of ['Dashboard', 'Stock', 'CRM', 'Deal', 'VAT', 'VIN', 'PDI', '(SALE)', '(ADMIN)']) {
        assert.equal(visibleLabels.includes(eng), false, `Sidebar must be pure Vietnamese without "${eng}"`);
      }

      const roleLabelMap = {
        sale: 'Bán hàng',
        ketoan: 'Kế toán',
        quanly: 'Quản lý',
        admin: 'Quản trị',
        dangky: 'Đăng ký'
      };
      assert.match(
        html,
        new RegExp(`id="nav-user-role-badge"[^>]*class="pmf-badge badge-${tc.expectedRole}"[^>]*>${roleLabelMap[tc.expectedRole]}<`)
      );
      assert.match(html, new RegExp(`id="nav-user-name">${tc.expectedName}<`));
      assert.match(html, /id="nav-user-menu"[^>]*style="display:\s*inline-flex;"/);
      assert.match(html, /id="nav-user-info"[^>]*aria-controls="pmf-user-dropdown"/);
      assert.match(html, /id="pmf-user-dropdown"[\s\S]*id="nav-change-pwd-btn"[\s\S]*id="nav-logout-btn"/);
    }

    // 4. Admin role WITHOUT user.manage: sees ONLY admin section, /admin/users is hidden, badge shows Quản trị
    const adminRes = await fetch(`${baseUrl}/customers`, {
      headers: { Cookie: `pmf_session=${TOKENS.admin}` },
    });
    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.headers.get('cache-control'), 'private, no-store');
    const adminHtml = await adminRes.text();
    for (const r of allRoles) {
      assert.equal(
        getSectionVisibility(adminHtml, r),
        r === 'admin',
        `Admin without extra roles should only see "admin" section, got mismatch on "${r}"`
      );
    }
    assert.match(adminHtml, /id="pmf-nav-admin-users-item"[^>]*style="display:\s*none;"/);
    assert.match(adminHtml, /id="nav-user-role-badge"[^>]*class="pmf-badge badge-admin"[^>]*>Quản trị</);

    // 4b. Admin WITH user.manage permission sees /admin/users item
    const adminWithManageHtml = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'partials', 'sidebar.ejs'),
      {
        ssrAuth: {
          authenticated: true,
          role: 'admin',
          roles: ['admin'],
          permissions: ['user.manage'],
          canManageUsers: true,
          displayName: 'Quản Trị Viên',
        },
      }
    );
    assert.equal(getSectionVisibility(adminWithManageHtml, 'admin'), true);
    assert.equal(getSectionVisibility(adminWithManageHtml, 'sale'), false);
    assert.match(adminWithManageHtml, /id="pmf-nav-admin-users-item"[^>]*data-requires-permission="user\.manage"/);
    assert.doesNotMatch(adminWithManageHtml, /id="pmf-nav-admin-users-item"[^>]*display:\s*none/);

    // 5. Unknown/expired 43-char session cookie degrades gracefully with no sections visible
    const expiredRes = await fetch(`${baseUrl}/customers`, {
      headers: { Cookie: `pmf_session=${TOKENS.expired}` },
    });
    assert.equal(expiredRes.status, 200);
    const expiredHtml = await expiredRes.text();
    for (const r of allRoles) {
      assert.equal(getSectionVisibility(expiredHtml, r), false, `Expired session should not show "${r}"`);
    }

    // 6. Authenticated user with empty roles shows ZERO role sections (no fallback to sale) & Chưa phân vai trò
    const noRoleRes = await fetch(`${baseUrl}/customers`, {
      headers: { Cookie: `pmf_session=${TOKENS.norole}` },
    });
    assert.equal(noRoleRes.status, 200);
    const noRoleHtml = await noRoleRes.text();
    for (const r of allRoles) {
      assert.equal(getSectionVisibility(noRoleHtml, r), false, `Empty roles should not show "${r}"`);
    }
    assert.match(noRoleHtml, /id="nav-user-role-badge"[^>]*>Chưa phân vai trò</);

    // 7. Multi-role (and reversed order) shows both sale and ketoan sections identically
    for (const tok of [TOKENS.multi, TOKENS.multiRev]) {
      const mRes = await fetch(`${baseUrl}/customers`, { headers: { Cookie: `pmf_session=${tok}` } });
      assert.equal(mRes.status, 200);
      const mHtml = await mRes.text();
      assert.equal(getSectionVisibility(mHtml, 'sale'), true, 'Combined role must show sale');
      assert.equal(getSectionVisibility(mHtml, 'ketoan'), true, 'Combined role must show ketoan');
      assert.equal(getSectionVisibility(mHtml, 'admin'), false, 'Combined sale+accountant must not show admin');
    }

    // 8. Non-admin with user.manage permission sees #pmf-nav-admin-users-item
    const permRes = await fetch(`${baseUrl}/customers`, {
      headers: { Cookie: `pmf_session=${TOKENS.permOnly}` },
    });
    assert.equal(permRes.status, 200);
    const permHtml = await permRes.text();
    assert.equal(getSectionVisibility(permHtml, 'sale'), true);
    assert.doesNotMatch(permHtml, /id="pmf-nav-admin-users-item"[^>]*display:\s*none/);

    // 9. Registration (dangky) sidebar section must not contain /handover
    const regHtml = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'partials', 'sidebar.ejs'),
      {
        ssrAuth: {
          authenticated: true,
          role: 'dangky',
          roles: ['dangky'],
          permissions: [],
          canManageUsers: false,
          mustChangePassword: false,
          displayName: 'Phạm Đăng Ký',
        },
      }
    );
    const dangkyMatch = /<div class="pmf-nav-group pmf-role-section[^"]*" data-role="dangky">([\s\S]*?)<\/div>\s*<!-- NHÓM MENU: QUẢN TRỊ/.exec(regHtml);
    assert.ok(dangkyMatch, 'Missing dangky section');
    assert.equal(dangkyMatch[1].includes('href="/handover"'), false, 'dangky sidebar must not include /handover');

    // 9b. Removed redundant tabs: Sale must not see /registration or /handover; Accountant must not see /approvals#orders; Admin must not see /registration
    const saleOnlyRes = await fetch(`${baseUrl}/customers`, { headers: { Cookie: `pmf_session=${TOKENS.sale}` } });
    const saleOnlyHtml = await saleOnlyRes.text();
    const saleSecMatch = /data-role="sale">([\s\S]*?)data-role="ketoan"/.exec(saleOnlyHtml);
    assert.ok(saleSecMatch);
    assert.equal(saleSecMatch[1].includes('href="/registration"'), false);
    assert.equal(saleSecMatch[1].includes('href="/handover"'), false);
    const ktSecMatch = /data-role="ketoan">([\s\S]*?)data-role="quanly"/.exec(saleOnlyHtml);
    assert.ok(ktSecMatch);
    assert.equal(ktSecMatch[1].includes('href="/approvals#orders"'), false);
    const admSecMatch = /data-role="admin">([\s\S]*?)data-role="dangky"/.exec(adminHtml);
    assert.ok(admSecMatch);
    assert.equal(admSecMatch[1].includes('href="/registration"'), false);

    // 10. must_change_password redirects /customers -> /change-password?first=true and hides sidebar sections
    const pwdSidebarHtml = await ejs.renderFile(
      path.join(__dirname, '..', 'views', 'partials', 'sidebar.ejs'),
      {
        ssrAuth: {
          authenticated: true,
          role: 'admin',
          roles: ['admin'],
          permissions: ['user.manage'],
          canManageUsers: false,
          mustChangePassword: true,
          displayName: 'Đổi MK',
        },
      }
    );
    for (const r of allRoles) {
      assert.equal(getSectionVisibility(pwdSidebarHtml, r), false, `mustChangePassword must hide "${r}"`);
    }
    assert.match(pwdSidebarHtml, /id="pmf-nav-admin-users-item"[^>]*style="display:\s*none;"/);

    const mustChangeToken = 'w'.repeat(43);
    const mustChangeHash = digest(mustChangeToken);
    const pwdStore = {
      async getSession(hash) {
        if (hash !== mustChangeHash) return null;
        return {
          id: 'u-mustpwd',
          username: 'mustpwd',
          full_name: 'Must Change',
          is_active: true,
          must_change_password: true,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        };
      },
      async getRolesAndPermissions() {
        return { roles: ['sale'], permissions: [] };
      },
    };
    const pwdApp = createApp({ config, store: pwdStore });
    const pwdServer = pwdApp.listen(0, '127.0.0.1');
    await new Promise(resolve => pwdServer.once('listening', resolve));
    try {
      const rPwd = await fetch(`http://127.0.0.1:${pwdServer.address().port}/customers`, {
        headers: { Cookie: `pmf_session=${mustChangeToken}` },
        redirect: 'manual',
      });
      assert.equal(rPwd.status, 302);
      assert.equal(rPwd.headers.get('location'), '/change-password?first=true');
    } finally {
      await new Promise(resolve => pwdServer.close(resolve));
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
