/**
 * Custom Deal Feed Multi-Source Fetcher & Snapshot Persistence
 * Fetches /produktsuche?cpsids=...&sfh=... pages sequentially (WAF-safe: no
 * X-Requested-With header), deduplicates by productId, updates Sightings,
 * and persists sanitized snapshots to IndexedDB for instant rendering.
 */

import {
  STATIC_ROOT_CATEGORIES,
  normalizeCatId,
  normalizeFeedProfile,
  resolveSingleCategoryScope,
  buildProduktsucheUrl,
  buildFetchPlan,
  matchesExcludedSubcatSlug,
  mergeFetchedCards
} from '../domain/custom-feed.js';
import { extractCanonicalPrice, parsePrice } from '../domain/price.js';
import { SELECTORS } from '../page/selectors.js';
import { getProductCards, getCardProductId, extractOfferCount, extractCardDiff } from '../page/cards.js';
import { isShippingPriceActive } from '../page/adapter.js';
import { sanitizeImportedNode, hydrateImportedImages } from '../page/sanitize.js';
import {
  getCachedCategoryTree,
  loadNativeCategoryTree,
  getIgnoredCatsSnapshot,
  saveIgnoredCatsSnapshot,
  getIgnoredVcatIds
} from './category-tree-model.js';
import { IDB_STORES, isIdbAvailable, idbGet, idbPut, idbDelete } from '../state/idb.js';
import { recordFeedSightings } from '../state/sightings.js';
import { fetchWithTimeout, getOriginCooldownUntil } from '../state/net.js';
import { logActivity } from '../state/activity-log.js';

const SNAPSHOT_LS_PREFIX = 'tp_custom_feed_snap_v1_';
const FETCH_PACING_MS = 300;
const MAX_CACHED_PAGES_PER_PROFILE = 12;
const feedPageIdbKey = (profileId, feedPage) => `${profileId}::p${Math.max(0, Math.floor(Number(feedPage) || 0))}`;

let activeFetchController = null;
let fetchingFlag = false;
const sessionPageCache = new Map();

function setCachedFeedPage(profileId, feedPage, snapshot) {
  if (!profileId || !snapshot) return;
  const idx = Math.max(0, Math.floor(Number(feedPage) || 0));
  let map = sessionPageCache.get(profileId);
  if (!map) {
    map = new Map();
    sessionPageCache.set(profileId, map);
  }
  if (map.has(idx)) map.delete(idx);
  map.set(idx, snapshot);
  while (map.size > MAX_CACHED_PAGES_PER_PROFILE) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

export function getCachedFeedPage(profileId, feedPage) {
  if (!profileId) return null;
  const idx = Math.max(0, Math.floor(Number(feedPage) || 0));
  return sessionPageCache.get(profileId)?.get(idx) || null;
}

export function clearCustomFeedPageCache(profileId = null) {
  if (!profileId) {
    sessionPageCache.clear();
  } else {
    sessionPageCache.delete(profileId);
  }
}

export function isCustomFeedFetching() {
  return fetchingFlag;
}

export function cancelCustomFeedFetch() {
  if (!fetchingFlag || !activeFetchController) return false;
  activeFetchController.abort();
  logActivity('info', 'custom-feed', 'Feed-Abruf abgebrochen');
  return true;
}

export function getRootCategoryCatalog() {
  const tree = getCachedCategoryTree();
  if (tree?.childrenOf) {
    const rawRoots = tree.childrenOf.get('root') || tree.childrenOf.get('start') || [];
    const roots = rawRoots.filter(n => /^c\d+$/i.test(String(n?.id || '')));
    if (roots.length >= 10) {
      return roots.map(n => ({ id: n.id, title: n.title }));
    }
  }
  return STATIC_ROOT_CATEGORIES.map(c => ({ ...c }));
}

function sleepAbortable(ms, signal) {
  if (ms <= 0) return Promise.resolve();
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

async function fetchHtmlNoXhr(url, customFetch = undefined, { signal = null, timeoutMs = 15000 } = {}) {
  // Never send X-Requested-With on GET: Toppreise WAF returns 403.
  const { res, body } = await fetchWithTimeout(
    url,
    { cache: 'no-cache', credentials: 'same-origin' },
    { timeoutMs, source: 'custom-feed', label: 'feed-page', readAs: 'text', customFetch, signal }
  );
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return body;
}

export async function syncIgnoredCatsFromServer(customFetch = undefined, { signal = null, origin = null } = {}) {
  const base = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');
  const html = await fetchHtmlNoXhr(`${base}/neue-toppreise`, customFetch, { signal });
  if (typeof DOMParser !== 'function') return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const ids = Array.from(getIgnoredVcatIds(doc));
  saveIgnoredCatsSnapshot(ids);
  return ids;
}

export async function saveCustomFeedSnapshot(snapshot) {
  if (!snapshot?.profileId) return;
  if (isIdbAvailable()) {
    const pageKey = feedPageIdbKey(snapshot.profileId, snapshot.feedPage);
    const ok = await idbPut(IDB_STORES.FEED_SNAPSHOTS, {
      ...snapshot,
      profileId: pageKey,
      baseProfileId: snapshot.profileId
    });
    if (ok !== null) {
      await idbPut(IDB_STORES.FEED_SNAPSHOTS, {
        profileId: snapshot.profileId,
        isPointer: true,
        activePage: Number(snapshot.feedPage) || 0,
        activeKey: pageKey,
        updatedAt: snapshot.updatedAt,
        feedGen: snapshot.feedGen
      });
      return;
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const slim = { ...snapshot, items: (snapshot.items || []).slice(0, 60) };
      localStorage.setItem(SNAPSHOT_LS_PREFIX + snapshot.profileId, JSON.stringify(slim));
    }
  } catch {}
}

export async function loadCustomFeedSnapshot(profileId) {
  if (!profileId) return null;
  if (isIdbAvailable()) {
    let row = await idbGet(IDB_STORES.FEED_SNAPSHOTS, profileId);
    if (row?.isPointer && row.activeKey) {
      const target = await idbGet(IDB_STORES.FEED_SNAPSHOTS, row.activeKey);
      if (target && Array.isArray(target.items)) {
        row = { ...target, profileId };
        delete row.baseProfileId;
      } else {
        row = null;
      }
    }
    if (row && Array.isArray(row.items)) {
      setCachedFeedPage(profileId, Number(row.feedPage) || 0, row);
      return row;
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(SNAPSHOT_LS_PREFIX + profileId);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed) setCachedFeedPage(profileId, Number(parsed.feedPage) || 0, parsed);
        return parsed;
      }
    }
  } catch {}
  return null;
}

export async function deleteCustomFeedSnapshot(profileId) {
  if (!profileId) return;
  clearCustomFeedPageCache(profileId);
  if (isIdbAvailable()) {
    await idbDelete(IDB_STORES.FEED_SNAPSHOTS, profileId);
    for (let p = 0; p < MAX_CACHED_PAGES_PER_PROFILE; p++) {
      await idbDelete(IDB_STORES.FEED_SNAPSHOTS, feedPageIdbKey(profileId, p));
    }
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SNAPSHOT_LS_PREFIX + profileId);
    }
  } catch {}
}

function parseHitsFromHtml(html) {
  const m = String(html || '').match(/class="f_hits"[^>]*>([^<]+)/);
  if (!m) return 0;
  const digits = m[1].replace(/[^0-9]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

function parseItemsPerPageFromHtml(html) {
  const s = String(html || '');
  const m =
    s.match(/Plugin_PaginationItemsPerPage[^>]*data-sel="(\d+)"/) ||
    s.match(/data-sel="(\d+)"[^>]*Plugin_PaginationItemsPerPage/) ||
    s.match(/f_PaginationItemsPerPage_NoOfItems[^>]*value="(\d+)"/);
  const val = m ? parseInt(m[1], 10) : 0;
  return Number.isFinite(val) && val > 0 ? val : 0;
}

function parseReturnedPageFromHtml(html) {
  const s = String(html || '');
  const m =
    s.match(/f_Plugin_Filter_Pagination_MixedBrowsingList[^>]*data-page="(\d+)"/) ||
    s.match(/data-page="(\d+)"[^>]*f_Plugin_Filter_Pagination_MixedBrowsingList/);
  const val = m ? parseInt(m[1], 10) : -1;
  return Number.isFinite(val) && val >= 0 ? val : -1;
}

function detectDomPageSize() {
  if (typeof document === 'undefined') return 24;
  const raw =
    document.querySelector?.('.f_PaginationItemsPerPage_NoOfItems')?.value ||
    document.querySelector?.('.Plugin_PaginationItemsPerPage')?.getAttribute?.('data-sel') ||
    '';
  const val = parseInt(raw, 10);
  return Number.isFinite(val) && val > 0 ? val : 24;
}

function pruneSnapshotCardDom(clone) {
  if (!clone || typeof clone.querySelectorAll !== 'function') return clone;
  for (const el of clone.querySelectorAll('template.f_lazyDialog, .Plugin_AddToWishlistButtonTooltip, .Plugin_AddToProductComparisonButton')) {
    el.remove();
  }
  return clone;
}

export function hasMoreCustomFeedPages(snapshot, profile) {
  if (!snapshot || !Array.isArray(snapshot.items) || snapshot.items.length === 0) return false;
  const norm = normalizeFeedProfile(profile);
  const cursors = snapshot.cursorByRating;
  if (!cursors || typeof cursors !== 'object') return true;
  return norm.ratings.some(r => !cursors[r]?.exhausted);
}

export function hasNextCustomFeedPage(snapshot, profile) {
  if (!snapshot || !Array.isArray(snapshot.items) || snapshot.items.length === 0) return false;
  const norm = normalizeFeedProfile(profile);
  const nextPageIdx = (Number(snapshot.feedPage) || 0) + 1;
  if (getCachedFeedPage(norm.id, nextPageIdx)) return true;
  return hasMoreCustomFeedPages(snapshot, norm);
}

export function hasMoreCategoryPages(snapshot, profile, rootId) {
  return countPendingFetchRequests(snapshot, profile, rootId) > 0;
}

export function countPendingFetchRequests(snapshot, profile, rootId = null) {
  if (!snapshot || !Array.isArray(snapshot.items) || snapshot.items.length === 0) return 0;
  const norm = normalizeFeedProfile(profile);
  if (rootId !== null && rootId !== undefined) {
    const catId = normalizeCatId(rootId);
    if (!catId) return 0;
    const catState = snapshot.catCursors?.[catId];
    if (!catState || typeof catState !== 'object') return norm.ratings.length;
    if (catState.exhausted === true) return 0;
    const cursors = catState.cursorByRating;
    if (!cursors || typeof cursors !== 'object') return norm.ratings.length;
    return norm.ratings.filter(r => !cursors[r]?.exhausted).length;
  }
  const cursors = snapshot.cursorByRating;
  if (!cursors || typeof cursors !== 'object') return norm.ratings.length;
  return norm.ratings.filter(r => !cursors[r]?.exhausted).length;
}

export async function restoreCustomFeedSnapshot(snapshot) {
  if (!snapshot?.profileId) return;
  const pageIdx = Math.max(0, Math.floor(Number(snapshot.feedPage) || 0));
  setCachedFeedPage(snapshot.profileId, pageIdx, snapshot);
  await saveCustomFeedSnapshot(snapshot);
}

async function executeFeedFetchSteps({
  plan,
  profile,
  cpsids,
  baseOrigin,
  excludedSubcatSlugs,
  ratingState,
  onProgress,
  customFetch,
  pacingMs,
  signal
}) {
  const batches = [];
  for (let i = 0; i < plan.length; i++) {
    const step = plan[i];
    const rState = ratingState.get(step.rating) || {
      nextPage: step.page,
      nextOffset: Number(step.offset) || 0,
      pageSize: Number(step.pageSize) || 24,
      exhausted: false,
      page0Count: 0,
      hits: 0,
      fetchedRaw: 0
    };
    ratingState.set(step.rating, rState);
    if (rState.exhausted) continue;

    if (signal?.aborted) {
      const e = new Error('cancelled');
      e.cancelled = true;
      throw e;
    }
    const cooldownMs = getOriginCooldownUntil() - Date.now();
    if (cooldownMs > 15000) {
      logActivity('warn', 'custom-feed', 'Rate-Limit aktiv – Abruf gestoppt');
      break;
    }
    if (cooldownMs > 0) {
      await sleepAbortable(cooldownMs + 200, signal);
    }

    const stepOffset = step.page === 0 ? 0 : (rState.nextOffset > 0 ? rState.nextOffset : (Number(step.offset) || 0));
    const stepUrl = (stepOffset !== step.offset || rState.pageSize !== step.pageSize)
      ? buildProduktsucheUrl({
          cpsids,
          rating: step.rating,
          minPriceChf: profile.minPriceChf,
          maxPriceChf: profile.maxPriceChf,
          availability: profile.availability,
          minYear: profile.minYear,
          dealerId: profile.dealerId,
          sourceSort: profile.sourceSort,
          page: step.page,
          offset: stepOffset,
          pageSize: rState.pageSize,
          origin: baseOrigin
        })
      : step.url;

    onProgress?.({ step: i + 1, totalSteps: plan.length, rating: step.rating, page: step.page });

    const html = await fetchHtmlNoXhr(stepUrl, customFetch, { signal });
    if (step.page === 0) {
      rState.hits = parseHitsFromHtml(html);
    }
    const htmlPageSize = parseItemsPerPageFromHtml(html);
    if (htmlPageSize > 0) {
      rState.pageSize = htmlPageSize;
    }
    const returnedPage = parseReturnedPageFromHtml(html);
    if (stepOffset > 0 && returnedPage === 0) {
      // Toppreise wraps silently back to page 0 when offset exceeds total hits.
      rState.exhausted = true;
      continue;
    }

    if (typeof DOMParser !== 'function') throw new Error('DOMParser nicht verfügbar');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const cards = getProductCards(doc);
    rState.fetchedRaw += cards.length;
    rState.nextPage = step.page + 1;
    rState.nextOffset = stepOffset + (rState.pageSize || cards.length || 24);
    if (step.page === 0) rState.page0Count = cards.length;
    if (
      cards.length === 0 ||
      (htmlPageSize > 0 && cards.length < htmlPageSize) ||
      (htmlPageSize === 0 && step.page > 0 && rState.page0Count > 0 && cards.length < rState.page0Count) ||
      (rState.hits > 0 && (rState.nextOffset >= rState.hits || rState.fetchedRaw >= rState.hits))
    ) {
      rState.exhausted = true;
    }

    const items = [];
    for (const card of cards) {
      const pid = getCardProductId(card);
      if (!pid) continue;
      const dataLink = card.getAttribute?.('data-link') || card.querySelector?.('a[href*="/preisvergleich/"]')?.getAttribute?.('href') || '';
      if (matchesExcludedSubcatSlug(dataLink, excludedSubcatSlugs)) continue;
      const priceData = extractCanonicalPrice(card);
      const price = priceData.price;
      const priceShipping = parsePrice(card.querySelector?.('.shippingPrice .Plugin_Price')?.textContent || '');
      const priceProduct = parsePrice(card.querySelector?.('.productPrice .Plugin_Price')?.textContent || '');
      const offerCount = extractOfferCount(card);
      const siteDiff = extractCardDiff(card);
      const dealerOffers = Array.from(card.querySelectorAll?.(SELECTORS.cards.dealerRows) || []).map(row => ({
        storeName: (row.querySelector?.('.title')?.textContent || '').toLowerCase().replace(/[^a-z0-9]/g, ''),
        priceShipping: parsePrice(row.querySelector?.('.shippingPrice .Plugin_Price')?.textContent || ''),
        priceProduct: parsePrice(row.querySelector?.('.productPrice .Plugin_Price')?.textContent || '')
      })).filter(o => o.storeName);
      const titleNodes = card.querySelectorAll?.('.bold, .product-name, .productDetails, .Plugin_ProductHeading');
      const titleLower = (titleNodes && titleNodes.length
        ? Array.from(titleNodes, n => n.textContent || '').join(' ')
        : String(card.textContent || '').slice(0, 300)).toLowerCase().trim();
      const clone = card.cloneNode(true);
      if (sanitizeImportedNode(clone) === null) continue;
      pruneSnapshotCardDom(clone);
      hydrateImportedImages(clone);
      items.push({
        pid,
        price: Number.isFinite(price) ? price : 0,
        priceShipping: Number.isFinite(priceShipping) ? priceShipping : 0,
        priceProduct: Number.isFinite(priceProduct) ? priceProduct : 0,
        priceBasis: priceData.basis || '',
        offerCount: Number.isFinite(offerCount) ? offerCount : 0,
        siteDiff: typeof siteDiff === 'number' && !isNaN(siteDiff) ? siteDiff : null,
        dealerOffers,
        titleLower,
        dataLink,
        html: clone.outerHTML
      });
    }
    batches.push({ rating: step.rating, items });

    const hasMoreSteps = plan.slice(i + 1).some(nextStep => !ratingState.get(nextStep.rating)?.exhausted);
    if (hasMoreSteps && pacingMs > 0) {
      await sleepAbortable(pacingMs, signal);
    }
  }
  return batches;
}

function serializeCursorState(ratingState) {
  const cursorByRating = {};
  let totalHits = 0;
  for (const [rating, st] of ratingState.entries()) {
    cursorByRating[rating] = {
      nextPage: Number(st.nextPage) || 0,
      nextOffset: Number(st.nextOffset) || 0,
      pageSize: Number(st.pageSize) || 24,
      page0Count: Number(st.page0Count) || 0,
      hits: Number(st.hits) || 0,
      fetchedRaw: Number(st.fetchedRaw) || 0,
      exhausted: Boolean(st.exhausted)
    };
    totalHits += cursorByRating[rating].hits;
  }
  return { cursorByRating, totalHits };
}

export async function refreshCustomFeed(rawProfile, { onProgress, customFetch, pacingMs = FETCH_PACING_MS, origin = null } = {}) {
  if (fetchingFlag) throw new Error('Feed-Abruf läuft bereits');
  const profile = normalizeFeedProfile(rawProfile);
  if (!getCachedCategoryTree()) {
    try { await loadNativeCategoryTree(); } catch {}
  }
  const rootCatalog = getRootCategoryCatalog();
  const ignoredSnap = getIgnoredCatsSnapshot();
  const categoryIndex = getCachedCategoryTree();
  const baseOrigin = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');
  const pageSize = detectDomPageSize();

  const { plan, cpsids, excludedSubcatSlugs } = buildFetchPlan(profile, {
    allRootIds: rootCatalog.map(c => c.id),
    ignoredIds: ignoredSnap?.ids || [],
    categoryIndex
  }, baseOrigin, { pageSize });

  fetchingFlag = true;
  activeFetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const signal = activeFetchController?.signal ?? null;

  try {
    const ratingState = new Map();
    const batches = await executeFeedFetchSteps({
      plan,
      profile,
      cpsids,
      baseOrigin,
      excludedSubcatSlugs,
      ratingState,
      onProgress,
      customFetch,
      pacingMs,
      signal
    });

    const merged = mergeFetchedCards(batches);
    const priceBasis = isShippingPriceActive() ? 's' : 'p';
    const sightingsSummary = recordFeedSightings(
      merged.map(it => ({ pid: it.pid, price: it.price, sources: it.sources })),
      Date.now(),
      priceBasis
    );
    const { cursorByRating, totalHits } = serializeCursorState(ratingState);
    const effectivePageSize = Object.values(cursorByRating).find(c => c?.pageSize > 0)?.pageSize || pageSize;

    const nowTs = Date.now();
    const snapshot = {
      profileId: profile.id,
      feedPage: 0,
      feedGen: nowTs,
      updatedAt: nowTs,
      items: merged,
      totalHits,
      pageSize: effectivePageSize,
      cursorByRating,
      sanitized: true
    };
    clearCustomFeedPageCache(profile.id);
    setCachedFeedPage(profile.id, 0, snapshot);
    await saveCustomFeedSnapshot(snapshot);
    if (isIdbAvailable()) {
      for (let p = 1; p < MAX_CACHED_PAGES_PER_PROFILE; p++) {
        idbDelete(IDB_STORES.FEED_SNAPSHOTS, feedPageIdbKey(profile.id, p));
      }
    }
    logActivity('info', 'custom-feed', `Feed aktualisiert: ${merged.length} Deals (${sightingsSummary.freshCount} neu, ${sightingsSummary.droppedCount} gefallen)`);
    return { snapshot, sightingsSummary };
  } finally {
    fetchingFlag = false;
    activeFetchController = null;
  }
}

export async function loadCustomFeedPage(rawProfile, targetPage, existingSnapshot, { onProgress, customFetch, pacingMs = FETCH_PACING_MS, origin = null } = {}) {
  if (fetchingFlag) throw new Error('Feed-Abruf läuft bereits');
  const profile = normalizeFeedProfile(rawProfile);
  const pageIdx = Math.max(0, Math.floor(Number(targetPage) || 0));

  let cached = getCachedFeedPage(profile.id, pageIdx);
  if (!cached && isIdbAvailable()) {
    const diskPage = await idbGet(IDB_STORES.FEED_SNAPSHOTS, feedPageIdbKey(profile.id, pageIdx));
    const genOk = !existingSnapshot?.feedGen || !diskPage?.feedGen || diskPage.feedGen === existingSnapshot.feedGen;
    if (diskPage && Array.isArray(diskPage.items) && genOk) {
      const normalized = { ...diskPage, profileId: profile.id };
      delete normalized.baseProfileId;
      setCachedFeedPage(profile.id, pageIdx, normalized);
      cached = normalized;
    }
  }
  if (cached) {
    await saveCustomFeedSnapshot(cached);
    return {
      snapshot: cached,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      fromCache: true,
      exhausted: !hasMoreCustomFeedPages(cached, profile)
    };
  }

  if (pageIdx === 0 || !existingSnapshot || !Array.isArray(existingSnapshot.items) || existingSnapshot.items.length === 0) {
    const res = await refreshCustomFeed(rawProfile, { onProgress, customFetch, pacingMs, origin });
    return {
      ...res,
      fromCache: false,
      exhausted: !hasMoreCustomFeedPages(res.snapshot, profile)
    };
  }

  if (!getCachedCategoryTree()) {
    try { await loadNativeCategoryTree(); } catch {}
  }
  const rootCatalog = getRootCategoryCatalog();
  const ignoredSnap = getIgnoredCatsSnapshot();
  const categoryIndex = getCachedCategoryTree();
  const baseOrigin = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');
  const fallbackPageSize = detectDomPageSize();

  const currentPageIdx = Number(existingSnapshot.feedPage) || 0;
  const isForwardStep = pageIdx === currentPageIdx + 1;
  const prevCursors = existingSnapshot.cursorByRating || {};
  const ratingState = new Map();
  const startPageByRating = {};
  const startOffsetByRating = {};
  const skipRatings = new Set();

  for (const rating of profile.ratings) {
    const prev = prevCursors[rating];
    let st;
    if (isForwardStep) {
      const hasOffsetCursor = prev && Number(prev.nextOffset) > 0 && Number(prev.pageSize) > 0;
      st = hasOffsetCursor
        ? {
            nextPage: Number(prev.nextPage) || 1,
            nextOffset: Number(prev.nextOffset),
            pageSize: Number(prev.pageSize),
            page0Count: Number(prev.page0Count) || 0,
            hits: Number(prev.hits) || 0,
            fetchedRaw: Number(prev.fetchedRaw) || 0,
            exhausted: Boolean(prev.exhausted)
          }
        : {
            // Legacy snapshot (pre-o~offset): start at real page 1 instead of skipping unfetched pages.
            nextPage: 1,
            nextOffset: fallbackPageSize,
            pageSize: fallbackPageSize,
            page0Count: Number(prev?.page0Count) || 0,
            hits: Number(prev?.hits) || 0,
            fetchedRaw: Number(prev?.fetchedRaw) || 0,
            exhausted: Boolean(prev?.exhausted)
          };
    } else {
      const startPage = pageIdx * profile.pagesPerSource;
      const ps = Number(prev?.pageSize) || Number(existingSnapshot?.pageSize) || fallbackPageSize;
      const startOffset = startPage * ps;
      st = {
        nextPage: startPage,
        nextOffset: startOffset,
        pageSize: ps,
        page0Count: Number(prev?.page0Count) || 0,
        hits: Number(prev?.hits) || 0,
        fetchedRaw: startOffset,
        exhausted: false
      };
    }
    ratingState.set(rating, st);
    startPageByRating[rating] = st.nextPage;
    startOffsetByRating[rating] = st.nextOffset;
    if (st.exhausted) skipRatings.add(rating);
  }

  if (skipRatings.size >= profile.ratings.length) {
    return {
      snapshot: existingSnapshot,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      fromCache: false,
      exhausted: true,
      empty: true
    };
  }

  const effectiveFallbackPageSize = Object.values(prevCursors).find(c => c?.pageSize > 0)?.pageSize || Number(existingSnapshot?.pageSize) || fallbackPageSize;
  const { plan, cpsids, excludedSubcatSlugs } = buildFetchPlan(profile, {
    allRootIds: rootCatalog.map(c => c.id),
    ignoredIds: ignoredSnap?.ids || [],
    categoryIndex
  }, baseOrigin, { startPageByRating, startOffsetByRating, skipRatings, pageSize: effectiveFallbackPageSize });

  fetchingFlag = true;
  activeFetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const signal = activeFetchController?.signal ?? null;

  try {
    const newBatches = await executeFeedFetchSteps({
      plan,
      profile,
      cpsids,
      baseOrigin,
      excludedSubcatSlugs,
      ratingState,
      onProgress,
      customFetch,
      pacingMs,
      signal
    });

    let pageItems = mergeFetchedCards(newBatches);
    const earlierPages = sessionPageCache.get(profile.id);
    if (earlierPages && earlierPages.size > 0) {
      const seenEarlier = new Set();
      for (const [k, snap] of earlierPages.entries()) {
        if (k < pageIdx && Array.isArray(snap?.items)) {
          for (const it of snap.items) {
            if (it?.pid) seenEarlier.add(String(it.pid));
          }
        }
      }
      if (seenEarlier.size > 0) {
        pageItems = pageItems.filter(it => !seenEarlier.has(String(it.pid)));
      }
    }

    const { cursorByRating, totalHits } = serializeCursorState(ratingState);
    const effectivePageSize = Object.values(cursorByRating).find(c => c?.pageSize > 0)?.pageSize || effectiveFallbackPageSize;

    if (pageItems.length === 0 && !profile.ratings.some(r => !cursorByRating[r]?.exhausted)) {
      const updatedExisting = {
        ...existingSnapshot,
        cursorByRating
      };
      setCachedFeedPage(profile.id, currentPageIdx, updatedExisting);
      await saveCustomFeedSnapshot(updatedExisting);
      return {
        snapshot: updatedExisting,
        sightingsSummary: { freshCount: 0, droppedCount: 0 },
        fromCache: false,
        exhausted: true,
        empty: true
      };
    }

    const priceBasis = isShippingPriceActive() ? 's' : 'p';
    const sightingsSummary = recordFeedSightings(
      pageItems.map(it => ({ pid: it.pid, price: it.price, sources: it.sources })),
      Date.now(),
      priceBasis
    );

    const nowTs = Date.now();
    const snapshot = {
      profileId: profile.id,
      feedPage: pageIdx,
      feedGen: existingSnapshot?.feedGen || existingSnapshot?.updatedAt || nowTs,
      updatedAt: nowTs,
      items: pageItems,
      totalHits: totalHits || existingSnapshot.totalHits || 0,
      pageSize: effectivePageSize,
      cursorByRating,
      sanitized: true
    };
    setCachedFeedPage(profile.id, pageIdx, snapshot);
    await saveCustomFeedSnapshot(snapshot);
    const exhausted = !hasMoreCustomFeedPages(snapshot, profile);
    logActivity('info', 'custom-feed', `Feed-Seite ${pageIdx + 1} geladen: ${pageItems.length} Deals`);
    return { snapshot, sightingsSummary, fromCache: false, exhausted };
  } finally {
    fetchingFlag = false;
    activeFetchController = null;
  }
}

function buildRatingStateFromCursors(profile, prevCursors, fallbackPageSize, { defaultNextPage = 0 } = {}) {
  const ratingState = new Map();
  const startPageByRating = {};
  const startOffsetByRating = {};
  const skipRatings = new Set();

  for (const rating of profile.ratings) {
    const prev = prevCursors?.[rating];
    let st;
    if (prev && typeof prev === 'object') {
      const hasOffsetCursor = Number(prev.nextOffset) > 0 && Number(prev.pageSize) > 0;
      const ps = Number(prev.pageSize) > 0 ? Number(prev.pageSize) : fallbackPageSize;
      const nextPage = hasOffsetCursor ? (Number(prev.nextPage) || 1) : (Number(prev.nextPage) || defaultNextPage);
      const nextOffset = hasOffsetCursor ? Number(prev.nextOffset) : nextPage * ps;
      st = {
        nextPage,
        nextOffset,
        pageSize: ps,
        page0Count: Number(prev.page0Count) || 0,
        hits: Number(prev.hits) || 0,
        fetchedRaw: Number(prev.fetchedRaw) || 0,
        exhausted: Boolean(prev.exhausted)
      };
    } else {
      st = {
        nextPage: defaultNextPage,
        nextOffset: defaultNextPage * fallbackPageSize,
        pageSize: fallbackPageSize,
        page0Count: 0,
        hits: 0,
        fetchedRaw: 0,
        exhausted: false
      };
    }
    ratingState.set(rating, st);
    startPageByRating[rating] = st.nextPage;
    startOffsetByRating[rating] = st.nextOffset;
    if (st.exhausted) skipRatings.add(rating);
  }

  return { ratingState, startPageByRating, startOffsetByRating, skipRatings };
}

function mergeSnapshotItems(existingItems, incomingItems, skipPids = null) {
  const mergedItems = [];
  const byPid = new Map();
  for (const item of existingItems || []) {
    const pid = item?.pid ? String(item.pid) : '';
    if (!pid || byPid.has(pid)) continue;
    const copy = {
      ...item,
      pid,
      sources: Array.isArray(item.sources) ? [...item.sources] : []
    };
    byPid.set(pid, copy);
    mergedItems.push(copy);
  }
  const addedItems = [];
  for (const item of incomingItems || []) {
    const pid = item?.pid ? String(item.pid) : '';
    if (!pid) continue;
    const existing = byPid.get(pid);
    if (existing) {
      for (const s of item.sources || []) {
        if (s && !existing.sources.includes(s)) existing.sources.push(s);
      }
      existing.isDoubleHit = existing.sources.includes('2') && existing.sources.includes('4');
      continue;
    }
    if (skipPids?.has(pid)) continue;
    const copy = {
      ...item,
      pid,
      sources: Array.isArray(item.sources) ? [...item.sources] : [],
      isDoubleHit: Boolean(item.isDoubleHit || (Array.isArray(item.sources) && item.sources.includes('2') && item.sources.includes('4')))
    };
    byPid.set(pid, copy);
    mergedItems.push(copy);
    addedItems.push(copy);
  }
  return { mergedItems, addedItems };
}

export async function loadMoreCustomFeed(rawProfile, existingSnapshot, { onProgress, customFetch, pacingMs = FETCH_PACING_MS, origin = null } = {}) {
  if (fetchingFlag) throw new Error('Feed-Abruf läuft bereits');
  const profile = normalizeFeedProfile(rawProfile);
  if (!existingSnapshot || !Array.isArray(existingSnapshot.items) || existingSnapshot.items.length === 0) {
    const res = await refreshCustomFeed(rawProfile, { onProgress, customFetch, pacingMs, origin });
    return {
      ...res,
      addedCount: res.snapshot.items.length,
      exhausted: !hasMoreCustomFeedPages(res.snapshot, profile)
    };
  }

  if (!getCachedCategoryTree()) {
    try { await loadNativeCategoryTree(); } catch {}
  }
  const rootCatalog = getRootCategoryCatalog();
  const ignoredSnap = getIgnoredCatsSnapshot();
  const categoryIndex = getCachedCategoryTree();
  const baseOrigin = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');
  const fallbackPageSize = Object.values(existingSnapshot.cursorByRating || {}).find(c => c?.pageSize > 0)?.pageSize
    || Number(existingSnapshot?.pageSize)
    || detectDomPageSize();

  const { ratingState, startPageByRating, startOffsetByRating, skipRatings } = buildRatingStateFromCursors(
    profile,
    existingSnapshot.cursorByRating || {},
    fallbackPageSize,
    { defaultNextPage: 1 }
  );

  if (skipRatings.size >= profile.ratings.length) {
    return {
      snapshot: existingSnapshot,
      addedCount: 0,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      exhausted: true
    };
  }

  const { plan, cpsids, excludedSubcatSlugs } = buildFetchPlan(profile, {
    allRootIds: rootCatalog.map(c => c.id),
    ignoredIds: ignoredSnap?.ids || [],
    categoryIndex
  }, baseOrigin, {
    startPageByRating,
    startOffsetByRating,
    skipRatings,
    pageSize: fallbackPageSize,
    pagesOverride: 1
  });

  fetchingFlag = true;
  activeFetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const signal = activeFetchController?.signal ?? null;

  try {
    const newBatches = await executeFeedFetchSteps({
      plan,
      profile,
      cpsids,
      baseOrigin,
      excludedSubcatSlugs,
      ratingState,
      onProgress,
      customFetch,
      pacingMs,
      signal
    });

    const freshItems = mergeFetchedCards(newBatches);
    const pageIdx = Number(existingSnapshot.feedPage) || 0;
    const seenEarlier = new Set();
    const earlierPages = sessionPageCache.get(profile.id);
    if (earlierPages && earlierPages.size > 0 && pageIdx > 0) {
      for (const [k, snap] of earlierPages.entries()) {
        if (k < pageIdx && Array.isArray(snap?.items)) {
          for (const it of snap.items) {
            if (it?.pid) seenEarlier.add(String(it.pid));
          }
        }
      }
    }

    const { mergedItems, addedItems } = mergeSnapshotItems(existingSnapshot.items, freshItems, seenEarlier);
    const { cursorByRating, totalHits } = serializeCursorState(ratingState);
    const effectivePageSize = Object.values(cursorByRating).find(c => c?.pageSize > 0)?.pageSize || fallbackPageSize;

    const priceBasis = isShippingPriceActive() ? 's' : 'p';
    const sightingsSummary = addedItems.length > 0
      ? recordFeedSightings(
          addedItems.map(it => ({ pid: it.pid, price: it.price, sources: it.sources })),
          Date.now(),
          priceBasis
        )
      : { freshCount: 0, droppedCount: 0 };

    const nowTs = Date.now();
    const snapshot = {
      ...existingSnapshot,
      profileId: profile.id,
      feedPage: pageIdx,
      feedGen: existingSnapshot.feedGen || existingSnapshot.updatedAt || nowTs,
      updatedAt: nowTs,
      items: mergedItems,
      totalHits: totalHits || existingSnapshot.totalHits || 0,
      pageSize: effectivePageSize,
      cursorByRating,
      sanitized: true
    };
    setCachedFeedPage(profile.id, pageIdx, snapshot);
    await saveCustomFeedSnapshot(snapshot);
    const exhausted = !hasMoreCustomFeedPages(snapshot, profile);
    logActivity('info', 'custom-feed', `Feed erweitert: +${addedItems.length} Deals (gesamt ${mergedItems.length})`);
    return { snapshot, addedCount: addedItems.length, sightingsSummary, exhausted };
  } finally {
    fetchingFlag = false;
    activeFetchController = null;
  }
}

export async function loadMoreCustomFeedCategory(rawProfile, rootId, existingSnapshot, { onProgress, customFetch, pacingMs = FETCH_PACING_MS, origin = null } = {}) {
  if (fetchingFlag) throw new Error('Feed-Abruf läuft bereits');
  const profile = normalizeFeedProfile(rawProfile);
  const catId = normalizeCatId(rootId);
  if (!catId || !existingSnapshot || !Array.isArray(existingSnapshot.items)) {
    return {
      snapshot: existingSnapshot,
      rootId: catId,
      addedCount: 0,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      exhausted: true
    };
  }

  if (!getCachedCategoryTree()) {
    try { await loadNativeCategoryTree(); } catch {}
  }
  const ignoredSnap = getIgnoredCatsSnapshot();
  const categoryIndex = getCachedCategoryTree();
  const baseOrigin = origin || (typeof location !== 'undefined' && location.origin?.startsWith('http') ? location.origin : 'https://www.toppreise.ch');

  const prevCatState = existingSnapshot.catCursors?.[catId] || null;
  const fallbackPageSize = Object.values(prevCatState?.cursorByRating || {}).find(c => c?.pageSize > 0)?.pageSize
    || Number(existingSnapshot?.pageSize)
    || detectDomPageSize();

  const { ratingState, startPageByRating, startOffsetByRating, skipRatings } = buildRatingStateFromCursors(
    profile,
    prevCatState?.cursorByRating || {},
    fallbackPageSize,
    { defaultNextPage: 0 }
  );

  if (skipRatings.size >= profile.ratings.length) {
    return {
      snapshot: existingSnapshot,
      rootId: catId,
      addedCount: 0,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      exhausted: true
    };
  }

  const scope = resolveSingleCategoryScope(catId, profile, {
    ignoredIds: ignoredSnap?.ids || [],
    categoryIndex
  });
  if (!scope.cpsids.length) {
    return {
      snapshot: existingSnapshot,
      rootId: catId,
      addedCount: 0,
      sightingsSummary: { freshCount: 0, droppedCount: 0 },
      exhausted: true
    };
  }

  const { plan, cpsids, excludedSubcatSlugs } = buildFetchPlan(profile, {}, baseOrigin, {
    cpsidsOverride: scope.cpsids,
    excludedSubcatSlugsOverride: scope.excludedSubcatSlugs,
    startPageByRating,
    startOffsetByRating,
    skipRatings,
    pageSize: fallbackPageSize,
    pagesOverride: 1
  });

  fetchingFlag = true;
  activeFetchController = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const signal = activeFetchController?.signal ?? null;

  try {
    const newBatches = await executeFeedFetchSteps({
      plan,
      profile,
      cpsids,
      baseOrigin,
      excludedSubcatSlugs,
      ratingState,
      onProgress,
      customFetch,
      pacingMs,
      signal
    });

    const freshItems = mergeFetchedCards(newBatches);
    const pageIdx = Number(existingSnapshot.feedPage) || 0;
    const seenEarlier = new Set();
    const earlierPages = sessionPageCache.get(profile.id);
    if (earlierPages && earlierPages.size > 0 && pageIdx > 0) {
      for (const [k, snap] of earlierPages.entries()) {
        if (k < pageIdx && Array.isArray(snap?.items)) {
          for (const it of snap.items) {
            if (it?.pid) seenEarlier.add(String(it.pid));
          }
        }
      }
    }

    let { mergedItems, addedItems } = mergeSnapshotItems(existingSnapshot.items, freshItems, seenEarlier);
    let { cursorByRating: catCursorByRating, totalHits: catTotalHits } = serializeCursorState(ratingState);
    let catExhausted = !profile.ratings.some(r => !catCursorByRating[r]?.exhausted);

    if (!prevCatState && addedItems.length === 0 && !catExhausted) {
      if (pacingMs > 0) {
        await sleepAbortable(pacingMs, signal);
      }
      const nextStartPage = {};
      const nextStartOffset = {};
      const nextSkip = new Set();
      for (const r of profile.ratings) {
        const st = ratingState.get(r);
        if (!st || st.exhausted) {
          nextSkip.add(r);
        } else {
          nextStartPage[r] = st.nextPage;
          nextStartOffset[r] = st.nextOffset;
        }
      }
      if (nextSkip.size < profile.ratings.length) {
        const { plan: nextPlan } = buildFetchPlan(profile, {}, baseOrigin, {
          cpsidsOverride: scope.cpsids,
          excludedSubcatSlugsOverride: scope.excludedSubcatSlugs,
          startPageByRating: nextStartPage,
          startOffsetByRating: nextStartOffset,
          skipRatings: nextSkip,
          pageSize: fallbackPageSize,
          pagesOverride: 1
        });
        const extraBatches = await executeFeedFetchSteps({
          plan: nextPlan,
          profile,
          cpsids,
          baseOrigin,
          excludedSubcatSlugs,
          ratingState,
          onProgress,
          customFetch,
          pacingMs,
          signal
        });
        const extraFresh = mergeFetchedCards(extraBatches);
        const secondMerge = mergeSnapshotItems(mergedItems, extraFresh, seenEarlier);
        mergedItems = secondMerge.mergedItems;
        addedItems = [...addedItems, ...secondMerge.addedItems];
        const serialized2 = serializeCursorState(ratingState);
        catCursorByRating = serialized2.cursorByRating;
        catTotalHits = serialized2.totalHits || catTotalHits;
        catExhausted = !profile.ratings.some(r => !catCursorByRating[r]?.exhausted);
      }
    }

    const priceBasis = isShippingPriceActive() ? 's' : 'p';
    const sightingsSummary = addedItems.length > 0
      ? recordFeedSightings(
          addedItems.map(it => ({ pid: it.pid, price: it.price, sources: it.sources })),
          Date.now(),
          priceBasis
        )
      : { freshCount: 0, droppedCount: 0 };

    const nowTs = Date.now();
    const nextCatCursors = {
      ...(existingSnapshot.catCursors || {}),
      [catId]: {
        cursorByRating: catCursorByRating,
        hits: catTotalHits || prevCatState?.hits || 0,
        exhausted: catExhausted
      }
    };
    const snapshot = {
      ...existingSnapshot,
      profileId: profile.id,
      feedPage: pageIdx,
      feedGen: existingSnapshot.feedGen || existingSnapshot.updatedAt || nowTs,
      updatedAt: nowTs,
      items: mergedItems,
      catCursors: nextCatCursors,
      sanitized: true
    };
    setCachedFeedPage(profile.id, pageIdx, snapshot);
    await saveCustomFeedSnapshot(snapshot);
    logActivity('info', 'custom-feed', `Kategorie ${catId} erweitert: +${addedItems.length} Deals (gesamt ${mergedItems.length})`);
    return { snapshot, rootId: catId, addedCount: addedItems.length, sightingsSummary, exhausted: catExhausted };
  } finally {
    fetchingFlag = false;
    activeFetchController = null;
  }
}
