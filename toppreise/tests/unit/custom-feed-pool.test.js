import test from 'node:test';
import assert from 'node:assert/strict';

import { CUSTOM_FEED_RENDER_WINDOW, evaluateFeedPool } from '../../src/features/custom-feed-pool.js';
import { setCachedPriceStats, memoryCache, statsKey } from '../../src/scanner/cache.js';
import { parseNegativeTerms } from '../../src/page/card-filters.js';
import { withConfigs } from './helpers.js';

const makeItem = (idx, overrides = {}) => ({
  pid: String(10000 + idx),
  price: 200,
  priceShipping: 200,
  priceProduct: 195,
  priceBasis: 'shipping',
  offerCount: 5,
  siteDiff: -10,
  titleLower: `product ${idx} brand`,
  dataLink: `/preisvergleich/Smartphones/Product-${idx}-p${10000 + idx}`,
  html: `<div class="Plugin_Product" data-entity-id="${10000 + idx}"></div>`,
  ...overrides
});

test('evaluateFeedPool: filters, ranks 924 items in pure JS, and builds full-pool scanTargets', () => {
  memoryCache.clear();
  const items = Array.from({ length: 924 }, (_, i) =>
    makeItem(i, { titleLower: i < 100 ? `refurbished phone ${i}` : `new phone ${i}` })
  );
  // Seed one deep item (#800) with a verified -50% deal
  const hotPid = items[800].pid;
  setCachedPriceStats(hotPid, {
    tiefstpreis: 200,
    hoechstpreis: 450,
    medianPrice: 400,
    pointsCount: 10,
    isShippingPrice: true,
    time: Date.now(),
    timeSeries: [[Date.now() - 86400000 * 10, 400], [Date.now(), 200]]
  }, false, null, true);

  withConfigs({
    BESTPREISE_MODE_ACTIVE: true,
    SORT_BY_OFFERS: 'none',
    FILTER_NEG_ENABLED: true,
    FILTER_NEG_MODE: 'hide',
    CATEGORY_GROUP_ACTIVE: false
  }, () => {
    const t0 = performance.now();
    const res = evaluateFeedPool(items, {
      useShipping: true,
      termsList: parseNegativeTerms('refurbished'),
      minOffers: 0
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(CUSTOM_FEED_RENDER_WINDOW, 60);
    assert.equal(res.totalItems, 924);
    assert.equal(res.counts.filteredCount, 100);
    assert.equal(res.headerCounts.filtered, 100);
    assert.equal(res.headerCounts.visible, 824);
    assert.equal(res.visibleEntries.length, 824);
    // Hot verified deal from index #800 must rank #1
    assert.equal(res.visibleEntries[0].pid, hotPid);
    // 824 non-filtered items minus 1 already-verified = 823 unchecked scan targets
    assert.equal(res.counts.uncheckedDeals, 823);
    assert.equal(res.scanTargets.length, 823);
    assert.ok(elapsedMs < 200, `expected fast pure-JS pool eval, got ${elapsedMs.toFixed(1)}ms`);
  });
  memoryCache.delete(statsKey(hotPid, true));
});

test('custom-feed-pool: deduplicates uncheckedDeals and unavailableDeals counts by pid:basis', () => {
  const dupItems = [
    { pid: 'dup-1', priceShipping: 100, priceProduct: 95, siteDiff: -20, offerCount: 2, titleLower: 'dup one' },
    { pid: 'dup-1', priceShipping: 100, priceProduct: 95, siteDiff: -20, offerCount: 2, titleLower: 'dup one' }
  ];
  withConfigs({ BESTPREISE_MODE_ACTIVE: false, FILTERS_ENABLED: false }, () => {
    const res = evaluateFeedPool(dupItems, { useShipping: true, termsList: [], minOffers: 0 });
    assert.equal(res.counts.uncheckedDeals, 1);
    assert.equal(res.scanTargets.length, 1);
  });
});
