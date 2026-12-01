const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ejs = require('ejs');

const ROOT = path.join(__dirname, '..');

function walkEjsFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkEjsFiles(fullPath));
    } else if (fullPath.endsWith('.ejs')) {
      results.push(fullPath);
    }
  }
  return results.sort();
}

test('All EJS views render cleanly and every inline <script> block compiles without syntax errors', async () => {
  const ejsFiles = walkEjsFiles(path.join(ROOT, 'views'));
  assert.ok(ejsFiles.length > 0, 'Expected at least one .ejs file under views/');

  const locals = {
    title: 'Test',
    orderId: '00000000-0000-4000-8000-000000000001',
    printData: null,
    ssrAuth: {
      authenticated: true,
      userId: 'u1',
      role: 'admin',
      roles: ['admin'],
      permissions: ['user.manage'],
      canManageUsers: true,
      displayName: 'Admin',
    },
  };

  let compiledScriptCount = 0;

  for (const filePath of ejsFiles) {
    const rel = path.relative(ROOT, filePath).replace(/\\/g, '/');
    const html = await ejs.renderFile(filePath, locals);
    assert.equal(typeof html, 'string', `Expected string HTML from ${rel}`);

    let blockIdx = 0;
    for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
      const code = match[1];
      if (!code || !code.trim()) continue;
      blockIdx += 1;
      compiledScriptCount += 1;
      assert.doesNotThrow(
        () => new vm.Script(code, { filename: `${rel}#script-${blockIdx}` }),
        `Syntax error in ${rel} <script> block #${blockIdx}`
      );
    }
  }

  assert.ok(compiledScriptCount > 0, 'Expected inline <script> blocks across EJS views');
});

test('Mobile CSS touch targets, iOS input zoom prevention, hover guard, and 100dvh checks', () => {
  const componentsCss = fs.readFileSync(path.join(ROOT, 'public', 'css', 'components.css'), 'utf8');
  const styleCss = fs.readFileSync(path.join(ROOT, 'public', 'css', 'style.css'), 'utf8');

  // 44px touch targets
  assert.match(componentsCss, /\.pmf-toast-close\s*\{[^}]*44px/);
  assert.match(styleCss, /\.demo-account-chip\s*\{[^}]*44px/);
  assert.match(styleCss, /\.ford-demo-chip\s*\{[^}]*44px/);

  // 16px input font-size against iOS auto-zoom, @media (hover: hover), and 100dvh
  for (const [name, css] of [
    ['public/css/components.css', componentsCss],
    ['public/css/style.css', styleCss],
  ]) {
    assert.match(css, /font-size:\s*16px/, `${name} must declare font-size: 16px for mobile inputs`);
    assert.match(css, /@media\s*\(\s*hover:\s*hover\s*\)/, `${name} must guard hover styles with @media (hover: hover)`);
    assert.match(css, /100dvh/, `${name} must use 100dvh for mobile viewport sizing`);
  }
});
