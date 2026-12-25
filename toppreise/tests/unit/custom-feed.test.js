import test from 'node:test';
import assert from 'node:assert/strict';

import {
  PRICE_RATING_ORDER,
  STATIC_ROOT_CATEGORIES,
  MAX_DEALER_IDS,
  parseDealerId,
  parseDealerIds,
  normalizeFeedProfile,
  resolveFeedCategories,
  resolveSingleCategoryScope,
  buildProduktsucheUrl,
  buildFetchPlan,
  matchesExcludedSubcatSlug,
  mergeFetchedCards
} from '../../src/domain/custom-feed.js';
import {
  refreshCustomFeed,
  loadCustomFeedPage,
  loadMoreCustomFeed,
  loadMoreCustomFeedCategory,
  hasMoreCustomFeedPages,
  hasNextCustomFeedPage,
  hasMoreCategoryPages,
  countPendingFetchRequests,
  restoreCustomFeedSnapshot,
  clearCustomFeedPageCache,
  loadCustomFeedSnapshot
} from '../../src/features/custom-feed-fetcher.js';
import { evaluateFeedPool } from '../../src/features/custom-feed-pool.js';
import { CONFIG } from '../../src/state/config.js';
import { indexCategoryData, extractCategorySlugFromUrl, resolveCardCategory } from '../../src/features/category-tree-model.js';
import { clearSightings, classifySighting } from '../../src/state/sightings.js';

test('buildProduktsucheUrl: encodes sfh with literal %2b (never double-encoded %252b)', () => {
  const url = buildProduktsucheUrl({
    cpsids: ['c200', '654', 'c1346'],
    rating: '2',
    minPriceChf: 40,
    maxPriceChf: 500,
    availability: '1',
    minYear: 2024,
    dealerId: '2066',
    sourceSort: 'od',
    page: 1
  });
  assert.equal(
    url,
    'https://www.toppreise.ch/produktsuche?cpsids=c200.c654.c1346&sfh=pr~2%2bip~4000%2bxp~50000%2ba~1%2biy~2024%2bd~2066%2bs~od%2bo~24'
  );
  assert.equal(url.includes('%252b'), false);
});

test('resolveFeedCategories: sync inverts root exclusions and extracts subcat slugs from real indexCategoryData (url)', () => {
  const categoryIndex = indexCategoryData([
    {
      id: 'c643',
      title: 'Drogerie',
      url: '/produktsuche/Drogerie-c643',
      parentID: 'root',
      children: [
        {
          id: 'c829',
          title: 'Elektrozahnbürsten',
          url: '/produktsuche/Drogerie/Mund-Zahnpflege/Elektrozahnbuersten-c829',
          parentID: 'c643'
        }
      ]
    }
  ]);
  const res = resolveFeedCategories(
    { categoryMode: 'sync' },
    { allRootIds: ['c200', 'c655', 'c643'], ignoredIds: ['655', '829'], categoryIndex }
  );
  assert.deepEqual(res.cpsids, ['c200', 'c643']);
  assert.equal(res.excludedSubcatSlugs.has('elektrozahnbuersten'), true);
  assert.equal(matchesExcludedSubcatSlug('/preisvergleich/Elektrozahnbuersten/Oral-B-p123', res.excludedSubcatSlugs), true);
  assert.equal(matchesExcludedSubcatSlug('/preisvergleich/Smartphones/Pixel-p456', res.excludedSubcatSlugs), false);
});

test('resolveFeedCategories: recursively excludes descendant subcategory slugs when parent branch is ignored', () => {
  const categoryIndex = indexCategoryData([
    {
      id: 'c200',
      title: 'Computer & Zubehör',
      url: '/produktsuche/Computer-Zubehoer-c200',
      parentID: 'root',
      children: [
        {
          id: 'c10',
          title: 'Software',
          url: '/produktsuche/Computer-Zubehoer/Software-c10',
          parentID: 'c200',
          children: [
            {
              id: 'c149',
              title: 'Software für Windows',
              url: '/produktsuche/Computer-Zubehoer/Software/Software-fuer-Windows-c149',
              parentID: 'c10'
            }
          ]
        }
      ]
    }
  ]);
  const res = resolveFeedCategories(
    { categoryMode: 'sync' },
    { allRootIds: ['c200'], ignoredIds: ['10'], categoryIndex }
  );
  assert.equal(res.excludedSubcatSlugs.has('software'), true);
  assert.equal(res.excludedSubcatSlugs.has('software-fuer-windows'), true);
  assert.equal(matchesExcludedSubcatSlug('/preisvergleich/Software-fuer-Windows/Win11-p99', res.excludedSubcatSlugs), true);
});

test('resolveFeedCategories: expands ignored subcats server-side into sibling cpsids and respects 60-ID cap', () => {
  const categoryIndex = indexCategoryData([
    {
      id: 'c643',
      title: 'Drogerie',
      url: '/produktsuche/Drogerie-c643',
      parentID: 'root',
      children: [
        { id: 'c828', title: 'Parfum', url: '/produktsuche/Drogerie/Parfum-c828', parentID: 'c643' },
        { id: 'c829', title: 'Elektrozahnbürsten', url: '/produktsuche/Drogerie/Elektrozahnbuersten-c829', parentID: 'c643' },
        { id: 'c830', title: 'Rasierer', url: '/produktsuche/Drogerie/Rasierer-c830', parentID: 'c643' }
      ]
    }
  ]);
  const res = resolveFeedCategories(
    { categoryMode: 'sync' },
    { allRootIds: ['c200', 'c643'], ignoredIds: ['829'], categoryIndex }
  );
  assert.deepEqual(res.cpsids, ['c200', 'c828', 'c830']);
  assert.equal(res.excludedSubcatSlugs.has('elektrozahnbuersten'), true);

  // Exceeding 60-ID expansion cap falls back to unexpanded root + slug filter
  const manyKids = Array.from({ length: 65 }, (_, i) => ({
    id: `c${5000 + i}`,
    title: `Sub ${i}`,
    url: `/produktsuche/Drogerie/Sub-${i}-c${5000 + i}`,
    parentID: 'c643'
  }));
  const bigIndex = indexCategoryData([
    { id: 'c643', title: 'Drogerie', url: '/produktsuche/Drogerie-c643', parentID: 'root', children: manyKids }
  ]);
  const capped = resolveFeedCategories(
    { categoryMode: 'sync' },
    { allRootIds: ['c200', 'c643'], ignoredIds: ['5000'], categoryIndex: bigIndex }
  );
  assert.deepEqual(capped.cpsids, []);
  assert.equal(capped.excludedSubcatSlugs.has('sub-0'), true);
});

test('refreshCustomFeed: early-stops pagination when a rating is exhausted on page 0', async () => {
  clearSightings();
  const prevDOMParser = globalThis.DOMParser;
  const makeCard = pid => ({
    dataset: {},
    getAttribute: a => (a === 'data-entity-id' ? pid : `/preisvergleich/Smartphones/P-${pid}-p${pid}`),
    querySelector: sel => (sel.includes('Plugin_Price') ? { textContent: '99.00', closest: () => null } : null),
    querySelectorAll: () => [],
    closest: () => null,
    cloneNode: () => ({ nodeType: 1, outerHTML: `<div class="Plugin_Product" data-entity-id="${pid}"></div>`, querySelectorAll: () => [], attributes: [] })
  });
  globalThis.DOMParser = class {
    parseFromString() {
      return { body: {}, querySelectorAll: sel => (sel.includes('Plugin_Product') ? [makeCard('501'), makeCard('502')] : []) };
    }
  };
  let reqCount = 0;
  const customFetch = async () => {
    reqCount++;
    return { ok: true, status: 200, text: async () => '<span class="f_hits">2 Treffer</span>' };
  };
  try {
    await refreshCustomFeed(
      { id: 'early-stop', ratings: ['2'], pagesPerSource: 3, categoryMode: 'custom', includeCatIds: ['c200'] },
      { customFetch, pacingMs: 0 }
    );
    assert.equal(reqCount, 1);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    clearSightings();
  }
});

test('normalizeFeedProfile swaps inverted minPriceChf > maxPriceChf and STATIC_ROOT_CATEGORIES matches live IDs', () => {
  const swapped = normalizeFeedProfile({ minPriceChf: 500, maxPriceChf: 100 });
  assert.equal(swapped.minPriceChf, 100);
  assert.equal(swapped.maxPriceChf, 500);

  const byId = new Map(STATIC_ROOT_CATEGORIES.map(c => [c.id, c.title]));
  assert.equal(byId.get('c901'), 'Spielwaren');
  assert.equal(byId.get('c3345'), 'Tierbedarf');
  assert.equal(byId.get('c651'), 'Auto & Motorrad');
  assert.equal(byId.get('c650'), 'Haus & Garten');
  assert.equal(byId.get('c644'), 'Haushalt & Küche');
});

test('PRICE_RATING_ORDER puts strongest signals first and parseDealerId extracts IDs from URLs or plain input', () => {
  assert.deepEqual(PRICE_RATING_ORDER, ['4', '2', '3', '1']);
  assert.equal(parseDealerId('2066'), '2066');
  assert.equal(parseDealerId('2066, 2100'), '2066.2100');
  assert.equal(parseDealerId('2066, 2066, 2100'), '2066.2100');
  assert.equal(parseDealerId('https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr~2%2bd~2066'), '2066');
  assert.equal(parseDealerId('https://www.toppreise.ch/produktsuche?sfh=d~2066.2100'), '2066.2100');
  assert.equal(parseDealerId('https://www.toppreise.ch/shops/Digitec-d2066'), '2066');
  assert.equal(parseDealerId('https://www.toppreise.ch/shops/BRACK-CH-AG-s4?oid=123'), '4');
  assert.equal(parseDealerId('https://www.toppreise.ch/shops/Amazon-de-s150'), '150');
  assert.equal(parseDealerId('https://www.toppreise.ch/preisvergleich/Kameras/Sony-A7-s123'), '');
  assert.equal(parseDealerId('https://www.toppreise.ch/produktsuche?cpsids=c200'), '');
  assert.equal(normalizeFeedProfile({ dealerId: 'https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr~2%2bd~2066' }).dealerId, '2066');

  // Whole-ID capping prevents mid-ID truncation (e.g. 2066 -> 206)
  const manyIds = ['1001', '1002', '1003', '1004', '1005', '1006', '1007', '1008', '1009', '1010', '2066', '2067'];
  const parsedMany = parseDealerIds(manyIds.join(', '));
  assert.equal(parsedMany.length, MAX_DEALER_IDS);
  assert.deepEqual(parsedMany, manyIds.slice(0, MAX_DEALER_IDS));
  assert.equal(parseDealerId(manyIds.join('.')).endsWith('1010'), true);
});

test('resolveFeedCategories: custom mode passes explicit whitelist', () => {
  const res = resolveFeedCategories({ categoryMode: 'custom', includeCatIds: ['200', 'c1267'] });
  assert.deepEqual(res.cpsids, ['c200', 'c1267']);
  assert.equal(res.excludedSubcatSlugs.size, 0);
});

test('buildFetchPlan & mergeFetchedCards: deduplicates and flags double-hit pr~2 + pr~4', () => {
  const profile = normalizeFeedProfile({ ratings: ['2', '4'], pagesPerSource: 2, categoryMode: 'custom', includeCatIds: ['c200'] });
  const { plan } = buildFetchPlan(profile);
  assert.equal(plan.length, 4);
  assert.equal(plan[0].rating, '2');
  assert.equal(plan[0].page, 0);
  assert.equal(plan[3].rating, '4');
  assert.equal(plan[3].page, 1);

  const merged = mergeFetchedCards([
    { rating: '2', items: [{ pid: '10', price: 99, html: '<div/>' }, { pid: '20', price: 49, html: '<div/>' }] },
    { rating: '4', items: [{ pid: '20', price: 49, html: '<div/>' }, { pid: '30', price: 199, html: '<div/>' }] }
  ]);
  assert.equal(merged.length, 3);
  const hit20 = merged.find(x => x.pid === '20');
  assert.deepEqual(hit20.sources, ['2', '4']);
  assert.equal(hit20.isDoubleHit, true);
  assert.equal(merged.find(x => x.pid === '10').isDoubleHit, false);
});

test('refreshCustomFeed: fetches without X-Requested-With, deduplicates, records sightings & snapshot', async () => {
  clearSightings();
  const prevDOMParser = globalThis.DOMParser;

  // Minimal fake DOMParser returning two Plugin_Product cards
  const makeCard = (pid, priceText) => {
    const linkEl = {
      getAttribute: () => `/preisvergleich/Smartphones/Phone-${pid}-p${pid}`,
      href: `/preisvergleich/Smartphones/Phone-${pid}-p${pid}`,
      closest: () => null
    };
    return {
      dataset: {},
      getAttribute: (a) => a === 'data-link' ? `/preisvergleich/Smartphones/Phone-${pid}-p${pid}` : (a === 'data-entity-id' ? pid : null),
      querySelector: (sel) => {
        if (sel.includes('a[href')) return linkEl;
        if (sel.includes('Plugin_Price')) return { textContent: priceText, closest: () => null };
        return null;
      },
      querySelectorAll: (sel) => (sel.includes('a[href') ? [linkEl] : []),
      closest: () => null,
      cloneNode: () => ({ nodeType: 1, outerHTML: `<div class="Plugin_Product" data-entity-id="${pid}">CHF ${priceText}</div>`, querySelectorAll: () => [], attributes: [] })
    };
  };

  globalThis.DOMParser = class {
    parseFromString(html) {
      const cards = html.includes('CARD_A') ? [makeCard('101', '99.00'), makeCard('102', '149.00')] : [makeCard('102', '149.00'), makeCard('103', '249.00')];
      return {
        body: {},
        querySelectorAll: (sel) => sel.includes('Plugin_Product') ? cards : []
      };
    }
  };

  const seenRequests = [];
  const customFetch = async (url, init) => {
    seenRequests.push({ url, headers: init?.headers || {} });
    const body = url.includes('pr~2')
      ? '<span class="f_hits">120 Treffer</span> CARD_A'
      : '<span class="f_hits">80 Treffer</span> CARD_B';
    return { ok: true, status: 200, text: async () => body };
  };

  try {
    const { snapshot, sightingsSummary } = await refreshCustomFeed(
      { id: 'test-prof', ratings: ['2', '4'], pagesPerSource: 1, categoryMode: 'custom', includeCatIds: ['c200'] },
      { customFetch, pacingMs: 0 }
    );
    assert.equal(seenRequests.length, 2);
    for (const req of seenRequests) {
      assert.equal('X-Requested-With' in req.headers, false);
    }
    assert.equal(snapshot.items.length, 3);
    assert.equal(snapshot.totalHits, 200);
    assert.equal(snapshot.items.find(x => x.pid === '102').isDoubleHit, true);
    assert.equal(sightingsSummary.freshCount, 3);
    assert.equal(classifySighting('101', 99), 'new');
    const loaded = await loadCustomFeedSnapshot('test-prof');
    assert.equal(loaded, null); // no localStorage/IDB in Node
  } finally {
    globalThis.DOMParser = prevDOMParser;
    clearSightings();
  }
});

test('buildFetchPlan supports pagesPerSource up to 10, sfh o~offset cursor and skipRatings', () => {
  const norm = normalizeFeedProfile({ pagesPerSource: 10 });
  assert.equal(norm.pagesPerSource, 10);
  assert.equal(normalizeFeedProfile({ pagesPerSource: 99 }).pagesPerSource, 10);

  const { plan } = buildFetchPlan(
    { ratings: ['2', '4'], pagesPerSource: 2, categoryMode: 'custom', includeCatIds: ['c200'] },
    {},
    'https://www.toppreise.ch',
    { startPageByRating: { '2': 2, '4': 4 }, skipRatings: ['4'], pageSize: 96 }
  );
  assert.equal(plan.length, 2);
  assert.deepEqual(plan.map(s => [s.rating, s.page, s.offset]), [['2', 2, 192], ['2', 3, 288]]);
  assert.ok(plan[0].url.includes('%2bo~192'));
  assert.ok(plan[1].url.includes('%2bo~288'));
  assert.equal(plan[0].url.includes('&p='), false);
});

test('loadCustomFeedPage replaces page items, caches visited pages, prunes lazyDialog templates, and detects exhaustion', async () => {
  clearSightings();
  clearCustomFeedPageCache('p-more');
  const prevDOMParser = globalThis.DOMParser;
  let prunedTemplates = 0;

  const makeMockCard = (pid, price, link) => {
    const node = {
      nodeType: 1,
      tagName: 'DIV',
      dataset: { entityId: pid },
      attributes: [],
      children: [],
      outerHTML: `<div class="Plugin_Product" data-entity-id="${pid}">${price}</div>`,
      getAttribute: k => (k === 'data-link' ? link : null),
      removeAttribute() {},
      cloneNode() { return node; },
      closest: () => null,
      querySelector: sel => {
        if (sel.includes('Plugin_Price')) return { textContent: String(price) };
        if (sel.includes('preisvergleich')) return { getAttribute: () => link };
        return null;
      },
      querySelectorAll: sel => {
        if (sel.includes('f_lazyDialog')) {
          return [{ remove() { prunedTemplates++; } }];
        }
        return [];
      }
    };
    return node;
  };

  globalThis.DOMParser = class {
    parseFromString(html) {
      if (html.includes('PAGE_0')) {
        const cards = [
          makeMockCard('301', 100, '/preisvergleich/Cat/A-p301'),
          makeMockCard('302', 200, '/preisvergleich/Cat/B-p302')
        ];
        return { querySelectorAll: () => cards, body: {} };
      }
      if (html.includes('PAGE_1')) {
        // Short page (1 card < page0Count 2) -> marks exhausted; includes duplicate 302 + new 303
        const cards = [
          makeMockCard('302', 200, '/preisvergleich/Cat/B-p302'),
          makeMockCard('303', 150, '/preisvergleich/Cat/C-p303')
        ];
        return { querySelectorAll: () => cards, body: {} };
      }
      return { querySelectorAll: () => [], body: {} };
    }
  };

  const seenUrls = [];
  const customFetch = async url => {
    seenUrls.push(url);
    const body = url.includes('%2bo~24')
      ? '<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div> PAGE_1'
      : '<span class="f_hits">100 Treffer</span> PAGE_0';
    return { ok: true, status: 200, text: async () => body };
  };

  try {
    const prof = { id: 'p-more', ratings: ['2'], pagesPerSource: 1, categoryMode: 'custom', includeCatIds: ['c200'] };
    const r1 = await refreshCustomFeed(prof, { customFetch, pacingMs: 0 });
    assert.equal(r1.snapshot.feedPage, 0);
    assert.equal(r1.snapshot.sanitized, true);
    assert.equal(r1.snapshot.items.length, 2);
    assert.equal(hasMoreCustomFeedPages(r1.snapshot, prof), true);
    assert.equal(hasNextCustomFeedPage(r1.snapshot, prof), true);
    assert.equal(r1.snapshot.cursorByRating['2'].nextPage, 1);
    assert.equal(r1.snapshot.cursorByRating['2'].nextOffset, 24);
    assert.ok(prunedTemplates >= 2);

    // Step forward to page 1 -> replaces items (deduped against page 0 -> only 303)
    const r2 = await loadCustomFeedPage(prof, 1, r1.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(r2.fromCache, false);
    assert.equal(r2.snapshot.feedPage, 1);
    assert.equal(r2.snapshot.sanitized, true);
    assert.deepEqual(r2.snapshot.items.map(i => i.pid), ['303']);
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[1].includes('%2bo~24'));
    assert.equal(seenUrls[1].includes('p=1'), false);

    // Step back to page 0 -> instant cache hit (0 new requests)
    const rBack = await loadCustomFeedPage(prof, 0, r2.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(rBack.fromCache, true);
    assert.equal(rBack.snapshot.feedPage, 0);
    assert.deepEqual(rBack.snapshot.items.map(i => i.pid), ['301', '302']);
    assert.equal(seenUrls.length, 2);

    // Step forward to page 1 again -> instant cache hit (0 new requests)
    const rFwd = await loadCustomFeedPage(prof, 1, rBack.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(rFwd.fromCache, true);
    assert.equal(rFwd.snapshot.feedPage, 1);
    assert.deepEqual(rFwd.snapshot.items.map(i => i.pid), ['303']);
    assert.equal(seenUrls.length, 2);

    // Clear cache -> stepping back to page 0 fetches live (no o~ offset)
    clearCustomFeedPageCache('p-more');
    const rLive = await loadCustomFeedPage(prof, 0, rFwd.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(rLive.fromCache, false);
    assert.equal(rLive.snapshot.feedPage, 0);
    assert.equal(seenUrls.length, 3);
    assert.equal(seenUrls[2].includes('%2bo~'), false);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    clearCustomFeedPageCache('p-more');
    clearSightings();
  }
});

test('category-tree-model: bySlug, rootId/rootTitle, DE/EN/FR slugs and humanized fallback', () => {
  const tree = indexCategoryData([
    {
      id: 'c1316',
      parentID: 'root',
      title: 'Foto & Video',
      url: '/produktsuche/Foto-Video-c1316',
      children: [
        { id: 'c2901', parentID: 'c1316', title: 'Drohnen', url: '/produktsuche/Drohnen-c2901' }
      ]
    },
    {
      id: 'c653',
      parentID: 'root',
      title: 'HiFi & Audio',
      url: '/produktsuche/HiFi-Audio-c653',
      children: [
        { id: 'c3308', parentID: 'c653', title: 'Over-/On-Ear Kopfhörer', url: '/produktsuche/Over-On-Ear-Kopfhoerer-c3308' }
      ]
    }
  ]);

  assert.equal(extractCategorySlugFromUrl('/preisvergleich/Drohnen/ANTIGRAVITY-p1'), 'Drohnen');
  assert.equal(extractCategorySlugFromUrl('/price-comparison/Over-On-Ear-Kopfhoerer/Beats-p2'), 'Over-On-Ear-Kopfhoerer');
  assert.equal(extractCategorySlugFromUrl('/comparaison-prix/Drohnen/DJI-p3'), 'Drohnen');

  const hit = resolveCardCategory('/preisvergleich/Drohnen/ANTIGRAVITY-p1', tree);
  assert.equal(hit.rootId, 'c1316');
  assert.equal(hit.rootTitle, 'Foto & Video');
  assert.equal(hit.subcatTitle, 'Drohnen');

  const fallback = resolveCardCategory('/preisvergleich/Unknown-Gadgets/Foo-p9', tree);
  assert.equal(fallback.rootTitle, 'Unknown Gadgets');
  assert.equal(fallback.subcatTitle, 'Unknown Gadgets');

  const none = resolveCardCategory('/other/page', tree);
  assert.equal(none.rootId, '__other__');
  assert.equal(none.rootTitle, 'Sonstige');
});

test('custom-feed: multi-page IDB persistence survives reload (clearCustomFeedPageCache) and falls back to localStorage on IDB failure', async () => {
  const { resetIdbForTesting } = await import('../../src/state/idb.js');
  const { saveCustomFeedSnapshot } = await import('../../src/features/custom-feed-fetcher.js');
  const prevIdb = globalThis.indexedDB;
  const prevLs = globalThis.localStorage;
  const idbStore = new Map();
  let failPut = false;
  globalThis.indexedDB = {
    open: () => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction: (_, mode) => {
            if (failPut && mode === 'readwrite') throw new Error('quota');
            const tx = { oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            const finish = () => { if (pending === 0) setTimeout(() => tx.oncomplete?.(), 0); };
            tx.objectStore = () => ({
              put: rec => {
                idbStore.set(rec.profileId, rec);
                const r = { result: true };
                pending++;
                queueMicrotask(() => { pending--; r.onsuccess?.(); finish(); });
                return r;
              },
              get: k => {
                const r = { result: idbStore.get(k) };
                pending++;
                queueMicrotask(() => { r.onsuccess?.(); pending--; finish(); });
                return r;
              },
              delete: k => { idbStore.delete(k); }
            });
            if (mode === 'readwrite') queueMicrotask(finish);
            return tx;
          }
        };
        req.onsuccess?.();
      });
      return req;
    }
  };
  const lsMap = new Map();
  globalThis.localStorage = { getItem: k => lsMap.get(k) ?? null, setItem: (k, v) => lsMap.set(k, String(v)), removeItem: k => lsMap.delete(k) };
  try {
    resetIdbForTesting();
    clearCustomFeedPageCache('mp1');
    const snap0 = { profileId: 'mp1', feedPage: 0, feedGen: 1000, updatedAt: 1000, items: [{ pid: '1', price: 10 }], cursorByRating: { '2': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: false } } };
    const snap1 = { profileId: 'mp1', feedPage: 1, feedGen: 1000, updatedAt: 1001, items: [{ pid: '2', price: 20 }], cursorByRating: { '2': { nextPage: 2, nextOffset: 48, pageSize: 24, exhausted: false } } };
    await saveCustomFeedSnapshot(snap0);
    await saveCustomFeedSnapshot(snap1);
    // Simulate reload: wipe RAM page cache
    clearCustomFeedPageCache('mp1');
    let fetched = 0;
    const prof = { id: 'mp1', ratings: ['2'], pagesPerSource: 1, categoryMode: 'custom', includeCatIds: ['c200'] };
    const back = await loadCustomFeedPage(prof, 0, snap1, { customFetch: async () => { fetched++; throw new Error('no net'); }, pacingMs: 0 });
    assert.equal(fetched, 0);
    assert.equal(back.fromCache, true);
    assert.equal(back.snapshot.items[0].pid, '1');
    // Fallback to localStorage when IDB put fails
    failPut = true;
    await saveCustomFeedSnapshot({ profileId: 'mp-fb', feedPage: 0, items: [{ pid: '9', price: 5 }] });
    assert.ok(lsMap.has('tp_custom_feed_snap_v1_mp-fb'), 'falls back to localStorage on IDB failure');
  } finally {
    globalThis.indexedDB = prevIdb;
    if (prevLs === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLs;
    resetIdbForTesting();
    clearCustomFeedPageCache('mp1');
  }
});

test('resolveSingleCategoryScope respects ignored subcats in sync mode and subcat whitelist in custom mode', () => {
  const categoryIndex = indexCategoryData([
    {
      id: 'c643',
      title: 'Drogerie',
      url: '/produktsuche/Drogerie-c643',
      parentID: 'root',
      children: [
        { id: 'c828', title: 'Parfum', url: '/produktsuche/Drogerie/Parfum-c828', parentID: 'c643' },
        { id: 'c829', title: 'Elektrozahnbürsten', url: '/produktsuche/Drogerie/Elektrozahnbuersten-c829', parentID: 'c643' },
        { id: 'c830', title: 'Rasierer', url: '/produktsuche/Drogerie/Rasierer-c830', parentID: 'c643' }
      ]
    },
    {
      id: 'c200',
      title: 'Computer & Zubehör',
      url: '/produktsuche/Computer-Zubehoer-c200',
      parentID: 'root',
      children: [
        { id: 'c1267', title: 'Grafikkarten', url: '/produktsuche/Computer-Zubehoer/Grafikkarten-c1267', parentID: 'c200' }
      ]
    }
  ]);

  const plainSync = resolveSingleCategoryScope('c200', { categoryMode: 'sync' }, { ignoredIds: [], categoryIndex });
  assert.deepEqual(plainSync.cpsids, ['c200']);

  const subIgnored = resolveSingleCategoryScope('c643', { categoryMode: 'sync' }, { ignoredIds: ['c829'], categoryIndex });
  assert.deepEqual(subIgnored.cpsids, ['c828', 'c830']);
  assert.equal(subIgnored.excludedSubcatSlugs.has('elektrozahnbuersten'), true);

  const customSub = resolveSingleCategoryScope(
    'c200',
    { categoryMode: 'custom', includeCatIds: ['c1267'] },
    { categoryIndex }
  );
  assert.deepEqual(customSub.cpsids, ['c1267']);

  const invalid = resolveSingleCategoryScope('__other__', { categoryMode: 'sync' }, { categoryIndex });
  assert.deepEqual(invalid.cpsids, []);
});

test('loadMoreCustomFeed and loadMoreCustomFeedCategory append on demand without backfill and track independent cursors', async () => {
  clearSightings();
  clearCustomFeedPageCache('ondemand');
  const prevDOMParser = globalThis.DOMParser;

  const makeCard = (pid, price, link) => ({
    nodeType: 1,
    tagName: 'DIV',
    dataset: { entityId: pid },
    attributes: [],
    children: [],
    outerHTML: `<div class="Plugin_Product" data-entity-id="${pid}">${price}</div>`,
    getAttribute: k => (k === 'data-link' ? link : null),
    removeAttribute() {},
    cloneNode() { return this; },
    closest: () => null,
    querySelector: sel => {
      if (sel.includes('Plugin_Price')) return { textContent: String(price) };
      if (sel.includes('preisvergleich')) return { getAttribute: () => link };
      return null;
    },
    querySelectorAll: () => []
  });

  globalThis.DOMParser = class {
    parseFromString(html) {
      if (html.includes('INIT_POOL')) {
        return { querySelectorAll: () => [makeCard('1', 100, '/preisvergleich/Drohnen/A-p1'), makeCard('2', 120, '/preisvergleich/Kopfhoerer/B-p2')], body: {} };
      }
      if (html.includes('CAT_P0')) {
        return { querySelectorAll: () => [makeCard('2', 120, '/preisvergleich/Kopfhoerer/B-p2'), makeCard('10', 90, '/preisvergleich/Kopfhoerer/C-p10')], body: {} };
      }
      if (html.includes('CAT_P1')) {
        return { querySelectorAll: () => [makeCard('11', 80, '/preisvergleich/Kopfhoerer/D-p11')], body: {} };
      }
      if (html.includes('POOL_P1')) {
        return { querySelectorAll: () => [makeCard('20', 75, '/preisvergleich/Drohnen/E-p20')], body: {} };
      }
      return { querySelectorAll: () => [], body: {} };
    }
  };

  const seenUrls = [];
  const customFetch = async url => {
    seenUrls.push(url);
    let body = '';
    if (url.includes('cpsids=c653&')) {
      body = url.includes('%2bo~24')
        ? '<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div> CAT_P1'
        : '<span class="f_hits">60 Treffer</span> CAT_P0';
    } else if (url.includes('%2bo~24')) {
      body = '<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div> POOL_P1';
    } else {
      body = '<span class="f_hits">100 Treffer</span> INIT_POOL';
    }
    return { ok: true, status: 200, text: async () => body };
  };

  try {
    const prof = { id: 'ondemand', ratings: ['2'], pagesPerSource: 2, categoryMode: 'custom', includeCatIds: ['c1316', 'c653'] };
    const r0 = await refreshCustomFeed({ ...prof, pagesPerSource: 1 }, { customFetch, pacingMs: 0 });
    assert.deepEqual(r0.snapshot.items.map(i => i.pid), ['1', '2']);
    assert.equal(hasMoreCategoryPages(r0.snapshot, prof, 'c653'), true);
    assert.equal(hasMoreCustomFeedPages(r0.snapshot, prof), true);

    // Per-category + Mehr (1st click): fetches cpsids=c653 page 0 (only 1 request, no backfill), dedupes pid 2, adds pid 10
    const rc1 = await loadMoreCustomFeedCategory(prof, 'c653', r0.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[1].includes('cpsids=c653&'));
    assert.equal(seenUrls[1].includes('%2bo~'), false);
    assert.equal(rc1.addedCount, 1);
    assert.deepEqual(rc1.snapshot.items.map(i => i.pid), ['1', '2', '10']);
    assert.equal(rc1.exhausted, false);
    assert.equal(hasMoreCategoryPages(rc1.snapshot, prof, 'c653'), true);
    // Global cursor stays untouched at offset 24
    assert.equal(rc1.snapshot.cursorByRating['2'].nextOffset, 24);

    // Per-category + Mehr (2nd click): advances c653 cursor to o~24, adds pid 11, marks c653 exhausted (short page)
    const rc2 = await loadMoreCustomFeedCategory(prof, 'c653', rc1.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(seenUrls.length, 3);
    assert.ok(seenUrls[2].includes('cpsids=c653&') && seenUrls[2].includes('%2bo~24'));
    assert.equal(rc2.addedCount, 1);
    assert.deepEqual(rc2.snapshot.items.map(i => i.pid), ['1', '2', '10', '11']);
    assert.equal(rc2.exhausted, true);
    assert.equal(hasMoreCategoryPages(rc2.snapshot, prof, 'c653'), false);

    // End-of-feed + Mehr: uses global cursor (o~24, cpsids=c1316.c653), appends pid 20 without wiping existing items
    const rp = await loadMoreCustomFeed(prof, rc2.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(seenUrls.length, 4);
    assert.ok(seenUrls[3].includes('cpsids=c1316.c653') && seenUrls[3].includes('%2bo~24'));
    assert.equal(rp.addedCount, 1);
    assert.deepEqual(rp.snapshot.items.map(i => i.pid), ['1', '2', '10', '11', '20']);
    assert.equal(rp.exhausted, true);
    assert.equal(hasMoreCustomFeedPages(rp.snapshot, prof), false);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    clearCustomFeedPageCache('ondemand');
    clearSightings();
  }
});

test('countPendingFetchRequests counts active non-exhausted ratings for feed and category scopes', () => {
  const prof = { id: 'cnt', ratings: ['2', '4'], pagesPerSource: 1, categoryMode: 'custom', includeCatIds: ['c1316', 'c653'] };
  const snap = {
    profileId: 'cnt',
    feedPage: 0,
    items: [{ pid: '1', price: 50 }],
    cursorByRating: {
      '2': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: false },
      '4': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: false }
    },
    catCursors: {
      c653: {
        cursorByRating: {
          '2': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: true },
          '4': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: false }
        }
      }
    }
  };
  assert.equal(countPendingFetchRequests({ ...snap, items: [] }, prof), 0);
  assert.equal(countPendingFetchRequests(snap, prof), 2);
  assert.equal(countPendingFetchRequests(snap, prof, 'c1316'), 2);
  assert.equal(countPendingFetchRequests(snap, prof, 'c653'), 1);
  assert.equal(countPendingFetchRequests(snap, prof, '__other__'), 0);

  snap.cursorByRating['2'].exhausted = true;
  assert.equal(countPendingFetchRequests(snap, prof), 1);
  snap.cursorByRating['4'].exhausted = true;
  assert.equal(countPendingFetchRequests(snap, prof), 0);

  snap.catCursors.c653.cursorByRating['4'].exhausted = true;
  assert.equal(countPendingFetchRequests(snap, prof, 'c653'), 0);
});

test('restoreCustomFeedSnapshot reverts cached and persisted snapshot after undo', async () => {
  clearCustomFeedPageCache('undo-snap');
  const prevLs = globalThis.localStorage;
  const lsMap = new Map();
  globalThis.localStorage = {
    getItem: k => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: k => lsMap.delete(k)
  };
  try {
    const before = {
      profileId: 'undo-snap',
      feedPage: 0,
      feedGen: 42,
      updatedAt: 1000,
      items: [{ pid: '1', price: 10 }],
      cursorByRating: { '2': { nextPage: 1, nextOffset: 24, pageSize: 24, exhausted: false } }
    };
    const after = {
      profileId: 'undo-snap',
      feedPage: 0,
      feedGen: 42,
      updatedAt: 2000,
      items: [{ pid: '1', price: 10 }, { pid: '2', price: 20 }],
      cursorByRating: { '2': { nextPage: 2, nextOffset: 48, pageSize: 24, exhausted: true } }
    };
    await restoreCustomFeedSnapshot(after);
    assert.equal((await loadCustomFeedSnapshot('undo-snap')).items.length, 2);

    await restoreCustomFeedSnapshot(before);
    const loaded = await loadCustomFeedSnapshot('undo-snap');
    assert.equal(loaded.items.length, 1);
    assert.equal(loaded.cursorByRating['2'].exhausted, false);
    assert.equal(loaded.cursorByRating['2'].nextOffset, 24);
  } finally {
    if (prevLs === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLs;
    clearCustomFeedPageCache('undo-snap');
  }
});

test('loadMoreCustomFeedCategory deduplicates against earlier pages and auto-advances when page 0 yields 0 new items', async () => {
  clearSightings();
  clearCustomFeedPageCache('cat-dedupe');
  const prevDOMParser = globalThis.DOMParser;

  const makeCard = (pid, price, link) => ({
    nodeType: 1,
    tagName: 'DIV',
    dataset: { entityId: pid },
    attributes: [],
    children: [],
    outerHTML: `<div class="Plugin_Product" data-entity-id="${pid}">${price}</div>`,
    getAttribute: k => (k === 'data-link' ? link : null),
    removeAttribute() {},
    cloneNode() { return this; },
    closest: () => null,
    querySelector: sel => {
      if (sel.includes('Plugin_Price')) return { textContent: String(price) };
      if (sel.includes('preisvergleich')) return { getAttribute: () => link };
      return null;
    },
    querySelectorAll: () => []
  });

  globalThis.DOMParser = class {
    parseFromString(html) {
      if (html.includes('PAGE0_MAIN')) {
        return { querySelectorAll: () => [makeCard('1', 100, '/preisvergleich/Kopfhoerer/A-p1'), makeCard('2', 110, '/preisvergleich/Kopfhoerer/B-p2')], body: {} };
      }
      if (html.includes('PAGE1_MAIN')) {
        return { querySelectorAll: () => [makeCard('3', 120, '/preisvergleich/Kopfhoerer/C-p3')], body: {} };
      }
      if (html.includes('CAT_P0_DUPES')) {
        // Contains pid 1 (seen on page 0) and pid 3 (already on page 1) -> 0 new items!
        return { querySelectorAll: () => [makeCard('1', 100, '/preisvergleich/Kopfhoerer/A-p1'), makeCard('3', 120, '/preisvergleich/Kopfhoerer/C-p3')], body: {} };
      }
      if (html.includes('CAT_P1_NEW')) {
        // Auto-advanced step: returns pid 1 (filtered by seenEarlier) and pid 4 (new!)
        return { querySelectorAll: () => [makeCard('1', 100, '/preisvergleich/Kopfhoerer/A-p1'), makeCard('4', 95, '/preisvergleich/Kopfhoerer/D-p4')], body: {} };
      }
      return { querySelectorAll: () => [], body: {} };
    }
  };

  const seenUrls = [];
  const customFetch = async url => {
    seenUrls.push(url);
    if (url.includes('cpsids=c653&')) {
      const body = url.includes('%2bo~24')
        ? '<div class="f_Plugin_Filter_Pagination_MixedBrowsingList" data-page="1"></div> CAT_P1_NEW'
        : '<span class="f_hits">60 Treffer</span> CAT_P0_DUPES';
      return { ok: true, status: 200, text: async () => body };
    }
    if (url.includes('%2bo~24')) {
      return { ok: true, status: 200, text: async () => '<span class="f_hits">60 Treffer</span> PAGE1_MAIN' };
    }
    return { ok: true, status: 200, text: async () => '<span class="f_hits">60 Treffer</span> PAGE0_MAIN' };
  };

  try {
    const prof = { id: 'cat-dedupe', ratings: ['2'], pagesPerSource: 1, categoryMode: 'custom', includeCatIds: ['c1316', 'c653'] };
    const r0 = await refreshCustomFeed(prof, { customFetch, pacingMs: 0 });
    const r1 = await loadCustomFeedPage(prof, 1, r0.snapshot, { customFetch, pacingMs: 0 });
    assert.deepEqual(r1.snapshot.items.map(i => i.pid), ['3']);

    // Category fetch on page 1: page 0 returns only pid 1 (on page 0) + pid 3 (on page 1),
    // so it auto-advances to o~24, still filters pid 1 via seenEarlier, and adds only pid 4.
    const rc = await loadMoreCustomFeedCategory(prof, 'c653', r1.snapshot, { customFetch, pacingMs: 0 });
    assert.equal(rc.addedCount, 1);
    assert.deepEqual(rc.snapshot.items.map(i => i.pid), ['3', '4']);
    assert.ok(seenUrls.some(u => u.includes('cpsids=c653&') && u.includes('%2bo~24')));
  } finally {
    globalThis.DOMParser = prevDOMParser;
    clearCustomFeedPageCache('cat-dedupe');
    clearSightings();
  }
});

test('categoryMode all: normalizes, omits cpsids, and ignores exclusions in single-category scope', () => {
  const prof = normalizeFeedProfile({ categoryMode: 'all', includeCatIds: ['c200'], ratings: ['2'], pagesPerSource: 1 });
  assert.equal(prof.categoryMode, 'all');

  const resolved = resolveFeedCategories(prof, { allRootIds: ['c200', 'c653'], ignoredIds: ['c200'] });
  assert.deepEqual(resolved.cpsids, []);
  assert.equal(resolved.excludedSubcatSlugs.size, 0);

  const { plan } = buildFetchPlan(prof, { allRootIds: ['c200', 'c653'], ignoredIds: ['c200'] });
  assert.equal(plan.length, 1);
  assert.ok(!plan[0].url.includes('cpsids='));

  const single = resolveSingleCategoryScope('c643', prof, { ignoredIds: ['c643', 'c829'] });
  assert.deepEqual(single.cpsids, ['c643']);
  assert.equal(single.excludedSubcatSlugs.size, 0);
});

test('evaluateFeedPool: tracks dealerActive, counts dealer losers, and applies DEALER_MODE', () => {
  const prevDealerMode = CONFIG.DEALER_MODE;
  const prevFiltersEnabled = CONFIG.FILTERS_ENABLED;
  const prevMargin = CONFIG.MARGIN_PERCENT;
  CONFIG.FILTERS_ENABLED = true;
  CONFIG.MARGIN_PERCENT = 0;

  const items = [
    {
      pid: '101',
      price: 100,
      priceShipping: 100,
      priceProduct: 95,
      priceBasis: 'shipping',
      offerCount: 5,
      titleLower: 'product a',
      dealerOffers: [{ storeName: 'jumboch', priceShipping: 199, priceProduct: 199 }]
    },
    {
      pid: '102',
      price: 50,
      priceShipping: 50,
      priceProduct: 50,
      priceBasis: 'shipping',
      offerCount: 3,
      titleLower: 'product b',
      dealerOffers: [{ storeName: 'jumboch', priceShipping: 50, priceProduct: 50 }]
    },
    {
      pid: '103',
      price: 80,
      priceShipping: 80,
      priceProduct: 80,
      priceBasis: 'shipping',
      offerCount: 2,
      titleLower: 'product c',
      dealerOffers: [{ storeName: 'digitec', priceShipping: 80, priceProduct: 80 }]
    }
  ];

  try {
    CONFIG.DEALER_MODE = 'dim';
    const dimRes = evaluateFeedPool(items, { useShipping: true, activeStores: ['jumboch'] });
    assert.equal(dimRes.counts.dealerActive, true);
    assert.equal(dimRes.counts.dealer, 2);
    assert.equal(dimRes.counts.dimmed, 2);
    assert.equal(dimRes.counts.filteredCount, 0);

    CONFIG.DEALER_MODE = 'hide';
    const hideRes = evaluateFeedPool(items, { useShipping: true, activeStores: ['jumboch'] });
    assert.equal(hideRes.counts.dealerActive, true);
    assert.equal(hideRes.counts.dealer, 2);
    assert.equal(hideRes.counts.filteredCount, 2);
    assert.deepEqual(hideRes.visibleEntries.map(e => e.pid), ['102']);
  } finally {
    CONFIG.DEALER_MODE = prevDealerMode;
    CONFIG.FILTERS_ENABLED = prevFiltersEnabled;
    CONFIG.MARGIN_PERCENT = prevMargin;
  }
});

