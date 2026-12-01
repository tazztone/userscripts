import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DUP_BANNER_ID,
  SUITE_INSTANCE_ATTR,
  detectExistingSuiteInstance,
  showDuplicateInstanceWarning,
  watchForLateDuplicateInstance
} from '../../src/ui/duplicate-guard.js';

function createMockDoc() {
  const byId = new Map();
  const makeEl = tag => {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      style: { cssText: '' },
      children,
      parentNode: null,
      _id: '',
      _textContent: '',
      get id() { return this._id; },
      set id(v) {
        if (this._id) byId.delete(this._id);
        this._id = String(v || '');
        if (this._id) byId.set(this._id, this);
      },
      get textContent() {
        if (children.length === 0) return this._textContent;
        return this._textContent + children.map(c => c.textContent).join('');
      },
      set textContent(v) {
        this._textContent = String(v ?? '');
      },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(child) {
        child.parentNode = this;
        children.push(child);
        if (child.id) byId.set(child.id, child);
        return child;
      },
      remove() {
        if (this._id) byId.delete(this._id);
        if (this.parentNode) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
          this.parentNode = null;
        }
      },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      click() {
        for (const fn of listeners.get('click') || []) fn();
      }
    };
    return el;
  };

  const documentElement = makeEl('html');
  const body = makeEl('body');
  return {
    documentElement,
    body,
    createElement: makeEl,
    getElementById: id => byId.get(id) || null
  };
}

describe('Duplicate Userscript Instance Guard', () => {
  it('claims a clean document and stamps data-tp-suite-version', () => {
    const doc = createMockDoc();
    const conflict = detectExistingSuiteInstance('2.18.598-beta', doc);
    assert.equal(conflict, null);
    assert.equal(doc.documentElement.getAttribute(SUITE_INSTANCE_ATTR), '2.18.598-beta');
  });

  it('detects pre-existing unguarded stable instance via style/root and reads data-tp-diag version', () => {
    const doc = createMockDoc();
    const styleEl = doc.createElement('style');
    styleEl.id = 'tp-unified-settings-styles';
    doc.body.appendChild(styleEl);

    const rootEl = doc.createElement('div');
    rootEl.id = 'tp-root';
    rootEl.setAttribute('data-tp-diag', JSON.stringify({ version: '2.18.583' }));
    doc.body.appendChild(rootEl);

    const conflict = detectExistingSuiteInstance('2.18.598-beta', doc);
    assert.deepEqual(conflict, { version: '2.18.583' });
  });

  it('detects pre-existing guarded instance via data-tp-suite-version', () => {
    const doc = createMockDoc();
    assert.equal(detectExistingSuiteInstance('2.18.598', doc), null);
    const conflict = detectExistingSuiteInstance('2.18.598-beta', doc);
    assert.deepEqual(conflict, { version: '2.18.598' });
  });

  it('renders an idempotent, dismissible alert banner with safe textContent', () => {
    const doc = createMockDoc();
    const b1 = showDuplicateInstanceWarning({
      ownVersion: '2.18.598-beta',
      otherVersion: '<img src=x>',
      aborted: true
    }, doc);
    assert.ok(b1);
    assert.equal(b1.id, DUP_BANNER_ID);
    assert.equal(b1.getAttribute('data-tp-duplicate-aborted'), 'true');
    assert.ok(b1.textContent.includes('Toppreise Suite läuft doppelt'));
    assert.ok(b1.textContent.includes('v<img src=x>'));
    assert.ok(b1.textContent.includes('Nicht gestartet: v2.18.598-beta'));

    const b2 = showDuplicateInstanceWarning({
      ownVersion: '2.18.598-beta',
      otherVersion: '2.18.583',
      aborted: false
    }, doc);
    assert.strictEqual(b2, b1, 'second call is idempotent');
    assert.equal(doc.body.children.length, 1);

    const closeBtn = b1.children.find(c => c.tagName === 'BUTTON');
    assert.ok(closeBtn);
    closeBtn.click();
    assert.equal(doc.getElementById(DUP_BANNER_ID), null);
  });

  it('watchForLateDuplicateInstance warns on conflicting data-tp-diag or style overwrite', () => {
    const doc = createMockDoc();
    const rootEl = doc.createElement('div');
    rootEl.id = 'tp-root';
    doc.body.appendChild(rootEl);

    const styleEl = doc.createElement('style');
    styleEl.id = 'tp-unified-settings-styles';
    styleEl.textContent = '/* beta styles */';
    doc.body.appendChild(styleEl);

    const callbacks = [];
    const origMO = globalThis.MutationObserver;
    globalThis.MutationObserver = class MockMO {
      constructor(cb) { this.cb = cb; this.disconnected = false; }
      observe(target) { callbacks.push({ target, mo: this }); }
      disconnect() { this.disconnected = true; }
    };

    try {
      const stop = watchForLateDuplicateInstance({
        ownVersion: '2.18.598-beta',
        diagVersion: 'dev',
        expectedStyles: '/* beta styles */'
      }, doc);

      // Matching diagVersion ('dev') must not trigger
      rootEl.setAttribute('data-tp-diag', JSON.stringify({ version: 'dev' }));
      callbacks.find(c => c.target === rootEl).mo.cb();
      assert.equal(doc.getElementById(DUP_BANNER_ID), null);

      // Conflicting version triggers once and disconnects observers
      rootEl.setAttribute('data-tp-diag', JSON.stringify({ version: '2.18.583' }));
      callbacks.find(c => c.target === rootEl).mo.cb();
      const banner = doc.getElementById(DUP_BANNER_ID);
      assert.ok(banner);
      assert.equal(banner.getAttribute('data-tp-duplicate-aborted'), 'false');
      assert.ok(banner.textContent.includes('v2.18.583'));
      assert.ok(callbacks.every(c => c.mo.disconnected));
      stop();

      // Style overwrite trigger when diag is absent
      const doc2 = createMockDoc();
      const style2 = doc2.createElement('style');
      style2.id = 'tp-unified-settings-styles';
      style2.textContent = '/* beta */';
      doc2.body.appendChild(style2);
      callbacks.length = 0;

      watchForLateDuplicateInstance({
        ownVersion: '2.18.598-beta',
        diagVersion: '2.18.598-beta',
        expectedStyles: '/* beta */'
      }, doc2);
      style2.textContent = '/* stable */';
      callbacks.find(c => c.target === style2).mo.cb();
      const banner2 = doc2.getElementById(DUP_BANNER_ID);
      assert.ok(banner2);
      assert.equal(banner2.getAttribute('data-tp-duplicate-aborted'), 'false');
    } finally {
      globalThis.MutationObserver = origMO;
    }
  });
});
