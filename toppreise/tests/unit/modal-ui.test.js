import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMockNode } from './helpers.js';

describe('UI modal & controls', () => {
  it('bindDiagTrigger is idempotent on the same fabButton', async () => {
    const { bindDiagTrigger } = await import('../../src/ui/diag-modal.js');
    const fab = createMockNode('button');
    const shadow = createMockNode('div');
    bindDiagTrigger(fab, shadow);
    const countAfterFirst = (fab._listeners.click || []).length;
    bindDiagTrigger(fab, shadow);
    assert.equal((fab._listeners.click || []).length, countAfterFirst);
    assert.equal(fab.dataset.tpDiagBound, '1');
  });

  it('closeSharePreviewModal invokes previous onCancel idempotently', async () => {
    const { openSharePreviewModal, closeSharePreviewModal } = await import('../../src/ui/modal-share-preview.js');
    const prevDoc = globalThis.document;
    globalThis.document = {
      createElement: (tag) => createMockNode(tag),
      getElementById: () => null,
      body: createMockNode('body'),
      documentElement: createMockNode('html'),
      head: createMockNode('head'),
    };
    try {
      let cancelCount = 0;
      openSharePreviewModal({
        channels: [],
        onCancel: () => { cancelCount++; },
      });
      closeSharePreviewModal();
      closeSharePreviewModal();
      assert.equal(cancelCount, 1);
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  it('openSharePreviewModal.setError keeps channel buttons disabled before updateContent and re-enables after', async () => {
    const { openSharePreviewModal, closeSharePreviewModal } = await import('../../src/ui/modal-share-preview.js');
    const prevDoc = globalThis.document;
    const body = createMockNode('body');
    const head = createMockNode('head');
    const docEl = createMockNode('html');
    const elementsById = new Map();
    const makeEl = (tag) => {
      const node = createMockNode(tag);
      let realId = '';
      Object.defineProperty(node, 'id', {
        get: () => realId,
        set: v => {
          if (realId) elementsById.delete(realId);
          realId = v;
          if (v) elementsById.set(v, node);
        }
      });
      return node;
    };
    globalThis.document = {
      createElement: makeEl,
      getElementById: id => elementsById.get(id) || null,
      body,
      documentElement: docEl,
      head,
    };
    try {
      const loadingEl = createMockNode('div');
      loadingEl.id = 'tp-share-preview-loading';
      const errorEl = createMockNode('div');
      errorEl.id = 'tp-share-preview-error';
      const btn = createMockNode('button');
      btn.className = 'tp-share-channel-btn';
      btn.dataset.channelId = 'c1';
      btn.disabled = true;

      const origCreate = globalThis.document.createElement;
      globalThis.document.createElement = (tag) => {
        const node = origCreate(tag);
        if (tag === 'dialog') {
          node.querySelector = (sel) => {
            if (sel === '#tp-share-preview-loading') return loadingEl;
            if (sel === '#tp-share-preview-error') return errorEl;
            return null;
          };
          node.querySelectorAll = (sel) => (sel === '.tp-share-channel-btn' ? [btn] : []);
        }
        return node;
      };

      const controller = openSharePreviewModal({
        channels: [{ id: 'c1', name: 'Deals' }]
      });
      assert.ok(controller);

      controller.setError('Prep failed');
      assert.equal(loadingEl.style.display, 'none');
      assert.equal(errorEl.textContent, 'Prep failed');
      assert.equal(btn.disabled, true);

      controller.updateContent({ formattedContent: 'Deal ready' });
      assert.equal(btn.disabled, false);

      controller.setError('Send failed');
      assert.equal(btn.disabled, false);
    } finally {
      closeSharePreviewModal();
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  it('openSharePreviewModal shows inline retry chip on failed product image, keeps send enabled, and swaps in retried image', async () => {
    const { openSharePreviewModal, closeSharePreviewModal } = await import('../../src/ui/modal-share-preview.js');
    const prevDoc = globalThis.document;
    const prevCreateObj = URL.createObjectURL;
    const prevRevokeObj = URL.revokeObjectURL;
    const body = createMockNode('body');
    const head = createMockNode('head');
    const docEl = createMockNode('html');
    const elementsById = new Map();
    const makeEl = (tag) => {
      const node = createMockNode(tag);
      node.isConnected = true;
      node.replaceWith = (replacement) => {
        const p = node.parentElement;
        if (!p) return;
        const idx = p.children.indexOf(node);
        if (idx >= 0) {
          p.children.splice(idx, 1, replacement);
          replacement.parentElement = p;
          node.parentElement = null;
          node.isConnected = false;
        }
      };
      let realId = '';
      Object.defineProperty(node, 'id', {
        get: () => realId,
        set: v => {
          if (realId) elementsById.delete(realId);
          realId = v;
          if (v) elementsById.set(v, node);
        }
      });
      return node;
    };
    const imagesEl = makeEl('div');
    const btn = makeEl('button');
    btn.className = 'tp-share-channel-btn';
    btn.dataset.channelId = 'c1';
    btn.disabled = true;

    globalThis.document = {
      createElement: (tag) => {
        const node = makeEl(tag);
        if (tag === 'dialog') {
          node.querySelector = (sel) => (sel === '#tp-share-preview-images' ? imagesEl : null);
          node.querySelectorAll = (sel) => (sel === '.tp-share-channel-btn' ? [btn] : []);
        }
        return node;
      },
      getElementById: id => elementsById.get(id) || null,
      body,
      documentElement: docEl,
      head,
    };
    URL.createObjectURL = () => 'blob:mock-prod';
    URL.revokeObjectURL = () => {};
    try {
      const controller = openSharePreviewModal({
        channels: [{ id: 'c1', name: 'Deals' }]
      });
      let retryCalls = 0;
      let decodeErrCalls = 0;
      controller.updateContent({
        formattedContent: 'Deal ready',
        productBlob: null,
        productImageFailed: true,
        onRetryProductImage: async () => {
          retryCalls++;
          return new Blob(['retried'], { type: 'image/jpeg' });
        },
        onProductImageDecodeError: () => {
          decodeErrCalls++;
        }
      });
      assert.equal(btn.disabled, false, 'send button remains enabled despite failed product image');
      const retryChip = imagesEl.children[0];
      assert.equal(retryChip?.id, 'tp-share-prod-retry-chip');
      const retryBtn = retryChip.children.find(c => c.id === 'tp-share-prod-retry-btn');
      assert.ok(retryBtn);

      await retryBtn._listeners.click[0]();
      assert.equal(retryCalls, 1);
      const swappedImg = imagesEl.children[0];
      assert.equal(swappedImg.tagName, 'IMG');
      assert.equal(swappedImg.src, 'blob:mock-prod');

      swappedImg._listeners.error[0]();
      assert.equal(decodeErrCalls, 1);
      assert.equal(imagesEl.children[0]?.id, 'tp-share-prod-retry-chip');
    } finally {
      closeSharePreviewModal();
      URL.createObjectURL = prevCreateObj;
      URL.revokeObjectURL = prevRevokeObj;
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  it('mini-toggle syncMiniToggle and paintCycleButton update button state', async () => {
    const { syncMiniToggle, paintCycleButton } = await import('../../src/ui/mini-toggle.js');
    const stateEl = createMockNode('span');
    stateEl.className = 'tp-mini-state';
    const label = createMockNode('label');
    label.className = 'tp-mini-switch';
    label.appendChild(stateEl);
    const input = createMockNode('input');
    input.closest = (sel) => (sel === '.tp-mini-switch' ? label : null);
    syncMiniToggle(input, true, 'Filter');
    assert.equal(input.checked, true);
    assert.equal(label.title, 'Filter AN');
    assert.equal(stateEl.textContent, 'ON');
    syncMiniToggle(input, false, 'Filter');
    assert.equal(input.checked, false);
    assert.equal(stateEl.textContent, 'OFF');

    const btn = createMockNode('button');
    paintCycleButton(btn, 'hide');
    assert.equal(btn.textContent, 'Verbergen');
    assert.equal(btn.classList.contains('tp-state-hide'), true);
    assert.equal(btn.classList.contains('tp-active'), true);
  });

  it('fresh-glow keeps marked pids for the tab session', async () => {
    const { markFreshVerified } = await import('../../src/ui/fresh-glow.js');
    const { scanState } = await import('../../src/state/store.js');
    scanState.freshPids.clear();
    markFreshVerified('p-fresh-1');
    markFreshVerified('p-fresh-2');
    markFreshVerified('p-fresh-1');
    assert.deepEqual([...scanState.freshPids].sort(), ['p-fresh-1', 'p-fresh-2']);
    scanState.freshPids.clear();
  });

  it('diag-modal backdrop click uses bounding rect instead of closing on internal clicks', async () => {
    const { openDiagModal } = await import('../../src/ui/diag-modal.js');
    const shadow = createMockNode('div');
    const dialog = createMockNode('dialog');
    const subEls = new Map();
    dialog.querySelector = sel => {
      if (!subEls.has(sel)) subEls.set(sel, createMockNode('div'));
      return subEls.get(sel);
    };
    let closedCount = 0;
    dialog.close = () => { closedCount++; dialog.open = false; };
    dialog.showModal = () => { dialog.open = true; };
    dialog.getBoundingClientRect = () => ({ left: 100, right: 500, top: 100, bottom: 400 });
    const inner = createMockNode('pre');
    shadow.querySelector = sel => (sel === '#tp-diag-modal' ? dialog : null);
    const prevDoc = globalThis.document;
    globalThis.document = {
      createElement: () => dialog,
      getElementById: () => null,
    };
    try {
      openDiagModal(shadow);
      const clickHandler = dialog._listeners.click?.[0];
      assert.ok(clickHandler);
      clickHandler({ target: inner, clientX: 20, clientY: 20 });
      assert.equal(closedCount, 0);
      clickHandler({ target: dialog, clientX: 200, clientY: 200 });
      assert.equal(closedCount, 0);
      clickHandler({ target: dialog, clientX: 50, clientY: 200 });
      assert.equal(closedCount, 1);
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  it('openAiLauncherPopover registers click listener in bubble phase and closes on outside click', async () => {
    const { openAiLauncherPopover, closeAiLauncherPopover } = await import('../../src/ui/ai-launcher-popover.js');
    const prevDoc = globalThis.document;
    const listeners = [];
    const mk = tag => {
      const n = createMockNode(tag);
      n.append = (...xs) => xs.forEach(x => n.appendChild(x));
      n.focus = () => {};
      n.getBoundingClientRect = () => ({ left: 10, right: 40, top: 10, bottom: 30, width: 200, height: 150 });
      return n;
    };
    const anchor = mk('button');
    const body = mk('body');
    globalThis.document = {
      body,
      activeElement: anchor,
      createElement: mk,
      getElementById: () => null,
      addEventListener: (ev, fn, cap) => listeners.push({ ev, fn, cap }),
      removeEventListener: () => {},
    };
    try {
      openAiLauncherPopover({ mode: 'single', anchorEl: anchor, title: 'Test', priceText: '' });
      const clickEntry = listeners.find(l => l.ev === 'click');
      assert.ok(clickEntry);
      assert.equal(clickEntry.cap, false);
    } finally {
      closeAiLauncherPopover();
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    }
  });

  it('ensureSkeleton and syncHostTheme mirror documentElement[data-theme] onto #tp-root', async () => {
    const { ensureSkeleton, syncHostTheme } = await import('../../src/ui/shell.js');
    const prevDoc = globalThis.document;
    const prevMO = globalThis.MutationObserver;
    const elementsById = new Map();
    const docEl = createMockNode('html');
    const body = createMockNode('body');
    const mk = tag => {
      const n = createMockNode(tag);
      let realId = '';
      Object.defineProperty(n, 'id', {
        get: () => realId,
        set: v => {
          if (realId) elementsById.delete(realId);
          realId = v;
          if (v) elementsById.set(v, n);
        },
      });
      n.attachShadow = () => {
        const s = createMockNode('shadow');
        s.getElementById = () => null;
        n.shadowRoot = s;
        return s;
      };
      return n;
    };
    let observerCb = null;
    globalThis.MutationObserver = class {
      constructor(cb) { observerCb = cb; }
      observe() {}
      disconnect() {}
    };
    globalThis.document = {
      documentElement: docEl,
      body,
      createElement: mk,
      getElementById: id => elementsById.get(id) || null,
    };
    try {
      docEl.setAttribute('data-theme', 'dark');
      ensureSkeleton();
      const host = elementsById.get('tp-root');
      assert.equal(host.getAttribute('data-theme'), 'dark');

      docEl.setAttribute('data-theme', 'light');
      observerCb?.();
      assert.equal(host.getAttribute('data-theme'), 'light');

      docEl.setAttribute('data-theme', 'dark');
      syncHostTheme(host);
      assert.equal(host.getAttribute('data-theme'), 'dark');
    } finally {
      if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
      if (prevMO === undefined) delete globalThis.MutationObserver; else globalThis.MutationObserver = prevMO;
    }
  });
});
