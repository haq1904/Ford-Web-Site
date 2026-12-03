const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  function element() {
    const listeners = {};
    const classes = new Set();
    return {
      listeners, style: {}, disabled: false, textContent: '', innerHTML: '', attrs: {},
      classList: { add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c) },
      setAttribute(name, value) { this.attrs[name] = value; },
      addEventListener(name, fn) { listeners[name] = fn; },
      focus() {},
      click(event = {}) { return listeners.click?.({ target: this, ...event }); }
    };
  }
  const ids = ['root', 'dialog', 'title', 'body', 'close-btn', 'cancel-btn', 'confirm-btn'];
  const elements = Object.fromEntries(ids.map(id => [`pmf-modal-${id}`, element()]));
  const docListeners = {};
  const document = {
    getElementById: id => elements[id], body: { style: {} }, activeElement: element(),
    addEventListener: (name, fn) => { docListeners[name] = fn; }
  };
  const window = {};
  const html = fs.readFileSync(path.join(__dirname, '../views/partials/modal.ejs'), 'utf8');
  vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], { window, document });
  return { window, elements, docListeners };
}

test('pending confirmation blocks repeat and all user dismissal paths', async () => {
  const { window, elements, docListeners } = setup();
  const root = elements['pmf-modal-root'];
  const confirm = elements['pmf-modal-confirm-btn'];
  let finish, calls = 0, cancellations = 0;
  window.pmfModal({ onConfirm: () => { calls++; return new Promise(resolve => { finish = resolve; }); }, onCancel: () => cancellations++ });
  const request = confirm.click();
  confirm.click();
  elements['pmf-modal-close-btn'].click();
  elements['pmf-modal-cancel-btn'].click();
  root.click();
  docListeners.keydown({ key: 'Escape' });
  assert.equal(calls, 1);
  assert.equal(cancellations, 0);
  assert.equal(root.attrs['aria-hidden'], 'false');
  assert.equal(root.attrs['aria-busy'], 'true');
  finish(false);
  await request;
  assert.equal(confirm.disabled, false);
  assert.equal(root.attrs['aria-hidden'], 'false');
  elements['pmf-modal-cancel-btn'].click();
  assert.equal(cancellations, 1);
  assert.equal(root.attrs['aria-hidden'], 'true');
});

test('completion of an earlier confirmation cannot change a replacement modal', async () => {
  const { window, elements } = setup();
  let finish;
  window.pmfModal({ confirmText: 'Cũ', onConfirm: () => new Promise(resolve => { finish = resolve; }) });
  const request = elements['pmf-modal-confirm-btn'].click();
  window.pmfModal({ title: 'Mới', confirmText: 'Mới' });
  finish();
  await request;
  assert.equal(elements['pmf-modal-root'].attrs['aria-hidden'], 'false');
  assert.equal(elements['pmf-modal-title'].textContent, 'Mới');
  assert.equal(elements['pmf-modal-confirm-btn'].textContent, 'Mới');
  assert.equal(elements['pmf-modal-confirm-btn'].disabled, false);
});
