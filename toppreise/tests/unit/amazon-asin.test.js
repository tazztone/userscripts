import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseAmazonAsin,
  resolveAmazonAsin,
  clearMemoryAsinCache,
  isAmazonDealer,
  parseAmazonDomain,
  pickAmazonOffer,
  resolveProductAmazonAsin
} from '../../src/page/product-offers.js';
import {
  getCachedAsin,
  setCachedAsin,
  getCachedAsinState,
  getCachedAmazonOffer,
  setCachedAmazonOffer,
  getCachedDealer,
  setCachedDealer,
  clearPriceStatsCache,
  ASIN_CACHE_PREFIX
} from '../../src/scanner/cache.js';
import { clearActivityLog, getActivityLog } from '../../src/state/activity-log.js';

function memStorage() {
  const map = new Map();
  return {
    getItem: k => map.has(k) ? map.get(k) : null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: k => map.delete(k),
    clear: () => map.clear(),
    key: i => Array.from(map.keys())[i] ?? null,
    get length() { return map.size; }
  };
}

describe('Amazon ASIN resolution and caching', () => {
  beforeEach(() => {
    clearMemoryAsinCache();
  });

  describe('parseAmazonAsin', () => {
    it('extracts ASIN from standard /dp/ URL', () => {
      assert.equal(parseAmazonAsin('https://www.amazon.de/dp/B0FHWR36F6/'), 'B0FHWR36F6');
      assert.equal(parseAmazonAsin('https://www.amazon.de/dp/b0fhwr36f6'), 'B0FHWR36F6');
      assert.equal(parseAmazonAsin('https://www.amazon.de/Thermaltake-Chassis/dp/B0FHWR36F6?ref=xyz'), 'B0FHWR36F6');
    });

    it('extracts ASIN from /gp/product/ URL', () => {
      assert.equal(parseAmazonAsin('https://www.amazon.de/gp/product/B0FPDFZKMH?tag=tp'), 'B0FPDFZKMH');
    });

    it('extracts ASIN from creativeASIN query parameter', () => {
      assert.equal(parseAmazonAsin('https://www.amazon.de/?creative=22662&creativeASIN=B0FHWR36F6&language=de_DE'), 'B0FHWR36F6');
    });

    it('extracts ASIN from asin query parameter', () => {
      assert.equal(parseAmazonAsin('https://www.amazon.de/deal?asin=B0FHWR36F6&tag=tp'), 'B0FHWR36F6');
    });

    it('returns null on invalid or non-Amazon URLs', () => {
      assert.equal(parseAmazonAsin(''), null);
      assert.equal(parseAmazonAsin(null), null);
      assert.equal(parseAmazonAsin('https://www.galaxus.ch/de/s1/product/12345'), null);
      assert.equal(parseAmazonAsin('/ext_de?pid=802723&did=150'), null);
    });
  });

  describe('ASIN cache storage', () => {
    it('sets and gets cached ASIN in storage', () => {
      const s = memStorage();
      assert.equal(getCachedAsin('p123', s), null);
      setCachedAsin('p123', 'B0FHWR36F6', s);
      assert.equal(getCachedAsin('p123', s), 'B0FHWR36F6');
    });

    it('clears ASIN cache on clearPriceStatsCache', () => {
      const s = memStorage();
      setCachedAsin('p123', 'B0FHWR36F6', s);
      assert.equal(getCachedAsin('p123', s), 'B0FHWR36F6');
      clearPriceStatsCache(s);
      assert.equal(getCachedAsin('p123', s), null);
    });
  });

  describe('resolveAmazonAsin', () => {
    it('returns immediately if directUrl contains inline ASIN', async () => {
      const s = memStorage();
      const asin = await resolveAmazonAsin('https://www.amazon.de/dp/B0FHWR36F6', 'p100', s);
      assert.equal(asin, 'B0FHWR36F6');
      assert.equal(getCachedAsin('p100', s), 'B0FHWR36F6');
    });

    it('uses cached ASIN if already present without hitting fetch', async () => {
      const s = memStorage();
      setCachedAsin('p200', 'B0FPDFZKMH', s);
      let fetchCalled = false;
      const fakeFetch = () => { fetchCalled = true; throw new Error('should not call'); };
      const asin = await resolveAmazonAsin('/ext_de?pid=200', 'p200', s, fakeFetch);
      assert.equal(asin, 'B0FPDFZKMH');
      assert.equal(fetchCalled, false);
    });

    it('resolves ASIN via redirect and caches result', async () => {
      const s = memStorage();
      const fakeFetch = async url => {
        assert.ok(url.includes('/ext_de?pid=300'));
        return {
          url: 'https://www.amazon.de/dp/B0FHWR36F6/ref=asc_df?tag=tp&creativeASIN=B0FHWR36F6'
        };
      };
      const asin = await resolveAmazonAsin('/ext_de?pid=300', 'p300', s, fakeFetch);
      assert.equal(asin, 'B0FHWR36F6');
      assert.equal(getCachedAsin('p300', s), 'B0FHWR36F6');
    });

    it('handles redirect failure gracefully', async () => {
      const s = memStorage();
      const fakeFetch = async () => { throw new Error('network down'); };
      const asin = await resolveAmazonAsin('/ext_de?pid=400', 'p400', s, fakeFetch);
      assert.equal(asin, null);
    });

    it('rejects targets on arbitrary external domains without fetching', async () => {
      const s = memStorage();
      let fetchCalled = false;
      const fakeFetch = () => { fetchCalled = true; return { url: 'https://evil.com/fake' }; };
      const asin = await resolveAmazonAsin('https://evil.com/ext_de?pid=500', 'p500', s, fakeFetch);
      assert.equal(asin, null);
      assert.equal(fetchCalled, false);
    });

    it('rejects redirect destinations on non-Amazon domains', async () => {
      const s = memStorage();
      const fakeFetch = async () => ({
        url: 'https://evil-tracker.com/redirect?asin=B0FHWR36F6'
      });
      const asin = await resolveAmazonAsin('/ext_de?pid=550', 'p550', s, fakeFetch);
      assert.equal(asin, null);
      assert.equal(getCachedAsin('p550', s), null);
    });

    it('deduplicates simultaneous in-flight ASIN lookups for the same product', async () => {
      const s = memStorage();
      let fetchCount = 0;
      const delayedFetch = async () => {
        fetchCount++;
        await new Promise(r => setTimeout(r, 20));
        return { url: 'https://www.amazon.de/dp/B0DEDUPAS1' };
      };
      const [res1, res2] = await Promise.all([
        resolveAmazonAsin('/ext_de?pid=600', 'p600', s, delayedFetch),
        resolveAmazonAsin('/ext_de?pid=600', 'p600', s, delayedFetch)
      ]);
      assert.equal(res1, 'B0DEDUPAS1');
      assert.equal(res2, 'B0DEDUPAS1');
      assert.equal(fetchCount, 1);
    });

    it('accepts amazon.fr targets and resolves ASIN', async () => {
      const s = memStorage();
      const res = await resolveAmazonAsin(
        'https://www.amazon.fr/dp/B0FRTEST12',
        'p601',
        s,
        async () => ({ url: 'https://www.amazon.fr/dp/B0FRTEST12' })
      );
      assert.equal(res, 'B0FRTEST12');
    });

    it('resolves ASIN via gmRequestWithTimeout when GM_xmlhttpRequest is available', async () => {
      const s = memStorage();
      const prevGM = globalThis.GM_xmlhttpRequest;
      let gmCalled = false;
      globalThis.GM_xmlhttpRequest = (opts) => {
        gmCalled = true;
        opts.onload({
          status: 200,
          finalUrl: 'https://www.amazon.de/dp/B0GMREQ123',
          responseHeaders: '',
        });
        return { abort() {} };
      };
      try {
        const res = await resolveAmazonAsin('/ext_de?pid=700', 'p700', s);
        assert.equal(gmCalled, true);
        assert.equal(res, 'B0GMREQ123');
        assert.equal(getCachedAsin('p700', s), 'B0GMREQ123');
      } finally {
        if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
      }
    });

    it('treats GM_xmlhttpRequest 405 on redirected Amazon URL as non-warning and resolves ASIN', async () => {
      const s = memStorage();
      const prevGM = globalThis.GM_xmlhttpRequest;
      clearActivityLog();
      globalThis.GM_xmlhttpRequest = (opts) => {
        opts.onload({
          status: 405,
          finalUrl: 'https://www.amazon.de/dp/B0HEAD405X',
          responseHeaders: '',
        });
        return { abort() {} };
      };
      try {
        const res = await resolveAmazonAsin('/ext_de?pid=701', 'p701', s);
        assert.equal(res, 'B0HEAD405X');
        assert.equal(getCachedAsin('p701', s), 'B0HEAD405X');
        const warns = getActivityLog().filter(e => e.source === 'asin' && e.level === 'warn');
        assert.equal(warns.length, 0);
      } finally {
        clearActivityLog();
        if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
      }
    });

    it('still logs warn when GM_xmlhttpRequest 405 does not redirect to an allowed Amazon domain', async () => {
      const s = memStorage();
      const prevGM = globalThis.GM_xmlhttpRequest;
      clearActivityLog();
      globalThis.GM_xmlhttpRequest = (opts) => {
        opts.onload({
          status: 405,
          finalUrl: 'https://www.toppreise.ch/ext_de?pid=702',
          responseHeaders: '',
        });
        return { abort() {} };
      };
      try {
        const res = await resolveAmazonAsin('/ext_de?pid=702', 'p702', s);
        assert.equal(res, null);
        const warns = getActivityLog().filter(e => e.source === 'asin' && e.level === 'warn');
        assert.equal(warns.length, 1);
      } finally {
        clearActivityLog();
        if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
      }
    });

    it('resolves ASIN via fetch fallback on 405 Amazon redirect without logging warn', async () => {
      const s = memStorage();
      const prevGM = globalThis.GM_xmlhttpRequest;
      const prevFetch = globalThis.fetch;
      delete globalThis.GM_xmlhttpRequest;
      clearActivityLog();
      globalThis.fetch = async () => ({
        ok: false,
        status: 405,
        url: 'https://www.amazon.de/dp/B0FETCH405',
      });
      try {
        const res = await resolveAmazonAsin('/ext_de?pid=703', 'p703', s);
        assert.equal(res, 'B0FETCH405');
        assert.equal(getCachedAsin('p703', s), 'B0FETCH405');
        const warns = getActivityLog().filter(e => e.source === 'asin' && e.level === 'warn');
        assert.equal(warns.length, 0);
      } finally {
        clearActivityLog();
        if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
        if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
      }
    });
  });
});

describe('ASIN negative cache', () => {
  it('avoids a 2nd HEAD/fetch after a clean non-Amazon redirect, while network errors and 405 do not negative-cache', async () => {
    clearMemoryAsinCache();
    const s = memStorage();
    let calls = 0;
    const nonAmazon = async () => { calls++; return { status: 200, url: 'https://www.galaxus.ch/product/1' }; };
    assert.equal(await resolveAmazonAsin('/ext_de?pid=901', 'p901', s, nonAmazon), null);
    assert.equal(getCachedAsin('p901', s), null);
    assert.equal(await resolveAmazonAsin('/ext_de?pid=901', 'p901', s, nonAmazon), null);
    assert.equal(calls, 1, 'second lookup served from negative cache');

    // Network error must NOT negative-cache
    let errCalls = 0;
    const failFetch = async () => { errCalls++; throw new Error('offline'); };
    assert.equal(await resolveAmazonAsin('/ext_de?pid=902', 'p902', s, failFetch), null);
    assert.equal(await resolveAmazonAsin('/ext_de?pid=902', 'p902', s, failFetch), null);
    assert.equal(errCalls, 2);

    // Non-Amazon 405 must NOT negative-cache
    let rejectCalls = 0;
    const rejectFetch = async () => { rejectCalls++; return { status: 405, url: 'https://www.toppreise.ch/ext_de?pid=903' }; };
    assert.equal(await resolveAmazonAsin('/ext_de?pid=903', 'p903', s, rejectFetch), null);
    assert.equal(await resolveAmazonAsin('/ext_de?pid=903', 'p903', s, rejectFetch), null);
    assert.equal(rejectCalls, 2);
  });
});

describe('All-offer Amazon detection & resolveProductAmazonAsin', () => {
  beforeEach(() => {
    clearMemoryAsinCache();
  });

  it('isAmazonDealer recognizes Amazon storefronts and rejects Amazon Pay / non-Amazon shops', () => {
    assert.equal(isAmazonDealer('Amazon.de'), true);
    assert.equal(isAmazonDealer('Amazon.fr'), true);
    assert.equal(isAmazonDealer('Amazon'), true);
    assert.equal(isAmazonDealer('Amazon.co.uk'), true);
    assert.equal(isAmazonDealer('Amazon Pay'), false);
    assert.equal(isAmazonDealer('  amazon   pay  '), false);
    assert.equal(isAmazonDealer('Digitec'), false);
    assert.equal(isAmazonDealer(''), false);
    assert.equal(isAmazonDealer(null), false);
  });

  it('parseAmazonDomain extracts EU storefront domain from URLs and dealer names', () => {
    assert.equal(parseAmazonDomain('https://www.amazon.fr/dp/B0FRTEST12'), 'fr');
    assert.equal(parseAmazonDomain('https://www.amazon.co.uk/dp/B0UKTEST12'), 'co.uk');
    assert.equal(parseAmazonDomain('https://www.amazon.es/dp/B0ESTEST12'), 'es');
    assert.equal(parseAmazonDomain('Amazon.it'), 'it');
    assert.equal(parseAmazonDomain('Digitec'), '');
  });

  it('pickAmazonOffer picks cheapest Amazon offer even when another dealer is cheaper', () => {
    const offers = [
      { dealer: 'Digitec', product: 99.0, shipping: 99.0, url: '/ext_de?pid=1&did=1' },
      { dealer: 'Amazon Pay', product: 50.0, shipping: 50.0, url: '/ext_de?pid=1&did=2' },
      { dealer: 'Amazon.fr', product: 135.0, shipping: 145.0, url: '/ext_de?pid=1&did=3' },
      { dealer: 'Amazon.de', product: 129.5, shipping: 139.0, url: '/ext_de?pid=1&did=4' }
    ];
    const picked = pickAmazonOffer(offers, false);
    assert.ok(picked);
    assert.equal(picked.dealer, 'Amazon.de');
    assert.equal(picked.price, 129.5);
    assert.equal(picked.url, '/ext_de?pid=1&did=4');
  });

  it('stores Amazon offer metadata alongside dealer cache without altering getCachedDealer shape', () => {
    const s = memStorage();
    setCachedDealer('p5001', false, 'Digitec', 'https://www.toppreise.ch/ext_de?did=1', s, 5, 12);
    setCachedAmazonOffer('p5001', {
      checked: true,
      dealer: 'Amazon.de',
      url: 'https://www.toppreise.ch/ext_de?did=150',
      product: 129.0,
      shipping: 134.0
    }, s);

    assert.deepEqual(getCachedDealer('p5001', false, s), {
      dealer: 'Digitec',
      url: 'https://www.toppreise.ch/ext_de?did=1',
      offers: 5,
      totalOffers: 12
    });
    const amz = getCachedAmazonOffer('p5001', s);
    assert.equal(amz.hit, true);
    assert.equal(amz.checked, true);
    assert.equal(amz.dealer, 'Amazon.de');
    assert.equal(amz.product, 129.0);
    assert.equal(amz.shipping, 134.0);
  });

  it('marks Keepa chart as reference when Amazon is not cheapest and resolves via product page scan', async () => {
    const s = memStorage();
    const prevFetch = globalThis.fetch;
    const prevDOMParser = globalThis.DOMParser;
    const prevGM = globalThis.GM_xmlhttpRequest;
    delete globalThis.GM_xmlhttpRequest;

    let productFetches = 0;
    const makeBlock = ({ dealer, product, href }) => ({
      querySelector: sel => {
        if (sel.startsWith('.Plugin_ShopLogo')) return { getAttribute: () => dealer };
        if (sel.includes('ext_de')) return { getAttribute: () => href };
        if (sel.includes('productPrice')) return { textContent: `CHF ${product}` };
        return null;
      }
    });
    const blocks = [
      makeBlock({ dealer: 'Digitec', product: '99.00', href: '/ext_de?pid=8001&did=1' }),
      makeBlock({ dealer: 'Amazon.fr', product: '129.00', href: '/ext_de?pid=8001&did=150' })
    ];

    globalThis.fetch = async () => {
      productFetches++;
      return { ok: true, status: 200, text: async () => '<html></html>' };
    };
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_Offer' ? blocks : []) };
      }
    };

    try {
      const redirectFetch = async url => {
        assert.ok(url.includes('did=150'));
        return { status: 200, url: 'https://www.amazon.fr/dp/B0NONCHEP1' };
      };
      const res = await resolveProductAmazonAsin({
        pid: '8001',
        productUrl: 'https://www.toppreise.ch/preisvergleich/Test/Item-p8001',
        dealer: 'Digitec',
        storage: s,
        fetchFn: redirectFetch
      });

      assert.equal(res.status, 'found');
      assert.equal(res.asin, 'B0NONCHEP1');
      assert.equal(res.domain, 'fr');
      assert.equal(res.isReference, true);
      assert.equal(res.amazonDealer, 'Amazon.fr');
      assert.equal(res.amazonPrice, 129);
      assert.equal(productFetches, 1);

      // Verify persistent cache includes domain and second call hits cache with 0 fetches
      assert.equal(getCachedAsinState('8001', s).domain, 'fr');
      clearMemoryAsinCache();
      const res2 = await resolveProductAmazonAsin({
        pid: '8001',
        productUrl: 'https://www.toppreise.ch/preisvergleich/Test/Item-p8001',
        dealer: 'Digitec',
        storage: s,
        fetchFn: () => { throw new Error('should not fetch on cache hit'); }
      });
      assert.equal(res2.status, 'found');
      assert.equal(res2.asin, 'B0NONCHEP1');
      assert.equal(res2.domain, 'fr');
      assert.equal(res2.isReference, true);
      assert.equal(productFetches, 1);
    } finally {
      if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
      if (prevDOMParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevDOMParser;
      if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
    }
  });

  it('negative-caches products with no Amazon offers and does NOT negative-cache transient 503 errors', async () => {
    const s = memStorage();
    const prevFetch = globalThis.fetch;
    const prevDOMParser = globalThis.DOMParser;
    const prevGM = globalThis.GM_xmlhttpRequest;
    delete globalThis.GM_xmlhttpRequest;

    let cleanFetches = 0;
    const block = {
      querySelector: sel => {
        if (sel.startsWith('.Plugin_ShopLogo')) return { getAttribute: () => 'Galaxus' };
        if (sel.includes('ext_de')) return { getAttribute: () => '/ext_de?pid=8002&did=2' };
        if (sel.includes('productPrice')) return { textContent: 'CHF 89.00' };
        return null;
      }
    };
    globalThis.fetch = async url => {
      if (url.includes('p8002')) {
        cleanFetches++;
        return { ok: true, status: 200, text: async () => '<html></html>' };
      }
      return { ok: false, status: 503, text: async () => '' };
    };
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_Offer' ? [block] : []) };
      }
    };

    try {
      const r1 = await resolveProductAmazonAsin({
        pid: '8002',
        productUrl: 'https://www.toppreise.ch/preisvergleich/Test/NoAmz-p8002',
        dealer: 'Galaxus',
        storage: s
      });
      assert.equal(r1.status, 'not-found');
      assert.equal(r1.asin, null);
      assert.equal(cleanFetches, 1);

      // Second call hits negative cache without refetching
      clearMemoryAsinCache();
      const r2 = await resolveProductAmazonAsin({
        pid: '8002',
        productUrl: 'https://www.toppreise.ch/preisvergleich/Test/NoAmz-p8002',
        dealer: 'Galaxus',
        storage: s
      });
      assert.equal(r2.status, 'not-found');
      assert.equal(cleanFetches, 1);

      // Transient 503 error returns 'error' and does NOT negative-cache
      const rErr = await resolveProductAmazonAsin({
        pid: '8003',
        productUrl: 'https://www.toppreise.ch/preisvergleich/Test/Transient-p8003',
        dealer: 'Galaxus',
        storage: s
      });
      assert.equal(rErr.status, 'error');
      assert.equal(getCachedAsinState('8003', s).hit, false);
      assert.equal(getCachedAmazonOffer('8003', s).hit, false);
    } finally {
      if (prevFetch === undefined) delete globalThis.fetch; else globalThis.fetch = prevFetch;
      if (prevDOMParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevDOMParser;
      if (prevGM === undefined) delete globalThis.GM_xmlhttpRequest; else globalThis.GM_xmlhttpRequest = prevGM;
    }
  });

  it('sets isReference=false when Amazon is the cheapest offer', async () => {
    const s = memStorage();
    const res = await resolveProductAmazonAsin({
      pid: '8004',
      dealer: 'Amazon.de',
      directUrl: 'https://www.amazon.de/dp/B0AMZCHEP1',
      storage: s
    });
    assert.equal(res.status, 'found');
    assert.equal(res.asin, 'B0AMZCHEP1');
    assert.equal(res.isReference, false);
  });
});
