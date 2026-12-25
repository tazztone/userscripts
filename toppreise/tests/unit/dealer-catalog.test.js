import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDealerFilterFromDoc,
  parseShopsDirectoryFromDoc,
  mergeDealerCatalog,
  getDealerLetterBucket,
  discoverShopDirectoryUrls,
  queryDealers,
  filterDealers,
  getDealerNameMap,
  getDealerCatalog,
  getSeedDealerCatalog,
  isDealerCatalogStale,
  syncDealerCatalogFromServer,
  resetDealerCatalogStateForTesting,
  DEALER_CATALOG_LS_KEY,
  DEALER_CATALOG_TTL_MS
} from '../../src/features/dealer-catalog.js';
import { DEALER_SEED } from '../../src/features/dealer-seed.js';

function makeMockFilterDoc(items, favIds = '') {
  const container = {
    getAttribute: (name) => (name === 'data-favoriteshopids' ? favIds : null),
    querySelectorAll: (sel) => {
      if (!sel.includes('.f_item')) return [];
      return items.map(it => ({
        getAttribute: (name) => (name === 'data-search' ? it.search ?? '' : null),
        querySelector: (q) => {
          if (q.includes('checkbox')) return { getAttribute: () => it.id, value: it.id };
          if (q.includes('label')) return {
            textContent: it.hitsText ? `${it.label} ${it.hitsText}` : it.label,
            querySelector: (hq) => (hq.includes('hits') && it.hitsText ? { textContent: it.hitsText } : null)
          };
          if (q.includes('hits')) return it.hitsText ? { textContent: it.hitsText } : null;
          return null;
        }
      }));
    }
  };
  return {
    querySelector: (sel) => (sel.includes('Plugin_DealerFilter') ? container : null)
  };
}

function makeMockShopsDoc(links) {
  return {
    querySelectorAll: (sel) => {
      if (!sel.includes('/shops/')) return [];
      return links.map(l => ({
        getAttribute: (name) => (name === 'href' ? l.href : null),
        textContent: l.text ?? ''
      }));
    }
  };
}

test('parseDealerFilterFromDoc extracts IDs, names without hits, hits, and favorites', () => {
  const doc = makeMockFilterDoc([
    { id: '757', search: 'digitec', label: 'digitec', hitsText: '1133' },
    { id: '4', search: '', label: 'BRACK.CH AG', hitsText: '504' },
    { id: 'bad', search: 'Broken', label: 'Broken', hitsText: '1' }
  ], '757, 4 680');

  const parsed = parseDealerFilterFromDoc(doc);
  assert.ok(parsed);
  assert.deepEqual(parsed.favoriteIds, ['757', '4', '680']);
  assert.deepEqual(parsed.dealers, [
    { id: '757', name: 'digitec', hits: 1133 },
    { id: '4', name: 'BRACK.CH AG', hits: 504 }
  ]);
  assert.equal(parsed.source, 'filter');
});

test('parseShopsDirectoryFromDoc parses -s<id> links, strips queries, falls back to slug, and dedupes', () => {
  const doc = makeMockShopsDoc([
    { href: '/shops/BRACK-CH-AG-s4?oid=123', text: '' },
    { href: '/shops/BRACK-CH-AG-s4', text: 'BRACK.CH AG' },
    { href: '/shops/Amazon-de-s150?oid=520998206&ssrt=pa', text: '  Amazon.de  ' },
    { href: '/shops/Only-Slug-s999', text: '' },
    { href: '/shops', text: 'All shops' },
    { href: '/preisvergleich/Kameras/Sony-A7-s123', text: 'Sony A7' }
  ]);

  const parsed = parseShopsDirectoryFromDoc(doc);
  assert.ok(parsed);
  assert.deepEqual(parsed.dealers, [
    { id: '4', name: 'BRACK.CH AG', hits: 0 },
    { id: '150', name: 'Amazon.de', hits: 0 },
    { id: '999', name: 'Only Slug', hits: 0 }
  ]);
  assert.equal(parsed.source, 'shops');
});

test('mergeDealerCatalog preserves existing shops, upgrades richer metadata, and tracks changed flag', () => {
  const existing = {
    dealers: [{ id: '757', name: 'digitec', hits: 100 }],
    favoriteIds: ['757'],
    updatedAt: 1000,
    source: 'filter'
  };

  // Identical merge -> changed: false
  const same = mergeDealerCatalog(existing, {
    dealers: [{ id: '757', name: 'digitec', hits: 50 }],
    favoriteIds: ['757'],
    updatedAt: 2000,
    source: 'filter'
  });
  assert.equal(same.changed, false);
  assert.equal(same.catalog.dealers[0].hits, 100);
  assert.equal(same.catalog.updatedAt, 1000);

  // Partial category merge adds new shop and upgrades hits without losing existing shop
  const enriched = mergeDealerCatalog(existing, {
    dealers: [
      { id: '757', name: 'digitec', hits: 1133 },
      { id: '4', name: 'BRACK.CH AG', hits: 504 }
    ],
    favoriteIds: ['4'],
    updatedAt: 3000,
    source: 'shops'
  });
  assert.equal(enriched.changed, true);
  assert.equal(enriched.catalog.source, 'merged');
  assert.deepEqual(enriched.catalog.favoriteIds, ['757', '4']);
  assert.deepEqual(enriched.catalog.dealers, [
    { id: '4', name: 'BRACK.CH AG', hits: 504 },
    { id: '757', name: 'digitec', hits: 1133 }
  ]);
});

test('filterDealers ranks favorites first, exact/prefix before substring, and matches IDs', () => {
  const catalog = {
    dealers: [
      { id: '1760', name: 'digistore.ch', hits: 129 },
      { id: '757', name: 'digitec', hits: 1133 },
      { id: '4', name: 'BRACK.CH AG', hits: 504 },
      { id: '680', name: 'galaxus', hits: 900 },
      { id: '99', name: 'my-digitec-partner', hits: 5 }
    ],
    favoriteIds: ['680'],
    updatedAt: Date.now()
  };

  const emptyQ = filterDealers(catalog, '');
  assert.equal(emptyQ[0].id, '680');
  assert.equal(emptyQ[0].isFavorite, true);
  assert.equal(emptyQ[1].id, '757');

  const digi = filterDealers(catalog, 'digi');
  assert.deepEqual(digi.map(d => d.id), ['757', '1760', '99']);

  const byId = filterDealers(catalog, '4');
  assert.deepEqual(byId.map(d => d.id), ['4']);

  const nameMap = getDealerNameMap(catalog);
  assert.equal(nameMap.get('757'), 'digitec');
  assert.equal(nameMap.get('4'), 'BRACK.CH AG');
});

test('isDealerCatalogStale checks emptiness and TTL', () => {
  const now = 10_000_000;
  assert.equal(isDealerCatalogStale({ dealers: [], updatedAt: now }, now), true);
  assert.equal(isDealerCatalogStale({ dealers: [{ id: '4', name: 'BRACK' }], updatedAt: now - DEALER_CATALOG_TTL_MS - 1 }, now), true);
  assert.equal(isDealerCatalogStale({ dealers: [{ id: '4', name: 'BRACK' }], updatedAt: now - 1000 }, now), false);
});

test('syncDealerCatalogFromServer omits X-Requested-With, dedupes inflight, falls back to /produktsuche, and honors cooldown', async () => {
  resetDealerCatalogStateForTesting();
  const prevDOMParser = globalThis.DOMParser;
  const prevLs = globalThis.localStorage;
  const lsMap = new Map();
  globalThis.localStorage = {
    getItem: k => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: k => lsMap.delete(k)
  };
  globalThis.DOMParser = class {
    parseFromString(html) {
      if (html.includes('SHOPS_EMPTY')) return makeMockShopsDoc([]);
      if (html.includes('PROD_FILTER')) {
        return makeMockFilterDoc([{ id: '757', search: 'digitec', label: 'digitec', hitsText: '50' }], '757');
      }
      return makeMockShopsDoc([{ href: '/shops/BRACK-CH-AG-s4', text: 'BRACK.CH AG' }]);
    }
  };

  try {
    // 1. Primary /shops succeeds without X-Requested-With; concurrent call shares promise
    const calls = [];
    const okFetch = async (url, opts) => {
      calls.push({ url, headers: opts?.headers || {} });
      await new Promise(r => setTimeout(r, 10));
      return { ok: true, status: 200, text: async () => 'SHOPS_OK' };
    };
    const [r1, r2] = await Promise.all([
      syncDealerCatalogFromServer(okFetch, { origin: 'https://www.toppreise.ch', force: true }),
      syncDealerCatalogFromServer(okFetch, { origin: 'https://www.toppreise.ch', force: true })
    ]);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://www.toppreise.ch/shops');
    assert.equal('X-Requested-With' in calls[0].headers, false);
    assert.ok(r1.catalog.dealers.some(d => d.id === '4'));
    assert.ok(r2.catalog.dealers.some(d => d.id === '4'));
    assert.equal(r1.failedPages, 0);
    assert.equal(r1.aborted, false);

    // 2. Fallback to /produktsuche when /shops yields no matching links
    const fbCalls = [];
    const fbFetch = async (url) => {
      fbCalls.push(url);
      return { ok: true, status: 200, text: async () => (url.endsWith('/shops') ? 'SHOPS_EMPTY' : 'PROD_FILTER') };
    };
    const r3 = await syncDealerCatalogFromServer(fbFetch, { origin: 'https://www.toppreise.ch', force: true });
    assert.deepEqual(fbCalls, ['https://www.toppreise.ch/shops', 'https://www.toppreise.ch/produktsuche']);
    assert.ok(r3.catalog.dealers.some(d => d.id === '757'));
    assert.ok(r3.catalog.favoriteIds.includes('757'));

    // 3. Failure sets cooldown for non-forced auto-sync
    const failFetch = async () => ({ ok: false, status: 403, text: async () => '' });
    await assert.rejects(() => syncDealerCatalogFromServer(failFetch, { origin: 'https://www.toppreise.ch', force: false }));
    let hitAfterCooldown = 0;
    const cooled = await syncDealerCatalogFromServer(async () => { hitAfterCooldown++; return { ok: true, status: 200, text: async () => 'SHOPS_OK' }; }, { origin: 'https://www.toppreise.ch', force: false });
    assert.equal(cooled.skippedCooldown, true);
    assert.equal(hitAfterCooldown, 0);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    if (prevLs === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLs;
    resetDealerCatalogStateForTesting();
  }
});

test('getDealerLetterBucket normalizes digits, umlauts, lowercase, and symbols', () => {
  assert.equal(getDealerLetterBucket('1Advd.ch'), '0-9');
  assert.equal(getDealerLetterBucket('Ärztebedarf'), 'A');
  assert.equal(getDealerLetterBucket('Öko-Shop'), 'O');
  assert.equal(getDealerLetterBucket('Überraschung'), 'U');
  assert.equal(getDealerLetterBucket('digitec'), 'D');
  assert.equal(getDealerLetterBucket('!special'), '#');
  assert.equal(getDealerLetterBucket(''), '#');
});

test('queryDealers supports unlimited default, letter filter, favoritesOnly, and text search override', () => {
  const dealers = [
    { id: '1', name: '1Advd.ch', hits: 10 },
    { id: '2', name: 'Alpha', hits: 5 },
    { id: '3', name: 'Äpple', hits: 3 },
    { id: '4', name: 'BRACK.CH AG', hits: 500 },
    { id: '757', name: 'digitec', hits: 1000 },
    { id: '680', name: 'galaxus', hits: 900 }
  ];
  const catalog = { dealers, favoriteIds: ['680'], updatedAt: 1000 };

  const all = queryDealers(catalog);
  assert.equal(all.totalCount, 6);
  assert.equal(all.truncated, false);
  assert.equal(all.hasFavorites, true);
  assert.deepEqual(all.letters, ['0-9', 'A', 'B', 'D', 'G']);
  assert.equal(all.items[0].id, '680');

  const letterA = queryDealers(catalog, { letter: 'A' });
  assert.deepEqual(letterA.items.map(d => d.id), ['2', '3']);
  assert.equal(letterA.totalCount, 2);

  const favs = queryDealers(catalog, { favoritesOnly: true });
  assert.deepEqual(favs.items.map(d => d.id), ['680']);

  // Text search ignores active letter filter
  const searchOverride = queryDealers(catalog, { query: 'digi', letter: 'A' });
  assert.deepEqual(searchOverride.items.map(d => d.id), ['757']);

  // Explicit limit sets truncated flag
  const limited = queryDealers(catalog, { limit: 2 });
  assert.equal(limited.items.length, 2);
  assert.equal(limited.totalCount, 6);
  assert.equal(limited.truncated, true);
});

test('DEALER_SEED integrity and getDealerCatalog seed merge beneath partial stored cache', () => {
  assert.ok(DEALER_SEED.length >= 700, `Expected >=700 seed dealers, got ${DEALER_SEED.length}`);
  const ids = new Set();
  const letters = new Set();
  for (const [id, name] of DEALER_SEED) {
    assert.match(id, /^\d+$/);
    assert.ok(name && name.trim().length > 0);
    assert.equal(ids.has(id), false, `Duplicate seed ID ${id}`);
    ids.add(id);
    letters.add(getDealerLetterBucket(name));
  }
  assert.ok(letters.has('0-9'));
  for (let code = 65; code <= 90; code++) {
    assert.ok(letters.has(String.fromCharCode(code)), `Missing letter ${String.fromCharCode(code)}`);
  }
  const map = getDealerNameMap(getSeedDealerCatalog());
  assert.equal(map.get('757'), 'digitec');
  assert.equal(map.get('680'), 'Galaxus');
  assert.equal(map.get('4'), 'BRACK.CH AG');
  assert.equal(map.get('1000'), 'Media Markt');

  // Partial old stored cache still gets full seed merged underneath while preserving favorites & hits
  const prevLs = globalThis.localStorage;
  const lsMap = new Map([[DEALER_CATALOG_LS_KEY, JSON.stringify({
    dealers: [{ id: '4', name: 'BRACK.CH AG', hits: 504 }, { id: '99999', name: 'CustomLocal', hits: 2 }],
    favoriteIds: ['680'],
    updatedAt: 5000,
    source: 'filter'
  })]]);
  globalThis.localStorage = { getItem: k => lsMap.get(k) ?? null, setItem: (k, v) => lsMap.set(k, String(v)), removeItem: k => lsMap.delete(k) };
  try {
    const merged = getDealerCatalog();
    assert.ok(merged.dealers.length >= DEALER_SEED.length + 1);
    assert.ok(merged.favoriteIds.includes('680'));
    assert.equal(merged.dealers.find(d => d.id === '4')?.hits, 504);
    assert.ok(merged.dealers.some(d => d.id === '757'));
    assert.ok(merged.dealers.some(d => d.id === '99999'));
  } finally {
    if (prevLs === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLs;
  }
});

test('discoverShopDirectoryUrls reads Plugin_Filter_Pagination_ShopList select.f_native and caps at 50', () => {
  const makePagerDoc = (maxOpt, linkPages = [0, 1, 2]) => {
    const pager = {
      querySelectorAll: (sel) => {
        if (sel.includes('data-page')) return linkPages.map(p => ({ getAttribute: () => String(p) }));
        if (sel.includes('option')) {
          return Array.from({ length: maxOpt - 1 }, (_, i) => ({
            getAttribute: () => String(i + 2),
            value: String(i + 2)
          }));
        }
        return [];
      }
    };
    return { querySelector: (sel) => (sel.includes('Pagination_ShopList') ? pager : null), querySelectorAll: () => [] };
  };

  const urls24 = discoverShopDirectoryUrls(makePagerDoc(24, [0, 1, 2, 24]), 'https://www.toppreise.ch/shops');
  assert.equal(urls24.length, 24);
  assert.equal(urls24[0], 'https://www.toppreise.ch/shops?p=1');
  assert.equal(urls24[2], 'https://www.toppreise.ch/shops?p=3');
  assert.equal(urls24[23], 'https://www.toppreise.ch/shops?p=24');

  const urlsCapped = discoverShopDirectoryUrls(makePagerDoc(90, [0, 1, 90]), 'https://www.toppreise.ch/shops');
  assert.equal(urlsCapped.length, 50);
  assert.equal(urlsCapped[49], 'https://www.toppreise.ch/shops?p=50');
});

test('syncDealerCatalogFromServer follows ?p=1..N pages, reports progress & failedPages, and supports abort', async () => {
  resetDealerCatalogStateForTesting();
  const prevDOMParser = globalThis.DOMParser;
  const prevLs = globalThis.localStorage;
  const lsMap = new Map();
  globalThis.localStorage = {
    getItem: k => lsMap.get(k) ?? null,
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: k => lsMap.delete(k)
  };
  globalThis.DOMParser = class {
    parseFromString(html) {
      if (html === 'ROOT_SHOPS') {
        const pager = {
          querySelectorAll: (sel) => {
            if (sel.includes('data-page')) return [{ getAttribute: () => '0' }, { getAttribute: () => '1' }, { getAttribute: () => '2' }];
            if (sel.includes('option')) return [{ getAttribute: () => '2', value: '2' }];
            return [];
          }
        };
        return {
          querySelector: (sel) => (sel.includes('Pagination_ShopList') ? pager : null),
          querySelectorAll: (sel) => (sel.includes('/shops/') ? [{ getAttribute: () => '/shops/Alpha-s99901', textContent: 'AlphaTest' }] : [])
        };
      }
      if (html === 'PAGE_2') {
        return makeMockShopsDoc([{ href: '/shops/Zeta-s99902', text: 'ZetaTest' }]);
      }
      return makeMockShopsDoc([]);
    }
  };

  try {
    const progressEvents = [];
    const visited = [];
    const mockFetch = async (url) => {
      visited.push(url);
      if (url === 'https://www.toppreise.ch/shops') return { ok: true, status: 200, text: async () => 'ROOT_SHOPS' };
      if (url === 'https://www.toppreise.ch/shops?p=1') return { ok: false, status: 500, text: async () => '' };
      if (url === 'https://www.toppreise.ch/shops?p=2') return { ok: true, status: 200, text: async () => 'PAGE_2' };
      return { ok: false, status: 404, text: async () => '' };
    };
    const res = await syncDealerCatalogFromServer(mockFetch, {
      origin: 'https://www.toppreise.ch',
      force: true,
      pacingMs: 0,
      onProgress: (p) => progressEvents.push(p)
    });
    assert.deepEqual(visited, [
      'https://www.toppreise.ch/shops',
      'https://www.toppreise.ch/shops?p=1',
      'https://www.toppreise.ch/shops?p=2'
    ]);
    assert.equal(res.failedPages, 1);
    assert.equal(res.aborted, false);
    assert.ok(res.catalog.dealers.some(d => d.id === '99901'));
    assert.ok(res.catalog.dealers.some(d => d.id === '99902'));
    assert.equal(progressEvents.length, 3);
    assert.deepEqual(progressEvents[0], { step: 1, total: 3, count: 1 });
    assert.deepEqual(progressEvents[2], { step: 3, total: 3, count: 2 });

    // Abort mid-crawl stops before fetching ?p=1 / ?p=2
    const ac = new AbortController();
    const abortedCalls = [];
    const abortRes = await syncDealerCatalogFromServer(async (url) => {
      abortedCalls.push(url);
      if (url === 'https://www.toppreise.ch/shops') {
        ac.abort();
        return { ok: true, status: 200, text: async () => 'ROOT_SHOPS' };
      }
      return { ok: true, status: 200, text: async () => 'PAGE_2' };
    }, { origin: 'https://www.toppreise.ch', force: true, pacingMs: 0, signal: ac.signal });
    assert.equal(abortRes.aborted, true);
    assert.deepEqual(abortedCalls, ['https://www.toppreise.ch/shops']);
  } finally {
    globalThis.DOMParser = prevDOMParser;
    if (prevLs === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLs;
    resetDealerCatalogStateForTesting();
  }
});
