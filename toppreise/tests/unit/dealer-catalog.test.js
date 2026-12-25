import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDealerFilterFromDoc,
  parseShopsDirectoryFromDoc,
  mergeDealerCatalog,
  filterDealers,
  getDealerNameMap,
  isDealerCatalogStale,
  syncDealerCatalogFromServer,
  resetDealerCatalogStateForTesting,
  DEALER_CATALOG_TTL_MS
} from '../../src/features/dealer-catalog.js';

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
    assert.equal(r1.catalog.dealers.length, 1);
    assert.equal(r2.catalog.dealers[0].id, '4');

    // 2. Fallback to /produktsuche when /shops yields no matching links
    const fbCalls = [];
    const fbFetch = async (url) => {
      fbCalls.push(url);
      return { ok: true, status: 200, text: async () => (url.endsWith('/shops') ? 'SHOPS_EMPTY' : 'PROD_FILTER') };
    };
    const r3 = await syncDealerCatalogFromServer(fbFetch, { origin: 'https://www.toppreise.ch', force: true });
    assert.deepEqual(fbCalls, ['https://www.toppreise.ch/shops', 'https://www.toppreise.ch/produktsuche']);
    assert.equal(r3.catalog.dealers.length, 2);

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
