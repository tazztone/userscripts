/**
 * Dealer Catalog & Harvester
 * Harvests Toppreise shop IDs, names, hit counts, and favorite shop IDs from
 * native .Plugin_DealerFilter markup (zero network) and optional WAF-safe
 * /shops directory fetches (falling back to /produktsuche).
 */

import { SELECTORS } from '../page/selectors.js';
import { fetchWithTimeout, getOriginCooldownUntil } from '../state/net.js';
import { logActivity } from '../state/activity-log.js';
import { DEALER_SEED } from './dealer-seed.js';

export const DEALER_CATALOG_KEY = 'TP_DEALER_CATALOG';
export const DEALER_CATALOG_LS_KEY = 'tp_dealer_catalog_v1';
export const DEALER_CATALOG_TTL_MS = 7 * 24 * 3600 * 1000;
const AUTO_SYNC_COOLDOWN_MS = 60 * 1000;
const MAX_SHOP_DIR_PAGES = 50;
const DEFAULT_DIR_PACING_MS = 300;

let inflightSyncPromise = null;
let lastAutoSyncFailedAt = 0;
let cachedSeedCatalog = null;

export function getSeedDealerCatalog() {
  if (!cachedSeedCatalog) {
    cachedSeedCatalog = {
      dealers: Array.isArray(DEALER_SEED)
        ? DEALER_SEED.map(([id, name]) => ({ id: String(id), name: String(name), hits: 0 }))
        : [],
      favoriteIds: [],
      updatedAt: 0,
      source: 'seed'
    };
  }
  return cachedSeedCatalog;
}

export function resetDealerCatalogStateForTesting() {
  inflightSyncPromise = null;
  lastAutoSyncFailedAt = 0;
}

function emptyCatalog() {
  return { dealers: [], favoriteIds: [], updatedAt: 0, source: 'filter' };
}

function normalizeId(raw) {
  const s = String(raw ?? '').trim();
  return /^\d+$/.test(s) ? s : '';
}

function normalizeHits(raw) {
  const digits = String(raw ?? '').replace(/[^0-9]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

function normalizeDealerName(raw) {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

function slugToDisplayName(slug) {
  const clean = String(slug ?? '').trim();
  if (!clean) return '';
  try {
    return decodeURIComponent(clean).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  } catch {
    return clean.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

function extractLabelName(labelEl) {
  if (!labelEl) return '';
  if (typeof labelEl.cloneNode === 'function') {
    const clone = labelEl.cloneNode(true);
    const hitsNodes = clone.querySelectorAll?.(SELECTORS.dealerFilter.hits) || [];
    for (const h of Array.from(hitsNodes)) h.remove?.();
    return normalizeDealerName(clone.textContent || '');
  }
  const rawText = String(labelEl.textContent || '');
  const hitsEl = labelEl.querySelector?.(SELECTORS.dealerFilter.hits);
  const hitsText = hitsEl ? String(hitsEl.textContent || '') : '';
  const stripped = hitsText ? rawText.replace(hitsText, '') : rawText;
  return normalizeDealerName(stripped);
}

export function parseDealerFilterFromDoc(doc) {
  if (!doc?.querySelector) return null;
  const container = doc.querySelector(SELECTORS.dealerFilter.container);
  if (!container) return null;

  const favRaw = container.getAttribute?.('data-favoriteshopids') || '';
  const favoriteIds = Array.from(new Set(favRaw.split(/[^0-9]+/).map(normalizeId).filter(Boolean)));

  const byId = new Map();
  const items = container.querySelectorAll?.(SELECTORS.dealerFilter.item) || [];
  for (const item of Array.from(items)) {
    const cb = item.querySelector?.(SELECTORS.dealerFilter.checkbox);
    const id = normalizeId(cb?.getAttribute?.('value') ?? cb?.value);
    if (!id) continue;
    const labelEl = item.querySelector?.(SELECTORS.dealerFilter.label);
    const name = normalizeDealerName(item.getAttribute?.('data-search') || '') || extractLabelName(labelEl);
    if (!name) continue;
    const hitsText = item.querySelector?.(SELECTORS.dealerFilter.hits)?.textContent || '';
    const hits = normalizeHits(hitsText);
    const prev = byId.get(id);
    if (!prev || hits > prev.hits || name.length > prev.name.length) {
      byId.set(id, { id, name, hits: Math.max(hits, prev?.hits || 0) });
    }
  }

  const dealers = Array.from(byId.values());
  if (dealers.length === 0 && favoriteIds.length === 0) return null;
  return { dealers, favoriteIds, updatedAt: Date.now(), source: 'filter' };
}

export function parseShopsDirectoryFromDoc(doc) {
  if (!doc?.querySelectorAll) return null;
  const links = doc.querySelectorAll(SELECTORS.dealerFilter.shopLinks) || [];
  const byId = new Map();
  for (const a of Array.from(links)) {
    const href = String(a.getAttribute?.('href') || '');
    const m = href.match(/\/shops\/([^/?#]+)-s(\d+)(?:[/?#]|$)/i);
    if (!m) continue;
    const slug = m[1];
    const id = normalizeId(m[2]);
    if (!id) continue;
    const linkName = normalizeDealerName(a.textContent || '');
    const name = linkName || slugToDisplayName(slug);
    if (!name) continue;
    const prev = byId.get(id);
    if (!prev || (!prev.hasText && linkName) || (linkName && name.length > prev.name.length)) {
      byId.set(id, { id, name, hits: 0, hasText: Boolean(linkName) });
    }
  }
  const dealers = Array.from(byId.values()).map(({ id, name, hits }) => ({ id, name, hits }));
  if (dealers.length === 0) return null;
  return { dealers, favoriteIds: [], updatedAt: Date.now(), source: 'shops' };
}

export function mergeDealerCatalog(existing, incoming) {
  const base = (existing && typeof existing === 'object') ? existing : emptyCatalog();
  const inc = (incoming && typeof incoming === 'object') ? incoming : null;
  if (!inc || (!Array.isArray(inc.dealers) && !Array.isArray(inc.favoriteIds))) {
    return {
      catalog: {
        dealers: Array.isArray(base.dealers) ? base.dealers.map(d => ({ ...d })) : [],
        favoriteIds: Array.isArray(base.favoriteIds) ? [...base.favoriteIds] : [],
        updatedAt: Number(base.updatedAt) || 0,
        source: base.source || 'filter'
      },
      changed: false
    };
  }

  const byId = new Map();
  let changed = false;

  for (const raw of Array.isArray(base.dealers) ? base.dealers : []) {
    const id = normalizeId(raw?.id);
    const name = normalizeDealerName(raw?.name);
    if (!id || !name) continue;
    byId.set(id, { id, name, hits: Number(raw?.hits) > 0 ? Math.floor(Number(raw.hits)) : 0 });
  }

  for (const raw of Array.isArray(inc.dealers) ? inc.dealers : []) {
    const id = normalizeId(raw?.id);
    const name = normalizeDealerName(raw?.name);
    if (!id || !name) continue;
    const hits = Number(raw?.hits) > 0 ? Math.floor(Number(raw.hits)) : 0;
    const prev = byId.get(id);
    if (!prev) {
      byId.set(id, { id, name, hits });
      changed = true;
    } else {
      const nextName = name.length > prev.name.length ? name : prev.name;
      const nextHits = hits > prev.hits ? hits : prev.hits;
      if (nextName !== prev.name || nextHits !== prev.hits) {
        byId.set(id, { id, name: nextName, hits: nextHits });
        changed = true;
      }
    }
  }

  const favSet = new Set(Array.isArray(base.favoriteIds) ? base.favoriteIds.map(normalizeId).filter(Boolean) : []);
  for (const rawFav of Array.isArray(inc.favoriteIds) ? inc.favoriteIds : []) {
    const fid = normalizeId(rawFav);
    if (fid && !favSet.has(fid)) {
      favSet.add(fid);
      changed = true;
    }
  }

  const baseSrc = base.source || '';
  const incSrc = inc.source || '';
  let source = baseSrc || incSrc || 'filter';
  if (baseSrc && incSrc && baseSrc !== incSrc) {
    source = 'merged';
  }

  const dealers = Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
  const favoriteIds = Array.from(favSet);
  const updatedAt = changed ? (Number(inc.updatedAt) || Date.now()) : (Number(base.updatedAt) || 0);

  return {
    catalog: { dealers, favoriteIds, updatedAt, source },
    changed
  };
}

function getRawStoredDealerCatalog() {
  try {
    if (typeof GM_getValue === 'function') {
      const gm = GM_getValue(DEALER_CATALOG_KEY, null);
      if (gm && Array.isArray(gm.dealers)) return gm;
    }
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(DEALER_CATALOG_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.dealers)) return parsed;
      }
    }
  } catch {}
  return emptyCatalog();
}

export function getDealerCatalog() {
  const stored = getRawStoredDealerCatalog();
  const seed = getSeedDealerCatalog();
  if (stored.dealers.length === 0 && stored.favoriteIds.length === 0) {
    return {
      dealers: seed.dealers.map(d => ({ ...d })),
      favoriteIds: [],
      updatedAt: 0,
      source: 'seed'
    };
  }
  return mergeDealerCatalog(seed, stored).catalog;
}

export function saveDealerCatalog(catalog) {
  const payload = {
    dealers: Array.isArray(catalog?.dealers) ? catalog.dealers : [],
    favoriteIds: Array.isArray(catalog?.favoriteIds) ? catalog.favoriteIds : [],
    updatedAt: Number(catalog?.updatedAt) || Date.now(),
    source: catalog?.source || 'filter'
  };
  try {
    if (typeof GM_setValue === 'function') GM_setValue(DEALER_CATALOG_KEY, payload);
  } catch {}
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DEALER_CATALOG_LS_KEY, JSON.stringify(payload));
  } catch {}
  return payload;
}

export function isDealerCatalogStale(catalog, now = Date.now()) {
  if (!catalog || !Array.isArray(catalog.dealers) || catalog.dealers.length === 0) return true;
  const updatedAt = Number(catalog.updatedAt) || 0;
  return updatedAt <= 0 || (now - updatedAt) > DEALER_CATALOG_TTL_MS;
}

export function harvestDealersFromDoc(doc = (typeof document !== 'undefined' ? document : null)) {
  const parsed = parseDealerFilterFromDoc(doc);
  if (!parsed) return { catalog: getDealerCatalog(), changed: false };
  const existing = getRawStoredDealerCatalog();
  const { catalog, changed } = mergeDealerCatalog(existing, parsed);
  if (changed) saveDealerCatalog(catalog);
  return { catalog: mergeDealerCatalog(getSeedDealerCatalog(), catalog).catalog, changed };
}

export function getDealerNameMap(catalog = getDealerCatalog()) {
  const map = new Map();
  for (const d of Array.isArray(catalog?.dealers) ? catalog.dealers : []) {
    const id = normalizeId(d?.id);
    if (id && d?.name) map.set(id, d.name);
  }
  return map;
}

export function getDealerLetterBucket(name) {
  const s = normalizeDealerName(name);
  if (!s) return '#';
  const ch = s[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  if (/^[0-9]$/.test(ch)) return '0-9';
  if (/^[A-Z]$/.test(ch)) return ch;
  return '#';
}

function compareLetterBuckets(a, b) {
  if (a === b) return 0;
  if (a === '0-9') return -1;
  if (b === '0-9') return 1;
  if (a === '#') return 1;
  if (b === '#') return -1;
  return a.localeCompare(b, 'en');
}

export function discoverShopDirectoryUrls(doc, baseUrl = 'https://www.toppreise.ch/shops') {
  if (!doc?.querySelector && !doc?.querySelectorAll) return [];
  let baseParsed;
  try {
    baseParsed = new URL(baseUrl);
  } catch {
    return [];
  }
  const cleanBase = `${baseParsed.origin}${baseParsed.pathname.replace(/\/+$/, '')}`;
  let maxPage = 0;
  const notePage = (raw) => {
    const n = parseInt(String(raw ?? '').trim(), 10);
    if (Number.isFinite(n) && n > maxPage) maxPage = n;
  };

  // Toppreise /shops renders pages 0, 1, 2, maxPage as <a> links and puts 3..maxPage inside select.f_native.
  const pager = doc.querySelector?.(SELECTORS.dealerFilter.pagination) || null;
  if (pager?.querySelectorAll) {
    for (const el of Array.from(pager.querySelectorAll(SELECTORS.dealerFilter.paginationLink) || [])) {
      notePage(el.getAttribute?.('data-page'));
    }
    for (const opt of Array.from(pager.querySelectorAll(SELECTORS.dealerFilter.paginationOption) || [])) {
      notePage(opt.getAttribute?.('value') ?? opt.value);
    }
  }
  if (maxPage === 0 && doc.querySelectorAll) {
    for (const a of Array.from(doc.querySelectorAll('a[href*="/shops"]') || [])) {
      const m = String(a.getAttribute?.('href') || '').match(/[?&]p=(\d+)/i);
      if (m) notePage(m[1]);
    }
  }

  const capped = Math.min(maxPage, MAX_SHOP_DIR_PAGES);
  if (capped <= 0) return [];
  return Array.from({ length: capped }, (_, i) => `${cleanBase}?p=${i + 1}`);
}

export function queryDealers(catalog, { query = '', letter = '', favoritesOnly = false, limit = 0 } = {}) {
  const dealers = Array.isArray(catalog?.dealers) ? catalog.dealers : [];
  const favSet = new Set(Array.isArray(catalog?.favoriteIds) ? catalog.favoriteIds : []);
  const q = String(query ?? '').trim().toLowerCase();
  const activeLetter = q ? '' : String(letter ?? '').trim().toUpperCase();
  const onlyFavs = !q && Boolean(favoritesOnly);

  const letterSet = new Set();
  let hasFavorites = false;
  const matches = [];

  for (const d of dealers) {
    if (!d?.id || !d?.name) continue;
    const idStr = String(d.id);
    const isFav = favSet.has(idStr);
    if (isFav) hasFavorites = true;
    const bucket = getDealerLetterBucket(d.name);
    letterSet.add(bucket);

    if (onlyFavs && !isFav) continue;
    if (activeLetter && bucket !== activeLetter) continue;

    const nameLower = d.name.toLowerCase();
    let tier = -1;
    if (!q) {
      tier = 3;
    } else if (idStr === q || nameLower === q) {
      tier = 0;
    } else if (nameLower.startsWith(q) || idStr.startsWith(q)) {
      tier = 1;
    } else if (nameLower.includes(q)) {
      tier = 2;
    }
    if (tier === -1) continue;
    matches.push({ dealer: d, isFav, tier });
  }

  matches.sort((a, b) => {
    if (a.isFav !== b.isFav) return a.isFav ? -1 : 1;
    if (a.tier !== b.tier) return a.tier - b.tier;
    if ((b.dealer.hits || 0) !== (a.dealer.hits || 0)) return (b.dealer.hits || 0) - (a.dealer.hits || 0);
    return a.dealer.name.localeCompare(b.dealer.name, 'de', { sensitivity: 'base' });
  });

  const letters = Array.from(letterSet).sort(compareLetterBuckets);
  const totalCount = matches.length;
  const cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.floor(Number(limit)) : 0;
  const truncated = cap > 0 && totalCount > cap;
  const slice = cap > 0 ? matches.slice(0, cap) : matches;

  return {
    items: slice.map(m => ({ ...m.dealer, isFavorite: m.isFav })),
    totalCount,
    truncated,
    letters,
    hasFavorites
  };
}

export function filterDealers(catalog, query = '', maxResults = 40) {
  return queryDealers(catalog, { query, limit: maxResults }).items;
}

function sleepAbortable(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const e = new Error('cancelled');
      e.cancelled = true;
      reject(e);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const e = new Error('cancelled');
      e.cancelled = true;
      reject(e);
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

async function fetchHtmlNoXhr(url, customFetch, { signal = null, timeoutMs = 12000 } = {}) {
  // Never send X-Requested-With on GET: Toppreise WAF returns 403.
  const { res, body } = await fetchWithTimeout(
    url,
    { cache: 'no-cache', credentials: 'same-origin' },
    { timeoutMs, source: 'dealer-catalog', label: 'dealers', readAs: 'text', customFetch, signal }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return body;
}

export async function syncDealerCatalogFromServer(
  customFetch = undefined,
  { signal = null, origin = null, force = false, onProgress = null, pacingMs = DEFAULT_DIR_PACING_MS } = {}
) {
  if (!force && lastAutoSyncFailedAt > 0 && (Date.now() - lastAutoSyncFailedAt) < AUTO_SYNC_COOLDOWN_MS) {
    return { catalog: getDealerCatalog(), addedCount: 0, skippedCooldown: true, failedPages: 0, aborted: false };
  }
  if (inflightSyncPromise) return inflightSyncPromise;

  const base = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');
  inflightSyncPromise = (async () => {
    const existingRaw = getRawStoredDealerCatalog();
    const beforeCount = mergeDealerCatalog(getSeedDealerCatalog(), existingRaw).catalog.dealers.length;
    let lastError = null;
    let parsed = null;
    let failedPages = 0;
    let aborted = false;

    if (typeof DOMParser !== 'function') {
      throw new Error('DOMParser nicht verfügbar');
    }

    // Primary: /shops directory (?p=0..maxPage)
    const shopsUrl = `${base}/shops`;
    try {
      const html = await fetchHtmlNoXhr(shopsUrl, customFetch, { signal });
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const rootParsed = parseShopsDirectoryFromDoc(doc);
      if (rootParsed) parsed = rootParsed;

      const subUrls = discoverShopDirectoryUrls(doc, shopsUrl);
      if (subUrls.length > 0) {
        let running = parsed ? { ...parsed } : { dealers: [], favoriteIds: [], updatedAt: Date.now(), source: 'shops' };
        const total = subUrls.length + 1;
        onProgress?.({ step: 1, total, count: running.dealers.length });
        for (let i = 0; i < subUrls.length; i++) {
          if (signal?.aborted) {
            aborted = true;
            break;
          }
          const cooldownMs = getOriginCooldownUntil() - Date.now();
          if (cooldownMs > 15000) {
            aborted = true;
            logActivity('warn', 'dealer-catalog', 'Rate-Limit aktiv – Händler-Sync gestoppt');
            break;
          }
          if (cooldownMs > 0) {
            try { await sleepAbortable(cooldownMs + 200, signal); } catch { aborted = true; break; }
          } else if (pacingMs > 0) {
            try { await sleepAbortable(pacingMs, signal); } catch { aborted = true; break; }
          }
          try {
            const subHtml = await fetchHtmlNoXhr(subUrls[i], customFetch, { signal });
            const subDoc = new DOMParser().parseFromString(subHtml, 'text/html');
            const subParsed = parseShopsDirectoryFromDoc(subDoc);
            if (subParsed) {
              running = mergeDealerCatalog(running, subParsed).catalog;
            }
          } catch (subErr) {
            if (subErr?.cancelled || signal?.aborted) {
              aborted = true;
              break;
            }
            failedPages++;
            lastError = lastError || subErr;
          }
          onProgress?.({ step: i + 2, total, count: running.dealers.length });
        }
        if (running.dealers.length > 0) {
          parsed = running;
        }
      }
    } catch (err) {
      if (err?.cancelled || signal?.aborted) {
        aborted = true;
      } else {
        lastError = err;
      }
    }

    // Fallback: /produktsuche .Plugin_DealerFilter
    if (!parsed && !aborted) {
      try {
        const html = await fetchHtmlNoXhr(`${base}/produktsuche`, customFetch, { signal });
        const doc = new DOMParser().parseFromString(html, 'text/html');
        parsed = parseDealerFilterFromDoc(doc);
      } catch (err) {
        if (err?.cancelled || signal?.aborted) aborted = true;
        else lastError = lastError || err;
      }
    }

    if (!parsed) {
      if (aborted) {
        return { catalog: getDealerCatalog(), addedCount: 0, skippedCooldown: false, failedPages, aborted: true };
      }
      lastAutoSyncFailedAt = Date.now();
      throw lastError || new Error('Keine Händler gefunden');
    }

    lastAutoSyncFailedAt = 0;
    const { catalog: storedMerged, changed } = mergeDealerCatalog(existingRaw, parsed);
    const stamped = { ...storedMerged, updatedAt: Date.now() };
    if (changed || force || isDealerCatalogStale(existingRaw)) {
      saveDealerCatalog(stamped);
    }
    const effective = mergeDealerCatalog(getSeedDealerCatalog(), stamped).catalog;
    const addedCount = Math.max(0, effective.dealers.length - beforeCount);
    logActivity(
      failedPages > 0 || aborted ? 'warn' : 'info',
      'dealer-catalog',
      `Händler-Sync: ${effective.dealers.length} Händler (+${addedCount} neu, ${failedPages} fehlgeschlagen${aborted ? ', abgebrochen' : ''})`
    );
    return { catalog: effective, addedCount, skippedCooldown: false, failedPages, aborted };
  })();

  try {
    return await inflightSyncPromise;
  } finally {
    inflightSyncPromise = null;
  }
}
