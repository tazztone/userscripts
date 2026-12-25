/**
 * Custom Deal Feed Virtual Workspace (/produktsuche#tp-feed)
 * Mounts navbar entry pill, isolated feed list container reusing native
 * .Plugin_Product CSS, profile switcher, instant IDB snapshot render,
 * live multi-source refresh, and 1-click "Alle als gesehen" workflow.
 */

import { DEFAULT_FEED_PROFILE, normalizeCatId, normalizeFeedProfile, parseDealerIds } from '../domain/custom-feed.js';
import { getDealerCatalog, getDealerNameMap } from '../features/dealer-catalog.js';
import {
  refreshCustomFeed,
  loadCustomFeedPage,
  loadMoreCustomFeed,
  loadMoreCustomFeedCategory,
  countPendingFetchRequests,
  restoreCustomFeedSnapshot,
  hasMoreCustomFeedPages,
  hasNextCustomFeedPage,
  hasMoreCategoryPages,
  cancelCustomFeedFetch,
  isCustomFeedFetching,
  loadCustomFeedSnapshot,
  deleteCustomFeedSnapshot
} from '../features/custom-feed-fetcher.js';
import { CUSTOM_FEED_RENDER_WINDOW, evaluateFeedPool } from '../features/custom-feed-pool.js';
import { classifySighting, setSightingsChangeListener, formatRelativeAge } from '../state/sightings.js';
import { sanitizeImportedNode, hydrateImportedImages } from '../page/sanitize.js';
import { loadNativeCategoryTree, resolveCardCategory } from '../features/category-tree-model.js';
import { isCustomFeedPage, isSearchPage, isShippingPriceActive, triggerProcessListings, scheduleProcessListings, runWithDomMutationLock, registerFeedPoolProvider } from '../page/adapter.js';
import { isCategoryGroupCollapsed, setCategoryGroupCollapsed } from '../page/sort.js';
import { getProductCards, getCardProductId } from '../page/cards.js';
import { parseNegativeTerms } from '../page/card-filters.js';
import { extractCanonicalPrice } from '../domain/price.js';
import { cancelBatchDealCheck } from '../scanner/scanner.js';
import { openPriceAlarmForProduct } from '../features/price-alarm.js';
import { CONFIG, updateConfig } from '../state/config.js';
import { scanState } from '../state/store.js';
import { showToast } from './toast.js';
import { openCustomFeedConfig, closeCustomFeedConfig } from './custom-feed-config.js';
import { syncFloatingCTA } from './floating-cta.js';

import {
  NAV_FEED_ID,
  FEED_HEADER_ID,
  FEED_LIST_ID,
  FEED_LOAD_MORE_BAR_ID,
  renderNavbarFeedLink,
  renderCustomFeedHeaderView,
  renderLoadMoreBarView,
  cfIconSvg
} from './custom-feed-controls.js';

export { NAV_FEED_ID, FEED_HEADER_ID, FEED_LIST_ID, FEED_LOAD_MORE_BAR_ID };
const PENDING_FEED_KEY = 'tp_pending_custom_feed';
const PENDING_FEED_TTL_MS = 15000;

let nativeListHiddenByUs = null;
let currentSnapshot = null;
let savedDocumentTitle = null;
let unloadListenerBound = false;
let snapshotLoadSeq = 0;
let intentionalFeedExit = false;
let renderWindowSize = CUSTOM_FEED_RENDER_WINDOW;
const mountedNodesByPid = new Map();
let lastPoolEval = null;
let lastBatchPromoteAt = 0;
let activeFetchKind = null;
let activeFetchCatId = null;
let lastFetchProgress = null;
const MAX_FETCH_UNDO_STACK = 10;
let fetchUndoStack = [];

function formatFetchCostPrefix(fetchCount) {
  return `${fetchCount} ${fetchCount === 1 ? 'Abruf' : 'Abrufe'}`;
}

function getCategoryTotalCount(rootId) {
  const catId = normalizeCatId(rootId);
  if (!catId || !lastPoolEval?.visibleEntries) return 0;
  let total = 0;
  for (const entry of lastPoolEval.visibleEntries) {
    const cat = resolveCardCategory(entry.item?.dataLink || '');
    if (cat.rootId === catId) total++;
  }
  return total;
}

function pushFetchUndoEntry(entry) {
  if (!entry?.prevSnapshot) return;
  fetchUndoStack.push(entry);
  if (fetchUndoStack.length > MAX_FETCH_UNDO_STACK) {
    fetchUndoStack.shift();
  }
}

function getCategoryMoreState(rootId, progressOverride = null) {
  const catId = normalizeCatId(rootId);
  if (!isCustomFeedPage() || !catId || !Array.isArray(currentSnapshot?.items) || currentSnapshot.items.length === 0) {
    return { available: false, loading: false, exhausted: false, busy: false, fetchCount: 0, canUndo: false, undoAdded: 0, progress: null };
  }
  const active = getActiveFeedProfile();
  const fetching = isCustomFeedFetching();
  const loading = fetching && activeFetchKind === 'category' && activeFetchCatId === catId;
  const fetchCount = countPendingFetchRequests(currentSnapshot, active, catId);
  const exhausted = fetchCount === 0;
  const topUndo = fetchUndoStack.length > 0 ? fetchUndoStack[fetchUndoStack.length - 1] : null;
  const canUndo = Boolean(!fetching && topUndo && topUndo.kind === 'category' && topUndo.rootId === catId);
  return {
    available: true,
    loading,
    exhausted,
    busy: fetching && !loading,
    fetchCount,
    canUndo,
    undoAdded: canUndo ? (Number(topUndo.addedCount) || 0) : 0,
    progress: loading ? (progressOverride || lastFetchProgress) : null
  };
}

function syncCategoryMoreButtons(progress = null) {
  if (typeof document === 'undefined') return;
  const listWrap = document.getElementById(FEED_LIST_ID);
  if (!listWrap) return;
  for (const btn of listWrap.querySelectorAll('.tp-cat-group-more[data-tp-cat-more]')) {
    const catId = btn.getAttribute('data-tp-cat-more');
    const st = getCategoryMoreState(catId, progress);
    if (!st.available) continue;
    const title = btn.getAttribute('data-tp-cat-title') || '';
    const scopeLabel = title ? `in „${title}“` : 'in dieser Kategorie';
    const label = st.loading
      ? (st.progress ? `Lade (${st.progress.step}/${st.progress.totalSteps}) · Abbrechen` : 'Lade… · Abbrechen')
      : (st.exhausted ? `Alle Deals ${scopeLabel} geladen` : `Weitere Deals ${scopeLabel} laden`);
    const iconName = st.loading ? 'spinner' : (st.exhausted ? 'check' : null);
    const sig = `${iconName || ''}:${label}`;
    if (btn.dataset?.tpCatSig !== sig) {
      if (btn.dataset) btn.dataset.tpCatSig = sig;
      const span = document.createElement('span');
      span.textContent = label;
      btn.innerHTML = iconName ? cfIconSvg(iconName) : '';
      btn.appendChild(span);
    }
    btn.disabled = st.loading ? false : Boolean(st.exhausted || st.busy);
    btn.classList.toggle('tp-cat-more-loading', Boolean(st.loading));
    if (st.loading) {
      btn.title = 'Kategorie-Abruf abbrechen';
    } else if (st.exhausted) {
      btn.title = `Alle verfügbaren Deals ${scopeLabel} geladen`;
    } else {
      btn.title = `${formatFetchCostPrefix(st.fetchCount)} · Weitere Deals ${scopeLabel} laden`;
    }
    const undoBtn = btn.parentElement?.querySelector?.('.tp-cat-group-undo');
    if (undoBtn) {
      undoBtn.hidden = !st.canUndo;
      undoBtn.disabled = !st.canUndo;
    }
  }
}

function isWindowedSnapshotActive() {
  return Boolean(
    isCustomFeedPage() &&
    Array.isArray(currentSnapshot?.items) &&
    currentSnapshot.items.length > CUSTOM_FEED_RENDER_WINDOW
  );
}

function parseWindowItemsIntoNodes(missingItems, alreadySanitized) {
  const out = new Map();
  if (!missingItems.length || typeof DOMParser !== 'function') return out;
  const parser = new DOMParser();
  const wrappedHtml = `<div id="tp-snap-root">${missingItems.map((it, idx) => (it?.html ? `<div data-tp-snap-idx="${idx}">${it.html}</div>` : '')).join('')}</div>`;
  const parsed = parser.parseFromString(wrappedHtml, 'text/html');
  const wrappers = parsed.getElementById('tp-snap-root')?.children || [];
  for (const wrap of Array.from(wrappers)) {
    const idx = parseInt(wrap.getAttribute('data-tp-snap-idx') || '-1', 10);
    const item = missingItems[idx];
    const card = wrap.firstElementChild;
    if (!item || !card) continue;
    const adopted = typeof document.adoptNode === 'function'
      ? document.adoptNode(card)
      : (typeof document.importNode === 'function' ? document.importNode(card, true) : card);
    if (!alreadySanitized) {
      if (sanitizeImportedNode(adopted) === null) continue;
      hydrateImportedImages(adopted);
    }
    adopted.dataset.tpFeedSources = (item.sources || []).join(',');
    if (item.isDoubleHit) adopted.dataset.tpFeedDoubleHit = '1';
    out.set(String(item.pid), adopted);
  }
  return out;
}

function getActiveDealerNames() {
  const ids = parseDealerIds(getActiveFeedProfile().dealerId);
  if (!ids.length) return [];
  const nameMap = getDealerNameMap(getDealerCatalog());
  return ids.map(id => (nameMap.get(id) || '').toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean);
}

export function syncCustomFeedWindow() {
  if (typeof document === 'undefined' || !isWindowedSnapshotActive()) {
    lastPoolEval = null;
    return null;
  }
  const listWrap = document.getElementById(FEED_LIST_ID);
  const row = listWrap?.querySelector('.row') || listWrap;
  if (!row) return null;

  const evalRes = evaluateFeedPool(currentSnapshot.items, {
    useShipping: isShippingPriceActive(),
    termsList: parseNegativeTerms(),
    minOffers: CONFIG.MIN_OFFERS,
    activeStores: getActiveDealerNames()
  });
  lastPoolEval = evalRes;

  // Freeze window order mid-scan: cards paint in place via the scanner patch,
  // and this re-rank/reorder runs once on the final pass (flag cleared).
  // Without this, onBatchProgress re-sorts the list under the running scan.
  if (scanState.isBatchChecking) {
    const frozenCards = Array.from(row.children).filter(ch => ch.classList?.contains('Plugin_Product') || ch.classList?.contains('mixedBrowsingListProduct'));
    if (frozenCards.length > 0) {
      const byPid = new Map(evalRes.visibleEntries.map(entry => [String(entry.pid), entry]));
      const frozenEntries = [];
      for (const card of frozenCards) {
        const pid = getCardProductId(card);
        const entry = pid != null ? byPid.get(String(pid)) : null;
        if (entry) {
          frozenEntries.push(entry);
          byPid.delete(String(pid));
        }
      }
      return {
        active: true,
        renderedCount: frozenCards.length,
        ...evalRes,
        visibleEntries: [...frozenEntries, ...byPid.values()]
      };
    }
  }

  const slice = evalRes.visibleEntries.slice(0, renderWindowSize);
  const missing = [];
  for (const entry of slice) {
    if (!mountedNodesByPid.has(entry.pid)) missing.push(entry.item);
  }
  if (missing.length > 0) {
    const parsedMap = parseWindowItemsIntoNodes(missing, currentSnapshot?.sanitized === true);
    for (const [pid, node] of parsedMap.entries()) {
      mountedNodesByPid.set(pid, node);
    }
  }

  const desiredNodes = [];
  for (const entry of slice) {
    const node = mountedNodesByPid.get(entry.pid);
    if (node) desiredNodes.push(node);
  }

  const currentCards = Array.from(row.children).filter(ch => ch.classList?.contains('Plugin_Product') || ch.classList?.contains('mixedBrowsingListProduct'));
  const desiredSet = new Set(desiredNodes);
  const currentSet = new Set(currentCards);
  const sameOrder = currentCards.length === desiredNodes.length && currentCards.every((c, i) => c === desiredNodes[i]);
  const sameSet = currentCards.length === desiredNodes.length && desiredNodes.every(n => currentSet.has(n));
  if (!sameOrder) {
    const preserveHeaders = CONFIG.CATEGORY_GROUP_ACTIVE === true && row.querySelector?.('.tp-cat-group-header');
    runWithDomMutationLock(() => {
      if (preserveHeaders) {
        if (!sameSet) {
          for (const card of currentCards) {
            if (!desiredSet.has(card)) card.remove();
          }
          const frag = document.createDocumentFragment();
          for (const node of desiredNodes) {
            if (!currentSet.has(node)) frag.appendChild(node);
          }
          if (frag.childNodes.length > 0) row.appendChild(frag);
        }
      } else {
        const frag = document.createDocumentFragment();
        for (const node of desiredNodes) frag.appendChild(node);
        row.replaceChildren(frag);
      }
    });
  }

  return {
    active: true,
    renderedCount: desiredNodes.length,
    ...evalRes
  };
}

export function markIntentionalCustomFeedExit() {
  intentionalFeedExit = true;
}

export function consumeIntentionalCustomFeedExit() {
  const v = intentionalFeedExit;
  intentionalFeedExit = false;
  return v;
}

export function markPendingCustomFeed(opts = {}) {
  try {
    const path = typeof location !== 'undefined' ? `${location.pathname || ''}${location.search || ''}` : '';
    sessionStorage.setItem(PENDING_FEED_KEY, JSON.stringify({
      ts: Date.now(),
      reloadOnly: Boolean(opts?.reloadOnly),
      path
    }));
  } catch {}
}

export function clearPendingCustomFeed() {
  try { sessionStorage.removeItem(PENDING_FEED_KEY); } catch {}
}

export function isPendingCustomFeedFresh(now = Date.now(), navTypeOverride = null) {
  try {
    const raw = sessionStorage.getItem(PENDING_FEED_KEY);
    if (!raw) return false;
    let ts = 0;
    let reloadOnly = false;
    let savedPath = '';
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      ts = Number(parsed?.ts);
      reloadOnly = Boolean(parsed?.reloadOnly);
      savedPath = String(parsed?.path || '');
    } else {
      ts = Number(raw);
    }
    if (!Number.isFinite(ts) || ts <= 0 || now - ts < 0 || now - ts > PENDING_FEED_TTL_MS) {
      sessionStorage.removeItem(PENDING_FEED_KEY);
      return false;
    }
    if (reloadOnly) {
      const currentPath = typeof location !== 'undefined' ? `${location.pathname || ''}${location.search || ''}` : '';
      if (savedPath && currentPath !== savedPath) return false;
      const navType = navTypeOverride ?? (typeof performance !== 'undefined'
        ? performance.getEntriesByType?.('navigation')?.[0]?.type
        : null);
      if (navType && navType !== 'reload') return false;
    }
    return true;
  } catch {}
  return false;
}

export function getFeedProfiles() {
  const stored = Array.isArray(CONFIG.CUSTOM_FEED_PROFILES) ? CONFIG.CUSTOM_FEED_PROFILES : [];
  if (stored.length > 0) return stored.map(normalizeFeedProfile);
  return [normalizeFeedProfile(DEFAULT_FEED_PROFILE)];
}

export function getActiveFeedProfile() {
  const profiles = getFeedProfiles();
  const activeId = CONFIG.CUSTOM_FEED_ACTIVE_ID || 'default';
  return profiles.find(p => p.id === activeId) || profiles[0];
}

function saveFeedProfiles(profiles, activeId) {
  updateConfig('CUSTOM_FEED_PROFILES', profiles);
  if (activeId) updateConfig('CUSTOM_FEED_ACTIVE_ID', activeId);
}

export function ensureNavbarFeedLink() {
  return renderNavbarFeedLink({
    onBeforeExit: () => {
      clearPendingCustomFeed();
      markIntentionalCustomFeedExit();
    },
    onBeforeEnter: () => markPendingCustomFeed()
  });
}

export function computeVisibleFeedCounts(listRoot, snapshot = currentSnapshot, precomputedCards = null) {
  let fresh = 0;
  let dropped = 0;
  let filtered = 0;
  const visiblePids = [];
  if (!listRoot && !precomputedCards) {
    return { fresh, dropped, filtered, visible: 0, visiblePids };
  }
  const priceByPid = new Map();
  for (const it of snapshot?.items || []) {
    if (it?.pid) priceByPid.set(String(it.pid), Number(it.price) || 0);
  }
  const cards = Array.isArray(precomputedCards) ? precomputedCards : getProductCards(listRoot);
  for (const card of cards) {
    if (card.classList?.contains('tp-filtered')) {
      filtered++;
      continue;
    }
    const pid = getCardProductId(card);
    if (!pid) continue;
    const pidStr = String(pid);
    const price = priceByPid.has(pidStr) ? priceByPid.get(pidStr) : (extractCanonicalPrice(card)?.price || 0);
    const st = classifySighting(pidStr, price);
    if (st === 'dropped') dropped++;
    else if (st === 'new') fresh++;
    visiblePids.push(pidStr);
  }
  return { fresh, dropped, filtered, visible: visiblePids.length, visiblePids };
}

export function renderCustomFeedHeader(progress = null, opts = null) {
  if (typeof document === 'undefined') return;
  const profiles = getFeedProfiles();
  const active = getActiveFeedProfile();
  const counts = opts?.counts || computeVisibleFeedCounts(document.getElementById(FEED_LIST_ID), currentSnapshot, opts?.cards || null);
  const actions = {
    getProfiles: getFeedProfiles,
    getActiveProfile: getActiveFeedProfile,
    getCurrentPage: () => Number(currentSnapshot?.feedPage) || 0,
    onSelectProfile: pid => {
      if (!pid || pid === getActiveFeedProfile().id) return;
      cancelCustomFeedFetch();
      cancelBatchDealCheck();
      updateConfig('CUSTOM_FEED_ACTIVE_ID', pid);
      loadActiveProfileSnapshot();
    },
    onRefresh: () => triggerCustomFeedRefresh(),
    onGoToPage: page => triggerCustomFeedPage(page),
    onRenderHeader: () => renderCustomFeedHeader(),
    onCreateProfileSave: saved => {
      const latest = getFeedProfiles();
      saveFeedProfiles([...latest, saved], saved.id);
      renderCustomFeedHeader();
      triggerCustomFeedRefresh();
    },
    onEditProfileSave: saved => {
      const latest = getFeedProfiles();
      const nextList = latest.map(p => (p.id === saved.id ? saved : p));
      saveFeedProfiles(nextList, saved.id);
      renderCustomFeedHeader();
      triggerCustomFeedRefresh();
    },
    onDeleteProfile: delId => {
      cancelCustomFeedFetch();
      cancelBatchDealCheck();
      deleteCustomFeedSnapshot(delId).catch(() => {});
      const latest = getFeedProfiles();
      const remaining = latest.filter(p => p.id !== delId);
      const fallback = remaining.length ? remaining : [normalizeFeedProfile(DEFAULT_FEED_PROFILE)];
      saveFeedProfiles(fallback, fallback[0].id);
      loadActiveProfileSnapshot();
    }
  };
  renderCustomFeedHeaderView({
    snapshot: currentSnapshot,
    profiles,
    activeProfile: active,
    counts,
    progress,
    actions
  });
  renderLoadMoreBarView({
    snapshot: currentSnapshot,
    activeProfile: active,
    lastPoolEval,
    renderWindowSize,
    isWindowed: Boolean(isWindowedSnapshotActive() && lastPoolEval),
    activeFetchKind,
    progress,
    onShowMoreWindow: () => {
      renderWindowSize += CUSTOM_FEED_RENDER_WINDOW;
      triggerProcessListings();
    },
    onShowAllWindow: () => {
      renderWindowSize = Math.max(renderWindowSize, currentSnapshot?.items?.length || CUSTOM_FEED_RENDER_WINDOW);
      triggerProcessListings();
    },
    onGoToPage: page => triggerCustomFeedPage(page),
    onRenderHeader: () => renderCustomFeedHeader()
  });
  syncCategoryMoreButtons(progress);
  syncFloatingCTA();
}

export function renderSnapshotIntoFeedList(snapshot) {
  if (typeof document === 'undefined') return 0;
  const listWrap = document.getElementById(FEED_LIST_ID);
  if (!listWrap) return 0;
  const row = listWrap.querySelector('.row') || listWrap;
  cancelBatchDealCheck();
  currentSnapshot = snapshot || null;
  renderWindowSize = CUSTOM_FEED_RENDER_WINDOW;
  fetchUndoStack = [];
  mountedNodesByPid.clear();
  lastPoolEval = null;

  const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
  if (items.length === 0) {
    runWithDomMutationLock(() => {
      row.innerHTML = `<div class="tp-cf-empty"><span>Noch keine Deals geladen.</span><button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cf-empty-load-btn">${cfIconSvg('refresh')}<span>Feed laden</span></button></div>`;
      row.querySelector('#tp-cf-empty-load-btn')?.addEventListener('click', () => triggerCustomFeedRefresh());
    });
    renderCustomFeedHeader();
    triggerProcessListings();
    return 0;
  }

  if (items.length > CUSTOM_FEED_RENDER_WINDOW) {
    triggerProcessListings();
    return Math.min(renderWindowSize, items.length);
  }

  const frag = document.createDocumentFragment();
  const parser = typeof DOMParser === 'function' ? new DOMParser() : null;
  let rendered = 0;

  if (parser) {
    const wrappedHtml = `<div id="tp-snap-root">${items.map((it, idx) => (it?.html ? `<div data-tp-snap-idx="${idx}">${it.html}</div>` : '')).join('')}</div>`;
    const parsed = parser.parseFromString(wrappedHtml, 'text/html');
    const wrappers = parsed.getElementById('tp-snap-root')?.children || [];
    const alreadySanitized = snapshot?.sanitized === true;
    for (const wrap of Array.from(wrappers)) {
      const idx = parseInt(wrap.getAttribute('data-tp-snap-idx') || '-1', 10);
      const item = items[idx];
      const card = wrap.firstElementChild;
      if (!item || !card) continue;
      const adopted = typeof document.adoptNode === 'function'
        ? document.adoptNode(card)
        : (typeof document.importNode === 'function' ? document.importNode(card, true) : card);
      if (!alreadySanitized) {
        if (sanitizeImportedNode(adopted) === null) continue;
        hydrateImportedImages(adopted);
      }
      adopted.dataset.tpFeedSources = (item.sources || []).join(',');
      if (item.isDoubleHit) adopted.dataset.tpFeedDoubleHit = '1';
      frag.appendChild(adopted);
      rendered++;
    }
  }

  runWithDomMutationLock(() => row.replaceChildren(frag));
  triggerProcessListings();
  return rendered;
}

async function loadActiveProfileSnapshot() {
  const seq = ++snapshotLoadSeq;
  const active = getActiveFeedProfile();
  const snap = await loadCustomFeedSnapshot(active.id);
  if (seq !== snapshotLoadSeq || getActiveFeedProfile().id !== active.id || !isCustomFeedPage()) return;
  renderSnapshotIntoFeedList(snap);
  if (!snap && isCustomFeedPage() && !isCustomFeedFetching()) {
    renderCustomFeedHeader();
  }
}

function applyAppendedSnapshot(snapshot, { addedCount = 0, expandCategoryId = null } = {}) {
  if (typeof document === 'undefined' || !snapshot) return;
  const listWrap = document.getElementById(FEED_LIST_ID);
  const row = listWrap?.querySelector('.row') || listWrap;
  if (!row) return;

  currentSnapshot = snapshot;
  if (expandCategoryId) {
    setCategoryGroupCollapsed(expandCategoryId, false);
  }

  const items = Array.isArray(snapshot.items) ? snapshot.items : [];
  const itemByPid = new Map(items.map(it => [String(it.pid), it]));

  // Sync sources/double-hit markers on any already-mounted cards.
  const existingDomCards = getProductCards(row);
  const existingPids = new Set();
  for (const card of existingDomCards) {
    const pid = getCardProductId(card);
    if (!pid) continue;
    const pidStr = String(pid);
    existingPids.add(pidStr);
    if (!mountedNodesByPid.has(pidStr)) mountedNodesByPid.set(pidStr, card);
    const it = itemByPid.get(pidStr);
    if (it) {
      card.dataset.tpFeedSources = (it.sources || []).join(',');
      if (it.isDoubleHit) card.dataset.tpFeedDoubleHit = '1';
    }
  }

  if (items.length > CUSTOM_FEED_RENDER_WINDOW) {
    const evalRes = evaluateFeedPool(items, {
      useShipping: isShippingPriceActive(),
      termsList: parseNegativeTerms(),
      minOffers: CONFIG.MIN_OFFERS
    });
    if (expandCategoryId) {
      if (evalRes.visibleEntries.length > renderWindowSize) {
        const step = Math.max(Number(addedCount) || 0, 24);
        renderWindowSize = Math.min(evalRes.visibleEntries.length, renderWindowSize + step);
      }
    } else if (addedCount > 0 && evalRes.visibleEntries.length > renderWindowSize) {
      renderWindowSize = Math.min(evalRes.visibleEntries.length, renderWindowSize + addedCount);
    }
    triggerProcessListings();
    return;
  }

  const missing = items.filter(it => it?.pid && !existingPids.has(String(it.pid)));
  if (missing.length > 0) {
    const parsedMap = parseWindowItemsIntoNodes(missing, snapshot?.sanitized === true);
    if (parsedMap.size > 0) {
      const frag = document.createDocumentFragment();
      for (const it of missing) {
        const node = parsedMap.get(String(it.pid));
        if (node) {
          mountedNodesByPid.set(String(it.pid), node);
          frag.appendChild(node);
        }
      }
      runWithDomMutationLock(() => row.appendChild(frag));
    }
  }
  triggerProcessListings();
}

export async function triggerCustomFeedRefresh({ onStart, onProgress, onEnd, customFetch } = {}) {
  if (isCustomFeedFetching()) {
    showToast('Feed wird bereits aktualisiert');
    return null;
  }
  const active = getActiveFeedProfile();
  activeFetchKind = 'refresh';
  activeFetchCatId = null;
  lastFetchProgress = null;
  onStart?.();
  renderCustomFeedHeader();
  showToast(`🔄 Lade „${active.name}“…`);

  let syncedHeader = false;
  try {
    const res = await refreshCustomFeed(active, {
      customFetch,
      onProgress: prog => {
        lastFetchProgress = prog;
        renderCustomFeedHeader(prog);
        onProgress?.(prog);
      }
    });
    if (!isCustomFeedPage() || getActiveFeedProfile().id !== active.id) return res;
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    renderSnapshotIntoFeedList(res.snapshot);
    syncedHeader = true;
    const { freshCount, droppedCount } = res.sightingsSummary;
    const msg = freshCount > 0 || droppedCount > 0
      ? `✨ ${res.snapshot.items.length} Deals (${freshCount} neu, ${droppedCount} gefallen)`
      : `✓ ${res.snapshot.items.length} Deals aktualisiert (keine neuen)`;
    showToast(msg);
    return res;
  } catch (err) {
    if (!err?.cancelled) {
      showToast(`Feed-Abruf fehlgeschlagen (${err?.message || 'Fehler'})`);
    }
    return null;
  } finally {
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (!syncedHeader) renderCustomFeedHeader();
    onEnd?.();
  }
}

export async function triggerCustomFeedPage(targetPage, { onStart, onProgress, onEnd, customFetch, scrollTop = true } = {}) {
  if (isCustomFeedFetching()) {
    showToast('Feed wird bereits aktualisiert');
    return null;
  }
  if (!currentSnapshot?.items?.length) {
    return triggerCustomFeedRefresh({ onStart, onProgress, onEnd, customFetch });
  }
  const active = getActiveFeedProfile();
  const currentPageIdx = Number(currentSnapshot?.feedPage) || 0;
  const pageIdx = Math.max(0, Math.floor(Number(targetPage) || 0));
  if (pageIdx === currentPageIdx) return null;
  if (pageIdx > currentPageIdx && !hasNextCustomFeedPage(currentSnapshot, active)) {
    showToast('Alle verfügbaren Seiten bereits geladen');
    return null;
  }
  activeFetchKind = 'page';
  activeFetchCatId = null;
  lastFetchProgress = null;
  onStart?.();
  renderCustomFeedHeader();

  let syncedHeader = false;
  try {
    const res = await loadCustomFeedPage(active, pageIdx, currentSnapshot, {
      customFetch,
      onProgress: prog => {
        lastFetchProgress = prog;
        renderCustomFeedHeader(prog);
        onProgress?.(prog);
      }
    });
    if (!isCustomFeedPage() || getActiveFeedProfile().id !== active.id) return res;
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    renderSnapshotIntoFeedList(res.snapshot);
    syncedHeader = true;
    if (scrollTop && typeof document !== 'undefined') {
      const hdr = document.getElementById(FEED_HEADER_ID);
      if (hdr?.getBoundingClientRect && hdr.getBoundingClientRect().top < 0) {
        hdr.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      }
    }
    if (res.empty) {
      showToast('Alle verfügbaren Seiten erreicht');
    } else if (!res.fromCache) {
      showToast(`✨ Seite ${pageIdx + 1} · ${res.snapshot.items.length} Deals`);
    }
    return res;
  } catch (err) {
    if (!err?.cancelled) {
      showToast(`Seitenwechsel fehlgeschlagen (${err?.message || 'Fehler'})`);
    }
    return null;
  } finally {
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (!syncedHeader) renderCustomFeedHeader();
    onEnd?.();
  }
}

export async function undoLastCustomFeedFetch() {
  if (isCustomFeedFetching() || fetchUndoStack.length === 0) return false;
  const entry = fetchUndoStack.pop();
  if (!entry?.prevSnapshot) return false;
  cancelBatchDealCheck();

  const restored = entry.prevSnapshot;
  currentSnapshot = restored;
  renderWindowSize = Number.isFinite(entry.prevRenderWindowSize)
    ? entry.prevRenderWindowSize
    : CUSTOM_FEED_RENDER_WINDOW;

  if (entry.kind === 'category' && entry.rootId && typeof entry.prevCollapsed === 'boolean') {
    setCategoryGroupCollapsed(entry.rootId, entry.prevCollapsed);
  }

  const validItems = Array.isArray(restored.items) ? restored.items : [];
  const itemByPid = new Map(validItems.map(it => [String(it.pid), it]));

  for (const pid of Array.from(mountedNodesByPid.keys())) {
    if (!itemByPid.has(pid)) mountedNodesByPid.delete(pid);
  }

  if (typeof document !== 'undefined') {
    const listWrap = document.getElementById(FEED_LIST_ID);
    const row = listWrap?.querySelector('.row') || listWrap;
    if (row) {
      runWithDomMutationLock(() => {
        const keptPids = new Set();
        for (const card of getProductCards(row)) {
          const pid = getCardProductId(card);
          const pidStr = pid ? String(pid) : '';
          if (!pidStr || !itemByPid.has(pidStr)) {
            card.remove();
          } else {
            keptPids.add(pidStr);
            const it = itemByPid.get(pidStr);
            card.dataset.tpFeedSources = (it.sources || []).join(',');
            if (it.isDoubleHit) card.dataset.tpFeedDoubleHit = '1';
            else delete card.dataset.tpFeedDoubleHit;
          }
        }
        // When undoing across the 60-item window boundary back to <= 60 items,
        // re-mount any original items that were evicted while windowed.
        if (!isWindowedSnapshotActive()) {
          const missingItems = validItems.filter(it => it?.pid && !keptPids.has(String(it.pid)));
          if (missingItems.length > 0) {
            const parsedMap = parseWindowItemsIntoNodes(missingItems, restored?.sanitized === true);
            const frag = document.createDocumentFragment();
            for (const it of missingItems) {
              const pidStr = String(it.pid);
              const node = parsedMap.get(pidStr);
              if (node) {
                mountedNodesByPid.set(pidStr, node);
                frag.appendChild(node);
              }
            }
            if (frag.childNodes.length > 0) row.appendChild(frag);
          }
        }
      });
    }
  }

  restoreCustomFeedSnapshot(restored).catch(() => {});
  triggerProcessListings();
  const msg = entry.addedCount > 0
    ? `↩ Rückgängig: ${entry.addedCount} Deals entfernt`
    : '↩ Letzter Abruf rückgängig gemacht';
  showToast(msg);
  return true;
}

export async function triggerCustomFeedLoadMore({ onStart, onProgress, onEnd, customFetch } = {}) {
  if (isCustomFeedFetching()) {
    showToast('Feed wird bereits aktualisiert');
    return null;
  }
  if (!currentSnapshot?.items?.length) {
    return triggerCustomFeedRefresh({ onStart, onProgress, onEnd, customFetch });
  }
  const active = getActiveFeedProfile();
  if (!hasMoreCustomFeedPages(currentSnapshot, active)) {
    showToast('Alle verfügbaren Deals bereits geladen');
    return null;
  }
  const prevSnapshot = currentSnapshot;
  const prevRenderWindowSize = renderWindowSize;
  activeFetchKind = 'append';
  activeFetchCatId = null;
  lastFetchProgress = null;
  onStart?.();
  renderCustomFeedHeader();

  let syncedHeader = false;
  try {
    const res = await loadMoreCustomFeed(active, prevSnapshot, {
      customFetch,
      onProgress: prog => {
        lastFetchProgress = prog;
        renderCustomFeedHeader(prog);
        onProgress?.(prog);
      }
    });
    if (!isCustomFeedPage() || getActiveFeedProfile().id !== active.id) return res;
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (res.snapshot && res.snapshot !== prevSnapshot) {
      pushFetchUndoEntry({
        kind: 'append',
        rootId: null,
        label: active.name,
        addedCount: res.addedCount,
        prevSnapshot,
        prevRenderWindowSize
      });
    }
    applyAppendedSnapshot(res.snapshot, { addedCount: res.addedCount });
    syncedHeader = true;
    if (res.addedCount > 0) {
      showToast(`✨ +${res.addedCount} Deals geladen (${res.snapshot.items.length} gesamt)`, {
        actionLabel: '↩ Rückgängig',
        onAction: () => { undoLastCustomFeedFetch(); }
      });
    } else if (res.exhausted) {
      showToast('Alle verfügbaren Deals erreicht');
    } else {
      showToast('Keine neuen Deals in diesem Abschnitt (weitere verfügbar)', {
        actionLabel: '↩ Rückgängig',
        onAction: () => { undoLastCustomFeedFetch(); }
      });
    }
    return res;
  } catch (err) {
    if (!err?.cancelled) {
      showToast(`Nachladen fehlgeschlagen (${err?.message || 'Fehler'})`);
    }
    return null;
  } finally {
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (!syncedHeader) renderCustomFeedHeader();
    onEnd?.();
  }
}

export async function triggerCustomFeedCategoryMore(rootId, rootTitle = '', { onStart, onProgress, onEnd, customFetch } = {}) {
  const catId = normalizeCatId(rootId);
  if (!catId || !currentSnapshot?.items?.length) return null;
  if (isCustomFeedFetching()) {
    if (activeFetchKind === 'category' && activeFetchCatId === catId) {
      cancelCustomFeedFetch();
      renderCustomFeedHeader();
      showToast('Kategorie-Abruf abgebrochen');
      return null;
    }
    showToast('Feed wird bereits aktualisiert');
    return null;
  }
  const active = getActiveFeedProfile();
  const label = rootTitle || catId;
  if (!hasMoreCategoryPages(currentSnapshot, active, catId)) {
    showToast(`Alle Deals in „${label}“ bereits geladen`);
    return null;
  }
  const prevSnapshot = currentSnapshot;
  const prevRenderWindowSize = renderWindowSize;
  const prevCollapsed = isCategoryGroupCollapsed(catId);
  activeFetchKind = 'category';
  activeFetchCatId = catId;
  lastFetchProgress = null;
  onStart?.();
  renderCustomFeedHeader();

  let syncedHeader = false;
  try {
    const res = await loadMoreCustomFeedCategory(active, catId, prevSnapshot, {
      customFetch,
      onProgress: prog => {
        lastFetchProgress = prog;
        renderCustomFeedHeader(prog);
        onProgress?.(prog);
      }
    });
    if (!isCustomFeedPage() || getActiveFeedProfile().id !== active.id) return res;
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (res.snapshot && res.snapshot !== prevSnapshot) {
      pushFetchUndoEntry({
        kind: 'category',
        rootId: catId,
        label,
        addedCount: res.addedCount,
        prevSnapshot,
        prevRenderWindowSize,
        prevCollapsed
      });
    }
    applyAppendedSnapshot(res.snapshot, {
      addedCount: res.addedCount,
      expandCategoryId: res.addedCount > 0 ? catId : null
    });
    syncedHeader = true;
    if (res.addedCount > 0) {
      showToast(`✨ +${res.addedCount} Deals in „${label}“`, {
        actionLabel: '↩ Rückgängig',
        onAction: () => { undoLastCustomFeedFetch(); }
      });
    } else if (res.exhausted) {
      showToast(`Alle Deals in „${label}“ geladen`);
    } else {
      showToast(`Keine neuen Deals in „${label}“ (weitere verfügbar)`, {
        actionLabel: '↩ Rückgängig',
        onAction: () => { undoLastCustomFeedFetch(); }
      });
    }
    return res;
  } catch (err) {
    if (!err?.cancelled) {
      showToast(`Kategorie-Abruf fehlgeschlagen (${err?.message || 'Fehler'})`);
    }
    return null;
  } finally {
    activeFetchKind = null;
    activeFetchCatId = null;
    lastFetchProgress = null;
    if (!syncedHeader) renderCustomFeedHeader();
    onEnd?.();
  }
}

export function mountCustomFeedView({ deferSnapshot = false } = {}) {
  if (typeof document === 'undefined') return false;
  if (savedDocumentTitle === null) savedDocumentTitle = document.title;
  document.documentElement.classList.add('tp-custom-feed-active');
  ensureNavbarFeedLink();

  const nativeList = document.querySelector('.Plugin_MixedBrowsingList');
  if (nativeList && !nativeList.classList.contains('d-none')) {
    nativeList.classList.add('d-none');
    nativeListHiddenByUs = nativeList;
  }

  const host = document.querySelector('.f_browsingListContainer') || document.getElementById('tpMain') || document.body;
  if (!document.getElementById(FEED_HEADER_ID)) {
    const header = document.createElement('div');
    header.id = FEED_HEADER_ID;
    host.insertBefore(header, host.firstElementChild);
  }
  if (!document.getElementById(FEED_LIST_ID)) {
    const listWrap = document.createElement('div');
    listWrap.id = FEED_LIST_ID;
    listWrap.className = 'standardList list container';
    listWrap.innerHTML = '<div class="row"></div>';
    // Capture-phase guard on imported cards: route native alarm bells through
    // fetched dialog flow and block bare href="#" clicks from clobbering #tp-feed.
    listWrap.addEventListener('click', e => {
      const target = e.target;
      if (!target || typeof target.closest !== 'function') return;
      if (target.closest('.tp-alarm-cog, .tp-review-search-btn')) return;
      const alarmLink = target.closest('.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog, .Plugin_NewInfoMailButton a[href*="NewInfoMail"], .Plugin_NewInfoMailButton a[href*="infomail"]');
      if (alarmLink) {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation?.();
        const card = alarmLink.closest('.Plugin_Product, .mixedBrowsingListProduct');
        const pid = getCardProductId(card) || alarmLink.closest('.Plugin_NewInfoMailButton')?.getAttribute('data-prod-id');
        if (pid) openPriceAlarmForProduct(pid, card);
        return;
      }
      const hashLink = target.closest('a[href="#"], a[href=""]');
      if (hashLink) e.preventDefault();
    }, true);
    const header = document.getElementById(FEED_HEADER_ID);
    if (header && header.parentElement === host) {
      header.insertAdjacentElement('afterend', listWrap);
    } else {
      host.appendChild(listWrap);
    }
  }

  if (!unloadListenerBound && typeof window !== 'undefined') {
    unloadListenerBound = true;
    window.addEventListener('beforeunload', () => {
      if (isCustomFeedPage()) markPendingCustomFeed({ reloadOnly: true });
    });
  }

  registerFeedPoolProvider({
    isWindowed: isWindowedSnapshotActive,
    syncWindow: syncCustomFeedWindow,
    getActiveDealerNames,
    getMountedCardByPid: pid => {
      const node = mountedNodesByPid.get(String(pid));
      return node?.isConnected ? node : null;
    },
    getScanTargets: () => {
      if (!isWindowedSnapshotActive()) return [];
      const evalRes = evaluateFeedPool(currentSnapshot.items, {
        useShipping: isShippingPriceActive(),
        termsList: parseNegativeTerms(),
        minOffers: CONFIG.MIN_OFFERS,
        activeStores: getActiveDealerNames()
      });
      lastPoolEval = evalRes;
      return evalRes.scanTargets;
    },
    onBatchProgress: () => {
      if (!isWindowedSnapshotActive()) return;
      const now = Date.now();
      if (now - lastBatchPromoteAt < 1500) return;
      lastBatchPromoteAt = now;
      triggerProcessListings();
    },
    getCategoryMoreState: rootId => getCategoryMoreState(rootId),
    getCategoryTotalCount: rootId => getCategoryTotalCount(rootId),
    loadMoreCategory: (rootId, rootTitle) => triggerCustomFeedCategoryMore(rootId, rootTitle),
    undoLastFetch: () => undoLastCustomFeedFetch(),
    refreshFeed: opts => triggerCustomFeedRefresh(opts),
    cancelRefresh: () => {
      cancelCustomFeedFetch();
      renderCustomFeedHeader();
    },
    isRefreshing: () => isCustomFeedFetching(),
    getRefreshProgress: () => lastFetchProgress
  });

  setSightingsChangeListener(() => {
    if (isCustomFeedPage()) scheduleProcessListings();
  });
  renderCustomFeedHeader();
  if (!deferSnapshot) {
    loadNativeCategoryTree().catch(() => {});
    loadActiveProfileSnapshot();
  }
  return true;
}

export function unmountCustomFeedView() {
  if (typeof document === 'undefined') return;
  registerFeedPoolProvider(null);
  setSightingsChangeListener(null);
  closeCustomFeedConfig();
  currentSnapshot = null;
  lastPoolEval = null;
  activeFetchKind = null;
  activeFetchCatId = null;
  lastFetchProgress = null;
  fetchUndoStack = [];
  mountedNodesByPid.clear();
  renderWindowSize = CUSTOM_FEED_RENDER_WINDOW;
  snapshotLoadSeq++;
  document.documentElement.classList.remove('tp-custom-feed-active');
  if (nativeListHiddenByUs) {
    nativeListHiddenByUs.classList.remove('d-none');
    nativeListHiddenByUs = null;
  }
  document.getElementById(FEED_HEADER_ID)?.remove();
  document.getElementById(FEED_LIST_ID)?.remove();
  if (document.getElementById(NAV_FEED_ID)) {
    ensureNavbarFeedLink();
  }
  if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}
