import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MEMORY_CACHE_ITEMS,
  memoryCache,
  trimMemoryCache,
  isCacheEntryFresh,
  getCachedPriceStats,
  setCachedPriceStats,
  clearPriceStatsCache,
  countCachedPriceStats,
  prunePriceStatsCache,
  recomputeCachedMedians,
  DEALER_CACHE_PREFIX,
  SHARED_CACHE_PREFIX,
  getCachedDealer,
  setCachedDealer,
  getSharedDeal,
  setSharedDeal,
  statsKey,
  hasUsablePriceStats,
  ensureFreshAnalysis,
  currentCacheGen,
  bumpCacheGeneration,
  encodeTimeSeries,
  decodeTimeSeries,
  MAX_CACHE_BYTES,
  cacheTtlMsFor,
} from '../../src/scanner/cache.js';
import { analyzePriceTimeSeries } from '../../src/domain/price.js';
import { DAY, HOUR, withConfig } from './helpers.js';

const memStorage = () => {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: k => { m.delete(k); },
    key: i => [...m.keys()][i] ?? null,
    get length() { return m.size; },
  };
};

describe('Bounded Cache Module', () => {
  beforeEach(() => {
    clearPriceStatsCache();
  });

  describe('Capacity Bounds & LRU Eviction', () => {
    it('enforces MAX_MEMORY_CACHE_ITEMS = 2000', () => {
      assert.equal(MAX_MEMORY_CACHE_ITEMS, 2000);

      // Insert 2005 items
      for (let i = 1; i <= 2005; i++) {
        setCachedPriceStats(`p${i}`, { tiefstpreis: 100 + i }, false, null);
      }

      assert.equal(memoryCache.size, 2000);
      // Items 1..5 should have been evicted by FIFO/LRU
      assert.equal(memoryCache.has(statsKey('p1')), false);
      assert.equal(memoryCache.has(statsKey('p5')), false);
      assert.equal(memoryCache.has(statsKey('p6')), true);
      assert.equal(memoryCache.has(statsKey('p2005')), true);
    });

    it('promotes accessed items in LRU order', () => {
      for (let i = 1; i <= 2000; i++) {
        setCachedPriceStats(`p${i}`, { tiefstpreis: 100 }, false, null);
      }

      // Access item 'p1' to promote it to the most-recently-used position
      const hit = getCachedPriceStats('p1', false, null);
      assert.ok(hit);

      // Now insert 1 more item, which triggers eviction of the oldest (p2, not p1)
      setCachedPriceStats('p2001', { tiefstpreis: 200 }, false, null);

      assert.equal(memoryCache.size, 2000);
      assert.equal(memoryCache.has(statsKey('p1')), true);  // Promoted, so kept
      assert.equal(memoryCache.has(statsKey('p2')), false); // Oldest, evicted
      assert.equal(memoryCache.has(statsKey('p2001')), true);
    });

    it('respects configurable CACHE_MEMORY_LIMIT and trims lazily on insertion', () => {
      withConfig('CACHE_MEMORY_LIMIT', 150, () => {
        for (let i = 1; i <= 150; i++) {
          setCachedPriceStats(`m${i}`, { tiefstpreis: i }, false, null);
        }
        assert.equal(memoryCache.size, 150);

        withConfig('CACHE_MEMORY_LIMIT', 100, () => {
          setCachedPriceStats('m151', { tiefstpreis: 151 }, false, null);
          assert.equal(memoryCache.size, 100);
          assert.equal(memoryCache.has(statsKey('m151')), true);
          assert.equal(memoryCache.has(statsKey('m51')), false);
          assert.equal(memoryCache.has(statsKey('m52')), true);
        });
      });
    });

    it('trimMemoryCache evicts excess entries down to cap immediately', () => {
      memoryCache.clear();
      for (let i = 1; i <= 50; i++) {
        memoryCache.set(`key_${i}`, i);
      }
      assert.equal(memoryCache.size, 50);
      trimMemoryCache(20);
      assert.equal(memoryCache.size, 20);
      assert.equal(memoryCache.has('key_1'), false);
      assert.equal(memoryCache.has('key_50'), true);
      memoryCache.clear();
    });
  });

  describe('isCacheEntryFresh', () => {
    it('enforces regular cache TTL (default 48h)', () => {
      withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        const now = Date.now();
        const freshEntry = { tiefstpreis: 100, time: now - 40 * HOUR };
        const expiredEntry = { tiefstpreis: 100, time: now - 50 * HOUR };

        assert.equal(isCacheEntryFresh(freshEntry), true);
        assert.equal(isCacheEntryFresh(expiredEntry), false);
      });
    });

    it('enforces negative cache TTL (default 2h)', () => {
      withConfig('NEGATIVE_CACHE_HOURS', 2, () => {
        const now = Date.now();
        const freshNeg = { unavailable: true, time: now - 1 * HOUR };
        const expiredNeg = { unavailable: true, time: now - 3 * HOUR };

        assert.equal(isCacheEntryFresh(freshNeg), true);
        assert.equal(isCacheEntryFresh(expiredNeg), false);
        // ignoreNegativeCache bypasses cache freshness for negative entries
        assert.equal(isCacheEntryFresh(freshNeg, true), false);
      });
    });
  });

  describe('noShippingSeries negative marker', () => {
    it('uses the positive TTL instead of the negative one', () => {
      withConfig('NEGATIVE_CACHE_HOURS', 2, () => withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        const now = Date.now();
        const marker = { unavailable: true, noShippingSeries: true, time: now - 10 * HOUR };
        const plain = { unavailable: true, time: now - 10 * HOUR };
        assert.equal(isCacheEntryFresh(marker), true);
        assert.equal(isCacheEntryFresh(plain), false);
        assert.equal(isCacheEntryFresh(marker, true), false);
        assert.equal(cacheTtlMsFor(marker), 48 * HOUR);
        assert.equal(cacheTtlMsFor(plain), 2 * HOUR);
      }));
    });
    it('setCachedPriceStats persists the flag on unavailable entries', () => {
      setCachedPriceStats('nss1', { noShippingSeries: true }, true, null, true);
      assert.equal(memoryCache.get(statsKey('nss1', true)).noShippingSeries, true);
    });
  });

  describe('clearPriceStatsCache', () => {
    it('wipes all memory entries cleanly', () => {
      setCachedPriceStats('p10', { tiefstpreis: 50 }, false, null);
      setCachedPriceStats('p20', { tiefstpreis: 60 }, false, null);
      assert.equal(memoryCache.size, 2);

      clearPriceStatsCache(null);
      assert.equal(memoryCache.size, 0);
    });
  });

  describe('cache generation (stale-write guard)', () => {
    it('drops writes stamped with a pre-clear generation', () => {
      const gen = currentCacheGen();
      clearPriceStatsCache(null);
      setCachedPriceStats('stale-write', { tiefstpreis: 50 }, false, null, undefined, gen);
      assert.equal(getCachedPriceStats('stale-write', false, null), null);
    });

    it('accepts writes stamped with the current generation', () => {
      setCachedPriceStats('fresh-write', { tiefstpreis: 50 }, false, null, undefined, currentCacheGen());
      assert.equal(getCachedPriceStats('fresh-write', false, null).tiefstpreis, 50);
    });

    it('unstamped writes always go through (legacy callers)', () => {
      bumpCacheGeneration();
      setCachedPriceStats('unstamped', { tiefstpreis: 60 }, false, null);
      assert.equal(getCachedPriceStats('unstamped', false, null).tiefstpreis, 60);
    });
  });

  describe('upgrade-only stats writes', () => {
    it('never replaces median-bearing stats with median-less fallback stats', () => {
      setCachedPriceStats('p1', { tiefstpreis: 100, medianPrice: 150 }, false, null);
      // A refresh landing on the HTML fallback (tiefstpreis only) must not regress.
      setCachedPriceStats('p1', { tiefstpreis: 90 }, false, null);
      const kept = getCachedPriceStats('p1', false, null);
      assert.equal(kept.tiefstpreis, 100);
      assert.equal(kept.medianPrice, 150);
    });

    it('accepts fallback stats when nothing cached, and upgrades afterwards', () => {
      setCachedPriceStats('p2', { tiefstpreis: 90 }, false, null);
      assert.equal(getCachedPriceStats('p2', false, null).tiefstpreis, 90);
      setCachedPriceStats('p2', { tiefstpreis: 90, medianPrice: 150 }, false, null);
      assert.equal(getCachedPriceStats('p2', false, null).medianPrice, 150);
    });

    it('unavailable markers keep current semantics (still overwrite)', () => {
      setCachedPriceStats('p3', { tiefstpreis: 100, medianPrice: 150 }, false, null);
      setCachedPriceStats('p3', null, true, null);
      const marked = getCachedPriceStats('p3', false, null);
      assert.equal(marked.unavailable, true);
    });

    it('allows median-less fallback write when previous memoryCache entry is expired', () => {
      setCachedPriceStats('p4', { tiefstpreis: 100, medianPrice: 150 }, false, null);
      const prevEntry = memoryCache.get(statsKey('p4'));
      prevEntry.time = Date.now() - 49 * HOUR;
      setCachedPriceStats('p4', { tiefstpreis: 85 }, false, null);
      const next = getCachedPriceStats('p4', false, null);
      assert.equal(next?.tiefstpreis, 85);
    });
  });

  describe('shipping-mode guard', () => {
    it('serves same-mode entries and legacy entries without a flag', () => {
      withConfig('USE_SHIPPING_PRICE', true, () => { // Node: no document -> mode is the flag
        setCachedPriceStats('m1', { tiefstpreis: 100, isShippingPrice: true }, false, null);
        setCachedPriceStats('m2', { tiefstpreis: 100 }, false, null); // legacy, no flag
        assert.equal(getCachedPriceStats('m1', false, null).tiefstpreis, 100);
        assert.equal(getCachedPriceStats('m2', false, null).tiefstpreis, 100);
      });
    });

    it('reads cross-mode entries as a miss so the next scan refetches', () => {
      withConfig('USE_SHIPPING_PRICE', false, () => { // product-price mode, entry is shipping
        setCachedPriceStats('m3', { tiefstpreis: 100, isShippingPrice: true }, false, null);
        assert.equal(getCachedPriceStats('m3', false, null), null);
      });
    });
  });

  describe('recompute horizon', () => {
    it('recomputes cross-mode entries instead of skipping them (F-07)', () => {
      withConfig('USE_SHIPPING_PRICE', false, () => {
        const now = Date.now();
        const series = [[now - 3 * DAY, 100], [now - 2 * DAY, 100], [now - 1 * DAY, 90], [now, 90]];
        const stats = analyzePriceTimeSeries(series, 90, 365);
        stats.isShippingPrice = true;
        setCachedPriceStats('xmode', stats, false, null, true);
        recomputeCachedMedians(30);
        const after = memoryCache.get(statsKey('xmode', true));
        assert.equal(after.horizonDays, 30);
      });
      memoryCache.delete(statsKey('xmode', true));
    });
    it('heals stale-sig memory hits on read without recomputeCachedMedians', () => {
      const now = Date.now();
      const series = [
        [now - 500 * DAY, 2000],
        [now - 400 * DAY, 1900],
        [now - 60 * DAY, 800],
        [now - 30 * DAY, 780],
        [now, 750]
      ];
      withConfig('OUTLIER_REJECTION_ENABLED', false, () => {
        const seed = analyzePriceTimeSeries(series, null, 0);
        assert.equal(seed.medianPrice, 800);
        withConfig('BESTPREISE_MEDIAN_HORIZON_DAYS', 0, () => setCachedPriceStats('heal1', seed, false, null));
        const healed = withConfig('BESTPREISE_MEDIAN_HORIZON_DAYS', 90, () => getCachedPriceStats('heal1', false, null));
        assert.equal(healed.medianPrice, 780);
        assert.equal(healed.horizonDays, 90);
      });
      memoryCache.delete(statsKey('heal1'));
    });
  });

  describe('dealer persistence', () => {
    it('round-trips dealer + url + offers per price basis', () => {
      const s = memStorage();
      setCachedDealer('p1', false, 'Galaxus', 'https://www.toppreise.ch/ext_de?oid=1', s);
      setCachedDealer('p1', true, 'Brack', '', s, 7);
      assert.deepEqual(getCachedDealer('p1', false, s), { dealer: 'Galaxus', url: 'https://www.toppreise.ch/ext_de?oid=1', offers: 0, totalOffers: 0 });
      assert.deepEqual(getCachedDealer('p1', true, s), { dealer: 'Brack', url: '', offers: 7, totalOffers: 0 });
      assert.equal(getCachedDealer('p2', false, s), null);
    });

    it('keeps loaded rows and aggregate total apart (legacy: total 0)', () => {
      const s = memStorage();
      setCachedDealer('p9', false, 'Digitec', '', s, 10, 43);
      assert.deepEqual(getCachedDealer('p9', false, s), { dealer: 'Digitec', url: '', offers: 10, totalOffers: 43 });
      s.setItem(DEALER_CACHE_PREFIX + 'legacy', JSON.stringify({ time: Date.now(), p: { dealer: 'Galaxus', url: '', offers: 5 } }));
      assert.deepEqual(getCachedDealer('legacy', false, s), { dealer: 'Galaxus', url: '', offers: 5, totalOffers: 0 });
    });

    it('expires with the price-history TTL', () => {
      const s = memStorage();
      withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        s.setItem(DEALER_CACHE_PREFIX + 'old', JSON.stringify({ time: Date.now() - 50 * HOUR, p: { dealer: 'Galaxus', url: '' } }));
        assert.equal(getCachedDealer('old', false, s), null);
        setCachedDealer('fresh', false, 'Galaxus', '', s);
        assert.equal(getCachedDealer('fresh', false, s).dealer, 'Galaxus');
      });
    });

    it('expires per slot: a stale sibling never kills the fresh slot', () => {
      const s = memStorage();
      withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        setCachedDealer('p1', false, 'Galaxus', '', s);
        setCachedDealer('p1', true, 'Brack', '', s);
        const raw = JSON.parse(s.getItem(DEALER_CACHE_PREFIX + 'p1'));
        raw.p.time = Date.now() - 50 * HOUR;
        s.setItem(DEALER_CACHE_PREFIX + 'p1', JSON.stringify(raw));
        assert.equal(getCachedDealer('p1', false, s), null);
        assert.equal(getCachedDealer('p1', true, s).dealer, 'Brack');
      });
    });

    it('reads legacy top-level-time entries through either slot', () => {
      const s = memStorage();
      withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        s.setItem(DEALER_CACHE_PREFIX + 'legacy', JSON.stringify({ time: Date.now(), p: { dealer: 'Galaxus', url: '' } }));
        assert.equal(getCachedDealer('legacy', false, s).dealer, 'Galaxus');
      });
    });

    it('prune retains fresh dealer entries', () => {
      const s = memStorage();
      setCachedDealer('p1', false, 'Galaxus', '', s);
      prunePriceStatsCache(s);
      assert.equal(getCachedDealer('p1', false, s).dealer, 'Galaxus');
    });


    it('tolerates corrupt entries and needs no storage', () => {
      const s = memStorage();
      s.setItem(DEALER_CACHE_PREFIX + 'broken', 'kein json{{');
      assert.equal(getCachedDealer('broken', false, s), null);
      assert.equal(getCachedDealer('p1', false, null), null);
      setCachedDealer('', false, 'Galaxus', '', s);
      setCachedDealer('p1', false, '', '', s);
      assert.equal(getCachedDealer('p1', false, s), null);
    });

    it('clearPriceStatsCache wipes dealer keys too', () => {
      const s = memStorage();
      setCachedDealer('p1', false, 'Galaxus', '', s);
      s.setItem('tp_hist_v1_p1', JSON.stringify({ time: Date.now() }));
      assert.equal(clearPriceStatsCache(s), 2);
      assert.equal(getCachedDealer('p1', false, s), null);
    });
  });
  describe('hasUsablePriceStats', () => {
    it('rejects negative markers, zero/partial stats and nulls', () => {
      assert.equal(hasUsablePriceStats(null), false);
      assert.equal(hasUsablePriceStats(undefined), false);
      assert.equal(hasUsablePriceStats({ unavailable: true, time: Date.now() }), false);
      assert.equal(hasUsablePriceStats({ tiefstpreis: 0, time: Date.now() }), false);
      assert.equal(hasUsablePriceStats({ medianPrice: 0 }), false);
      assert.equal(hasUsablePriceStats({}), false);
    });
    it('accepts tiefstpreis hits and median-only fallback stats', () => {
      assert.equal(hasUsablePriceStats({ tiefstpreis: 50 }), true);
      assert.equal(hasUsablePriceStats({ medianPrice: 100 }), true);
      assert.equal(hasUsablePriceStats({ tiefstpreis: 50, unavailable: false }), true);
    });
  });
  describe('shared-deal memory', () => {
    it('round-trips same price, re-arms on price change', () => {
      const s = memStorage();
      setSharedDeal('p1', 9999, s);
      assert.equal(getSharedDeal('p1', 9999, s), true);
      assert.equal(getSharedDeal('p1', 8999, s), false);
    });

    it('forgets with pricing data (48h TTL)', () => {
      const s = memStorage();
      withConfig('REAL_DEAL_CACHE_HOURS', 48, () => {
        s.setItem(SHARED_CACHE_PREFIX + 'old', JSON.stringify({ priceCents: 1000, time: Date.now() - 49 * HOUR }));
        assert.equal(getSharedDeal('old', 1000, s), false);
        setSharedDeal('fresh', 1000, s);
        assert.equal(getSharedDeal('fresh', 1000, s), true);
      });
    });

    it('tolerates missing/corrupt/falsy keys, set never throws', () => {
      const s = memStorage();
      assert.equal(getSharedDeal('missing', 1000, s), false);
      s.setItem(SHARED_CACHE_PREFIX + 'broken', 'kein json{{');
      assert.equal(getSharedDeal('broken', 1000, s), false);
      assert.equal(getSharedDeal('', 1000, s), false);
      assert.equal(getSharedDeal(null, 1000, s), false);
      setSharedDeal(null, 1000, s);
      setSharedDeal('', 1000, s);
      setSharedDeal('p1', null, s);
      assert.equal(s.length, 1); // only 'broken' written above
    });

    it('clearPriceStatsCache forgets shared marks', () => {
      const s = memStorage();
      setSharedDeal('p1', 1000, s);
      assert.equal(clearPriceStatsCache(s), 1);
      assert.equal(getSharedDeal('p1', 1000, s), false);
    });

    it('countCachedPriceStats ignores shared marks', () => {
      const s = memStorage();
      setSharedDeal('p1', 1000, s);
      s.setItem('tp_hist_v1_p1', JSON.stringify({ time: Date.now() }));
      assert.equal(countCachedPriceStats(s), 1);
    });

    it('prunePriceStatsCache removes shared entries older than 14 days', () => {
      const s = memStorage();
      s.setItem(SHARED_CACHE_PREFIX + 'old', JSON.stringify({ priceCents: 1000, time: Date.now() - 15 * DAY }));
      setSharedDeal('fresh', 1000, s);
      prunePriceStatsCache(s);
      assert.equal(getSharedDeal('old', 1000, s), false);
      assert.equal(getSharedDeal('fresh', 1000, s), true);
    });

    it('forceEvict drops the oldest quarter even under the size threshold', () => {
      const s = memStorage();
      for (let i = 0; i < 100; i++) {
        s.setItem('tp_hist_v1_e' + i, JSON.stringify({ time: Date.now() - (100 - i) * 1000, tiefstpreis: i }));
      }
      prunePriceStatsCache(s, true);
      assert.equal(s.getItem('tp_hist_v1_e0'), null);
      assert.equal(s.getItem('tp_hist_v1_e24'), null);
      assert.notEqual(s.getItem('tp_hist_v1_e25'), null);
      assert.notEqual(s.getItem('tp_hist_v1_e99'), null);
    });

    it('prunes entries using fast regex and falls back to JSON.parse for legacy keys', () => {
      const s = memStorage();
      const now = Date.now();
      // Fast format (time first)
      s.setItem('tp_hist_v1_fast_old', `{"time":${now - 15 * DAY},"tiefstpreis":50}`);
      s.setItem('tp_hist_v1_fast_new', `{"time":${now - 1 * DAY},"tiefstpreis":60}`);
      // Legacy format (time not first)
      s.setItem('tp_hist_v1_leg_old', JSON.stringify({ tiefstpreis: 70, time: now - 15 * DAY }));
      s.setItem('tp_hist_v1_leg_new', JSON.stringify({ tiefstpreis: 80, time: now - 1 * DAY }));

      prunePriceStatsCache(s);
      assert.equal(s.getItem('tp_hist_v1_fast_old'), null);
      assert.notEqual(s.getItem('tp_hist_v1_fast_new'), null);
      assert.equal(s.getItem('tp_hist_v1_leg_old'), null);
      assert.notEqual(s.getItem('tp_hist_v1_leg_new'), null);
    });

    it('eagerly purges unavailable (404) entries older than NEGATIVE_CACHE_HOURS', () => {
      const s = memStorage();
      const now = Date.now();
      const HOUR = 3600 * 1000;
      // Stored unavailable 3 hours ago (> 2h default TTL)
      s.setItem('tp_hist_v1_unavail_old', `{"time":${now - 3 * HOUR},"unavailable":true,"isShippingPrice":false}`);
      // Stored unavailable 1 hour ago (< 2h default TTL)
      s.setItem('tp_hist_v1_unavail_fresh', `{"time":${now - 1 * HOUR},"unavailable":true,"isShippingPrice":false}`);
      // Stored regular price stats 5 days ago (< 14d maxAge)
      s.setItem('tp_hist_v1_valid_stat', `{"time":${now - 5 * 24 * HOUR},"tiefstpreis":199}`);

      prunePriceStatsCache(s);
      assert.equal(s.getItem('tp_hist_v1_unavail_old'), null);
      assert.notEqual(s.getItem('tp_hist_v1_unavail_fresh'), null);
      assert.notEqual(s.getItem('tp_hist_v1_valid_stat'), null);
    });

    it('respects configurable CACHE_DISK_LIMIT and prunes to 80% low-water mark', () => {
      const s = memStorage();
      const now = Date.now();
      withConfig('CACHE_DISK_LIMIT', 200, () => {
        for (let i = 0; i < 220; i++) {
          s.setItem(`tp_hist_v1_d${i}`, `{"time":${now - (220 - i) * 1000},"tiefstpreis":${i}}`);
        }
        assert.equal(s.length, 220);
        prunePriceStatsCache(s);
        // Target: Math.round(200 * 0.8) = 160
        assert.equal(s.length, 160);
        assert.equal(s.getItem('tp_hist_v1_d0'), null);
        assert.equal(s.getItem('tp_hist_v1_d59'), null);
        assert.notEqual(s.getItem('tp_hist_v1_d60'), null);
        assert.notEqual(s.getItem('tp_hist_v1_d219'), null);
      });
    });
  });

  describe('recomputeCachedMedians', () => {
    it('recomputes medians locally, preserves TTL, skips series-less entries', () => {
      const now = Date.now();
      const series = [
        [now - 500 * DAY, 2000],
        [now - 400 * DAY, 1900],
        [now - 60 * DAY, 800],
        [now - 30 * DAY, 780],
        [now, 750]
      ];
      withConfig('OUTLIER_REJECTION_ENABLED', false, () => {
        const seedStats = analyzePriceTimeSeries(series, null, 0);
        assert.equal(seedStats.medianPrice, 800);
        const fixedTime = now - HOUR;
        setCachedPriceStats('p1', seedStats, false, null);
        memoryCache.get(statsKey('p1')).time = fixedTime;
        setCachedPriceStats('p2', { tiefstpreis: 100 }, false, null);
        const s = memStorage();
        s.setItem(statsKey('p3'), JSON.stringify({ ...seedStats, time: fixedTime }));
        // Memory-only: cold storage entries recompute lazily on read.
        const rewritten = recomputeCachedMedians(90, s);
        assert.equal(rewritten, 1);
        const e1 = memoryCache.get(statsKey('p1'));
        assert.equal(e1.medianPrice, 780);
        assert.equal(e1.horizonDays, 90);
        assert.equal(e1.medianFallback, false);
        assert.equal(e1.time, fixedTime); // TTL untouched: no refetch
        assert.equal(memoryCache.get(statsKey('p2')).tiefstpreis, 100);
        assert.equal(memoryCache.get(statsKey('p2')).medianPrice, undefined);
        assert.equal(memoryCache.has(statsKey('p3')), false);
        const e3 = withConfig('BESTPREISE_MEDIAN_HORIZON_DAYS', 90, () => getCachedPriceStats('p3', false, s));
        assert.equal(e3.horizonDays, 90);
        assert.equal(e3.medianPrice, 780);
        assert.equal(e3.time, fixedTime);
      });
    });

    it('falls back to timeSeries for entries without rawTimeSeries', () => {
      const now = Date.now();
      const series = [
        [now - 500 * DAY, 2000],
        [now - 400 * DAY, 1900],
        [now - 60 * DAY, 800],
        [now - 30 * DAY, 780],
        [now, 750]
      ];
      const seed = analyzePriceTimeSeries(series, null, 0);
      assert.equal(seed.rawTimeSeries, undefined);
      setCachedPriceStats('legacy', seed, false, null);
      assert.equal(recomputeCachedMedians(90, null), 1);
      assert.equal(memoryCache.get(statsKey('legacy')).medianPrice, 780);
    });

    it('recomputes both _s and _p cache entries regardless of active basis (F-07)', () => {
      const now = Date.now();
      const series = [
        [now - 500 * DAY, 2000],
        [now - 400 * DAY, 1900],
        [now - 60 * DAY, 800],
        [now - 30 * DAY, 780],
        [now, 750]
      ];
      withConfig('USE_SHIPPING_PRICE', false, () => {
        const seedProduct = analyzePriceTimeSeries(series, null, 0);
        const seedShipping = analyzePriceTimeSeries(series, null, 0);
        setCachedPriceStats('both1', seedProduct, false, null, false);
        setCachedPriceStats('both1', seedShipping, false, null, true);
        assert.equal(recomputeCachedMedians(90, null), 2);
        assert.equal(memoryCache.get(statsKey('both1', false)).medianPrice, 780);
        assert.equal(memoryCache.get(statsKey('both1', true)).medianPrice, 780);
      });
      memoryCache.delete(statsKey('both1', false));
      memoryCache.delete(statsKey('both1', true));
    });

    it('writes every entry while prune is throttled', () => {
      const s = memStorage();
      let setCalls = 0;
      const counting = {
        ...s,
        setItem: (k, v) => { setCalls++; s.setItem(k, v); },
      };
      for (let i = 0; i < 50; i++) {
        setCachedPriceStats('w' + i, { tiefstpreis: 100 + i, timeSeries: [[Date.now(), 100 + i]] }, false, counting);
      }
      assert.equal(setCalls, 50);
      assert.equal(counting.getItem(statsKey('w0')) !== null, true);
      assert.equal(counting.getItem(statsKey('w49')) !== null, true);
    });

    it('prunes once and retries on quota error', () => {
      const s = memStorage();
      let attempts = 0;
      const flaky = {
        ...s,
        setItem: (k, v) => {
          attempts++;
          if (attempts === 1) {
            const e = new Error('quota');
            e.name = 'QuotaExceededError';
            throw e;
          }
          s.setItem(k, v);
        },
      };
      setCachedPriceStats('q1', { tiefstpreis: 100, timeSeries: [[Date.now(), 100]] }, false, flaky);
      assert.equal(flaky.getItem(statsKey('q1')) !== null, true);
    });

    it('survives a throwing storage getter: memory LRU keeps working', () => {
      const prev = Object.getOwnPropertyDescriptor(globalThis, 'window');
      Object.defineProperty(globalThis, 'window', { configurable: true, get() { throw new Error('denied'); } });
      try {
        setCachedPriceStats('throw-pid', { tiefstpreis: 50 });
        assert.equal(getCachedPriceStats('throw-pid')?.tiefstpreis, 50);
        assert.equal(countCachedPriceStats(), 0);
      } finally {
        if (prev) Object.defineProperty(globalThis, 'window', prev);
        else delete globalThis.window;
      }
    });

    it('lruSet and trimMemoryCache handle negative cap without infinite loop', async () => {
      const { lruSet, trimMemoryCache } = await import('../../src/scanner/cache.js');
      const m = new Map();
      lruSet(m, 'a', 1, -5);
      assert.equal(m.size, 0);
      trimMemoryCache(-1);
    });

    it('setCachedPriceStats does not overwrite fresh time/medianSig with stale stats fields', () => {
      const s = memStorage();
      const staleTime = Date.now() - 100000;
      setCachedPriceStats('fresh-ts', { tiefstpreis: 100, medianPrice: 120, time: staleTime, medianSig: 'stale' }, false, s);
      const got = getCachedPriceStats('fresh-ts', false, s);
      assert.ok(got.time > staleTime);
      assert.notEqual(got.medianSig, 'stale');
    });

    it('setCachedPriceStats does not overwrite a richer disk entry when memory cache is cold', () => {
      const s = memStorage();
      setCachedPriceStats('disk-rich', { tiefstpreis: 100, medianPrice: 150, timeSeries: [[Date.now(), 100]] }, false, s);
      memoryCache.clear();
      setCachedPriceStats('disk-rich', { tiefstpreis: 95 }, false, s);
      const got = getCachedPriceStats('disk-rich', false, s);
      assert.equal(got.medianPrice, 150);
    });

    it('clearCollapsedState deletes current and legacy collapse keys', async () => {
      const { clearCollapsedState, COLLAPSE_KEY } = await import('../../src/ui/modal-template.js');
      const prevLS = globalThis.localStorage;
      const prevDel = globalThis.GM_deleteValue;
      const ls = memStorage();
      ls.setItem('tp_suite_v2_' + COLLAPSE_KEY, '["tp-section-display"]');
      ls.setItem(COLLAPSE_KEY, '["tp-section-filter"]');
      const deletedGm = [];
      globalThis.localStorage = ls;
      globalThis.GM_deleteValue = (k) => { deletedGm.push(k); };
      try {
        clearCollapsedState();
        assert.equal(ls.getItem('tp_suite_v2_' + COLLAPSE_KEY), null);
        assert.equal(ls.getItem(COLLAPSE_KEY), null);
        assert.ok(deletedGm.includes('tp_suite_v2_' + COLLAPSE_KEY));
      } finally {
        if (prevLS === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLS;
        if (prevDel === undefined) delete globalThis.GM_deleteValue; else globalThis.GM_deleteValue = prevDel;
      }
    });

    it('encodeTimeSeries / decodeTimeSeries round-trips uniformly spaced and gapped series losslessly and shrinks disk payload', () => {
      const base = Date.UTC(2025, 0, 1);
      const pts = [];
      for (let d = 0; d < 365; d++) {
        pts.push([base + d * DAY, d < 200 ? 199.9 : (d < 300 ? 179.9 : 149.9)]);
      }
      // Inject an irregular sub-day point at the end
      pts.push([pts[pts.length - 1][0] + 3600000, 145.5]);
      const encoded = encodeTimeSeries(pts);
      assert.equal(encoded.rle, 1);
      assert.ok(JSON.stringify(encoded).length < JSON.stringify(pts).length * 0.15);
      assert.deepEqual(decodeTimeSeries(encoded), pts);

      const s = memStorage();
      setCachedPriceStats('rle1', { tiefstpreis: 145.5, medianPrice: 199.9, timeSeries: pts }, false, s);
      const diskObj = JSON.parse(s.getItem(statsKey('rle1')));
      assert.equal(diskObj.timeSeries.rle, 1);
      memoryCache.clear();
      const got = getCachedPriceStats('rle1', false, s);
      assert.deepEqual(got.timeSeries, pts);
    });

    it('prunePriceStatsCache enforces MAX_CACHE_BYTES by evicting >48h stats before tp_shared_v1_', () => {
      const s = memStorage();
      const now = Date.now();
      const big = 'x'.repeat(300000); // ~600 KB UTF-16 per entry -> 5 entries = ~3 MB > 2.5 MB
      s.setItem('tp_shared_v1_keep', JSON.stringify({ time: now - 5 * DAY, priceCents: 1000, pad: big.slice(0, 1000) }));
      for (let i = 0; i < 4; i++) {
        s.setItem(`tp_hist_v1_old_${i}`, JSON.stringify({ time: now - (3 + i) * DAY, tiefstpreis: 10 + i, pad: big }));
      }
      s.setItem('tp_hist_v1_new_0', JSON.stringify({ time: now - HOUR, tiefstpreis: 99, pad: big }));
      prunePriceStatsCache(s);
      assert.notEqual(s.getItem('tp_shared_v1_keep'), null);
      assert.notEqual(s.getItem('tp_hist_v1_new_0'), null);
      // Oldest >48h stats entry was evicted to bring cache under byte ceiling
      assert.equal(s.getItem('tp_hist_v1_old_3'), null);
      assert.ok(MAX_CACHE_BYTES > 2 * 1024 * 1024);
    });

    it('recomputeCachedMedians horizonOnly updates window median without clearing entry fields', () => {
      const now = Date.now();
      const series = [
        [now - 400 * DAY, 2000],
        [now - 300 * DAY, 1900],
        [now - 60 * DAY, 800],
        [now - 30 * DAY, 780],
        [now, 750]
      ];
      const seed = analyzePriceTimeSeries(series, 750, 0);
      setCachedPriceStats('ho1', seed, false, null);
      const count = recomputeCachedMedians(90, null, { horizonOnly: true });
      assert.equal(count, 1);
      const updated = memoryCache.get(statsKey('ho1'));
      assert.equal(updated.horizonDays, 90);
      assert.equal(updated.medianPrice, 780);
      assert.equal(updated.medianFallback, false);
    });
  });
});

describe('getSharedDeal RAM memo', () => {
  it('reads localStorage once, follows setSharedDeal, and rescans when storage length changes', () => {
    const real = globalThis.window;
    const prevBC = globalThis.BroadcastChannel;
    globalThis.BroadcastChannel = class { postMessage() {} close() {} };
    const m = new Map();
    let gets = 0;
    const ls = {
      getItem: k => { gets++; return m.has(k) ? m.get(k) : null; },
      setItem: (k, v) => { m.set(k, String(v)); },
      removeItem: k => { m.delete(k); },
      key: i => [...m.keys()][i] ?? null,
      get length() { return m.size; },
    };
    globalThis.window = { localStorage: ls };
    try {
      clearPriceStatsCache();
      m.set(SHARED_CACHE_PREFIX + 'a1', JSON.stringify({ time: Date.now(), priceCents: 1000 }));
      assert.equal(getSharedDeal('a1', 1000), true);
      const after = gets;
      for (let i = 0; i < 20; i++) getSharedDeal('a1', 1000);
      assert.equal(gets, after, 'no further storage reads');
      assert.equal(getSharedDeal('a1', 999), false);
      setSharedDeal('b2', 500);
      assert.equal(getSharedDeal('b2', 500), true);
      assert.equal(getSharedDeal('a1', 1000), true, 'earlier entries survive the first write');
      m.set(SHARED_CACHE_PREFIX + 'c3', JSON.stringify({ time: Date.now(), priceCents: 7 }));
      assert.equal(getSharedDeal('c3', 7), true, 'external write is picked up via length change');
      clearPriceStatsCache();
      assert.equal(getSharedDeal('a1', 1000), false);
    } finally {
      if (real === undefined) delete globalThis.window; else globalThis.window = real;
      globalThis.BroadcastChannel = prevBC;
      clearPriceStatsCache();
    }
  });
});

describe('prunePriceStatsCache noShippingSeries & cross-tab dealer/shared/ASIN sync', () => {
  it('keeps noShippingSeries unavailable markers past negTtlMs in localStorage prune', () => {
    const s = memStorage();
    const t = Date.now() - 5 * HOUR;
    s.setItem('tp_hist_v1_noship_s', JSON.stringify({ time: t, unavailable: true, noShippingSeries: true }));
    s.setItem('tp_hist_v1_plainneg_s', JSON.stringify({ time: t, unavailable: true }));
    prunePriceStatsCache(s);
    assert.ok(s.getItem('tp_hist_v1_noship_s'), 'noShippingSeries survives past 2h neg TTL');
    assert.equal(s.getItem('tp_hist_v1_plainneg_s'), null, 'plain negative pruned past 2h');
  });

  it('applyCacheBroadcast syncs shared, dealer, dealer-del, and asin listeners', async () => {
    const { applyCacheBroadcast, setDealerCacheSyncListener, setAsinCacheSyncListener } = await import('../../src/scanner/cache.js');
    const seenDealer = [];
    const seenAsin = [];
    setDealerCacheSyncListener(m => seenDealer.push(m));
    setAsinCacheSyncListener(m => seenAsin.push(m));
    try {
      applyCacheBroadcast({ type: 'dealer', pid: '42', useShipping: false, entry: { dealer: 'Digitec', url: '' } });
      applyCacheBroadcast({ type: 'dealer-del', pid: '42' });
      applyCacheBroadcast({ type: 'asin', pid: '42', asin: 'B012345678', unavailable: false, time: Date.now() });
      assert.equal(seenDealer.length, 2);
      assert.equal(seenDealer[0].entry.dealer, 'Digitec');
      assert.equal(seenDealer[1].type, 'dealer-del');
      assert.equal(seenAsin.length, 1);
      assert.equal(seenAsin[0].asin, 'B012345678');
    } finally {
      setDealerCacheSyncListener(null);
      setAsinCacheSyncListener(null);
    }
  });
});

describe('alarm record tracking (tp_alarm_v1_)', () => {
  it('persists per-pid alarm records with duration expiry and survives clearPriceStatsCache()', async () => {
    const {
      ALARM_CACHE_PREFIX,
      getAlarmRecord,
      setAlarmRecord,
      clearAlarmRecords,
      prunePriceStatsCache,
      clearPriceStatsCache,
      applyCacheBroadcast,
      setAlarmCacheSyncListener
    } = await import('../../src/scanner/cache.js');
    const s = memStorage();
    const rec = setAlarmRecord('12345', { targetPriceCents: 6000, targetPct: 60, durationDays: 90 }, s);
    assert.ok(rec);
    assert.equal(getAlarmRecord('12345', s)?.targetPriceCents, 6000);
    assert.equal(getAlarmRecord('12345', s)?.targetPct, 60);

    // Survives 30 days (unlike 48h/14d price stats TTL) and regular clearPriceStatsCache()
    const expired = { time: Date.now() - 95 * DAY, targetPriceCents: 5000, targetPct: 50, durationDays: 90 };
    const activeOld = { time: Date.now() - 30 * DAY, targetPriceCents: 7000, targetPct: 70, durationDays: 730 };
    s.setItem(ALARM_CACHE_PREFIX + 'expired1', JSON.stringify(expired));
    s.setItem(ALARM_CACHE_PREFIX + 'oldactive1', JSON.stringify(activeOld));
    prunePriceStatsCache(s);
    assert.equal(getAlarmRecord('expired1', s), null);
    assert.equal(s.getItem(ALARM_CACHE_PREFIX + 'expired1'), null);
    assert.equal(getAlarmRecord('oldactive1', s)?.targetPct, 70);
    assert.equal(getAlarmRecord('12345', s)?.targetPct, 60);

    clearPriceStatsCache(s);
    assert.equal(getAlarmRecord('12345', s)?.targetPct, 60, 'regular cache clear keeps alarms');

    assert.equal(clearAlarmRecords(s), 2);
    assert.equal(getAlarmRecord('12345', s), null);

    // Cross-tab broadcast updates RAM listener
    const seen = [];
    setAlarmCacheSyncListener(m => seen.push(m));
    try {
      applyCacheBroadcast({ type: 'alarm', pid: '999', entry: { time: Date.now(), targetPriceCents: 4500, targetPct: 50, durationDays: 365 } });
      applyCacheBroadcast({ type: 'alarm-clear' });
      assert.equal(seen.length, 2);
      assert.equal(seen[0].pid, '999');
      assert.equal(seen[1].type, 'alarm-clear');
    } finally {
      setAlarmCacheSyncListener(null);
    }
  });
});

