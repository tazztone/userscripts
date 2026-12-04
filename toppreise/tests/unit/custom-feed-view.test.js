import test from 'node:test';
import assert from 'node:assert/strict';

import { isCustomFeedPage, getPageProfileType, getPageProfileLabel } from '../../src/page/adapter.js';
import { getFeedProfiles, getActiveFeedProfile, markPendingCustomFeed, isPendingCustomFeedFresh, clearPendingCustomFeed, computeVisibleFeedCounts, markIntentionalCustomFeedExit, consumeIntentionalCustomFeedExit, buildActiveProfileSearchUrl } from '../../src/ui/custom-feed-view.js';
import { recordFeedSightings, markSightingsSeen, clearSightings } from '../../src/state/sightings.js';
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

test('computeVisibleFeedCounts: counts only visible cards, tracks filtered count and visiblePids', () => {
  clearSightings();
  const t0 = Date.now() - 10_000;
  recordFeedSightings([
    { pid: '101', price: 100, sources: ['2'] },
    { pid: '102', price: 200, sources: ['2'] },
    { pid: '103', price: 300, sources: ['2'] },
    { pid: '104', price: 400, sources: ['2'] }
  ], t0, 's');
  markSightingsSeen(['102'], t0 + 1000);
  recordFeedSightings([{ pid: '103', price: 250, sources: ['2'] }], t0 + 2000, 's');

  const makeCard = (pid, filtered = false) => ({
    dataset: { entityId: pid },
    classList: { contains: cls => filtered && cls === 'tp-filtered' },
    closest: () => null,
    querySelector: () => null,
    querySelectorAll: () => []
  });
  const cards = [
    makeCard('101', false), // fresh
    makeCard('102', false), // seen
    makeCard('103', false), // dropped
    makeCard('104', true)   // filtered out
  ];
  const listRoot = {
    querySelectorAll: () => cards
  };
  const snap = {
    items: [
      { pid: '101', price: 100 },
      { pid: '102', price: 200 },
      { pid: '103', price: 250 },
      { pid: '104', price: 400 }
    ]
  };

  const counts = computeVisibleFeedCounts(listRoot, snap);
  assert.equal(counts.fresh, 1);
  assert.equal(counts.dropped, 1);
  assert.equal(counts.seen, 1);
  assert.equal(counts.filtered, 1);
  assert.equal(counts.visible, 3);
  assert.deepEqual(counts.visiblePids, ['101', '102', '103']);
  clearSightings();
});

test('custom-feed-view: intentional exit flag is single-use and search URL builder targets primary source', () => {
  assert.equal(consumeIntentionalCustomFeedExit(), false);
  markIntentionalCustomFeedExit();
  assert.equal(consumeIntentionalCustomFeedExit(), true);
  assert.equal(consumeIntentionalCustomFeedExit(), false);

  const url = buildActiveProfileSearchUrl({
    id: 'test',
    name: 'Test',
    ratings: ['4', '2'],
    categoryMode: 'custom',
    includeCatIds: ['c200'],
    minPriceChf: 50,
    maxPriceChf: 300,
    availability: '1',
    minYear: 2024,
    sourceSort: 'rd'
  });
  assert.equal(url, 'https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr~4%2bip~5000%2bxp~30000%2ba~1%2biy~2024');
});
