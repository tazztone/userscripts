import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { getDistinctProductIds, extractCardDiff, extractCardDiscount, getInsetHeatStyle, getBadgeHeatStyle, extractOfferCount, extractCardData, scanEligibility, getCardEffectiveDiscount } from '../../src/page/cards.js';
import { applyCardFilters, isCardFilteredOut, parseNegativeTerms, matchesNegativeTerms, findMatchedNegativeTerm, formatDimReasons, dealerLoserFor, isDealerOfferLoser, FILTER_CAUSE_DEFS } from '../../src/page/card-filters.js';
import { STYLES_CARDS } from '../../src/ui/styles/cards.js';
import { STYLES_BADGES } from '../../src/ui/styles/badges.js';
import { setCachedPriceStats, memoryCache, statsKey } from '../../src/scanner/cache.js';
import { withConfig, withConfigs } from './helpers.js';

describe('Page & Card Layer - Container Defense & Heatmap', () => {
  describe('getDistinctProductIds', () => {
    it('returns empty array for invalid inputs', () => {
      assert.deepStrictEqual(getDistinctProductIds(null), []);
      assert.deepStrictEqual(getDistinctProductIds({}), []);
    });

    it('extracts single product ID across duplicate links on the same card', () => {
      const card = {
        tagName: 'DIV',
        querySelectorAll: () => [
          { getAttribute: () => '/preisvergleich/Test-Product-p12345', href: '/preisvergleich/Test-Product-p12345', closest: () => null },
          { getAttribute: () => '/preisvergleich/Test-Product-p12345', href: '/preisvergleich/Test-Product-p12345', closest: () => null }
        ]
      };
      const ids = getDistinctProductIds(card);
      assert.deepStrictEqual(ids, ['12345']);
    });

    it('detects multiple distinct product IDs in container element', () => {
      const container = {
        tagName: 'DIV',
        querySelectorAll: () => [
          { getAttribute: () => '/preisvergleich/Prod-A-p100', href: '/preisvergleich/Prod-A-p100', closest: () => null },
          { getAttribute: () => '/preisvergleich/Prod-B-p200', href: '/preisvergleich/Prod-B-p200', closest: () => null }
        ]
      };
      const ids = getDistinctProductIds(container);
      assert.strictEqual(ids.length, 2);
      assert.ok(ids.includes('100'));
      assert.ok(ids.includes('200'));
    });
  });

  describe('extractCardDiff & extractCardDiscount', () => {
    it('parses negative percentage as discount', () => {
      const card = {
        dataset: {},
        querySelector: () => ({ textContent: '-42%' }),
        textContent: '-42%'
      };
      assert.strictEqual(extractCardDiff(card), -42);
      assert.strictEqual(extractCardDiscount(card), 42);
    });

    it('parses positive percentage as markup and normalizes zero', () => {
      const card1 = {
        dataset: {},
        querySelector: () => ({ textContent: '+15%' }),
        textContent: '+15%'
      };
      assert.strictEqual(extractCardDiff(card1), 15);
      assert.strictEqual(extractCardDiscount(card1), -15);

      const card2 = {
        dataset: {},
        querySelector: () => ({ textContent: '0%' }),
        textContent: '0%'
      };
      assert.strictEqual(extractCardDiff(card2), 0);
      assert.strictEqual(extractCardDiscount(card2), 0);
      assert.strictEqual(Object.is(extractCardDiff(card2), -0), false);
    });

    it('reads the pid-keyed snapshot on script-painted badges, ignores foreign pids', () => {
      const painted = (pid, snapPid, snap) => ({
        dataset: { entityId: pid },
        querySelector: () => ({ textContent: '⏳ Prüfe…', dataset: { tpPainted: 'true', tpOriginalPid: snapPid, tpOriginalDiscount: snap } }),
        textContent: ''
      });
      // Snapshot discount 67 → diff -67, discount 67.
      assert.strictEqual(extractCardDiff(painted('p1', 'p1', '67')), -67);
      assert.strictEqual(extractCardDiscount(painted('p1', 'p1', '67')), 67);
      // Reused node, snapshot from previous product: ignore (null, not wrong).
      assert.strictEqual(extractCardDiff(painted('p2', 'p1', '67')), null);
      assert.strictEqual(extractCardDiscount(painted('p2', 'p1', '67')), null);
    });
    it('voids the snapshot on same-product host badge updates', () => {
      const badge = { textContent: '-50%', dataset: { tpPainted: 'true', tpOriginalPid: 'p1', tpOriginalDiscount: '30', tpPaintedText: '⏳ Prüfe…' } };
      const card = { dataset: { entityId: 'p1' }, querySelector: () => badge, textContent: '' };
      assert.strictEqual(extractCardDiff(card), -50);
    });

    it('returns null when no native badge element exists even if title/specs contain percentages', () => {
      for (const text of ['Single Malt Whisky 40% Vol. 70cl', 'Monitor 27" 99% sRGB IPS', '100% Baumwolle -20% kompakter']) {
        const card = { dataset: {}, querySelector: () => null, textContent: text };
        assert.strictEqual(extractCardDiff(card), null);
        assert.strictEqual(extractCardDiscount(card), null);
      }
    });
  });

  describe('scanEligibility', () => {
    it('buckets no-pid, no-price, unavailable, verified and unchecked cards', () => {
      withConfig('USE_SHIPPING_PRICE', false, () => {
        const noPid = scanEligibility({ dataset: {} });
        assert.equal(noPid.canScan, false);
        assert.equal(noPid.state, 'verified');
        assert.equal(noPid.reason, 'no-pid');

        const noPrice = scanEligibility({
          dataset: { entityId: 'noprice1' },
          _tpPriceInfo: { mainPriceInfo: null, mainShipping: null, mainProduct: null, fallbackShipping: null, fallbackProduct: { textContent: 'CHF 0.00' } }
        });
        assert.equal(noPrice.canScan, false);
        assert.equal(noPrice.state, 'verified');
        assert.equal(noPrice.reason, 'no-price');

        const noBasis = scanEligibility({
          dataset: { entityId: 'nobasis1' }
        });
        assert.equal(noBasis.canScan, false);
        assert.equal(noBasis.state, 'verified');
        assert.equal(noBasis.reason, 'no-price');

        const stubPrice = { mainPriceInfo: null, mainShipping: null, mainProduct: null, fallbackShipping: null, fallbackProduct: { textContent: 'CHF 100' } };

        setCachedPriceStats('neg1', {}, true);
        const neg = scanEligibility({ dataset: { entityId: 'neg1' }, _tpPriceInfo: stubPrice });
        assert.equal(neg.canScan, false);
        assert.equal(neg.state, 'unavailable');
        assert.ok(neg.retryAt > Date.now());

        setCachedPriceStats('ok1', { tiefstpreis: 100 });
        const ok = scanEligibility({ dataset: { entityId: 'ok1' }, _tpPriceInfo: stubPrice });
        assert.equal(ok.canScan, false);
        assert.equal(ok.state, 'verified');

        const fresh = scanEligibility({ dataset: { entityId: 'new1' }, _tpPriceInfo: stubPrice });
        assert.equal(fresh.canScan, true);
        assert.equal(fresh.state, 'unchecked');
      });
      withConfig('USE_SHIPPING_PRICE', false, () => {
        for (const pid of ['neg1', 'ok1', 'new1']) memoryCache.delete(statsKey(pid));
      });
    });
    it('marks basis mismatches as scannable', () => {
      withConfig('USE_SHIPPING_PRICE', true, () => {
        setCachedPriceStats('mm1', { tiefstpreis: 100, isShippingPrice: true });
        const card = {
          dataset: { entityId: 'mm1' },
          _tpPriceInfo: { mainPriceInfo: null, mainShipping: null, mainProduct: null, fallbackShipping: null, fallbackProduct: { textContent: 'CHF 100' } }
        };
        const elig = scanEligibility(card);
        assert.equal(elig.canScan, true);
        assert.equal(elig.state, 'basis-mismatch');
        memoryCache.delete(statsKey('mm1'));
      });
    });
  });

  // Blind heatmap: no fallback-specific visual remains — every heatable card
  // gets the inset wash + crisp inner rim (getInsetHeatStyle); kind only labels the badge source.
  describe('getInsetHeatStyle regular-deal signal (linear inset rim + expanding wash, no fill, no CSS border)', () => {
    const parseInset = glow => {
      const m = glow.match(/inset 0 0 0 ([\d.]+)px rgba\(\d+,\d+,\d+,([\d.]+)\), inset 0 0 (\d+)px (\d+)px rgba\(\d+,\d+,\d+,([\d.]+)\)/);
      assert.ok(m, `unexpected inset glow format: ${glow}`);
      return { rimW: +m[1], rimA: +m[2], blur: +m[3], spread: +m[4], washA: +m[5] };
    };

    it('returns a multi-layer inset glow (inner rim + soft wash) for a deep drop', () => {
      const styles = getInsetHeatStyle(50);
      assert.ok(!('border' in styles));
      assert.ok(styles.glow.startsWith('inset 0 0 0 '));
      assert.ok(styles.glow.includes(', inset 0 0 '));
      assert.ok(styles.color.startsWith('rgb('));
    });

    it('returns null for non-discounts (0% and markups stay transparent)', () => {
      assert.equal(getInsetHeatStyle(0), null);
      assert.equal(getInsetHeatStyle(-5), null);
      assert.equal(getInsetHeatStyle(NaN), null);
    });

    it('scales rim width, rim opacity, wash blur, wash spread, and wash opacity linearly across default 0%–50% scale', () => {
      const low = parseInset(getInsetHeatStyle(1).glow);
      const mid = parseInset(getInsetHeatStyle(25).glow);
      const max = parseInset(getInsetHeatStyle(50).glow);
      const over = parseInset(getInsetHeatStyle(80).glow);

      assert.ok(low.rimW < mid.rimW && mid.rimW < max.rimW);
      assert.ok(low.rimA < mid.rimA && mid.rimA < max.rimA);
      assert.ok(low.blur < mid.blur && mid.blur < max.blur);
      assert.ok(low.spread < mid.spread && mid.spread < max.spread);
      assert.ok(low.washA < mid.washA && mid.washA < max.washA);
      // 1% deal looks ordinary; 50% (default max) reaches full pop and >=50% clamps to max
      assert.ok(low.washA <= 0.02 && low.rimA <= 0.03);
      assert.ok(max.washA >= 0.58 && max.rimA >= 0.84);
      assert.deepEqual(over, max);
    });

    it('respects custom Min and Max scaling bounds (e.g. 10%–40% and 0%–100%)', () => {
      const atMin = parseInset(getInsetHeatStyle(10, 1.0, { min: 10, max: 40 }).glow);
      const belowMin = parseInset(getInsetHeatStyle(5, 1.0, { min: 10, max: 40 }).glow);
      const midCustom = parseInset(getInsetHeatStyle(25, 1.0, { min: 10, max: 40 }).glow);
      const atMaxCustom = parseInset(getInsetHeatStyle(40, 1.0, { min: 10, max: 40 }).glow);
      const full100 = parseInset(getInsetHeatStyle(100, 1.0, { min: 0, max: 100 }).glow);

      // Deals <= Min drop to zero glow opacity
      assert.equal(atMin.rimA, 0);
      assert.equal(atMin.washA, 0);
      assert.deepEqual(belowMin, atMin);
      // Midpoint of 10–40 is 25% (t=0.5), Max at 40% equals full pop
      assert.ok(midCustom.rimA > 0.35 && midCustom.rimA < 0.50);
      assert.deepEqual(atMaxCustom, full100);
    });

    it('scales inset opacities proportionally with intensity multiplier', () => {
      const full = getInsetHeatStyle(40, 1.0).glow;
      const half = getInsetHeatStyle(40, 0.5).glow;
      assert.notEqual(full, half);
    });
  });

  describe('getBadgeHeatStyle (linear muted-neutral to vivid ruby fill + glow)', () => {
    it('returns background, border, text color, and shadow matching deal strength', () => {
      const badge = getBadgeHeatStyle(-35);
      assert.ok(badge.background.startsWith('rgba('));
      assert.ok(!badge.background.includes('gradient'));
      assert.ok(badge.border.startsWith('rgba('));
      assert.ok(badge.color.startsWith('rgba(255,255,255,') || badge.color === '#ffffff');
      assert.ok(badge.shadow.includes('rgba(0,0,0,'));
    });

    it('returns null for non-discounts (0% and markups stay colorless)', () => {
      assert.equal(getBadgeHeatStyle(0), null);
      assert.equal(getBadgeHeatStyle(15), null);
      assert.equal(getBadgeHeatStyle(NaN), null);
    });

    it('ramps linearly from muted neutral slate at -1% to blazing ruby with colored glow at default max (-50%)', () => {
      const shallow = getBadgeHeatStyle(-1);
      const mid = getBadgeHeatStyle(-25);
      const deep = getBadgeHeatStyle(-50);

      // -1% starts near muted neutral slate [64, 72, 84] with no colored halo
      assert.ok(shallow.background.startsWith('rgba(73,'));
      assert.ok(!shallow.shadow.includes(', 0 0 '));
      assert.notEqual(shallow.color, '#ffffff');

      // -25% is midpoint (t=0.5) with a moderate colored halo
      assert.ok(mid.shadow.includes(', 0 0 '));

      // -50% (default max) reaches blazing ruby [225, 22, 58], pure white text, and radiant colored halo
      assert.ok(deep.background.startsWith('rgba(225,22,58,'));
      assert.equal(deep.color, '#ffffff');
      assert.ok(deep.shadow.includes(', 0 0 16px rgba(251,113,133,'));
      // Discounts beyond max clamp to the same full-pop style
      assert.deepEqual(getBadgeHeatStyle(-90), deep);
    });

    it('respects custom Min/Max bounds on badges', () => {
      const atMin = getBadgeHeatStyle(-15, false, 1.0, { min: 15, max: 60 });
      const atMax = getBadgeHeatStyle(-60, false, 1.0, { min: 15, max: 60 });
      const custom100Mid = getBadgeHeatStyle(-50, false, 1.0, { min: 0, max: 100 });

      // At Min (t=0): pure muted neutral slate [64, 72, 84] with no colored glow
      assert.ok(atMin.background.startsWith('rgba(64,72,84,'));
      assert.ok(!atMin.shadow.includes(', 0 0 '));
      // At Max (t=1): full blazing ruby
      assert.ok(atMax.background.startsWith('rgba(225,22,58,'));
      assert.equal(atMax.color, '#ffffff');
      // On 0–100 scale, -50% is halfway rather than saturated
      assert.notEqual(custom100Mid.background, atMax.background);
    });

    it('steps visibly with deal size across fill, border, and shadow', () => {
      const a = getBadgeHeatStyle(-8);
      const b = getBadgeHeatStyle(-40);
      assert.notEqual(a.background, b.background);
      assert.notEqual(a.border, b.border);
      assert.notEqual(a.shadow, b.shadow);
    });

    it('returns a paler swatch for provisional input', () => {
      assert.notEqual(getBadgeHeatStyle(-40, true).background, getBadgeHeatStyle(-40, false).background);
    });

    it('scales with intensity exactly like the card (default unchanged)', () => {
      assert.deepEqual(getBadgeHeatStyle(-40), getBadgeHeatStyle(-40, false, 1.0));
      assert.deepEqual(getBadgeHeatStyle(-40, true), getBadgeHeatStyle(-40, true, 1.0));
      const full = getBadgeHeatStyle(-40, false, 1.0);
      const faint = getBadgeHeatStyle(-40, false, 0.5);
      assert.notEqual(full.background, faint.background);
      assert.notEqual(full.shadow, faint.shadow);
      // Provisional ratio survives intensity scaling.
      assert.notEqual(getBadgeHeatStyle(-40, true, 0.5).background, getBadgeHeatStyle(-40, false, 0.5).background);
    });
  });

  describe('matchesNegativeTerms (suite-injected text is never matched)', () => {
    it('ignores .tp-injected-badge text, matches native title text', () => {
      const terms = parseNegativeTerms('refurbished');
      const injectedOnly = {
        querySelector: () => ({ textContent: 'Apple iPhone 15 Pro' }),
        textContent: 'Apple iPhone 15 Pro Allzeit-Tiefstpreis refurbished',
      };
      assert.equal(matchesNegativeTerms(injectedOnly, terms), false);
      const nativeHit = {
        querySelector: () => ({ textContent: 'Apple iPhone refurbished 12' }),
        textContent: 'Apple iPhone refurbished 12',
      };
      assert.equal(matchesNegativeTerms(nativeHit, terms), true);
    });

    it('ignores suite-injected elements inside querySelectorAll matched nodes', () => {
      const terms = parseNegativeTerms('prüfen');
      const detailEl = {
        textContent: 'Apple iPhone 15 Pro 🌐 prüfen',
        querySelector: sel => (sel.includes('[class*="tp-"]') ? { className: 'tp-review-search-btn' } : null),
        cloneNode: () => {
          let cleaned = false;
          return {
            querySelectorAll: sel => (sel === '[class*="tp-"]' ? [{ remove: () => { cleaned = true; } }] : []),
            get textContent() { return cleaned ? 'Apple iPhone 15 Pro' : 'Apple iPhone 15 Pro 🌐 prüfen'; }
          };
        }
      };
      const card = {
        querySelectorAll: sel => (sel.includes('.productDetails') ? [detailEl] : []),
        textContent: 'Apple iPhone 15 Pro 🌐 prüfen'
      };
      assert.equal(matchesNegativeTerms(card, terms), false);
    });
  });
});

describe('applyCardFilters split', () => {
  const base = overrides => ({
    card: {},
    stats: { tiefstpreis: 100 },
    displayDelta: { kind: 'above-low', markup: 20 },
    dealScore: null,
    offerCount: 0,
    ...overrides,
  });
  const quietFlags = fn => withConfig('FILTER_NEG_ENABLED', false, () =>
    withConfig('FILTER_MIN_ENABLED', false, () =>
      withConfig('BESTPREISE_HIDE_UNCHECKED', false, () =>
        withConfig('BESTPREISE_INCLUDE_VORTIEF', true, fn))));

  it('never removes verified markups and exposes the eight removal causes only', () => {
    const f = quietFlags(() => applyCardFilters(base({}), [], 0, false));
    assert.deepEqual(Object.keys(f).sort(), ['isBelowMinDiscount', 'isBelowMinSavings', 'isDealerLoser', 'isLowOffers', 'isNeg', 'isOutOfPriceRange', 'isUnchecked', 'isVortiefExcluded']);
  });

  it('excludes at-low fallback instead when Fallback-Tiefs are off', () => {
    const f = quietFlags(() => withConfig('BESTPREISE_INCLUDE_VORTIEF', false, () =>
      applyCardFilters(base({ displayDelta: { kind: 'at-low' } }), [], 0, false)));
    assert.equal(f.isVortiefExcluded, true);
  });

  it('excludes fallbacks across all pages when Fallback-Tiefs are off (universal)', () => {
    const f = quietFlags(() => withConfig('BESTPREISE_INCLUDE_VORTIEF', false, () =>
      applyCardFilters(base({ displayDelta: { kind: 'at-low' } }), [], 0, false, false)));
    assert.equal(f.isVortiefExcluded, true);
  });

  it('filters unchecked cards when Ungeprüfte is on', () => {
    const f = quietFlags(() => withConfig('BESTPREISE_HIDE_UNCHECKED', true, () =>
      applyCardFilters(base({ stats: null }), [], 0, false)));
    assert.equal(f.isUnchecked, true);
  });

});

describe('isCardFilteredOut forScan', () => {
  const fakeCard = () => ({
    hidden: false,
    offsetParent: undefined,
    classList: { contains: () => false },
    closest: () => null,
  });
  const uncheckedOnly = { isNeg: false, isLowOffers: false, isDealerLoser: false, isUnchecked: true, isVortiefExcluded: false };

  it('unchecked-only is scan target with forScan, filtered without', () => {
    assert.equal(isCardFilteredOut(fakeCard(), uncheckedOnly, { forScan: true }), false);
    withConfig('HIDE_UNCHECKED_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(fakeCard(), uncheckedOnly), true);
    });
  });

  it('neg-only filters even with forScan', () => {
    withConfig('FILTER_NEG_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(fakeCard(), { ...uncheckedOnly, isNeg: true, isUnchecked: false }, { forScan: true }), true);
    });
  });

  it('neg+unchecked mixed filters with forScan', () => {
    withConfig('FILTER_NEG_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(fakeCard(), { ...uncheckedOnly, isNeg: true }, { forScan: true }), true);
    });
  });

  it('vortief-excluded filters with forScan', () => {
    withConfig('VORTIEF_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(fakeCard(), { ...uncheckedOnly, isUnchecked: false, isVortiefExcluded: true }, { forScan: true }), true);
    });
  });

  it('neg-hit with dim mode is not filtered out (scan or not)', () => {
    const f = { ...uncheckedOnly, isNeg: true, isUnchecked: false };
    withConfig('FILTER_NEG_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(fakeCard(), f), false);
      assert.equal(isCardFilteredOut(fakeCard(), f, { forScan: true }), false);
    });
  });

  it('neg-hit with hide mode is filtered out', () => {
    const f = { ...uncheckedOnly, isNeg: true, isUnchecked: false };
    withConfig('FILTER_NEG_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(fakeCard(), f), true);
    });
  });

  it('unchecked-hit with dim mode is not filtered out (non-scan)', () => {
    withConfig('HIDE_UNCHECKED_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(fakeCard(), uncheckedOnly), false);
    });
  });

  it('dealer-loser filters with forScan in remove mode, not in dim mode', () => {
    const f = { isNeg: false, isLowOffers: false, isDealerLoser: true, isUnchecked: false, isVortiefExcluded: false };
    withConfig('DEALER_MODE', 'remove', () => {
      assert.equal(isCardFilteredOut(fakeCard(), f, { forScan: true }), true);
    });
    withConfig('DEALER_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(fakeCard(), f, { forScan: true }), false);
    });
  });

  it('highlight mode keeps cards visible and not filtered out', () => {
    const fVortief = { isNeg: false, isLowOffers: false, isDealerLoser: false, isUnchecked: false, isVortiefExcluded: true };
    withConfig('VORTIEF_MODE', 'highlight', () => {
      assert.equal(isCardFilteredOut(fakeCard(), fVortief), false);
    });
    const fNeg = { isNeg: true, isLowOffers: false, isDealerLoser: false, isUnchecked: false, isVortiefExcluded: false };
    withConfig('FILTER_NEG_MODE', 'highlight', () => {
      assert.equal(isCardFilteredOut(fakeCard(), fNeg), false);
    });
    const fDealer = { isNeg: false, isLowOffers: false, isDealerLoser: true, isUnchecked: false, isVortiefExcluded: false };
    withConfig('DEALER_MODE', 'highlight', () => {
      assert.equal(isCardFilteredOut(fakeCard(), fDealer, { forScan: true }), false);
    });
  });

  it('bypasses all filter causes when FILTERS_ENABLED is false', () => {
    const fAll = { isNeg: true, isLowOffers: true, isDealerLoser: true, isBelowMinDiscount: true, isOutOfPriceRange: true, isBelowMinSavings: true, isUnchecked: true, isVortiefExcluded: true };
    withConfig('FILTERS_ENABLED', false, () => {
      assert.equal(isCardFilteredOut(fakeCard(), fAll), false);
      assert.equal(isCardFilteredOut(fakeCard(), fAll, { forScan: true }), false);
    });
  });

  it('defines 8 standard filter causes with reset mapping', () => {
    assert.equal(FILTER_CAUSE_DEFS.length, 8);
    const keys = FILTER_CAUSE_DEFS.map(d => d.flag);
    assert.deepStrictEqual(keys, ['isNeg', 'isLowOffers', 'isDealerLoser', 'isBelowMinDiscount', 'isOutOfPriceRange', 'isBelowMinSavings', 'isUnchecked', 'isVortiefExcluded']);
    const priceDef = FILTER_CAUSE_DEFS.find(d => d.flag === 'isOutOfPriceRange');
    assert.equal(priceDef.enableKey, 'FILTER_PRICE_ENABLED');
    const savingsDef = FILTER_CAUSE_DEFS.find(d => d.flag === 'isBelowMinSavings');
    assert.equal(savingsDef.enableKey, 'FILTER_SAVINGS_ENABLED');
  });
});

describe('extractOfferCount languages', () => {
  const fakeOfferCard = text => ({ textContent: text, dataset: {}, querySelectorAll: () => [] });

  it('parses DE/FR/IT/EN offer labels', () => {
    assert.equal(extractOfferCount(fakeOfferCard('7 Angebote vergleichen')), 7);
    assert.equal(extractOfferCount(fakeOfferCard('1 Angebot')), 1);
    assert.equal(extractOfferCount(fakeOfferCard('3 offres')), 3);
    assert.equal(extractOfferCount(fakeOfferCard('12 offerta')), 12);
    assert.equal(extractOfferCount(fakeOfferCard('9 offerte')), 9);
    assert.equal(extractOfferCount(fakeOfferCard('5 offers')), 5);
    assert.equal(extractOfferCount(fakeOfferCard('2 offer')), 2);
  });

  it('falls back to the dealer-row count', () => {
    assert.equal(extractOfferCount({ textContent: 'kein Treffer', dataset: {}, querySelectorAll: () => [1, 2, 3] }), 3);
  });
});

describe('extractCardData basis gate', () => {
  const PID = 'basis-pid';
  const basisCard = ({ shippingPrice, productPrice }) => ({
    dataset: { entityId: PID },
    textContent: '',
    querySelector: sel => {
      if (sel.includes('.priceContainer.shippingPrice')) return shippingPrice ? { textContent: shippingPrice } : null;
      if (sel.includes('.priceContainer.productPrice')) return productPrice ? { textContent: productPrice } : null;
      return null;
    },
    querySelectorAll: () => []
  });

  beforeEach(() => { memoryCache.clear(); });

  it('product-only price against shipping history renders unverified', () => {
    withConfig('USE_SHIPPING_PRICE', true, () => {
      setCachedPriceStats(PID, { tiefstpreis: 45, hoechstpreis: 60, isShippingPrice: true });
      const cd = extractCardData(basisCard({ productPrice: 'CHF 39.00' }));
      assert.equal(cd.cardPrice, 39);
      assert.equal(cd.cardPriceBasis, 'product');
      assert.equal(cd.verifiedStats, null);
      assert.equal(cd.dealScore, null);
      assert.equal(cd.displayDelta.kind, 'unknown');
    });
  });

  it('shipping-only price against product history renders unverified', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      setCachedPriceStats(PID, { tiefstpreis: 39, hoechstpreis: 60, isShippingPrice: false });
      const cd = extractCardData(basisCard({ shippingPrice: 'CHF 45.00' }));
      assert.equal(cd.cardPrice, 45);
      assert.equal(cd.cardPriceBasis, 'shipping');
      assert.equal(cd.verifiedStats, null);
      assert.equal(cd.dealScore, null);
      assert.equal(cd.displayDelta.kind, 'unknown');
    });
  });

  it('matching basis still scores', () => {
    withConfig('USE_SHIPPING_PRICE', true, () => {
      setCachedPriceStats(PID, { tiefstpreis: 45, hoechstpreis: 60, medianPrice: 55, isShippingPrice: true });
      const cd = extractCardData(basisCard({ shippingPrice: 'CHF 45.00', productPrice: 'CHF 39.00' }));
      assert.equal(cd.cardPriceBasis, 'shipping');
      assert.ok(cd.verifiedStats !== null);
      assert.ok(cd.dealScore !== null);
      assert.equal(cd.displayDelta.kind, 'at-low');
    });
  });

  it('legacy history without the basis flag passes through', () => {
    withConfig('USE_SHIPPING_PRICE', true, () => {
      setCachedPriceStats(PID, { tiefstpreis: 45, hoechstpreis: 60, medianPrice: 55 });
      const cd = extractCardData(basisCard({ productPrice: 'CHF 39.00' }));
      assert.ok(cd.dealScore !== null);
      assert.notEqual(cd.displayDelta.kind, 'unknown');
    });
  });
});

describe('dealerLoserFor any-match', () => {
  const dealerRow = (store, price) => ({
    querySelector: sel => {
      if (sel === '.title') return { textContent: store };
      if (sel === '.productPrice .Plugin_Price') return price ? { textContent: price } : null;
      return null;
    }
  });
  // Product mode: canonical price comes from the fallback product container.
  const dealerCard = rows => ({
    dataset: {},
    textContent: '',
    querySelector: sel => {
      if (sel.includes('.priceContainer.productPrice')) return { textContent: 'CHF 100.00' };
      return null;
    },
    querySelectorAll: sel => (String(sel).includes('DealerRelProdPriceInfo') ? rows : [])
  });

  it('keeps the card when a later selected dealer qualifies', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      const card = dealerCard([dealerRow('Teuer AG', 'CHF 150.00'), dealerRow('Billig AG', 'CHF 100.00')]);
      assert.equal(dealerLoserFor(card, ['teuerag', 'billigag']), false);
    });
  });

  it('verdict is independent of DOM order', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      const card = dealerCard([dealerRow('Billig AG', 'CHF 100.00'), dealerRow('Teuer AG', 'CHF 150.00')]);
      assert.equal(dealerLoserFor(card, ['teuerag', 'billigag']), false);
    });
  });

  it('loses only when every selected dealer is over margin', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      const card = dealerCard([dealerRow('A AG', 'CHF 150.00'), dealerRow('B AG', 'CHF 130.00')]);
      assert.equal(dealerLoserFor(card, ['aag', 'bbg']), true);
    });
  });

  it('no matching store is still a loss, no selected stores is not', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      const card = dealerCard([dealerRow('Fremd AG', 'CHF 90.00')]);
      assert.equal(dealerLoserFor(card, ['aag']), true);
      assert.equal(dealerLoserFor(card, []), false);
    });
  });

  it('productPrice-wrapped rows qualify in shipping mode (host row shape)', () => {
    withConfig('USE_SHIPPING_PRICE', true, () => {
      const card = {
        dataset: {},
        textContent: '',
        querySelector: sel => {
          if (sel.includes('.priceContainer.shippingPrice')) return { textContent: 'CHF 100.00' };
          return null;
        },
        querySelectorAll: sel => (String(sel).includes('DealerRelProdPriceInfo') ? [dealerRow('Billig AG', 'CHF 100.00')] : [])
      };
      assert.equal(dealerLoserFor(card, ['billigag']), false);
    });
  });

  it('isDealerOfferLoser matches offers with shipping/product fallback and margin', () => {
    const offers = [{ storeName: 'jumboch', priceShipping: 0, priceProduct: 1199 }];
    assert.equal(isDealerOfferLoser(offers, 499.95, ['jumboch'], true, 0), true);
    assert.equal(isDealerOfferLoser(offers, 1199, ['jumboch'], true, 0), false);
    assert.equal(isDealerOfferLoser(offers, 499.95, [], true, 0), false);
    assert.equal(isDealerOfferLoser([], 499.95, ['jumboch'], true, 0), false);
  });
});

describe('unchecked counter parity', () => {
  it('fresh negative markers are truthy: scanner skips and counter excludes', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      const pid = 'neg-counter-pid';
      setCachedPriceStats(pid, null, true);
      const card = {
        dataset: { entityId: pid },
        textContent: '',
        querySelector: sel => (sel.includes('.priceContainer.productPrice') ? { textContent: 'CHF 39.00' } : null),
        querySelectorAll: () => []
      };
      const cd = extractCardData(card);
      assert.ok(cd.stats?.unavailable);
      assert.equal(cd.pid && !cd.stats, false);
    });
  });

  it('negative cache on shipping basis does not bleed into product basis card', () => {
    withConfig('USE_SHIPPING_PRICE', true, () => {
      const pid = 'neg-bleed-pid';
      // Mark shipping as unavailable
      setCachedPriceStats(pid, null, true, null, true);
      const card = {
        dataset: { entityId: pid },
        textContent: '',
        _tpPriceInfo: { mainPriceInfo: null, mainShipping: null, mainProduct: null, fallbackShipping: null, fallbackProduct: { textContent: 'CHF 50.00' } },
        querySelector: () => null,
        querySelectorAll: () => []
      };
      const elig = scanEligibility(card);
      assert.equal(elig.state, 'unchecked');
      assert.equal(elig.canScan, true);
      const cd = extractCardData(card);
      assert.equal(cd.stats, null);
    });
  });
});

describe('Min-Rabatt threshold filter core', () => {
  it('getCardEffectiveDiscount uses dealScore when available', () => {
    const cd = {
      dealScore: { weightedDiff: 25 },
      cardPrice: 100,
      stats: { tiefstpreis: 100, medianPrice: 130 }
    };
    assert.equal(getCardEffectiveDiscount(cd), 25);
  });

  it('getCardEffectiveDiscount uses vortiefDropPct for fallback low', () => {
    const cd = {
      dealScore: null,
      cardPrice: 80,
      verifiedStats: { tiefstpreis: 100, previousLow: 100, timeSeries: [{ price: 100 }, { price: 120 }] },
      displayDelta: { kind: 'new-low', prevLow: 100 }
    };
    assert.equal(getCardEffectiveDiscount(cd), 20);
  });

  it('getCardEffectiveDiscount returns negative markup for verified markups', () => {
    const cd = {
      dealScore: null,
      cardPrice: 120,
      verifiedStats: { tiefstpreis: 100, timeSeries: [{ p: 100 }, { p: 100 }] },
      displayDelta: { kind: 'above-low', markup: 20 },
      discountVal: 15 // fake site badge should be ignored
    };
    assert.equal(getCardEffectiveDiscount(cd), -20);
  });

  it('getCardEffectiveDiscount falls back to discountVal for unverified cards', () => {
    const cd = {
      dealScore: null,
      stats: null,
      discountVal: 15
    };
    assert.equal(getCardEffectiveDiscount(cd), 15);
  });

  it('applyCardFilters sets isBelowMinDiscount when enabled and below threshold', () => {
    withConfig('FILTER_DEAL_DISCOUNT_ENABLED', true, () => {
      withConfig('MIN_DEAL_DISCOUNT', 20, () => {
        const cdLow = { dealScore: { weightedDiff: 15 }, card: {} };
        const resLow = applyCardFilters(cdLow, [], 0, true);
        assert.equal(resLow.isBelowMinDiscount, true);

        const cdHigh = { dealScore: { weightedDiff: 25 }, card: {} };
        const resHigh = applyCardFilters(cdHigh, [], 0, true);
        assert.equal(resHigh.isBelowMinDiscount, false);
      });
    });
  });

  it('applyCardFilters does not apply Min-Rabatt to unverified or unavailable cards', () => {
    withConfig('FILTER_DEAL_DISCOUNT_ENABLED', true, () => {
      withConfig('MIN_DEAL_DISCOUNT', 20, () => {
        // Unverified card with no discount
        const cdUnverifiedNoDisc = { dealScore: null, stats: null, discountVal: 0, card: {} };
        assert.equal(applyCardFilters(cdUnverifiedNoDisc, [], 0, true).isBelowMinDiscount, false);

        // Unverified card with native site discount below threshold
        const cdUnverifiedWithDisc = { dealScore: null, stats: null, discountVal: 10, card: {} };
        assert.equal(applyCardFilters(cdUnverifiedWithDisc, [], 0, true).isBelowMinDiscount, false);

        // Unavailable history (checked, no history on Toppreise)
        const cdUnavailable = { dealScore: null, stats: { unavailable: true }, discountVal: 10, card: {} };
        assert.equal(applyCardFilters(cdUnavailable, [], 0, true).isBelowMinDiscount, false);

        // Verified fallback low with drop below threshold
        const cdVerifiedFallbackLow = {
          dealScore: null,
          cardPrice: 90,
          verifiedStats: { tiefstpreis: 100, previousLow: 100, timeSeries: [{ price: 100 }, { price: 120 }] },
          displayDelta: { kind: 'new-low', prevLow: 100 },
          card: {}
        };
        // drop is 10%, threshold is 20% -> should be below min discount
        assert.equal(applyCardFilters(cdVerifiedFallbackLow, [], 0, true).isBelowMinDiscount, true);
      });
    });
  });

  it('applyCardFilters ignores threshold when disabled or MIN_DEAL_DISCOUNT is 0', () => {
    withConfig('FILTER_DEAL_DISCOUNT_ENABLED', false, () => {
      withConfig('MIN_DEAL_DISCOUNT', 20, () => {
        const cd = { dealScore: { weightedDiff: 10 }, card: {} };
        assert.equal(applyCardFilters(cd, [], 0, true).isBelowMinDiscount, false);
      });
    });
    withConfig('FILTER_DEAL_DISCOUNT_ENABLED', true, () => {
      withConfig('MIN_DEAL_DISCOUNT', 0, () => {
        const cd = { dealScore: { weightedDiff: 0 }, card: {} };
        assert.equal(applyCardFilters(cd, [], 0, true).isBelowMinDiscount, false);
      });
    });
  });

  it('isCardFilteredOut respects FILTER_DEAL_DISCOUNT_MODE and bypasses forScan', () => {
    const filters = { isBelowMinDiscount: true };
    const card = { classList: { contains: () => false } };

    withConfig('FILTER_DEAL_DISCOUNT_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(card, filters), false);
    });
    withConfig('FILTER_DEAL_DISCOUNT_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(card, filters), true);
      // forScan bypasses isBelowMinDiscount
      assert.equal(isCardFilteredOut(card, filters, { forScan: true }), false);
    });
  });

  it('applyCardFilters sets isOutOfPriceRange when cardPrice is outside configured bounds', () => {
    withConfigs({ FILTER_PRICE_ENABLED: true, FILTER_PRICE_MIN: 50, FILTER_PRICE_MAX: 200 }, () => {
      const cdLow = { cardPrice: 30, card: {} };
      assert.equal(applyCardFilters(cdLow, [], 0, true).isOutOfPriceRange, true);

      const cdIn = { cardPrice: 100, card: {} };
      assert.equal(applyCardFilters(cdIn, [], 0, true).isOutOfPriceRange, false);

      const cdHigh = { cardPrice: 250, card: {} };
      assert.equal(applyCardFilters(cdHigh, [], 0, true).isOutOfPriceRange, true);
    });

    // When disabled or bounds are 0
    withConfigs({ FILTER_PRICE_ENABLED: false, FILTER_PRICE_MIN: 50, FILTER_PRICE_MAX: 200 }, () => {
      const cd = { cardPrice: 30, card: {} };
      assert.equal(applyCardFilters(cd, [], 0, true).isOutOfPriceRange, false);
    });
  });

  it('applyCardFilters sets isBelowMinSavings for verified deals below CHF savings threshold', () => {
    withConfigs({ FILTER_SAVINGS_ENABLED: true, FILTER_SAVINGS_MIN: 20 }, () => {
      // 80 CHF with 10% discount: savings = 80 * (0.1/0.9) = 8.89 CHF (< 20 CHF)
      const cdLowSavings = { cardPrice: 80, dealScore: { weightedDiff: 10 }, card: {} };
      assert.equal(applyCardFilters(cdLowSavings, [], 0, true).isBelowMinSavings, true);

      // 80 CHF with 25% discount: savings = 80 * (0.25/0.75) = 26.67 CHF (> 20 CHF)
      const cdHighSavings = { cardPrice: 80, dealScore: { weightedDiff: 25 }, card: {} };
      assert.equal(applyCardFilters(cdHighSavings, [], 0, true).isBelowMinSavings, false);

      // Unverified card should NOT be filtered by isBelowMinSavings (governed by Ungeprüfte)
      const cdUnverified = { cardPrice: 80, dealScore: null, stats: null, discountVal: 10, card: {} };
      assert.equal(applyCardFilters(cdUnverified, [], 0, true).isBelowMinSavings, false);
    });
  });

  it('isCardFilteredOut respects FILTER_PRICE_MODE and FILTER_SAVINGS_MODE', () => {
    const card = { classList: { contains: () => false } };

    const fPrice = { isOutOfPriceRange: true };
    withConfig('FILTER_PRICE_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(card, fPrice), false);
    });
    withConfig('FILTER_PRICE_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(card, fPrice), true);
      assert.equal(isCardFilteredOut(card, fPrice, { forScan: true }), true);
    });

    const fSavings = { isBelowMinSavings: true };
    withConfig('FILTER_SAVINGS_MODE', 'dim', () => {
      assert.equal(isCardFilteredOut(card, fSavings), false);
    });
    withConfig('FILTER_SAVINGS_MODE', 'hide', () => {
      assert.equal(isCardFilteredOut(card, fSavings), true);
      assert.equal(isCardFilteredOut(card, fSavings, { forScan: true }), false);
    });
  });

  describe('Touch visibility & hit targets in STYLES_BADGES / STYLES_CARDS', () => {
    it('defines @media (hover: none), (pointer: coarse) rules for hover actions after badge rules', () => {
      assert.ok(STYLES_BADGES.includes('@media (hover: none), (pointer: coarse)'));
      assert.ok(STYLES_BADGES.includes('.badge.badge-dif.tp-deal-pill'));
      assert.ok(STYLES_BADGES.includes('.tp-share-btn:not(.tp-share-done):not(:disabled)'));
      assert.ok(STYLES_BADGES.includes('.tp-review-search-btn'));
      assert.ok(STYLES_BADGES.includes('button.tp-dealer-name.tp-dealer-btn:not(:disabled)'));
      assert.ok(STYLES_BADGES.includes('opacity: 0.45 !important'));
      assert.ok(STYLES_BADGES.includes('pointer-events: auto !important'));
    });

    it('defines :active state at full opacity', () => {
      assert.ok(STYLES_BADGES.includes('.tp-share-btn:not(:disabled):active'));
      assert.ok(STYLES_BADGES.includes('opacity: 1 !important'));
    });

    it('expands touch hit targets via pseudo-elements', () => {
      assert.ok(STYLES_BADGES.includes('.tp-share-btn::after'));
      assert.ok(STYLES_BADGES.includes('.tp-review-search-btn::after,'));
      assert.ok(STYLES_BADGES.includes('button.tp-dealer-name.tp-dealer-btn::after'));
      assert.ok(STYLES_BADGES.includes('button.tp-card-alarm-btn::before'));
      assert.ok(STYLES_BADGES.includes('.tp-card-subline-row .tp-sparkline-container::after'));
    });

    it('enforces >= 24px desktop hit targets, touch-action, and focus-visible rings', () => {
      assert.ok(STYLES_CARDS.includes('min-width: 24px !important'));
      assert.ok(STYLES_CARDS.includes('min-height: 24px !important'));
      assert.ok(STYLES_CARDS.includes('min-width: 58px !important'));
      assert.ok(STYLES_CARDS.includes('touch-action: manipulation'));
      assert.ok(STYLES_CARDS.includes('.tp-sparkline-container:focus-visible'));
      assert.ok(STYLES_CARDS.includes('.tp-share-btn:focus-visible'));
    });
  });

  it('getCardProductId and getDistinctProductIds ignore model tokens like ARCTIC-P12', async () => {
    const { getCardProductId, getDistinctProductIds } = await import('../../src/page/cards.js');
    const link = { tagName: 'A', getAttribute: () => '/preisvergleich/Coolers/ARCTIC-P12-p567890', closest: () => null };
    const card = { dataset: {}, tagName: 'DIV', closest: () => null, querySelectorAll: () => [link] };
    assert.equal(getCardProductId(card), '567890');
    assert.deepEqual(getDistinctProductIds(card), ['567890']);
  });

  it('isCardFilteredOut does not call checkVisibility (avoids forced layout thrash)', () => {
    let checkVisCalled = false;
    const card = {
      hidden: false,
      style: {},
      classList: { contains: () => false },
      closest: () => null,
      checkVisibility: () => { checkVisCalled = true; return true; }
    };
    assert.equal(isCardFilteredOut(card, {}), false);
    assert.equal(checkVisCalled, false);
  });

  it('isCardFilteredOut works when window is undefined and filters is omitted', () => {
    const prevWin = globalThis.window;
    delete globalThis.window;
    try {
      const card = {
        hidden: false,
        offsetParent: null,
        classList: { contains: () => false },
        closest: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        textContent: 'Test Product'
      };
      assert.equal(isCardFilteredOut(card, null, { pageHasOffers: false }), false);
    } finally {
      if (prevWin !== undefined) globalThis.window = prevWin;
    }
  });

  it('extractCardDiff caches none sentinel for badge-less cards without re-querying', async () => {
    const { extractCardDiff } = await import('../../src/page/cards.js');
    let queries = 0;
    const card = {
      dataset: {},
      querySelector: () => { queries++; return null; },
    };
    assert.equal(extractCardDiff(card), null);
    assert.equal(card.dataset.tpDiff, 'none');
    assert.equal(extractCardDiff(card), null);
    assert.equal(queries, 1);
  });

  it('matchesNegativeTerms strips .tp-* elements on single fallback heading', () => {
    const cloneWithTpStripped = {
      querySelectorAll: () => [{ remove() {} }],
      textContent: 'Clean Product Name'
    };
    const singleHeading = {
      querySelector: () => ({ className: 'tp-dealer-name' }),
      cloneNode: () => ({
        childrenRemoved: false,
        querySelectorAll: (sel) => sel.includes('tp-') ? [{ remove() {} }] : [],
        textContent: 'Clean Product Name'
      }),
      textContent: 'Clean Product Name Mini'
    };
    const card = {
      querySelectorAll: () => [],
      querySelector: (sel) => sel.includes('ProductHeading') ? singleHeading : null
    };
    assert.equal(matchesNegativeTerms(card, ['mini']), false);
    assert.equal(matchesNegativeTerms(card, ['clean']), true);
  });
});

describe('extractCardData single cache probe', () => {
  const stub = { mainPriceInfo: null, mainShipping: null, mainProduct: null, fallbackShipping: null, fallbackProduct: { textContent: 'CHF 100' } };
  const mk = pid => ({ dataset: { entityId: pid }, _tpPriceInfo: stub, querySelector: () => null, textContent: '' });
  it('flags basis mismatch / unchecked without a second lookup in scanEligibility', () => {
    withConfig('USE_SHIPPING_PRICE', false, () => {
      setCachedPriceStats('sp-mm', { tiefstpreis: 50, isShippingPrice: true }, false, null, true);
      const mm = extractCardData(mk('sp-mm'));
      assert.equal(mm.hasBasisMismatch, true);
      assert.equal(mm.stats, null);
      assert.equal(scanEligibility(mm.card, mm).state, 'basis-mismatch');

      const un = extractCardData(mk('sp-none'));
      assert.equal(un._statsChecked, true);
      assert.equal(scanEligibility(un.card, un).state, 'unchecked');

      setCachedPriceStats('sp-ok', { tiefstpreis: 50 }, false, null);
      const ok = extractCardData(mk('sp-ok'));
      assert.equal(scanEligibility(ok.card, ok).state, 'verified');
      for (const pid of ['sp-ok']) memoryCache.delete(statsKey(pid));
      memoryCache.delete(statsKey('sp-mm', true));
    });
  });

  it('prefers .badge-dif over earlier .badge and ignores stale tpDiff on reused pid', () => {
    const nonDiffBadge = { className: 'badge', textContent: 'Neu' };
    const diffBadge = { className: 'badge badge-dif', textContent: '-42%' };
    const card = {
      dataset: { entityId: 'p1' },
      querySelectorAll: () => [nonDiffBadge, diffBadge]
    };
    assert.equal(extractCardDiff(card), -42);
    assert.equal(card.dataset.tpDiffPid, 'p1');

    // Reused card DOM node with a new product ID must not return p1's cached diff
    card.dataset.entityId = 'p2';
    diffBadge.textContent = '-15%';
    assert.equal(extractCardDiff(card), -15);
    assert.equal(card.dataset.tpDiffPid, 'p2');
  });
});

describe('formatDimReasons & image-column badge cleanup', () => {
  it('captures matched negative term via findMatchedNegativeTerm and formats specific dim reasons', () => {
    const card = {
      querySelectorAll: () => [{ textContent: 'ASUS ZenBook A16 OLED' }]
    };
    const terms = parseNegativeTerms('acer, asus, lenovo');
    assert.equal(findMatchedNegativeTerm(card, terms), 'asus');

    const cfg = {
      FILTER_NEG_MODE: 'dim',
      FILTER_MIN_MODE: 'dim',
      DEALER_MODE: 'dim',
      FILTER_DEAL_DISCOUNT_MODE: 'dim',
      FILTER_PRICE_MODE: 'dim',
      FILTER_SAVINGS_MODE: 'dim',
      HIDE_UNCHECKED_MODE: 'dim',
      VORTIEF_MODE: 'dim',
      MIN_OFFERS: 5,
      MIN_DEAL_DISCOUNT: 30,
      FILTER_PRICE_MIN: 50,
      FILTER_PRICE_MAX: 500,
      FILTER_SAVINGS_MIN: 40
    };

    assert.equal(
      formatDimReasons({ isNeg: true, negTerm: 'asus', isVortiefExcluded: true }, cfg),
      'Gedimmt: Begriff: „asus“ · Fallback-Tief'
    );
    assert.equal(
      formatDimReasons({ isLowOffers: true, offerCount: 2 }, cfg),
      'Gedimmt: Min-Angebote (2 < 5)'
    );
    assert.equal(
      formatDimReasons({ isBelowMinDiscount: true, effectiveDiscount: 18 }, cfg),
      'Gedimmt: Min-Rabatt (18% < 30%)'
    );
    assert.equal(
      formatDimReasons({ isBelowMinDiscount: true, effectiveDiscount: -12 }, cfg),
      'Gedimmt: Min-Rabatt (+12% Aufschlag)'
    );
    assert.equal(
      formatDimReasons({ isOutOfPriceRange: true, cardPrice: 35 }, cfg),
      'Gedimmt: Preis (< CHF 50)'
    );
    assert.equal(
      formatDimReasons({ isOutOfPriceRange: true, cardPrice: 620 }, cfg),
      'Gedimmt: Preis (> CHF 500)'
    );
    assert.equal(
      formatDimReasons({ isBelowMinSavings: true, savingsChf: 15 }, cfg),
      'Gedimmt: Min-Ersparnis (CHF 15 < 40)'
    );
    assert.equal(
      formatDimReasons({ isDealerLoser: true, isUnchecked: true }, cfg),
      'Gedimmt: Händler (nicht günstigster) · Ungeprüft'
    );
    // Partial filter object without detail fields falls back cleanly
    assert.equal(
      formatDimReasons({ isNeg: true, isBelowMinDiscount: true }, cfg),
      'Gedimmt: Begriff · Min-Rabatt (< 30%)'
    );
    // Non-dim mode causes are excluded
    assert.equal(
      formatDimReasons({ isNeg: true, negTerm: 'asus', isVortiefExcluded: true }, { ...cfg, FILTER_NEG_MODE: 'hide' }),
      'Gedimmt: Fallback-Tief'
    );
  });

  it('STYLES_CARDS gates native .priceBadges hiding behind html.tp-hide-price-badges and omits corner .tp-deal-fresh::after pill', () => {
    assert.ok(STYLES_CARDS.includes('html.tp-hide-price-badges .Plugin_Product .priceBadges'));
    assert.ok(STYLES_CARDS.includes('display: none !important'));
    assert.ok(!STYLES_CARDS.includes('.tp-deal-fresh::after'));
  });
});

