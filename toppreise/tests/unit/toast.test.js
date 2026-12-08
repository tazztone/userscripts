import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { showToast, getLastToastMessage } from '../../src/ui/toast.js';

describe('Toast message recorder', () => {
  it('records last shown toast message', () => {
    showToast('Erster Toast');
    assert.equal(getLastToastMessage(), 'Erster Toast');

    showToast('Zweiter Toast mit Spezialzeichen: 120T & Ø');
    assert.equal(getLastToastMessage(), 'Zweiter Toast mit Spezialzeichen: 120T & Ø');

    showToast('🔔 Preisalarm gesetzt');
    assert.equal(getLastToastMessage(), '🔔 Preisalarm gesetzt');

    showToast('⚠️ Übermittlung nicht bestätigt — bitte prüfen');
    assert.equal(getLastToastMessage(), '⚠️ Übermittlung nicht bestätigt — bitte prüfen');
  });

  it('accepts optional interactive action config without throwing in non-DOM environments', () => {
    let clicked = false;
    showToast('➕ +12 weitere Deals geladen', {
      actionLabel: '↩ Rückgängig',
      onAction: () => { clicked = true; },
      durationMs: 5000
    });
    assert.equal(getLastToastMessage(), '➕ +12 weitere Deals geladen');
    assert.equal(clicked, false);
  });

  it('coalesces non-interactive toasts while preserving interactive action toasts', () => {
    const createEl = (tag) => {
      const classes = new Set();
      const children = [];
      const el = {
        tagName: tag.toUpperCase(),
        children,
        parent: null,
        textContent: '',
        className: '',
        classList: {
          add: (...names) => names.forEach(n => classes.add(n)),
          contains: (n) => classes.has(n),
        },
        appendChild: (child) => { child.parent = el; children.push(child); return child; },
        remove: () => {
          if (!el.parent) return;
          const idx = el.parent.children.indexOf(el);
          if (idx >= 0) el.parent.children.splice(idx, 1);
          el.parent = null;
        },
        addEventListener: () => {},
        querySelectorAll: (sel) => {
          if (sel === '.tp-toast:not(.tp-toast-interactive)') {
            return children.filter(c => (c.classList.contains('tp-toast') || c.className.split(/\s+/).includes('tp-toast')) && !c.classList.contains('tp-toast-interactive'));
          }
          return [];
        },
      };
      return el;
    };

    const container = createEl('div');
    const shadow = {
      getElementById: (id) => (id === 'tp-toast-container' ? container : id === 'tp-settings-fab' ? createEl('button') : null),
    };
    const rootHost = { id: 'tp-root', shadowRoot: shadow, getAttribute: () => 'light', setAttribute: () => {} };
    const origDocument = globalThis.document;
    globalThis.document = {
      documentElement: { getAttribute: () => 'light' },
      getElementById: (id) => (id === 'tp-root' ? rootHost : null),
      createElement: (tag) => createEl(tag),
    };
    try {
      showToast('Status 1');
      showToast('Status 2');
      assert.equal(container.children.length, 1);
      assert.equal(container.children[0].children[0].textContent, 'Status 2');

      showToast('Aktion', { actionLabel: 'Los', onAction: () => {} });
      assert.equal(container.children.length, 2);

      showToast('Status 3');
      assert.equal(container.children.length, 2);
      assert.equal(container.children[0].classList.contains('tp-toast-interactive'), true);
      assert.equal(container.children[1].children[0].textContent, 'Status 3');
    } finally {
      globalThis.document = origDocument;
    }
  });
});

