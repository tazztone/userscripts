/**
 * Toppreise.ch HTTP client and card extractor for headless Node.
 * Reuses repo domain modules + page/cards.js + product-offers.js via linkedom.
 */
import { parseHTML } from 'linkedom';
import {
  buildFetchPlan,
  matchesExcludedSubcatSlug,
  mergeFetchedCards
} from '../../src/domain/custom-feed.js';
import {
  parsePrice,
  priceToCents,
  computeSavingsChf,
  analyzePriceTimeSeries
} from '../../src/domain/price.js';
import {
  computeDealScore,
  getDisplayDelta,
  vortiefDropPct
} from '../../src/domain/deal-score.js';
import {
  getProductCards,
  getCardProductId,
  extractOfferCount,
  extractCardDiff
} from '../../src/page/cards.js';
import {
  extractShareData,
  extractCheapestDealerRow
} from '../../src/page/product-offers.js';

export const DEFAULT_ORIGIN = 'https://www.toppreise.ch';
export const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const defaultSleep = ms => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());

export function updateCookieJar(jar, headers) {
  const raw = typeof headers?.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers?.get?.('set-cookie') ? [headers.get('set-cookie')] : []);
  for (const line of raw) {
    const pair = String(line).split(';')[0].trim();
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

export function serializeCookieJar(jar) {
  if (!jar || jar.size === 0) return '';
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 0;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(30000, Math.round(secs * 1000));
  const ms = Date.parse(headerVal);
  if (Number.isFinite(ms)) return Math.max(0, Math.min(30000, ms - Date.now()));
  return 0;
}

const isRetryableHttpStatus = status => status === 429 || (status >= 500 && status < 600);

function extractDealerInfo(card, useShipping) {
  const row = extractCheapestDealerRow(card, useShipping);
  if (!row) return { dealer: '', dealerUrl: '' };
  const name = row.querySelector?.('.title')?.textContent?.trim() || '';
  const linkEl = row.querySelector?.('a[href]');
  const rawHref = linkEl?.getAttribute?.('href') || '';
  let dealerUrl = '';
  if (rawHref) {
    try { dealerUrl = new URL(rawHref, DEFAULT_ORIGIN).href; } catch {}
  }
  return { dealer: name, dealerUrl };
}

export function extractFeedPage(html, { basis = 'product', excludedSubcatSlugs = new Set(), origin = DEFAULT_ORIGIN } = {}) {
  const { document } = parseHTML(String(html || ''));
  const cards = getProductCards(document);
  const useShipping = basis === 'shipping';
  const items = [];

  for (const card of cards) {
    const pid = getCardProductId(card);
    if (!pid) continue;

    const share = extractShareData(card);
    const rawLink = share.url || card.getAttribute?.('data-link') || card.querySelector?.('a[href*="/preisvergleich/"]')?.getAttribute?.('href') || '';
    if (matchesExcludedSubcatSlug(rawLink, excludedSubcatSlugs)) continue;

    const priceShipping = parsePrice(card.querySelector?.('.shippingPrice .Plugin_Price')?.textContent || '');
    const priceProduct = parsePrice(card.querySelector?.('.productPrice .Plugin_Price')?.textContent || '');
    const price = useShipping ? (priceShipping || priceProduct) : (priceProduct || priceShipping);
    if (!(price > 0)) continue;

    let url = '';
    if (rawLink) {
      try { url = new URL(rawLink, origin).href; } catch {}
    }
    const { dealer, dealerUrl } = extractDealerInfo(card, useShipping);
    const offerCount = extractOfferCount(card);
    const siteDiff = extractCardDiff(card);

    items.push({
      pid: String(pid),
      title: (share.title || '').replace(/\s+/g, ' ').trim(),
      url,
      imageUrl: share.imageUrl || '',
      price,
      priceCents: priceToCents(price),
      priceProduct: priceProduct || 0,
      priceShipping: priceShipping || 0,
      basis: useShipping ? 'shipping' : 'product',
      offerCount: Number.isFinite(offerCount) ? offerCount : 0,
      siteDiff: typeof siteDiff === 'number' && !Number.isNaN(siteDiff) ? siteDiff : null,
      dealer,
      dealerUrl
    });
  }

  const hasBrowsingShell = Boolean(document.querySelector('#Page_Browsing, .Plugin_MixedBrowsingList'));
  const hitsRaw = document.querySelector('.Plugin_MatchingsCountBrowsing[data-state-hits]')?.getAttribute?.('data-state-hits');
  const reportedHits = hitsRaw != null && /\d/.test(hitsRaw) ? parseInt(hitsRaw.replace(/\D+/g, ''), 10) : null;
  const isConfirmedEmpty = items.length === 0 && hasBrowsingShell && reportedHits === 0;

  return { items, hasBrowsingShell, reportedHits, isConfirmedEmpty };
}

export function extractCardsFromHtml(html, opts = {}) {
  return extractFeedPage(html, opts).items;
}

export function validateToppreiseUrl(raw, origin = DEFAULT_ORIGIN) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('Empty URL in feed.urls');
  let parsed;
  try { parsed = new URL(s); } catch {
    throw new Error(`Invalid URL in feed.urls: ${s}`);
  }
  const allowedHosts = new Set(['www.toppreise.ch', 'toppreise.ch']);
  try { allowedHosts.add(new URL(origin).hostname.toLowerCase()); } catch {}
  if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Disallowed URL in feed.urls (must be https://*.toppreise.ch): ${s}`);
  }
  // Return original trimmed string so %2b / %7E encoding in sfh= stays untouched.
  return s;
}

export function appendSearchQuery(url, q) {
  const term = String(q || '').trim();
  if (!term) return url;
  // Never run sfh= through URLSearchParams.set() — Toppreise rejects %252b.
  const hashIdx = url.indexOf('#');
  const base = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
  const hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}q=${encodeURIComponent(term)}${hash}`;
}

export function resolveFeedPlan(feed = {}, origin = DEFAULT_ORIGIN) {
  const rawUrls = Array.isArray(feed.urls) ? feed.urls.filter(u => String(u || '').trim()) : [];
  if (rawUrls.length > 0) {
    return {
      plan: rawUrls.map((u, idx) => ({
        rating: '',
        page: idx,
        url: validateToppreiseUrl(u, origin)
      })),
      excludedSubcatSlugs: new Set()
    };
  }
  const built = buildFetchPlan(feed, {}, origin);
  const q = String(feed.q || '').trim();
  if (!q) return built;
  return {
    ...built,
    plan: built.plan.map(step => ({ ...step, url: appendSearchQuery(step.url, q) }))
  };
}

export async function fetchFeedCards(config, { fetchFn = globalThis.fetch, sleepFn = defaultSleep, origin = DEFAULT_ORIGIN, onProgress = null } = {}) {
  const feed = config.feed || {};
  const http = config.http || {};
  const basis = config.filters?.shippingBasis === 'shipping' ? 'shipping' : 'product';
  const pacingMs = Math.max(0, Number(http.feedPacingMs ?? 500));
  const timeoutMs = Math.max(1000, Number(http.timeoutMs ?? 15000));

  const { plan, excludedSubcatSlugs } = resolveFeedPlan(feed, origin);
  if (!plan.length) throw new Error('Feed fetch plan is empty');

  const cookies = new Map();
  const batches = [];
  let lastReferer = `${origin}/produktsuche`;
  let allConfirmedEmpty = true;

  for (let i = 0; i < plan.length; i++) {
    const step = plan[i];
    onProgress?.({ stage: 'feed', current: i + 1, total: plan.length, seen: batches.reduce((s, b) => s + b.items.length, 0) });
    // Never send X-Requested-With on GET /produktsuche: Toppreise WAF returns 403.
    let html = '';
    for (let attempt = 0; attempt < 2; attempt++) {
      const cookieHeader = serializeCookieJar(cookies);
      const res = await fetchFn(step.url, {
        method: 'GET',
        headers: {
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'de-CH,de;q=0.9,en;q=0.8',
          'User-Agent': DEFAULT_UA,
          ...(cookieHeader ? { Cookie: cookieHeader } : {})
        },
        signal: AbortSignal.timeout(timeoutMs)
      });
      updateCookieJar(cookies, res.headers);
      if (isRetryableHttpStatus(res.status) && attempt === 0) {
        const waitMs = parseRetryAfterMs(res.headers?.get?.('retry-after')) || 2000;
        await sleepFn(waitMs);
        continue;
      }
      if (res.status === 403 || res.status === 429) {
        const err = new Error(`Feed HTTP ${res.status} on ${step.url}`);
        err.status = res.status;
        err.wafBlocked = res.status === 403;
        throw err;
      }
      if (!res.ok) throw new Error(`Feed HTTP ${res.status} on ${step.url}`);
      html = await res.text();
      if (/<title>\s*Kurze Pr(?:ü|&uuml;|&#252;)fung\s*<\/title>/i.test(html)) {
        const err = new Error(`Feed challenge page returned on ${step.url} (anti-bot gate; free-text q= triggers it)`);
        err.status = res.status;
        err.wafBlocked = true;
        throw err;
      }
      break;
    }
    lastReferer = step.url;
    const page = extractFeedPage(html, { basis, excludedSubcatSlugs, origin });
    if (!page.isConfirmedEmpty) allConfirmedEmpty = false;
    batches.push({ rating: step.rating, items: page.items });

    if (i < plan.length - 1 && pacingMs > 0) await sleepFn(pacingMs);
  }

  const cards = mergeFetchedCards(batches);
  return {
    cards,
    emptyConfirmed: cards.length === 0 && plan.length > 0 && allConfirmedEmpty,
    session: { cookies, referer: lastReferer, origin },
    pagesFetched: plan.length
  };
}

export function pickPriceSeries(data, basis = 'product') {
  if (Array.isArray(data)) {
    const hasProd = Array.isArray(data[0]) && data[0].length > 0 && Array.isArray(data[0][0]);
    const hasShip = data.length > 1 && Array.isArray(data[1]) && data[1].length > 0 && Array.isArray(data[1][0]);
    if (basis === 'shipping' && hasShip) return { series: data[1], actualBasis: 'shipping' };
    if (hasProd) return { series: data[0], actualBasis: 'product' };
    if (hasShip) return { series: data[1], actualBasis: 'shipping' };
    if (Array.isArray(data[0]) && typeof data[0][0] === 'number') return { series: data, actualBasis: 'product' };
  }
  return { series: null, actualBasis: basis };
}

export async function fetchPriceSeries(pid, { basis = 'product', session, config, fetchFn = globalThis.fetch, sleepFn = defaultSleep } = {}) {
  const origin = session?.origin || DEFAULT_ORIGIN;
  const timeoutMs = Math.max(1000, Number(config?.http?.timeoutMs ?? 15000));
  const cookieHeader = serializeCookieJar(session?.cookies);
  const body = `pcspagdpi=${encodeURIComponent(pid)}&pcspagdfdt=0000-00-00&pcspagdtd=&p_pc_ch=&lang=de`;

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetchFn(`${origin}/plugins/product/pricechart`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        'User-Agent': DEFAULT_UA,
        Referer: session?.referer || `${origin}/produktsuche`,
        ...(cookieHeader ? { Cookie: cookieHeader } : {})
      },
      body,
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (isRetryableHttpStatus(res.status) && attempt === 0) {
      const waitMs = parseRetryAfterMs(res.headers?.get?.('retry-after')) || (res.status === 429 ? 3000 : 2000);
      await sleepFn(waitMs);
      continue;
    }
    if (res.status === 403 || res.status === 429) {
      const err = new Error(`Pricechart HTTP ${res.status} for pid ${pid}`);
      err.status = res.status;
      err.wafBlocked = res.status === 403;
      throw err;
    }
    if (!res.ok) {
      const err = new Error(`Pricechart HTTP ${res.status} for pid ${pid}`);
      err.status = res.status;
      throw err;
    }

    // Toppreise serves JSON body with Content-Type: text/html; parse text directly.
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {
      return { series: null, actualBasis: basis };
    }
    return pickPriceSeries(json, basis);
  }
  return { series: null, actualBasis: basis };
}

function matchesNegativeTerm(textLower, term) {
  const clean = String(term || '').trim().toLowerCase();
  if (!clean) return false;
  if (clean.length <= 3) {
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(textLower);
  }
  return textLower.includes(clean);
}

export function filterCandidates(cards, filters = {}, feedBounds = {}) {
  const negTerms = Array.isArray(filters.negativeTerms) ? filters.negativeTerms.filter(Boolean) : [];
  const minOffers = Math.max(0, Number(filters.minOffers) || 0);
  const minPrice = Math.max(0, Number(feedBounds.minPriceChf) || 0);
  const maxPrice = Math.max(0, Number(feedBounds.maxPriceChf) || 0);

  return (cards || []).filter(card => {
    if (!(card.price > 0)) return false;
    if (minPrice > 0 && card.price < minPrice) return false;
    if (maxPrice > 0 && card.price > maxPrice) return false;
    if (minOffers > 0 && card.offerCount < minOffers) return false;
    if (negTerms.length > 0) {
      const text = `${card.title || ''} ${card.url || ''}`.toLowerCase();
      if (negTerms.some(t => matchesNegativeTerm(text, t))) return false;
    }
    return true;
  });
}

export function evaluateCandidate(card, series, scoring = {}, nowMs = Date.now()) {
  if (!Array.isArray(series) || series.length === 0) return null;
  const horizonDays = Number.isFinite(Number(scoring.horizonDays)) ? Number(scoring.horizonDays) : 365;
  const minPoints = Number.isFinite(Number(scoring.minPoints)) ? Number(scoring.minPoints) : 5;
  const weightRecord = Number.isFinite(Number(scoring.weightRecord)) ? Number(scoring.weightRecord) : 0.75;
  const minScorePct = Math.max(0, Number(scoring.minScorePct) || 0);
  const minSavingsChf = Math.max(0, Number(scoring.minSavingsChf) || 0);
  const requireQualified = scoring.requireQualified !== false;

  const stats = analyzePriceTimeSeries(series, card.price, horizonDays, nowMs);
  if (!stats) return null;

  const display = getDisplayDelta(card.price, stats);
  if (display.kind !== 'new-low' && display.kind !== 'at-low') {
    return { qualified: false, reason: 'markup', stats, display, dealData: null, scorePct: 0, savingsChf: 0 };
  }

  const dealData = computeDealScore(stats, card.price, { minPoints, weightRecord });
  if (!dealData && requireQualified) {
    return { qualified: false, reason: 'unqualified', stats, display, dealData: null, scorePct: 0, savingsChf: 0 };
  }

  const scorePct = dealData ? dealData.weightedDiff : vortiefDropPct(card.price, stats);
  const savingsChf = computeSavingsChf(card.price, scorePct);

  if (scorePct < minScorePct) {
    return { qualified: false, reason: 'min-score', stats, display, dealData, scorePct, savingsChf };
  }
  if (savingsChf < minSavingsChf) {
    return { qualified: false, reason: 'min-savings', stats, display, dealData, scorePct, savingsChf };
  }

  return {
    qualified: true,
    reason: dealData ? 'blend' : 'fallback',
    stats,
    display,
    dealData,
    scorePct,
    savingsChf
  };
}
