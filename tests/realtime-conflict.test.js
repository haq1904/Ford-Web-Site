'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('background resync is silent while editing, real events warn once and refresh after editing', async () => {
  const listeners = {};
  const window = {
    addEventListener(name, handler) { listeners[name] = handler; },
    dispatchEvent() {},
    scrollX: 0,
    scrollY: 0,
    scrollTo() {},
  };
  const document = {
    visibilityState: 'visible',
    activeElement: null,
    addEventListener() {},
    querySelectorAll() { return []; },
  };
  const context = vm.createContext({
    window, document, navigator: { onLine: true },
    setTimeout, clearTimeout, setInterval, clearInterval,
    CustomEvent: class { constructor(name, init) { this.type = name; this.detail = init.detail; } },
  });
  vm.runInContext(fs.readFileSync('public/js/realtime-sync.js', 'utf8'), context);
  let dirty = true;
  let warnings = 0;
  let refreshes = 0;
  window.pmfRealtime.register('stock', {
    topics: ['vehicles'],
    coalesceMs: 1,
    isDirty: () => dirty,
    onConflict: () => { warnings++; },
    refresh: async () => { refreshes++; },
  });
  window.pmfRealtime.setSessionActive(true);
  const wait = () => new Promise(resolve => setTimeout(resolve, 20));
  try {
    window.pmfRealtime.resyncAll('multi_instance_poll');
    await wait();
    window.pmfRealtime.resyncAll('sse_reconnected');
    await wait();
    assert.equal(warnings, 0);
    assert.equal(refreshes, 0);
    window.pmfRealtime.dispatch({ id: '1', eventType: 'vehicles.updated' });
    await wait();
    window.pmfRealtime.dispatch({ id: '2', eventType: 'vehicles.updated' });
    await wait();
    assert.equal(warnings, 1);
    dirty = false;
    window.pmfRealtime.resyncAll('dealer_import_closed');
    await wait();
    assert.equal(refreshes, 1);
    dirty = true;
    window.pmfRealtime.dispatch({ id: '3', eventType: 'vehicles.updated' });
    await wait();
    assert.equal(warnings, 2);
  } finally {
    window.pmfRealtime.setSessionActive(false);
    window.pmfRealtime.unregister('stock');
  }
});

test('realtime scroll guard ignores stale snapshot if user scrolled/switched tabs mid-refresh, and pmfScrollToTop scrolls smoothly respecting reduced motion', async () => {
  const listeners = {};
  const scrollCalls = [];
  let reducedMotion = false;
  const window = {
    addEventListener(name, handler) { listeners[name] = handler; },
    dispatchEvent() {},
    matchMedia(q) {
      return { matches: q.includes('prefers-reduced-motion') ? reducedMotion : false };
    },
    scrollX: 0,
    scrollY: 320,
    scrollTo(opts) {
      scrollCalls.push(opts);
      if (opts && typeof opts === 'object' && typeof opts.top === 'number') window.scrollY = opts.top;
    },
  };
  const document = {
    visibilityState: 'visible',
    activeElement: null,
    addEventListener() {},
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  const context = vm.createContext({
    window,
    document,
    navigator: { onLine: true },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: fn => fn(),
    CustomEvent: class { constructor(name, init) { this.type = name; this.detail = init.detail; } },
  });
  vm.runInContext(fs.readFileSync('public/js/realtime-sync.js', 'utf8'), context);

  window.pmfRealtime.setSessionActive(true);
  let onRefreshHook = null;
  window.pmfRealtime.register('stock', {
    topics: ['vehicles'],
    coalesceMs: 1,
    refresh: async () => { if (onRefreshHook) await onRefreshHook(); },
  });

  const wait = () => new Promise(resolve => setTimeout(resolve, 25));
  try {
    // 1. User stayed still -> drifted scrollY IS restored back to snapshot (320)
    onRefreshHook = () => { window.scrollY = 260; };
    window.pmfRealtime.dispatch({ id: 'drift-1', eventType: 'vehicles.updated' });
    await wait();
    assert.equal(scrollCalls.length, 1);
    assert.equal(scrollCalls[0].top, 320);

    // 2. User interacted (e.g. wheel / pmfScrollToTop) mid-refresh -> snapshot MUST NOT yank scrollY back!
    scrollCalls.length = 0;
    window.scrollY = 320;
    onRefreshHook = () => {
      if (typeof listeners.wheel === 'function') listeners.wheel();
      window.scrollY = 0;
    };
    window.pmfRealtime.dispatch({ id: 'drift-2', eventType: 'vehicles.updated' });
    await wait();
    assert.equal(scrollCalls.length, 0, 'Must not yank user scroll after mid-refresh navigation');
    assert.equal(window.scrollY, 0);

    // 3. pmfScrollToTop uses smooth by default, auto under prefers-reduced-motion
    window.scrollY = 480;
    window.pmfScrollToTop();
    assert.equal(scrollCalls[0].behavior, 'smooth');
    assert.equal(scrollCalls[0].top, 0);

    reducedMotion = true;
    scrollCalls.length = 0;
    window.scrollY = 480;
    window.pmfScrollToTop();
    assert.equal(scrollCalls[0].behavior, 'auto');
    assert.equal(scrollCalls[0].top, 0);
  } finally {
    window.pmfRealtime.setSessionActive(false);
    window.pmfRealtime.unregister('stock');
  }
});
