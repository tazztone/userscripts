import test from 'node:test';
import assert from 'node:assert/strict';

import { isCustomFeedPage, getPageProfileType, getPageProfileLabel } from '../../src/page/adapter.js';
import { getFeedProfiles, getActiveFeedProfile, markPendingCustomFeed, isPendingCustomFeedFresh, clearPendingCustomFeed } from '../../src/ui/custom-feed-view.js';
import { hydrateImportedImages } from '../../src/page/sanitize.js';

test('adapter: detects /produktsuche#tp-feed as custom-feed profile', () => {
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche#tp-feed'), true);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche?sfh=pr~2#tp-feed'), true);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche'), false);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/neue-toppreise#tp-feed'), false);

  assert.equal(getPageProfileType('https://www.toppreise.ch/produktsuche#tp-feed'), 'custom-feed');
  assert.equal(getPageProfileType('https://www.toppreise.ch/produktsuche'), 'search');
  assert.equal(getPageProfileType('https://www.toppreise.ch/neue-toppreise'), 'neue');
  assert.equal(getPageProfileLabel('custom-feed'), '✨ Mein Feed');
});

test('custom-feed-view: returns normalized default profile when none saved', () => {
  const profiles = getFeedProfiles();
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].id, 'default');
  assert.deepEqual(profiles[0].ratings, ['2', '4']);
  assert.equal(getActiveFeedProfile().id, 'default');
});

test('custom-feed-view: isPendingCustomFeedFresh enforces 15s TTL and reloadOnly navType', () => {
  const prevStorage = globalThis.sessionStorage;
  const map = new Map();
  globalThis.sessionStorage = {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k)
  };
  try {
    const t0 = Date.now();
    markPendingCustomFeed({ reloadOnly: true });
    assert.equal(isPendingCustomFeedFresh(t0 + 10_000, 'reload'), true);
    assert.equal(isPendingCustomFeedFresh(t0 + 10_000, 'navigate'), false);
    assert.equal(isPendingCustomFeedFresh(t0 + 20_000, 'reload'), false);
    clearPendingCustomFeed();
    assert.equal(isPendingCustomFeedFresh(t0 + 1000, 'reload'), false);
  } finally {
    globalThis.sessionStorage = prevStorage;
  }
});

test('hydrateImportedImages: promotes safe data-src/data-srcset, preserves data-secsrc, blocks unsafe schemes', () => {
  const makeImg = (attrs, classes = []) => {
    const map = new Map(Object.entries(attrs));
    const cls = new Set(classes);
    return {
      nodeType: 1,
      tagName: 'IMG',
      getAttribute: k => map.get(k) ?? null,
      setAttribute: (k, v) => map.set(k, String(v)),
      removeAttribute: k => map.delete(k),
      classList: {
        contains: c => cls.has(c),
        remove: (...names) => names.forEach(n => cls.delete(n))
      },
      _map: map,
      _cls: cls
    };
  };

  const goodImg = makeImg(
    {
      src: 'https://imgsrv.toppreise.ch/img/0/128',
      'data-src': '//imgsrv.toppreise.ch/img/807691/80-505de0',
      'data-srcset': '//imgsrv.toppreise.ch/img/807691/160-505de0 2x',
      'data-secsrc': '//imgsrv.toppreise.ch/img/807691/80/1-505de0'
    },
    ['Plugin_Image', 'lazyload', 'f_showOnlyWithJS']
  );
  const badImg = makeImg({ 'data-src': 'javascript:alert(1)', 'data-srcset': 'data:image/svg+xml,evil 1x' }, ['lazyload']);
  const root = { nodeType: 1, tagName: 'DIV', querySelectorAll: () => [goodImg, badImg] };

  hydrateImportedImages(root);

  assert.equal(goodImg.getAttribute('src'), '//imgsrv.toppreise.ch/img/807691/80-505de0');
  assert.equal(goodImg.getAttribute('srcset'), '//imgsrv.toppreise.ch/img/807691/160-505de0 2x');
  assert.equal(goodImg.getAttribute('data-src'), null);
  assert.equal(goodImg.getAttribute('data-secsrc'), '//imgsrv.toppreise.ch/img/807691/80/1-505de0');
  assert.equal(goodImg.getAttribute('loading'), 'lazy');
  assert.equal(goodImg._cls.has('lazyload'), false);

  assert.equal(badImg.getAttribute('src'), null);
  assert.equal(badImg.getAttribute('srcset'), null);
});
