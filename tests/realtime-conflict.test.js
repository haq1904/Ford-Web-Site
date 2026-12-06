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
