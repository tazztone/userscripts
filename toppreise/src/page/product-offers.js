/**
 * Product Offers & Dealer Extraction
 * DOM and JSON-LD scrapers for product offers, dealers, and shop links on toppreise.ch.
 */

import { SELECTORS } from './selectors.js';
import { parsePrice } from '../domain/price.js';
import { getCachedAsinState, setCachedAsin, setCachedAsinUnavailable, setAsinCacheSyncListener, isCacheEntryFresh, lruSet } from '../scanner/cache.js';
import { fetchWithTimeout, gmRequestWithTimeout, getOriginCooldownUntil, setOriginCooldownUntil, parseRetryAfterMs, backoffMs } from '../state/net.js';

const PRODUCT_PATH_RE = /^\/(?:preisvergleich|price-comparison|comparateur-de-prix)\//;
const isToppreiseProductUrl = u => {
  try {
    const parsed = new URL(u);
    if (parsed.hostname !== 'toppreise.ch' && parsed.hostname !== 'www.toppreise.ch') return false;
    return PRODUCT_PATH_RE.test(parsed.pathname);
  } catch { return false; }
};

function resolveHttpUrl(raw, fallbackBase = 'https://www.toppreise.ch/') {
  if (!raw || typeof raw !== 'string') return '';
  try {
    const base = (typeof location !== 'undefined' && /^https?:/i.test(location.href)) ? location.href : fallbackBase;
    const resolved = new URL(raw, base).href;
    return /^https?:\/\//i.test(resolved) ? resolved : '';
  } catch {
    return '';
  }
}

const PATH_LINK_PREFIXES = ['/preisvergleich/', '/price-comparison/', '/comparateur-de-prix/'];

const TITLE_SELECTORS = [
  '.Plugin_ProductHeading h1', '.productHeading h1', '.product_title h1', 'h1.productTitle', 'h1',
  '.product-name a:not([class*="tp-"])', '.product-name',
  '.productDetails a:not([class*="tp-"])', '.productDetails',
  'a.bold:not([class*="tp-"])', '.bold:not([class*="tp-"])',
  ...PATH_LINK_PREFIXES.map(p => `a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"]):not(.f_shippingPrice):not(.f_productPrice):not(.f_title):not(.title):not([href*="gpsv="]):not(.image)`),
  ...PATH_LINK_PREFIXES.map(p => `a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"]):not(.image)`),
];

const LINK_SELECTORS = [
  ...PATH_LINK_PREFIXES.map(p => `.product-name a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"])`),
  ...PATH_LINK_PREFIXES.map(p => `.productDetails a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"])`),
  ...PATH_LINK_PREFIXES.map(p => `a.bold[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"])`),
  ...PATH_LINK_PREFIXES.map(p => `a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"]):not(.f_shippingPrice):not(.f_productPrice):not(.f_title):not(.title):not([href*="gpsv="]):not(.image)`),
  ...PATH_LINK_PREFIXES.map(p => `a[href*="${p}"]:not([title="Preisalarm"]):not([href*="infomail"]):not(.image)`),
  ...PATH_LINK_PREFIXES.map(p => `a[href*="${p}"]`),
];

const IMG_SELECTORS = [
  '#gallery img.rsImg',
  '.royalSlider img.rsImg',
  '.product-image img.Plugin_Image',
  '.product-image img:not(.overlay)',
  '.product-image img',
  '.productImage img:not(.overlay)',
  '.productImage img',
  '.image_container img:not(.overlay)',
  '.image_container img',
  '.image img:not(.overlay)',
  '.image img',
  'img.Plugin_Image',
  '.Plugin_Product img:not(.overlay)',
  '.Plugin_Product img',
  'img',
];

const DETAIL_IMG_SELECTORS = [
  '#gallery img.rsImg',
  '.royalSlider img.rsImg',
  '.Plugin_ProductDetailsInfo img.rsImg',
  '.Plugin_ProductDetailsInfo .f_imageContainer img:not(.overlay)',
  '.Plugin_ProductDetailsInfo img.Plugin_Image',
];

const PLACEHOLDER_IMG_RE = /(?:^\s*(?:data|blob):|\/img\/0(?:\/|$|\?)|\/prod_badges\/)/i;

export function isPlaceholderImageUrl(raw) {
  if (!raw || typeof raw !== 'string') return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  return PLACEHOLDER_IMG_RE.test(trimmed);
}

export function parseBestSrcsetUrl(srcset) {
  if (!srcset || typeof srcset !== 'string') return '';
  let bestUrl = '';
  let bestScore = -1;
  for (const rawEntry of srcset.split(',')) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    const parts = entry.split(/\s+/);
    const url = parts[0];
    if (!url || isPlaceholderImageUrl(url)) continue;
    const desc = parts[1] || '';
    let score = 1;
    if (/^\d+(?:\.\d+)?x$/i.test(desc)) score = parseFloat(desc) * 1000;
    else if (/^\d+w$/i.test(desc)) score = parseInt(desc, 10);
    if (score > bestScore) {
      bestScore = score;
      bestUrl = url;
    }
  }
  return bestUrl;
}

function isOverlayImg(imgEl) {
  if (!imgEl) return false;
  if (imgEl.classList?.contains?.('overlay')) return true;
  const cls = imgEl.getAttribute?.('class');
  return typeof cls === 'string' && /\boverlay\b/.test(cls);
}

function extractUrlFromImgEl(imgEl) {
  if (!imgEl || isOverlayImg(imgEl)) return '';
  const attr = name => imgEl.getAttribute?.(name) || '';
  const candidates = [
    attr('data-rsbigimg') || attr('data-rsBigImg'),
    parseBestSrcsetUrl(attr('data-srcset')),
    parseBestSrcsetUrl(attr('srcset') || imgEl.srcset || ''),
    attr('data-src'),
    attr('data-original'),
    imgEl.currentSrc || '',
    attr('src') || imgEl.src || '',
  ];
  for (const raw of candidates) {
    if (!raw || isPlaceholderImageUrl(raw)) continue;
    const resolved = resolveHttpUrl(raw);
    if (resolved && !isPlaceholderImageUrl(resolved)) return resolved;
  }
  return '';
}

function queryMatches(root, sel) {
  if (!root) return [];
  if (typeof root.querySelectorAll === 'function') {
    try {
      const list = Array.from(root.querySelectorAll(sel) || []);
      if (list.length) return list;
    } catch { /* ignore unsupported selector on stub */ }
  }
  if (typeof root.querySelector === 'function') {
    try {
      const one = root.querySelector(sel);
      if (one) return [one];
    } catch { /* ignore */ }
  }
  return [];
}

function extractImageUrlFromRoot(root, selectors = IMG_SELECTORS) {
  if (!root) return '';
  const seen = new Set();
  for (const sel of selectors) {
    for (const imgEl of queryMatches(root, sel)) {
      if (!imgEl || seen.has(imgEl)) continue;
      seen.add(imgEl);
      const found = extractUrlFromImgEl(imgEl);
      if (found) return found;
    }
  }
  return '';
}

function extractJsonLdImage(json) {
  const roots = Array.isArray(json) ? json : [json];
  for (const root of roots) {
    const items = Array.isArray(root?.['@graph']) ? root['@graph'] : [root];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
      if (!types.includes('Product')) continue;
      const rawImgs = Array.isArray(item.image) ? item.image : (item.image ? [item.image] : []);
      for (const entry of rawImgs) {
        const rawUrl = typeof entry === 'string' ? entry : (entry?.url || '');
        if (!rawUrl || isPlaceholderImageUrl(rawUrl)) continue;
        const resolved = resolveHttpUrl(rawUrl);
        if (resolved && !isPlaceholderImageUrl(resolved)) return resolved;
      }
    }
  }
  return '';
}

export function extractDetailImageUrl(doc = (typeof document !== 'undefined' ? document : null)) {
  if (!doc) return '';
  const galleryUrl = extractImageUrlFromRoot(doc, DETAIL_IMG_SELECTORS);
  if (galleryUrl) return galleryUrl;
  const metaEl = doc.querySelector?.('meta[property="og:image"], meta[name="twitter:image"]');
  const metaRaw = metaEl?.getAttribute?.('content') || metaEl?.content || '';
  if (metaRaw && !isPlaceholderImageUrl(metaRaw)) {
    const resolved = resolveHttpUrl(metaRaw);
    if (resolved && !isPlaceholderImageUrl(resolved)) return resolved;
  }
  for (const s of queryMatches(doc, 'script[type="application/ld+json"]')) {
    try {
      const ldImg = extractJsonLdImage(JSON.parse(s.textContent));
      if (ldImg) return ldImg;
    } catch { /* ignore malformed JSON-LD */ }
  }
  return '';
}

export function queryFirst(root, selectors) {
  if (!root?.querySelector) return null;
  for (const sel of selectors) {
    const el = root.querySelector(sel);
    if (el) return el;
  }
  return null;
}

export function findCardTitleElement(card) {
  if (!card?.querySelector) return null;
  if (card.tagName?.toLowerCase() === 'h1') return card;
  return queryFirst(card, TITLE_SELECTORS);
}

// Titel + Produktlink aus der Karte oder Produktseite ziehen (tolerant, Layout-wechsel-sicher).
export function extractShareData(card, { freshImage = false } = {}) {
  if (!card?.querySelector) return { title: '', url: '', imageUrl: '' };
  const isMemoizableCard = Boolean(
    card.classList?.contains?.('Plugin_Product') ||
    card.classList?.contains?.('mixedBrowsingListProduct')
  );
  if (isMemoizableCard && card._tpShareData) {
    const cachedImg = card._tpShareData.imageUrl;
    if (!freshImage && cachedImg && !isPlaceholderImageUrl(cachedImg)) {
      return card._tpShareData;
    }
    const imageUrl = extractImageUrlFromRoot(card);
    if (imageUrl && imageUrl !== cachedImg) {
      card._tpShareData = { ...card._tpShareData, imageUrl };
    } else if (!imageUrl && isPlaceholderImageUrl(cachedImg)) {
      card._tpShareData = { ...card._tpShareData, imageUrl: '' };
    }
    return card._tpShareData;
  }
  const titleEl = findCardTitleElement(card);
  // Review-Button / Badges (Schritt 9) hängen im Titel-Element: für Titelzwecke ausblenden,
  // sonst fressen sie sich bei jedem Re-Render in Titel, Query und Share-Text.
  let title = '';
  if (titleEl) {
    const clone = typeof titleEl.cloneNode === 'function' ? titleEl.cloneNode(true) : null;
    clone?.querySelectorAll?.('.tp-review-search-btn, [class*="tp-"]')?.forEach(el => el.remove());
    title = (clone?.textContent ?? titleEl.textContent)?.trim() || titleEl.getAttribute?.('title') || '';
  }
  const linkEl = queryFirst(card, LINK_SELECTORS)
    || (card.tagName?.toLowerCase() === 'a' ? card : null);
  let url = linkEl?.getAttribute?.('href') || linkEl?.href || card.getAttribute?.('data-link') || card.dataset?.link || '';
  if (!url && typeof location !== 'undefined' && isToppreiseProductUrl(location.href)) {
    url = location.href;
  }
  if (!url && typeof document !== 'undefined') {
    const curUrl = document.body?.getAttribute?.('data-current_url') || document.body?.getAttribute?.('data-current-url');
    if (curUrl) {
      const resolved = resolveHttpUrl(curUrl);
      if (resolved && isToppreiseProductUrl(resolved)) url = resolved;
    }
  }
  if (url) {
    url = resolveHttpUrl(url);
  }
  const imageUrl = extractImageUrlFromRoot(card);
  if (url && !isToppreiseProductUrl(url)) url = '';
  const res = { title, url, imageUrl };
  if (isMemoizableCard) card._tpShareData = res;
  return res;
}

// Günstigste Händlerzeile auf Karten-Basis (Name + Link aus derselben Zeile):
// ohne parsebaren Basispreis gewinnt die erste Zeile (bisheriges Verhalten).
export function extractCheapestDealerRow(card, useShipping = false) {
  const rows = Array.from(card?.querySelectorAll?.(SELECTORS.cards.dealerRows) || []);
  if (!rows.length) return null;
  const priceSel = useShipping ? '.shippingPrice .Plugin_Price' : '.productPrice .Plugin_Price';
  let best = null;
  for (const row of rows) {
    const price = parsePrice(row.querySelector?.(priceSel)?.textContent);
    if (!(price > 0)) continue;
    if (!best || price < best.price) best = { row, price };
  }
  return best ? best.row : rows[0];
}

// Angezeigten Händler (günstigste Zeile zuerst) als Klartext.
export function extractDealer(card, useShipping = false) {
  const row = extractCheapestDealerRow(card, useShipping);
  return row?.querySelector?.('.title')?.textContent?.replace(/\s+/g, ' ').trim() || '';
}

// Direktlink zum Händlerangebot aus der Händlerzeile (Katalog), falls verlinkt.
export function extractDealerUrl(card, useShipping = false) {
  const a = extractCheapestDealerRow(card, useShipping)?.querySelector?.('a[href]');
  const resolved = resolveHttpUrl(a?.getAttribute?.('href') || a?.href || '');
  return /^https:/i.test(resolved) ? resolved : '';
}

// Schema.org-JSON-LD aus statischem HTML lesen: Händlerzeilen sind AJAX-gerendert
// und fehlen im Fetch-HTML, `offers` steht dagegen schon in der Rohseite.
export function parseJsonLdOffer(json) {
  const roots = Array.isArray(json) ? json : [json];
  for (const root of roots) {
    const items = Array.isArray(root?.['@graph']) ? root['@graph'] : [root];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
      if (!types.includes('Product')) continue;
      const list = Array.isArray(item.offers) ? item.offers : (item.offers ? [item.offers] : null);
      if (!list) continue;
      const agg = list.length === 1 && list[0]?.['@type'] === 'AggregateOffer' ? list[0] : null;
      if (agg) {
        // Nested offer objects beat a bare count: recurse into them so the
        // dealer comes from real rows, not an ID list.
        const nestedOffers = Array.isArray(agg.offers) ? agg.offers : (agg.offers ? [agg.offers] : []);
        if (nestedOffers.length) {
          const nested = parseJsonLdOffer({ '@type': 'Product', offers: nestedOffers });
          if (nested.dealer || nested.offers) {
            if (!nested.totalOffers) { const t = Number(agg.offerCount); if (Number.isFinite(t) && t > 0) nested.totalOffers = Math.round(t); }
            return nested;
          }
        }
        // Count-only: no loaded rows (offers 0), but a real total.
        const n = +agg.offerCount;
        if (Number.isFinite(n) && n > 0) {
          return { dealer: '', offers: 0, totalOffers: Math.round(n) };
        }
        continue;
      }
      let best = null;
      for (const o of list) {
        // Strict: +null/+'' coerce to 0 and must never win as "cheapest".
        const price = Number(o?.price);
        if (!Number.isFinite(price) || !(price > 0)) continue;
        if (!best || price < best.price) best = { price, dealer: typeof o.seller === 'object' ? (o.seller?.name || '') : (o.seller || '') };
      }
      if (best) return { dealer: best.dealer, offers: list.length, totalOffers: 0 };
    }
  }
  return { dealer: '', offers: 0, totalOffers: 0 };
}

// Aggregate total independent of loaded rows: page-1 rows and the JSON-LD
// offerCount coexist, so the row path must not skip the count scan.
export function jsonLdOfferTotal(doc) {
  let total = 0;
  for (const s of Array.from(doc?.querySelectorAll?.('script[type="application/ld+json"]') || [])) {
    try {
      const found = parseJsonLdOffer(JSON.parse(s.textContent));
      if (Number.isFinite(found?.totalOffers) && found.totalOffers > total) total = Math.round(found.totalOffers);
    } catch { /* Block einzeln ignorieren */ }
  }
  return total;
}

// Produktseiten listen Angebote als .Plugin_Offer-Blöcke (Preis-aufsteigend,
// statisch im HTML, live verifiziert 2026-10-09): Shopname im Logo-alt, je ein
// Produkt-/Versandpreis. Günstigstes Angebot auf Karten-Basis wählen (Min statt
// erste Zeile: robust gegen fremde Sortier-Cookies; nur Seite 1 geparst).
// Feed-Format zusätzlich als .Plugin_DealerRelProdPriceInfo-Zeilen (.title +
// je ein Produkt-/Versandpreis): gleiches Offer-Shape, gleiche strikte Wahl.
export function parseDealerRows(doc) {
  const rows = Array.from(doc?.querySelectorAll?.(`${SELECTORS.cards.dealerRows}`) || []);
  return rows.map(row => {
    const dealer = row.querySelector?.('.title')?.textContent?.replace(/\s+/g, ' ').trim() || '';
    const product = parsePrice(row.querySelector?.('.productPrice .Plugin_Price')?.textContent);
    const shipping = parsePrice(row.querySelector?.('.shippingPrice .Plugin_Price')?.textContent);
    const link = row.querySelector?.('a[href*="ext_de"]');
    const url = link?.getAttribute?.('href') || link?.href || '';
    return { dealer, product: product || 0, shipping: shipping || 0, url: url || '' };
  }).filter(o => o.dealer || o.product > 0 || o.shipping > 0);
}

export function parseProductOffers(doc) {
  const blocks = Array.from(doc?.querySelectorAll?.(SELECTORS.offers.block) || [])
    .filter(block => !block?.closest?.(SELECTORS.offers.excludedContainers));
  return blocks.map(block => {
    const logo = block.querySelector?.('.Plugin_ShopLogo img[alt], .Plugin_ShopLogo img[title]');
    let dealer = logo?.getAttribute?.('alt') || logo?.getAttribute?.('title') || '';
    if (!dealer) {
      const shopLink = block.querySelector?.('.Plugin_ShopLogo a[title]');
      const shopBox = block.querySelector?.('.Plugin_ShopLogo');
      const shopsA = block.querySelector?.('a[href*="/shops/"]');
      const ratingTip = block.querySelector?.('.AbstractTooltip_ShopRatingDetailsTooltip[title]');
      dealer = shopLink?.getAttribute?.('title')
        || shopBox?.getAttribute?.('title')
        || shopsA?.getAttribute?.('title')
        || shopsA?.textContent
        || shopBox?.textContent
        || ratingTip?.getAttribute?.('title')?.replace(/^Shopbewertungen\s+f(?:ü|ue)r\s+/i, '')
        || '';
    }
    const product = parsePrice(block.querySelector?.(SELECTORS.price.fallbackProduct)?.textContent);
    const shipping = parsePrice(block.querySelector?.(SELECTORS.price.fallbackShipping)?.textContent);
    const link = block.querySelector?.('a[href*="/ext_"], a[href*="ext_de"]');
    const url = link?.getAttribute?.('href') || link?.href || block.getAttribute?.('data-link') || '';
    return { dealer: dealer.replace(/\s+/g, ' ').trim(), product: product || 0, shipping: shipping || 0, url: url || '' };
  }).filter(o => o.dealer || o.product > 0 || o.shipping > 0);
}

export function pickCheapestOffer(offers, useShipping = false) {
  let best = null;
  for (const o of offers || []) {
    // Basis-strict: no cross-basis fallback — a product-only price must never
    // stand in for shipping-inclusive history (or vice versa).
    const price = useShipping ? (o.shipping || 0) : (o.product || 0);
    if (!(price > 0)) continue;
    if (!best || price < best.price) best = { price, dealer: o.dealer || '', url: o.url || '' };
  }
  return best;
}

// Feed-Karten tragen keine Händlerzeilen: Produktseite nachladen (nur bei Klick,
// same-origin, kein CORS-Problem). Katalog-Zeilen → .Plugin_Offer-Blöcke (inkl.
// /ext_de-Direktlink zum günstigsten Angebot) → JSON-LD (nur Count). Händler
// immer auf Karten-Preisbasis (Versand/Produkt).
async function fetchProductInfoRaw(productUrl, timeoutMs = 10000) {
  // offers = loaded page-1 rows; totalOffers = JSON-LD AggregateOffer count
  // when present (0 otherwise). Callers keep reading `offers` — no migration.
  const mkOut = () => ({ dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
  const out = mkOut();
  const none = transient => ({ p: out, s: mkOut(), transient });
  if (typeof fetch === 'undefined' || typeof DOMParser === 'undefined') return none(false);
  if (!/^https?:\/\//i.test(productUrl || '')) return none(false);
  if (!isToppreiseProductUrl(productUrl)) return none(false);
  if (Date.now() < getOriginCooldownUntil()) return none(true);

  const maxRetries = 1;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const attemptStart = Date.now();
    try {
      const { res, body: html } = await fetchWithTimeout(
        productUrl,
        {},
        { timeoutMs, source: 'dealer', label: 'product', readAs: 'text' }
      );
      const canRetry = attempt < maxRetries && (Date.now() - attemptStart) < 1000;
      if (!res?.ok) {
        if (res?.status === 429) {
          const wait = parseRetryAfterMs(res.headers?.get?.('Retry-After'), 400, attempt);
          if (canRetry && wait <= 2500) {
            await new Promise(r => setTimeout(r, wait));
            continue;
          }
          setOriginCooldownUntil(Date.now() + Math.max(wait, 400));
          return none(true);
        }
        if (res?.status >= 500) {
          if (canRetry) {
            await new Promise(r => setTimeout(r, backoffMs(attempt, 400)));
            continue;
          }
          return none(true);
        }
        return none(false);
      }
      const doc = new DOMParser().parseFromString(html || '', 'text/html');
      // Single dealer policy: dealer rows first (feed shape), then .Plugin_Offer
      // blocks — both through basis-strict cheapest (row order may follow
      // foreign sort cookies). Basis-strict: no parseable price on the card
      // basis means unknown dealer — never the opposite-basis name.
      const dealerRows = parseDealerRows(doc);
      const offers = dealerRows.length ? dealerRows : parseProductOffers(doc);
      if (offers.length) {
        const total = jsonLdOfferTotal(doc);
        const side = useShipping => {
          const best = pickCheapestOffer(offers, useShipping);
          return {
            dealer: best ? best.dealer : '',
            offers: offers.length,
            dealerUrl: best?.url ? resolveHttpUrl(best.url, productUrl) : '',
            totalOffers: total
          };
        };
        return { p: side(false), s: side(true), transient: false };
      }
      const scripts = Array.from(doc.querySelectorAll('script[type="application/ld+json"]'));
      for (const s of scripts) {
        try {
          const found = parseJsonLdOffer(JSON.parse(s.textContent));
          if (found.dealer || found.offers || found.totalOffers) {
            // Count-only unter Versandbasis: unbekannter Versandpreis kann nie
            // einen Delivered-Preis-Sieger küren — nur die Anzahl übernehmen.
            const totalOffers = found.totalOffers || 0;
            return {
              p: { dealer: found.dealer, offers: found.offers, dealerUrl: '', totalOffers },
              s: { dealer: '', offers: found.offers, dealerUrl: '', totalOffers },
              transient: false
            };
          }
        } catch { /* Block einzeln ignorieren */ }
      }
      console.debug('[Toppreise-Suite] Händler-Fallback leer', { htmlBytes: (html || '').length, rowCount: offers.length, jsonLdBlocks: scripts.length });
      return none(false);
    } catch (err) {
      if (err?.cancelled) return none(false);
      if (attempt < maxRetries && (Date.now() - attemptStart) < 1000) {
        await new Promise(r => setTimeout(r, backoffMs(attempt, 400)));
        continue;
      }
      return none(true);
    }
  }
  return none(false);
}

// One product-page GET serves both price bases and every concurrent caller
// (dealer button, share, batch): parse once, pick per basis.
const productInfoInFlight = new Map();

export async function fetchProductInfoDetailed(productUrl, timeoutMs = 10000, useShipping = false) {
  const empty = () => ({ dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
  if (typeof fetch === 'undefined' || typeof DOMParser === 'undefined') return { info: empty(), altInfo: null, transient: false };
  if (!/^https?:\/\//i.test(productUrl || '')) return { info: empty(), altInfo: null, transient: false };
  if (!isToppreiseProductUrl(productUrl)) return { info: empty(), altInfo: null, transient: false };
  if (Date.now() < getOriginCooldownUntil()) return { info: empty(), altInfo: null, transient: true };
  let pending = productInfoInFlight.get(productUrl);
  if (!pending) {
    pending = fetchProductInfoRaw(productUrl, timeoutMs).finally(() => {
      if (productInfoInFlight.get(productUrl) === pending) productInfoInFlight.delete(productUrl);
    });
    productInfoInFlight.set(productUrl, pending);
  }
  const raw = await pending;
  return {
    info: { ...(useShipping ? raw.s : raw.p) },
    altInfo: { ...(useShipping ? raw.p : raw.s) },
    transient: raw.transient
  };
}

export async function fetchProductInfo(productUrl, timeoutMs = 10000, useShipping = false) {
  return (await fetchProductInfoDetailed(productUrl, timeoutMs, useShipping)).info;
}

// Amazon ASIN parser: captures from standard /dp/, /gp/product/, or query parameters.
export function isAllowedAmazonUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'amazon.de' || host.endsWith('.amazon.de') ||
           host === 'amazon.com' || host.endsWith('.amazon.com') ||
           host === 'amazon.fr' || host.endsWith('.amazon.fr') ||
           host === 'amazon.it' || host.endsWith('.amazon.it') ||
           host === 'amazon.co.uk' || host.endsWith('.amazon.co.uk');
  } catch {
    return false;
  }
}

export function parseAmazonAsin(url) {
  if (!url || typeof url !== 'string') return null;
  const dpMatch = url.match(/(?:\/dp\/|\/gp\/product\/)([A-Z0-9]{10})(?:[/?#]|$)/i);
  if (dpMatch) return dpMatch[1].toUpperCase();
  const qMatch = url.match(/[?&](?:creativeASIN|asin)=([A-Z0-9]{10})(?:[&/?#]|$)/i);
  if (qMatch) return qMatch[1].toUpperCase();
  return null;
}

// In-memory ASIN cache for active session
const memoryAsinCache = new Map();
const inFlightAsin = new Map();

setAsinCacheSyncListener(msg => {
  if (!msg?.pid) return;
  lruSet(memoryAsinCache, String(msg.pid), {
    asin: msg.asin ?? null,
    unavailable: Boolean(msg.unavailable),
    time: Number(msg.time) || Date.now()
  }, 500);
});

export function clearMemoryAsinCache() {
  memoryAsinCache.clear();
  inFlightAsin.clear();
}

// Resolves the Amazon ASIN from a direct dealer link or /ext_de redirect URL.
// Caches persistently per productId in localStorage and memory.
function cacheAsin(productId, asin, storage) {
  if (!asin || !productId) return;
  lruSet(memoryAsinCache, productId, { asin, unavailable: false, time: Date.now() }, 500);
  setCachedAsin(productId, asin, storage);
}

function cacheAsinUnavailable(productId, storage) {
  if (!productId) return;
  lruSet(memoryAsinCache, productId, { asin: null, unavailable: true, time: Date.now() }, 500);
  setCachedAsinUnavailable(productId, storage);
}

export async function resolveAmazonAsin(directUrl, productId = null, storage = null, fetchFn = null) {
  if (productId) {
    if (memoryAsinCache.has(productId)) {
      const mem = memoryAsinCache.get(productId);
      if (mem && isCacheEntryFresh(mem)) return mem.unavailable ? null : mem.asin;
      memoryAsinCache.delete(productId);
    }
    const cached = getCachedAsinState(productId, storage);
    if (cached.hit) {
      lruSet(memoryAsinCache, productId, { asin: cached.asin, unavailable: cached.unavailable, time: Date.now() }, 500);
      return cached.asin;
    }
  }

  const inlineAsin = isAllowedAmazonUrl(directUrl) ? parseAmazonAsin(directUrl) : null;
  if (inlineAsin) {
    cacheAsin(productId, inlineAsin, storage);
    return inlineAsin;
  }

  if (!directUrl || typeof directUrl !== 'string') return null;
  let target;
  try {
    const base = (typeof location !== 'undefined' && location.origin && location.origin.startsWith('http')) ? location.origin : 'https://www.toppreise.ch';
    target = new URL(directUrl, base).href;
    const urlObj = new URL(target);
    const host = urlObj.hostname.toLowerCase();
    const isToppreise = host === 'toppreise.ch' || host.endsWith('.toppreise.ch');
    if (!isToppreise && !isAllowedAmazonUrl(target)) return null;
  } catch {
    return null;
  }

  const inFlightKey = productId ? `pid:${productId}` : `url:${target}`;
  if (inFlightAsin.has(inFlightKey)) {
    return inFlightAsin.get(inFlightKey);
  }

  const resolvePromise = (async () => {
    if (fetchFn) {
      try {
        const res = await fetchFn(target);
        const resolvedUrl = res?.url || res?.location || (typeof res === 'string' ? res : '');
        const asin = isAllowedAmazonUrl(resolvedUrl) ? parseAmazonAsin(resolvedUrl) : null;
        if (asin) {
          cacheAsin(productId, asin, storage);
        } else if (res?.status === undefined || (res.status >= 200 && res.status < 400) || isAllowedAmazonUrl(resolvedUrl)) {
          cacheAsinUnavailable(productId, storage);
        }
        return asin || null;
      } catch {
        return null;
      }
    }

    const isAsinHeadOk = (res, resolvedUrl) =>
      (res?.status >= 200 && res?.status < 300)
      || (res?.status === 405 && isAllowedAmazonUrl(resolvedUrl));

    try {
      if (typeof GM_xmlhttpRequest !== 'undefined') {
        const res = await gmRequestWithTimeout({
          method: 'HEAD',
          url: target,
          headers: { 'Referer': (typeof location !== 'undefined' && location.href) ? location.href : 'https://www.toppreise.ch/' },
        }, {
          timeoutMs: 6000,
          source: 'asin',
          label: 'HEAD',
          isOk: r => isAsinHeadOk(r, r?.finalUrl || r?.responseHeaders?.match(/(?:^|\r?\n)location:\s*([^\r\n]+)/i)?.[1] || ''),
        });
        const loc = res?.finalUrl || res?.responseHeaders?.match(/(?:^|\r?\n)location:\s*([^\r\n]+)/i)?.[1] || '';
        const asin = isAllowedAmazonUrl(loc) ? parseAmazonAsin(loc) : null;
        if (asin) {
          cacheAsin(productId, asin, storage);
        } else if ((res?.status >= 200 && res?.status < 400) || isAllowedAmazonUrl(loc)) {
          cacheAsinUnavailable(productId, storage);
        }
        return asin || null;
      }
      if (typeof fetch !== 'undefined') {
        const res = await fetchWithTimeout(
          target,
          { method: 'HEAD', redirect: 'follow' },
          { timeoutMs: 6000, source: 'asin', label: 'HEAD', isOk: r => isAsinHeadOk(r, r?.url || '') }
        );
        const asin = isAllowedAmazonUrl(res.url) ? parseAmazonAsin(res.url) : null;
        if (asin) {
          cacheAsin(productId, asin, storage);
        } else if ((res?.status >= 200 && res?.status < 400) || isAllowedAmazonUrl(res?.url || '')) {
          cacheAsinUnavailable(productId, storage);
        }
        return asin || null;
      }
    } catch {
      return null;
    }
    return null;
  })();

  inFlightAsin.set(inFlightKey, resolvePromise);
  try {
    return await resolvePromise;
  } finally {
    if (inFlightAsin.get(inFlightKey) === resolvePromise) {
      inFlightAsin.delete(inFlightKey);
    }
  }
}
