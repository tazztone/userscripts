/**
 * Headless Custom Feed Deal Pool Evaluator
 * Evaluates, filters, scores, ranks, and builds scan targets across all fetched
 * feed items in pure JS so large feeds (e.g. 10 pages / 900+ deals) only mount
 * a small Top-N DOM window while keeping full-pool counts and verification.
 */

import { CONFIG } from '../state/config.js';
import { computeSavingsChf, parsePrice } from '../domain/price.js';
import { computeDealScore, getDisplayDelta } from '../domain/deal-score.js';
import { hasUsablePriceStats } from '../scanner/cache.js';
import { getSighting, classifySighting } from '../state/sightings.js';
import { basisMatchesFor, getCardStats, getCardEffectiveDiscount } from '../page/cards.js';
import { FILTER_CAUSE_DEFS, isDealerOfferLoser } from '../page/card-filters.js';
import { SELECTORS } from '../page/selectors.js';
import { resolveCardCategory } from './category-tree-model.js';

export const CUSTOM_FEED_RENDER_WINDOW = 60;

function getItemDealerOffers(item) {
  if (Array.isArray(item?.dealerOffers)) return item.dealerOffers;
  if (!item?.html || typeof DOMParser !== 'function') return [];
  try {
    const doc = new DOMParser().parseFromString(item.html, 'text/html');
    const offers = Array.from(doc.querySelectorAll(SELECTORS.cards.dealerRows)).map(row => ({
      storeName: (row.querySelector('.title')?.textContent || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
      priceShipping: parsePrice(row.querySelector('.shippingPrice .Plugin_Price')?.textContent || ''),
      priceProduct: parsePrice(row.querySelector('.productPrice .Plugin_Price')?.textContent || '')
    })).filter(o => o.storeName);
    item.dealerOffers = offers;
    return offers;
  } catch {
    return [];
  }
}

function matchesNegativeText(textLower, termsList) {
  if (!textLower || !termsList || termsList.length === 0) return false;
  return termsList.some(entry => {
    if (!entry) return false;
    const re = typeof entry === 'string' ? null : entry.re;
    if (re) return re.test(textLower);
    const term = typeof entry === 'string' ? entry : entry.term;
    if (!term) return false;
    return textLower.includes(term);
  });
}

function resolveItemPrice(item, useShipping) {
  if (!item) return { price: 0, basis: null };
  const pShip = Number(item.priceShipping) || 0;
  const pProd = Number(item.priceProduct) || 0;
  if (useShipping) {
    if (pShip > 0) return { price: pShip, basis: 'shipping' };
    if (pProd > 0) return { price: pProd, basis: 'product' };
  } else {
    if (pProd > 0) return { price: pProd, basis: 'product' };
    if (pShip > 0) return { price: pShip, basis: 'shipping' };
  }
  const fallback = Number(item.price) || 0;
  const fallbackBasis = item.priceBasis === 'shipping' || item.priceBasis === 'product'
    ? item.priceBasis
    : (useShipping ? 'shipping' : 'product');
  return { price: fallback, basis: fallback > 0 ? fallbackBasis : null };
}

export function evaluateFeedPool(items, {
  useShipping = true,
  termsList = [],
  minOffers = CONFIG.MIN_OFFERS || 0,
  activeStores = []
} = {}) {
  const list = Array.isArray(items) ? items : [];
  const counts = {
    neg: 0,
    min: 0,
    dealDisc: 0,
    price: 0,
    savings: 0,
    uncheckedDeals: 0,
    unavailableDeals: 0,
    bestpreiseDeals: 0,
    vortief: 0,
    uncheckedHidden: 0,
    dealer: 0,
    dealerActive: activeStores.length > 0,
    filteredCount: 0,
    dimmed: 0,
    highlighted: 0,
    potentialFiltered: 0,
    potentialDimmed: 0,
    potentialHighlighted: 0
  };
  const headerCounts = { fresh: 0, dropped: 0, filtered: 0, visible: 0, visiblePids: [] };
  const pageHasOffers = list.some(it => (Number(it?.offerCount) || 0) > 0);
  const filtersActive = CONFIG.FILTERS_ENABLED !== false;
  const isHide = m => m !== 'dim' && m !== 'highlight';
  const visibleEntries = [];
  const scanTargets = [];
  const seenScanKeys = new Set();
  const seenUnavailableKeys = new Set();

  for (let idx = 0; idx < list.length; idx++) {
    const item = list[idx];
    const pid = item?.pid ? String(item.pid) : '';
    if (!pid) continue;

    const { price: cardPrice, basis: cardPriceBasis } = resolveItemPrice(item, useShipping);
    const rawStats = getCardStats(pid, cardPriceBasis, true);
    const basisOk = basisMatchesFor(rawStats, cardPriceBasis);
    const stats = basisOk ? rawStats : null;
    const hasBasisMismatch = Boolean(rawStats && !basisOk);
    const basisMatches = basisMatchesFor(stats, cardPriceBasis);
    const vStats = basisMatches ? stats : null;
    const usable = hasUsablePriceStats(vStats);
    const diffVal = typeof item.siteDiff === 'number' && !isNaN(item.siteDiff) ? item.siteDiff : null;
    const discountVal = diffVal === null ? null : (diffVal === 0 ? 0 : -diffVal);
    const dealScore = (basisMatches && usable && cardPrice > 0) ? computeDealScore(stats, cardPrice) : null;
    const displayDelta = basisMatches ? getDisplayDelta(cardPrice, stats) : { kind: 'unknown' };
    const offerCount = Number(item.offerCount) || 0;
    const effDiscount = getCardEffectiveDiscount({
      basisMatches,
      verifiedStats: vStats,
      stats,
      cardPriceBasis,
      dealScore,
      displayDelta,
      discountVal,
      diffVal,
      cardPrice
    });
    const savingsChf = computeSavingsChf(cardPrice, effDiscount);

    const isNeg = CONFIG.FILTER_NEG_ENABLED ? matchesNegativeText(item.titleLower || '', termsList) : false;
    const isLowOffers = CONFIG.FILTER_MIN_ENABLED ? !!(pageHasOffers && minOffers > 0 && offerCount < minOffers) : false;
    const kind = displayDelta?.kind;
    const isVortief = !dealScore && (kind === 'at-low' || kind === 'new-low');
    const isVortiefExcluded = CONFIG.BESTPREISE_INCLUDE_VORTIEF === false && isVortief;
    const isVerified = !!dealScore || usable;
    const isUnchecked = CONFIG.BESTPREISE_HIDE_UNCHECKED === true && !usable;
    const isBelowMinDiscount = CONFIG.FILTER_DEAL_DISCOUNT_ENABLED && CONFIG.MIN_DEAL_DISCOUNT > 0 && isVerified && effDiscount < CONFIG.MIN_DEAL_DISCOUNT;
    const minP = CONFIG.FILTER_PRICE_MIN || 0;
    const maxP = CONFIG.FILTER_PRICE_MAX || 0;
    const isOutOfPriceRange = CONFIG.FILTER_PRICE_ENABLED && cardPrice > 0 && (
      (minP > 0 && cardPrice < minP) || (maxP > 0 && cardPrice > maxP)
    );
    const minS = CONFIG.FILTER_SAVINGS_MIN || 0;
    const isBelowMinSavings = CONFIG.FILTER_SAVINGS_ENABLED && isVerified && minS > 0 && savingsChf < minS;

    const isDealerLoser = activeStores.length > 0
      ? isDealerOfferLoser(getItemDealerOffers(item), cardPrice, activeStores, useShipping, CONFIG.MARGIN_PERCENT)
      : false;

    const filters = {
      isNeg,
      isLowOffers,
      isBelowMinDiscount,
      isOutOfPriceRange,
      isBelowMinSavings,
      isVortiefExcluded,
      isUnchecked,
      isDealerLoser
    };

    const hasHit = pred => FILTER_CAUSE_DEFS.some(d => filters[d.flag] && pred(CONFIG[d.modeKey]));
    const wouldHide = hasHit(isHide);
    const wouldDim = !wouldHide && hasHit(m => m === 'dim');
    const wouldHighlight = !wouldHide && !wouldDim && hasHit(m => m === 'highlight');
    const isFiltered = filtersActive && wouldHide;
    const isDimmed = filtersActive && wouldDim;
    const isHighlighted = filtersActive && wouldHighlight;

    if (isDimmed) counts.dimmed++;
    if (isHighlighted) counts.highlighted++;
    if (isFiltered) counts.filteredCount++;
    if (wouldHide) counts.potentialFiltered++;
    if (wouldDim) counts.potentialDimmed++;
    if (wouldHighlight) counts.potentialHighlighted++;
    if (isNeg) counts.neg++;
    if (isLowOffers) counts.min++;
    if (isBelowMinDiscount) counts.dealDisc++;
    if (isOutOfPriceRange) counts.price++;
    if (isBelowMinSavings) counts.savings++;
    if (isUnchecked) counts.uncheckedHidden++;
    if (isVortiefExcluded) counts.vortief++;
    if (isDealerLoser) counts.dealer++;

    if (dealScore) counts.bestpreiseDeals++;
    else if ((kind === 'at-low' || kind === 'new-low') && CONFIG.BESTPREISE_INCLUDE_VORTIEF !== false) counts.bestpreiseDeals++;

    const excludedForScan = filtersActive && FILTER_CAUSE_DEFS.some(def => !def.scanExempt && filters[def.flag] && isHide(CONFIG[def.modeKey]));
    if (!excludedForScan && cardPrice > 0 && cardPriceBasis) {
      const scanKey = `${pid}:${cardPriceBasis}`;
      if (stats && stats.unavailable && basisMatchesFor(stats, cardPriceBasis)) {
        if (!seenUnavailableKeys.has(scanKey)) {
          seenUnavailableKeys.add(scanKey);
          counts.unavailableDeals++;
        }
      } else if (!usable) {
        if (!seenScanKeys.has(scanKey)) {
          seenScanKeys.add(scanKey);
          counts.uncheckedDeals++;
          scanTargets.push({
            pid,
            price: cardPrice,
            basis: cardPriceBasis,
            discount: discountVal ?? 0,
            forceFresh: hasBasisMismatch,
            initialOrder: idx
          });
        }
      }
    }

    if (isFiltered) {
      headerCounts.filtered++;
      continue;
    }

    const st = classifySighting(pid, cardPrice);
    if (st === 'dropped') headerCounts.dropped++;
    else if (st === 'new') headerCounts.fresh++;
    headerCounts.visiblePids.push(pid);

    const rec = getSighting(pid);
    const discoveredAt = rec ? Math.max(rec.lastDropAt || 0, rec.firstSeen || 0) : 0;
    const isDeal = !!dealScore || (usable && (kind === 'at-low' || kind === 'new-low'));
    const tier = isDeal ? 2 : (usable ? 0 : 1);

    visibleEntries.push({
      item,
      pid,
      tier,
      badgePct: effDiscount,
      discoveredAt,
      offerCount,
      initialOrder: idx
    });
  }

  headerCounts.visible = headerCounts.visiblePids.length;

  const sortMode = CONFIG.SORT_BY_OFFERS;
  const isCategoryGroupActive = CONFIG.CATEGORY_GROUP_ACTIVE === true;

  if (sortMode === 'discovered-desc') {
    visibleEntries.sort((a, b) => (b.discoveredAt - a.discoveredAt) || (b.tier - a.tier) || (b.badgePct - a.badgePct) || (a.initialOrder - b.initialOrder));
  } else if (CONFIG.BESTPREISE_MODE_ACTIVE || sortMode === 'discount-desc') {
    visibleEntries.sort((a, b) => (b.tier - a.tier) || (b.badgePct - a.badgePct) || (a.initialOrder - b.initialOrder));
  } else if (pageHasOffers && sortMode !== 'none') {
    visibleEntries.sort((a, b) => (sortMode === 'desc' ? (b.offerCount - a.offerCount) : (a.offerCount - b.offerCount)) || (a.initialOrder - b.initialOrder));
  }

  let rankedVisible = visibleEntries;
  if (isCategoryGroupActive && visibleEntries.length > 1) {
    const groupsMap = new Map();
    for (const entry of visibleEntries) {
      const cat = resolveCardCategory(entry.item?.dataLink || '');
      const rootId = cat.rootId || '__other__';
      let grp = groupsMap.get(rootId);
      if (!grp) {
        grp = {
          rootId,
          rootTitle: cat.rootTitle || 'Sonstige',
          entries: [],
          bestTier: -1,
          bestBadgePct: -Infinity
        };
        groupsMap.set(rootId, grp);
      }
      grp.entries.push(entry);
      if (entry.tier > grp.bestTier || (entry.tier === grp.bestTier && entry.badgePct > grp.bestBadgePct)) {
        grp.bestTier = entry.tier;
        grp.bestBadgePct = entry.badgePct;
      }
    }
    const activeGroups = Array.from(groupsMap.values()).sort((a, b) =>
      (b.bestTier - a.bestTier) ||
      (b.bestBadgePct - a.bestBadgePct) ||
      a.rootTitle.localeCompare(b.rootTitle, 'de')
    );
    rankedVisible = [];
    for (const grp of activeGroups) {
      for (const e of grp.entries) rankedVisible.push(e);
    }
  }

  return {
    totalItems: list.length,
    visibleEntries: rankedVisible,
    counts,
    headerCounts,
    scanTargets,
    pageHasOffers
  };
}
