const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createApp } = require('../src/app');
const {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_WARNING_LEAD_MS,
  STORAGE_KEY,
  createIdleWatcher,
} = require('../public/js/idle-logout');

function digest(token) {
  return createHash('sha256').update(token).digest('hex');
}

test('createIdleWatcher enforces 5-minute idle timeout, warning, activity reset, and cross-tab sync', () => {
  assert.equal(DEFAULT_TIMEOUT_MS, 5 * 60 * 1000);
  assert.equal(DEFAULT_WARNING_LEAD_MS, 30 * 1000);

  let currentNow = 1_000_000;
  let warnCalls = [];
  let timeoutCount = 0;
  const memStore = new Map();
  const fakeStorage = {
    getItem: key => (memStore.has(key) ? memStore.get(key) : null),
    setItem: (key, val) => memStore.set(key, String(val)),
  };

  const watcher = createIdleWatcher({
    timeoutMs: DEFAULT_TIMEOUT_MS,
    warningLeadMs: DEFAULT_WARNING_LEAD_MS,
    now: () => currentNow,
    storage: fakeStorage,
    onWarn: sec => warnCalls.push(sec),
    onTimeout: () => {
      timeoutCount += 1;
    },
  });

  // Before warning window (4m29s)
  currentNow += 4 * 60 * 1000 + 29_000;
  assert.equal(watcher.check().status, 'active');
  assert.equal(warnCalls.length, 0);
  assert.equal(timeoutCount, 0);

  // Enters warning window at 4m30s -> warns once with 30s left
  currentNow += 1_000;
  const w1 = watcher.check();
  assert.equal(w1.status, 'warning');
  assert.equal(w1.remainingSeconds, 30);
  assert.deepEqual(warnCalls, [30]);

  // Repeated check inside warning window does not re-toast
  currentNow += 5_000;
  assert.equal(watcher.check().status, 'warning');
  assert.equal(warnCalls.length, 1);

  // User interacts -> resets idle timer & clears warning flag
  watcher.recordActivity(true);
  assert.equal(watcher.check().status, 'active');

  // Cross-tab activity extends deadline
  const activityBase = currentNow;
  currentNow = activityBase + 4 * 60 * 1000 + 40_000;
  fakeStorage.setItem(STORAGE_KEY, String(activityBase + 4 * 60 * 1000 + 30_000));
  assert.equal(watcher.check().status, 'active');

  // Mobile screen sleeps past 5 minutes -> next check on wake immediately triggers timeout once
  currentNow += 5 * 60 * 1000 + 5_000;
  assert.equal(watcher.check().status, 'timeout');
  assert.equal(timeoutCount, 1);
  assert.equal(watcher.check().status, 'stopped');
  assert.equal(timeoutCount, 1);
});

test('Idle logout scripts, login notice, and "Chưa có thông tin" wording render without "Chưa cấu hình"', async () => {
  const token = 'i'.repeat(43);
  const tokenHash = digest(token);
  const store = {
    async getSession(hash) {
      if (hash !== tokenHash) return null;
      return {
        id: 'u-idle-test',
        username: 'sale1',
        full_name: 'Nguyễn Văn Sale',
        is_active: true,
        must_change_password: false,
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
      };
    },
    async getRolesAndPermissions() {
      return { roles: ['sale'], permissions: [] };
    },
  };
  const config = {
    secure: false,
    origins: ['http://127.0.0.1'],
    csrfSecret: 'test-csrf-secret-for-idle-logout',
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
    const idleJsRes = await fetch(`${baseUrl}/js/idle-logout.js`);
    assert.equal(idleJsRes.status, 200);
    const idleJsText = await idleJsRes.text();
    assert.match(idleJsText, /5 \* 60 \* 1000/);

    const loginRes = await fetch(`${baseUrl}/login`);
    assert.equal(loginRes.status, 200);
    const loginHtml = await loginRes.text();
    assert.ok(loginHtml.includes('id="idle-logout-alert"'));
    assert.ok(loginHtml.includes("params.get('reason') === 'idle'"));

    const chartsRes = await fetch(`${baseUrl}/js/charts.js`);
    assert.equal(chartsRes.status, 200);
    const chartsText = await chartsRes.text();
    assert.equal(chartsText.includes('Chưa cấu hình'), false);
    assert.ok(chartsText.includes('Chưa có thông tin'));

    for (const route of ['/', '/stock', '/reports/sales', '/customers/check-deal']) {
      const res = await fetch(`${baseUrl}${route}`, {
        headers: { Cookie: `pmf_session=${token}` },
      });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.equal(html.includes('Chưa cấu hình'), false, `Found "Chưa cấu hình" in ${route}`);
      assert.equal(html.includes('chưa cấu hình'), false, `Found "chưa cấu hình" in ${route}`);
      if (route !== '/login') {
        assert.ok(html.includes('/js/idle-logout.js'), `Missing /js/idle-logout.js in ${route}`);
      }
    }
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
