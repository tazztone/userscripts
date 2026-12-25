/**
 * Page Card Filtering & Scan Candidacy
 * Evaluates negative keywords, offer/price/discount/savings/dealer filters,
 * visibility/scan exclusions, and candidate readiness.
 */

import { CONFIG } from '../state/config.js';
import { extractCanonicalPrice, parsePrice, computeSavingsChf } from '../domain/price.js';
import { hasUsablePriceStats, lruSet } from '../scanner/cache.js';
import { isShippingPriceActive } from './adapter.js';
import {
  getCardDealerRows,
  extractOfferCount,
  getCardEffectiveDiscount,
  scanEligibility
} from './cards.js';

const _negReCache = new Map();

function shortTermRe(term) {
  let re = _negReCache.get(term);
  if (!re) {
    re = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu');
    lruSet(_negReCache, term, re, 100);
  }
  return re;
}

function stripTpText(el) {
  if (!el) return '';
  if (!el.querySelector?.('[class*="tp-"]')) return el.textContent || '';
  if (typeof el.cloneNode !== 'function') return el.textContent || '';
  const clone = el.cloneNode(true);
  clone.querySelectorAll?.('[class*="tp-"]')?.forEach(n => n.remove());
  return clone.textContent || '';
}

export function findMatchedNegativeTerm(card, termsList) {
  if (!termsList || termsList.length === 0) return null;
  let text = card._tpTextLower;
  if (text === undefined) {
    const nodes = card.querySelectorAll?.('.bold, .product-name, .productDetails, .Plugin_ProductHeading');
    const joined = [...(nodes ?? [])].map(stripTpText).join(' ');
    if (joined.trim()) text = joined.toLowerCase();
    else {
      const single = card.querySelector?.('.bold, .product-name, .productDetails, .Plugin_ProductHeading');
      const singleText = stripTpText(single);
      if (singleText.trim()) text = singleText.toLowerCase();
      else text = stripTpText(card).toLowerCase();
    }
    card._tpTextLower = text;
  }
  for (const entry of termsList) {
    if (!entry) continue;
    const term = typeof entry === 'string' ? entry : entry.term;
    if (!term) continue;
    const re = typeof entry === 'string' ? null : entry.re;
    if (re ? re.test(text) : (term.length <= 3 ? shortTermRe(term).test(text) : text.includes(term))) {
      return term;
    }
  }
  return null;
}

export function matchesNegativeTerms(card, termsList) {
  return findMatchedNegativeTerm(card, termsList) !== null;
}

let _negCacheRaw = null;
let _negCacheParsed = null;
export function parseNegativeTerms(rawTerms = CONFIG.NEGATIVE_TERMS || '') {
  if (rawTerms === _negCacheRaw && _negCacheParsed) return _negCacheParsed;
  const parsed = (rawTerms || '').split(/[,;\n]/).map(t => t.trim().toLowerCase()).filter(Boolean)
    .map(term => ({ term, re: term.length <= 3 ? shortTermRe(term) : null }));
  _negCacheRaw = rawTerms;
  _negCacheParsed = parsed;
  return parsed;
}

export function applyCardFilters(cd, termsList, minOffers, pageHasOffers) {
  const negTerm = CONFIG.FILTER_NEG_ENABLED ? findMatchedNegativeTerm(cd.card, termsList) : null;
  const isNeg = negTerm !== null;
  const isLowOffers = CONFIG.FILTER_MIN_ENABLED ? !!(pageHasOffers && minOffers > 0 && cd.offerCount < minOffers) : false;
  const kind = cd.displayDelta?.kind;
  const isVortief = !cd.dealScore && (kind === 'at-low' || kind === 'new-low');
  const isVortiefExcluded = CONFIG.BESTPREISE_INCLUDE_VORTIEF === false && isVortief;
  const stats = cd.verifiedStats !== undefined ? cd.verifiedStats : cd.stats;
  const isVerified = !!cd.dealScore || hasUsablePriceStats(stats);
  const isUnchecked = CONFIG.BESTPREISE_HIDE_UNCHECKED === true && !hasUsablePriceStats(stats);
  const effectiveDiscount = isVerified ? getCardEffectiveDiscount(cd) : null;
  const isBelowMinDiscount = CONFIG.FILTER_DEAL_DISCOUNT_ENABLED && CONFIG.MIN_DEAL_DISCOUNT > 0 && isVerified && effectiveDiscount < CONFIG.MIN_DEAL_DISCOUNT;
  const price = cd.cardPrice || 0;
  const minP = CONFIG.FILTER_PRICE_MIN || 0;
  const maxP = CONFIG.FILTER_PRICE_MAX || 0;
  const isOutOfPriceRange = CONFIG.FILTER_PRICE_ENABLED && price > 0 && (
    (minP > 0 && price < minP) || (maxP > 0 && price > maxP)
  );
  const minS = CONFIG.FILTER_SAVINGS_MIN || 0;
  const savings = cd.savingsChf ?? computeSavingsChf(cd.cardPrice, isVerified ? effectiveDiscount : getCardEffectiveDiscount(cd));
  const isBelowMinSavings = CONFIG.FILTER_SAVINGS_ENABLED && isVerified && minS > 0 && savings < minS;
  const isDealerLoser = false;
  const res = { isNeg, isLowOffers, isBelowMinDiscount, isOutOfPriceRange, isBelowMinSavings, isVortiefExcluded, isUnchecked, isDealerLoser };
  Object.defineProperty(res, '_detail', {
    value: { negTerm, offerCount: cd.offerCount, effectiveDiscount, cardPrice: price, savingsChf: isVerified ? savings : null },
    enumerable: false
  });
  return res;
}

export function isDealerOfferLoser(offers, bestPrice, activeStores, useShipping = false, marginPercent = CONFIG.MARGIN_PERCENT) {
  if (!activeStores || activeStores.length === 0) return false;
  if (!offers || offers.length === 0) return false;
  const matched = offers.filter(o => o.storeName && activeStores.some(store => o.storeName.includes(store) || store.includes(o.storeName)));
  if (matched.length === 0) return true;
  if (!(bestPrice > 0)) return false;
  const limit = bestPrice * (1 + marginPercent / 100);
  // Any qualifying selected dealer keeps the card: rows are evaluated in
  // DOM order but the verdict must not depend on it.
  for (const o of matched) {
    // Rows carry a single offer price (host marks it .productPrice even in
    // shipping mode): prefer the active basis but fall back — a missing
    // wrapper must not disqualify every selected dealer.
    const storePrice = useShipping
      ? (o.priceShipping > 0 ? o.priceShipping : o.priceProduct)
      : (o.priceProduct > 0 ? o.priceProduct : o.priceShipping);
    if (storePrice > 0 && storePrice <= limit) return false;
  }
  return true;
}

export function dealerLoserFor(card, activeStores) {
  if (!activeStores || activeStores.length === 0) return false;
  const dealerRows = getCardDealerRows(card);
  if (dealerRows.length === 0) return false;
  const offers = dealerRows.map(({ row, storeName }) => ({
    storeName,
    priceShipping: parsePrice(row.querySelector?.('.shippingPrice .Plugin_Price')?.textContent),
    priceProduct: parsePrice(row.querySelector?.('.productPrice .Plugin_Price')?.textContent)
  }));
  const priceData = extractCanonicalPrice(card);
  const useShipping = isShippingPriceActive(card);
  const bestPrice = priceData.price > 0 ? priceData.price : (priceData.el ? parsePrice(priceData.el.textContent) : 0);
  return isDealerOfferLoser(offers, bestPrice, activeStores, useShipping, CONFIG.MARGIN_PERCENT);
}

export const FILTER_CAUSE_DEFS = [
  { flag: 'isNeg', modeKey: 'FILTER_NEG_MODE', enableKey: 'FILTER_NEG_ENABLED', scanExempt: false },
  { flag: 'isLowOffers', modeKey: 'FILTER_MIN_MODE', enableKey: 'FILTER_MIN_ENABLED', scanExempt: false },
  { flag: 'isDealerLoser', modeKey: 'DEALER_MODE', enableKey: null, scanExempt: false, resetMode: 'dim' },
  { flag: 'isBelowMinDiscount', modeKey: 'FILTER_DEAL_DISCOUNT_MODE', enableKey: 'FILTER_DEAL_DISCOUNT_ENABLED', scanExempt: true },
  { flag: 'isOutOfPriceRange', modeKey: 'FILTER_PRICE_MODE', enableKey: 'FILTER_PRICE_ENABLED', scanExempt: false },
  { flag: 'isBelowMinSavings', modeKey: 'FILTER_SAVINGS_MODE', enableKey: 'FILTER_SAVINGS_ENABLED', scanExempt: true },
  { flag: 'isUnchecked', modeKey: 'HIDE_UNCHECKED_MODE', enableKey: 'BESTPREISE_HIDE_UNCHECKED', scanExempt: true },
  { flag: 'isVortiefExcluded', modeKey: 'VORTIEF_MODE', enableKey: 'BESTPREISE_INCLUDE_VORTIEF', scanExempt: false, resetVal: true },
];

export function formatDimReasons(filters, cfg = CONFIG, cardPrice = 0) {
  if (!filters) return '';
  const d = filters._detail || filters;
  const reasons = [];
  for (const def of FILTER_CAUSE_DEFS) {
    if (!filters[def.flag] || cfg[def.modeKey] !== 'dim') continue;
    switch (def.flag) {
      case 'isNeg':
        reasons.push(d.negTerm ? `Begriff: „${d.negTerm}“` : 'Begriff');
        break;
      case 'isLowOffers': {
        const min = cfg.MIN_OFFERS || 0;
        const cur = Number.isFinite(d.offerCount) ? d.offerCount : null;
        reasons.push(cur !== null && min > 0 ? `Min-Angebote (${cur} < ${min})` : (min > 0 ? `Min-Angebote (< ${min})` : 'Min-Angebote'));
        break;
      }
      case 'isDealerLoser':
        reasons.push('Händler (nicht günstigster)');
        break;
      case 'isBelowMinDiscount': {
        const min = cfg.MIN_DEAL_DISCOUNT || 0;
        const eff = Number.isFinite(d.effectiveDiscount) ? Math.round(d.effectiveDiscount) : null;
        if (eff !== null && eff < 0) reasons.push(`Min-Rabatt (+${Math.abs(eff)}% Aufschlag)`);
        else if (eff !== null && min > 0) reasons.push(`Min-Rabatt (${eff}% < ${min}%)`);
        else reasons.push(min > 0 ? `Min-Rabatt (< ${min}%)` : 'Min-Rabatt');
        break;
      }
      case 'isOutOfPriceRange': {
        const price = d.cardPrice > 0 ? d.cardPrice : (cardPrice > 0 ? cardPrice : 0);
        const minP = cfg.FILTER_PRICE_MIN || 0;
        const maxP = cfg.FILTER_PRICE_MAX || 0;
        if (price > 0 && minP > 0 && price < minP) reasons.push(`Preis (< CHF ${minP})`);
        else if (price > 0 && maxP > 0 && price > maxP) reasons.push(`Preis (> CHF ${maxP})`);
        else reasons.push('Preis');
        break;
      }
      case 'isBelowMinSavings': {
        const minS = cfg.FILTER_SAVINGS_MIN || 0;
        const cur = Number.isFinite(d.savingsChf) ? Math.round(d.savingsChf) : null;
        reasons.push(cur !== null && minS > 0 ? `Min-Ersparnis (CHF ${cur} < ${minS})` : (minS > 0 ? `Min-Ersparnis (< CHF ${minS})` : 'Min-Ersparnis'));
        break;
      }
      case 'isUnchecked':
        reasons.push('Ungeprüft');
        break;
      case 'isVortiefExcluded':
        reasons.push('Fallback-Tief');
        break;
    }
  }
  return reasons.length ? `Gedimmt: ${reasons.join(' · ')}` : '';
}

export function isCardFilteredOut(card, filters = null, opts = null) {
  if (!card) return true;
  const forScan = opts?.forScan === true;
  const isHide = m => m !== 'dim' && m !== 'highlight';
  const causeHit = f => FILTER_CAUSE_DEFS.some(def => (!forScan || !def.scanExempt) && f[def.flag] && isHide(CONFIG[def.modeKey]));
  const legacyChecks = () => {
    const tab = card.closest?.('.f_tab');
    if (tab && !tab.classList.contains('selected')) return true;
    if (!forScan) {
      if (
        card.hidden ||
        card.classList?.contains('d-none') ||
        card.classList?.contains('tp-filtered') ||
        card.style?.display === 'none' ||
        card.closest?.('.d-none, [hidden], .tp-col-filtered')
      ) return true;
    }
    return false;
  };
  if (CONFIG.FILTERS_ENABLED === false) return legacyChecks();
  if (filters) {
    if (!causeHit(filters)) return legacyChecks();
    return true;
  }
  const f = {
    isNeg: card.classList?.contains('tp-negative-filtered') === true,
    isLowOffers: card.classList?.contains('tp-min-offers-filtered') === true,
    isBelowMinDiscount: !!card.classList?.contains('tp-deal-disc-filtered'),
    isOutOfPriceRange: card.classList?.contains('tp-price-filtered') === true,
    isBelowMinSavings: card.classList?.contains('tp-savings-filtered') === true,
    isVortiefExcluded: card.classList?.contains('tp-vortief-excluded') === true,
    isUnchecked: card.classList?.contains('tp-unchecked-hidden') === true,
    isSeen: card.classList?.contains('tp-seen-filtered') === true,
    isDealerLoser: card.classList?.contains('tp-not-cheapest') === true
      || card.classList?.contains('tp-no-store-offer') === true,
  };
  if (!f.isNeg && CONFIG.FILTER_NEG_ENABLED) {
    f.isNeg = matchesNegativeTerms(card, parseNegativeTerms());
  }
  if (!f.isLowOffers && CONFIG.FILTER_MIN_ENABLED && CONFIG.MIN_OFFERS > 0) {
    const offerCount = extractOfferCount(card);
    let pageHasOffers = typeof opts?.pageHasOffers === 'boolean' ? opts.pageHasOffers : (offerCount > 0);
    if (!pageHasOffers) {
      const doc = card?.ownerDocument || (typeof document !== 'undefined' ? document : null);
      if (doc?.querySelector) {
        const now = Date.now();
        if (doc._tpOffersMemoTime && (now - doc._tpOffersMemoTime) < 500) {
          pageHasOffers = doc._tpHasOffersMemo;
        } else {
          pageHasOffers = doc.querySelector('.Plugin_DealerRelProdPriceInfo') !== null;
          doc._tpOffersMemoTime = now;
          doc._tpHasOffersMemo = pageHasOffers;
        }
      }
    }
    f.isLowOffers = !!(pageHasOffers && offerCount < CONFIG.MIN_OFFERS);
  }
  if (!causeHit(f)) return legacyChecks();
  return true;
}

export function scanCandidateState(cd, { isFeed = false, minDiscount = 30 } = {}) {
  if (!cd?.pid) return null;
  if (isFeed && minDiscount > 0 && (cd.discountVal === null || cd.discountVal < minDiscount)) return null;
  if (isCardFilteredOut(cd.card, cd.filters, { forScan: true })) return null;
  return scanEligibility(cd.card, cd);
}
