/**
 * Custom Deal Feed Virtual Workspace (/produktsuche#tp-feed)
 * Mounts navbar entry pill, isolated feed list container reusing native
 * .Plugin_Product CSS, profile switcher, instant IDB snapshot render,
 * live multi-source refresh, and 1-click "Alle als gesehen" workflow.
 */

import { DEFAULT_FEED_PROFILE, normalizeCatId, normalizeFeedProfile } from '../domain/custom-feed.js';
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
import { showToast } from './toast.js';
import { openCustomFeedConfig, closeCustomFeedConfig } from './custom-feed-config.js';

export const NAV_FEED_ID = 'tp-nav-custom-feed';
export const FEED_HEADER_ID = 'tp-custom-feed-header';
export const FEED_LIST_ID = 'tp-custom-feed-list';
export const FEED_LOAD_MORE_BAR_ID = 'tp-cf-load-more-bar';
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

function formatMoreLabel(fetchCount) {
  return fetchCount > 0 ? `+ Mehr (${fetchCount})` : '+ Mehr';
}

function formatFetchCostPrefix(fetchCount) {
  return `${fetchCount} ${fetchCount === 1 ? 'Abruf' : 'Abrufe'}`;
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
    const label = st.loading
      ? (st.progress ? `⏳ ${st.progress.step}/${st.progress.totalSteps}` : '⏳ …')
      : (st.exhausted ? '✓ Alle' : formatMoreLabel(st.fetchCount));
    if (btn.textContent !== label) btn.textContent = label;
    btn.disabled = st.loading ? false : Boolean(st.exhausted || st.busy);
    btn.classList.toggle('tp-cat-more-loading', Boolean(st.loading));
    if (st.loading) {
      btn.title = 'Kategorie-Abruf abbrechen';
    } else if (st.exhausted) {
      btn.title = 'Alle verfügbaren Deals dieser Kategorie geladen';
    } else {
      btn.title = `${formatFetchCostPrefix(st.fetchCount)} · Weitere Deals dieser Kategorie laden`;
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
    minOffers: CONFIG.MIN_OFFERS
  });
  lastPoolEval = evalRes;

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
  if (typeof document === 'undefined') return null;
  let link = document.getElementById(NAV_FEED_ID);
  if (!link) {
    link = document.createElement('a');
    link.id = NAV_FEED_ID;
    link.href = '/produktsuche#tp-feed';
    link.textContent = '✨ Mein Feed';
    link.title = 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
    link.addEventListener('click', e => {
      if (isCustomFeedPage()) {
        e.preventDefault();
        clearPendingCustomFeed();
        markIntentionalCustomFeedExit();
        if (typeof location !== 'undefined') location.hash = '';
      } else if (isSearchPage()) {
        e.preventDefault();
        if (typeof location !== 'undefined') location.hash = '#tp-feed';
      } else {
        markPendingCustomFeed();
      }
    });
    const host =
      document.querySelector('#Plugin_MainHead .Plugin_ProductHistoryDropdownArea')?.parentElement ||
      document.querySelector('.Plugin_MainHead .row') ||
      document.querySelector('#Plugin_MainHead') ||
      document.querySelector('#Plugin_CategoryMenu') ||
      document.body;
    if (host && host !== document.body) {
      host.appendChild(link);
    }
  }
  const active = isCustomFeedPage();
  link.classList.toggle('tp-nav-active', active);
  link.textContent = active ? '✨ Mein Feed · ✕' : '✨ Mein Feed';
  link.title = active
    ? 'Zurück zur normalen Produktsuche'
    : 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
  return link;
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

function ensureHeaderSkeleton(header) {
  if (header.dataset.tpCfBound === '1') return;
  header.dataset.tpCfBound = '1';
  header.innerHTML = `
    <div class="tp-cf-left">
      <select id="tp-cf-profile-select" class="tp-cf-profile-select" aria-label="Feed-Profil" title="Aktives Feed-Profil wechseln" hidden></select>
      <button type="button" class="tp-cf-btn" id="tp-cf-cfg-btn" title="Aktiven Feed konfigurieren" aria-label="Aktiven Feed konfigurieren"><span aria-hidden="true">⚙️</span><span id="tp-cf-cfg-name" class="tp-cf-cfg-name"></span></button>
    </div>
    <div class="tp-cf-status">
      <span id="tp-cf-stat-new" class="tp-cf-stat-new"></span>
      <span>·</span>
      <span id="tp-cf-stat-drop" class="tp-cf-stat-drop"></span>
      <span>·</span>
      <span id="tp-cf-stat-total" class="tp-cf-stat-seen"></span>
      <span id="tp-cf-stat-filtered" class="tp-cf-stat-filtered" title="Durch aktive Filter in der Filterleiste ausgeblendete Deals" hidden></span>
      <span>·</span>
      <button type="button" id="tp-cf-stale-refresh" class="tp-cf-stat-stale tp-cf-stat-seen-link" title="Feed-Daten sind älter als 6 Stunden – klicken zum Neuladen" hidden></button>
      <span id="tp-cf-updated"></span>
    </div>
    <div class="tp-cf-actions">
      <button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cf-refresh-btn"></button>
      <div class="tp-cf-pager" id="tp-cf-header-pager" hidden>
        <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-prev-btn" aria-label="Vorherige Feed-Seite" title="Vorherige Seite">◀</button>
        <span class="tp-cf-page-ind" id="tp-cf-page-ind"></span>
        <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-next-btn" aria-label="Nächste Feed-Seite" title="Nächste Seite">▶</button>
      </div>
    </div>
  `;

  header.querySelector('#tp-cf-profile-select')?.addEventListener('change', e => {
    const pid = e.target?.value;
    const active = getActiveFeedProfile();
    if (!pid || pid === active.id) return;
    cancelCustomFeedFetch();
    cancelBatchDealCheck();
    updateConfig('CUSTOM_FEED_ACTIVE_ID', pid);
    loadActiveProfileSnapshot();
  });
  header.querySelector('#tp-cf-stale-refresh')?.addEventListener('click', () => {
    triggerCustomFeedRefresh();
  });

  const openCreateProfileDialog = () => {
    const freshProfiles = getFeedProfiles();
    const nextProf = normalizeFeedProfile({
      ...DEFAULT_FEED_PROFILE,
      id: `feed_${Date.now().toString(36)}`,
      name: `Feed ${freshProfiles.length + 1}`
    });
    openCustomFeedConfig(nextProf, {
      canDelete: false,
      onSave: saved => {
        const latest = getFeedProfiles();
        saveFeedProfiles([...latest, saved], saved.id);
        renderCustomFeedHeader();
        triggerCustomFeedRefresh();
      }
    });
  };

  header.querySelector('#tp-cf-cfg-btn')?.addEventListener('click', () => {
    const freshProfiles = getFeedProfiles();
    const active = getActiveFeedProfile();
    openCustomFeedConfig(active, {
      canDelete: freshProfiles.length > 1,
      onCreateNew: openCreateProfileDialog,
      onSave: saved => {
        const latest = getFeedProfiles();
        const nextList = latest.map(p => (p.id === saved.id ? saved : p));
        saveFeedProfiles(nextList, saved.id);
        renderCustomFeedHeader();
        triggerCustomFeedRefresh();
      },
      onDelete: delId => {
        cancelCustomFeedFetch();
        cancelBatchDealCheck();
        deleteCustomFeedSnapshot(delId).catch(() => {});
        const latest = getFeedProfiles();
        const remaining = latest.filter(p => p.id !== delId);
        const fallback = remaining.length ? remaining : [normalizeFeedProfile(DEFAULT_FEED_PROFILE)];
        saveFeedProfiles(fallback, fallback[0].id);
        loadActiveProfileSnapshot();
      }
    });
  });
  header.querySelector('#tp-cf-refresh-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) {
      cancelCustomFeedFetch();
      renderCustomFeedHeader();
      showToast('Feed-Aktualisierung abgebrochen');
    } else {
      triggerCustomFeedRefresh();
    }
  });
  header.querySelector('#tp-cf-prev-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) return;
    const cur = Number(currentSnapshot?.feedPage) || 0;
    if (cur > 0) triggerCustomFeedPage(cur - 1);
  });
  header.querySelector('#tp-cf-next-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) return;
    const cur = Number(currentSnapshot?.feedPage) || 0;
    triggerCustomFeedPage(cur + 1);
  });
}

function renderLoadMoreBar(progress = null) {
  if (typeof document === 'undefined') return;
  const listWrap = document.getElementById(FEED_LIST_ID);
  if (!listWrap) return;
  const items = Array.isArray(currentSnapshot?.items) ? currentSnapshot.items : [];
  let bar = document.getElementById(FEED_LOAD_MORE_BAR_ID);
  if (items.length === 0) {
    bar?.remove();
    return;
  }
  if (!bar) {
    bar = document.createElement('div');
    bar.id = FEED_LOAD_MORE_BAR_ID;
    bar.innerHTML = `
      <div class="tp-cf-load-more-meta">
        <div class="tp-cf-load-more-line">
          <span id="tp-cf-load-more-info"></span>
          <span class="tp-cf-window-actions" id="tp-cf-window-actions" hidden>
            <button type="button" class="tp-cf-link-btn" id="tp-cf-show-more-btn"></button>
            <span class="tp-cf-link-sep" aria-hidden="true">·</span>
            <button type="button" class="tp-cf-link-btn" id="tp-cf-show-all-btn"></button>
          </span>
        </div>
        <span id="tp-cf-load-more-ipp" class="tp-cf-load-more-ipp" hidden></span>
      </div>
      <div class="tp-cf-bottom-actions">
        <button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cf-append-more-btn">+ Mehr</button>
        <button type="button" class="tp-cf-btn tp-cf-undo-btn" id="tp-cf-undo-btn" hidden>↩ Rückgängig</button>
        <div class="tp-cf-pager">
          <button type="button" class="tp-cf-btn" id="tp-cf-prev-bottom-btn">◀ Zurück</button>
          <span class="tp-cf-page-ind" id="tp-cf-page-bottom-ind"></span>
          <button type="button" class="tp-cf-btn" id="tp-cf-next-bottom-btn">Weiter ▶</button>
        </div>
      </div>
    `;
    bar.querySelector('#tp-cf-show-more-btn')?.addEventListener('click', () => {
      renderWindowSize += CUSTOM_FEED_RENDER_WINDOW;
      triggerProcessListings();
    });
    bar.querySelector('#tp-cf-show-all-btn')?.addEventListener('click', () => {
      renderWindowSize = Math.max(renderWindowSize, currentSnapshot?.items?.length || CUSTOM_FEED_RENDER_WINDOW);
      triggerProcessListings();
    });
    bar.querySelector('#tp-cf-append-more-btn')?.addEventListener('click', () => {
      if (isCustomFeedFetching()) {
        if (activeFetchKind === 'append') {
          cancelCustomFeedFetch();
          renderCustomFeedHeader();
          showToast('Feed-Aktualisierung abgebrochen');
        }
        return;
      }
      triggerCustomFeedLoadMore();
    });
    bar.querySelector('#tp-cf-undo-btn')?.addEventListener('click', () => {
      undoLastCustomFeedFetch();
    });
    bar.querySelector('#tp-cf-prev-bottom-btn')?.addEventListener('click', () => {
      if (isCustomFeedFetching()) return;
      const cur = Number(currentSnapshot?.feedPage) || 0;
      if (cur > 0) triggerCustomFeedPage(cur - 1);
    });
    bar.querySelector('#tp-cf-next-bottom-btn')?.addEventListener('click', () => {
      if (isCustomFeedFetching()) {
        cancelCustomFeedFetch();
        renderCustomFeedHeader();
        showToast('Feed-Aktualisierung abgebrochen');
      } else {
        const cur = Number(currentSnapshot?.feedPage) || 0;
        triggerCustomFeedPage(cur + 1);
      }
    });
    listWrap.appendChild(bar);
  }
  const active = getActiveFeedProfile();
  const fetching = isCustomFeedFetching();
  const pageIdx = Number(currentSnapshot?.feedPage) || 0;
  const pageNum = pageIdx + 1;
  const hasNext = hasNextCustomFeedPage(currentSnapshot, active);
  const totalHits = Number(currentSnapshot?.totalHits) || 0;
  const isWindowed = isWindowedSnapshotActive() && lastPoolEval;
  const visibleTotal = isWindowed ? lastPoolEval.visibleEntries.length : items.length;
  const shownCount = isWindowed ? Math.min(renderWindowSize, visibleTotal) : items.length;
  const hasMoreInWindow = Boolean(isWindowed && shownCount < visibleTotal);

  const infoEl = bar.querySelector('#tp-cf-load-more-info');
  if (infoEl) {
    const dealLabel = isWindowed
      ? `${shownCount} von ${visibleTotal} Deals angezeigt`
      : `${items.length} Deals`;
    if (totalHits > 0) {
      infoEl.textContent = hasNext
        ? `Seite ${pageNum} · ${dealLabel} (von ${totalHits.toLocaleString('de-CH')} Treffern)`
        : `Seite ${pageNum} · ${dealLabel} · Alle Seiten erreicht`;
    } else {
      infoEl.textContent = hasNext
        ? `Seite ${pageNum} · ${dealLabel}`
        : `Seite ${pageNum} · ${dealLabel} · Alle Seiten erreicht`;
    }
  }
  const winActions = bar.querySelector('#tp-cf-window-actions');
  if (winActions) {
    winActions.hidden = !hasMoreInWindow;
    if (hasMoreInWindow) {
      const remaining = visibleTotal - shownCount;
      const step = Math.min(CUSTOM_FEED_RENDER_WINDOW, remaining);
      const moreBtn = bar.querySelector('#tp-cf-show-more-btn');
      if (moreBtn) moreBtn.textContent = `+${step} einblenden`;
      const allBtn = bar.querySelector('#tp-cf-show-all-btn');
      if (allBtn) {
        allBtn.textContent = `Alle (${visibleTotal})`;
        allBtn.title = visibleTotal > 250
          ? `Alle ${visibleTotal} bereits geladenen Karten einblenden (kann bei sehr grossen Listen langsamer sein)`
          : `Alle ${visibleTotal} bereits geladenen Karten einblenden`;
      }
    }
  }
  const cursors = currentSnapshot?.cursorByRating || {};
  const minPage0 = Object.values(cursors).reduce((acc, c) => (c?.page0Count > 0 ? Math.min(acc, c.page0Count) : acc), Infinity);
  const ippEl = bar.querySelector('#tp-cf-load-more-ipp');
  if (ippEl) {
    if (Number.isFinite(minPage0) && minPage0 <= 24 && totalHits > 48) {
      ippEl.textContent = 'Tipp: 96/Seite in der Produktsuche liefert 4× mehr pro Seite';
      ippEl.hidden = false;
    } else {
      ippEl.hidden = true;
    }
  }
  const pendingFeedFetches = countPendingFetchRequests(currentSnapshot, active);
  const hasMorePool = pendingFeedFetches > 0;
  const appendBtn = bar.querySelector('#tp-cf-append-more-btn');
  if (appendBtn) {
    const isAppendFetching = fetching && activeFetchKind === 'append';
    const appendLabel = isAppendFetching
      ? (progress ? `⏳ Lade (${progress.step}/${progress.totalSteps}) · Abbrechen` : '⏳ Lade… · Abbrechen')
      : (hasMorePool ? formatMoreLabel(pendingFeedFetches) : '✓ Alle');
    if (appendBtn.textContent !== appendLabel) appendBtn.textContent = appendLabel;
    appendBtn.disabled = isAppendFetching ? false : (fetching || !hasMorePool);
    appendBtn.title = isAppendFetching
      ? 'Laufenden Abruf abbrechen'
      : (hasMorePool
        ? `${formatFetchCostPrefix(pendingFeedFetches)} · Weitere Deals direkt an diesen Feed anhängen`
        : 'Alle verfügbaren Deals geladen');
  }
  const undoBtn = bar.querySelector('#tp-cf-undo-btn');
  if (undoBtn) {
    const topUndo = fetchUndoStack.length > 0 ? fetchUndoStack[fetchUndoStack.length - 1] : null;
    undoBtn.hidden = !topUndo;
    if (topUndo) {
      const undoLabel = topUndo.addedCount > 0 ? `↩ Rückgängig (-${topUndo.addedCount})` : '↩ Rückgängig';
      if (undoBtn.textContent !== undoLabel) undoBtn.textContent = undoLabel;
      undoBtn.disabled = fetching;
      const scopeStr = topUndo.kind === 'category' && topUndo.label ? ` (${topUndo.label})` : '';
      undoBtn.title = topUndo.addedCount > 0
        ? `Letzten Abruf rückgängig machen: -${topUndo.addedCount} Deals${scopeStr}`
        : `Letzten Abruf rückgängig machen${scopeStr}`;
    }
  }
  const prevBottomBtn = bar.querySelector('#tp-cf-prev-bottom-btn');
  if (prevBottomBtn) {
    prevBottomBtn.disabled = fetching || pageIdx <= 0;
    prevBottomBtn.title = pageIdx > 0 ? `Zurück zu Seite ${pageNum - 1}` : 'Bereits auf Seite 1';
  }
  const pageBottomInd = bar.querySelector('#tp-cf-page-bottom-ind');
  if (pageBottomInd) {
    const indText = `Seite ${pageNum}`;
    if (pageBottomInd.textContent !== indText) pageBottomInd.textContent = indText;
  }
  const nextBottomBtn = bar.querySelector('#tp-cf-next-bottom-btn');
  if (nextBottomBtn) {
    const isPageFetching = fetching && (activeFetchKind === 'page' || activeFetchKind === 'refresh' || !activeFetchKind);
    const label = isPageFetching
      ? (progress ? `⏳ Lade (${progress.step}/${progress.totalSteps}) · Abbrechen` : '⏳ Lade… · Abbrechen')
      : 'Weiter ▶';
    if (nextBottomBtn.textContent !== label) nextBottomBtn.textContent = label;
    nextBottomBtn.disabled = isPageFetching ? false : (fetching || !hasNext);
    nextBottomBtn.title = hasNext
      ? `Nächste Feed-Seite (${pageNum + 1}) laden`
      : 'Alle verfügbaren Seiten geladen';
  }
}

export function renderCustomFeedHeader(progress = null, opts = null) {
  if (typeof document === 'undefined') return;
  const header = document.getElementById(FEED_HEADER_ID);
  if (!header) return;
  ensureHeaderSkeleton(header);

  const profiles = getFeedProfiles();
  const active = getActiveFeedProfile();
  const counts = opts?.counts || computeVisibleFeedCounts(document.getElementById(FEED_LIST_ID), currentSnapshot, opts?.cards || null);
  const fetching = isCustomFeedFetching();
  const updatedText = currentSnapshot?.updatedAt ? `Stand: ${formatRelativeAge(currentSnapshot.updatedAt)}` : 'Noch nicht geladen';

  if (isCustomFeedPage()) {
    document.title = `✨ ${active.name} – Toppreise.ch`;
  }

  const selectEl = header.querySelector('#tp-cf-profile-select');
  const cfgBtnEl = header.querySelector('#tp-cf-cfg-btn');
  const cfgNameEl = header.querySelector('#tp-cf-cfg-name');
  if (profiles.length > 1) {
    const sig = profiles.map(p => `${p.id}:${p.name}`).join('|');
    if (selectEl) {
      if (selectEl.dataset.tpProfSig !== sig) {
        selectEl.dataset.tpProfSig = sig;
        selectEl.replaceChildren(...profiles.map(p => {
          const opt = document.createElement('option');
          opt.value = p.id;
          opt.textContent = `✨ ${p.name}`;
          return opt;
        }));
      }
      if (selectEl.value !== active.id) selectEl.value = active.id;
      selectEl.hidden = false;
    }
    if (cfgNameEl) cfgNameEl.hidden = true;
    if (cfgBtnEl) cfgBtnEl.title = 'Aktiven Feed konfigurieren';
  } else {
    if (selectEl) selectEl.hidden = true;
    if (cfgNameEl) {
      cfgNameEl.textContent = active.name;
      cfgNameEl.hidden = false;
    }
    if (cfgBtnEl) cfgBtnEl.title = `Aktiven Feed konfigurieren (${active.name})`;
  }

  const newEl = header.querySelector('#tp-cf-stat-new');
  if (newEl) newEl.textContent = `${counts.fresh} Neu`;
  const dropEl = header.querySelector('#tp-cf-stat-drop');
  if (dropEl) dropEl.textContent = `${counts.dropped} Gefallen`;
  const totalEl = header.querySelector('#tp-cf-stat-total');
  if (totalEl) totalEl.textContent = `${counts.visible} Deals`;

  const filteredEl = header.querySelector('#tp-cf-stat-filtered');
  if (filteredEl) {
    if (counts.filtered > 0) {
      filteredEl.textContent = `(${counts.filtered} gefiltert)`;
      filteredEl.hidden = false;
    } else {
      filteredEl.hidden = true;
    }
  }

  const STALE_MS = 6 * 3600 * 1000;
  const isStale = !!currentSnapshot?.updatedAt && (Date.now() - currentSnapshot.updatedAt > STALE_MS);
  const staleBtnEl = header.querySelector('#tp-cf-stale-refresh');
  const updatedSpanEl = header.querySelector('#tp-cf-updated');
  if (isStale) {
    if (staleBtnEl) {
      staleBtnEl.textContent = updatedText;
      staleBtnEl.hidden = false;
    }
    if (updatedSpanEl) updatedSpanEl.hidden = true;
  } else {
    if (staleBtnEl) staleBtnEl.hidden = true;
    if (updatedSpanEl) {
      updatedSpanEl.textContent = updatedText;
      updatedSpanEl.hidden = false;
    }
  }

  const refreshLabel = fetching
    ? (progress ? `⏳ Lade (${progress.step}/${progress.totalSteps}) · Abbrechen` : '⏳ Lade… · Abbrechen')
    : '🔄 Feed laden';
  const refreshBtnEl = header.querySelector('#tp-cf-refresh-btn');
  if (refreshBtnEl) {
    if (refreshBtnEl.textContent !== refreshLabel) refreshBtnEl.textContent = refreshLabel;
    refreshBtnEl.title = fetching
      ? 'Laufenden Feed-Abruf abbrechen'
      : 'Deals von Toppreise neu laden (ohne automatische Preis-Verifizierung)';
  }
  const headerPager = header.querySelector('#tp-cf-header-pager');
  const hasItems = Boolean(currentSnapshot?.items?.length);
  if (headerPager) {
    headerPager.hidden = !hasItems;
    if (hasItems) {
      const pageIdx = Number(currentSnapshot?.feedPage) || 0;
      const pageNum = pageIdx + 1;
      const hasNext = hasNextCustomFeedPage(currentSnapshot, active);
      const prevBtn = header.querySelector('#tp-cf-prev-btn');
      const indEl = header.querySelector('#tp-cf-page-ind');
      const nextBtn = header.querySelector('#tp-cf-next-btn');
      if (indEl) {
        const indText = `Seite ${pageNum}`;
        if (indEl.textContent !== indText) indEl.textContent = indText;
      }
      if (prevBtn) {
        prevBtn.disabled = fetching || pageIdx <= 0;
        prevBtn.title = pageIdx > 0 ? `Zurück zu Seite ${pageNum - 1}` : 'Bereits auf Seite 1';
      }
      if (nextBtn) {
        const nextLabel = fetching ? '⏳' : '▶';
        if (nextBtn.textContent !== nextLabel) nextBtn.textContent = nextLabel;
        nextBtn.disabled = fetching || !hasNext;
        nextBtn.title = hasNext ? `Weiter zu Seite ${pageNum + 1}` : 'Alle verfügbaren Seiten geladen';
      }
    }
  }
  renderLoadMoreBar(progress);
  syncCategoryMoreButtons(progress);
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
      row.innerHTML = `<div class="tp-cf-empty">Noch keine Deals geladen. Klicke <strong>🔄 Feed laden</strong>, um deinen persönlichen Tiefstpreis-Feed abzurufen.</div>`;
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
    getMountedCardByPid: pid => {
      const node = mountedNodesByPid.get(String(pid));
      return node?.isConnected ? node : null;
    },
    getScanTargets: () => {
      if (!isWindowedSnapshotActive()) return [];
      const evalRes = evaluateFeedPool(currentSnapshot.items, {
        useShipping: isShippingPriceActive(),
        termsList: parseNegativeTerms(),
        minOffers: CONFIG.MIN_OFFERS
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
    loadMoreCategory: (rootId, rootTitle) => triggerCustomFeedCategoryMore(rootId, rootTitle),
    undoLastFetch: () => undoLastCustomFeedFetch()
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
  const navLink = document.getElementById(NAV_FEED_ID);
  if (navLink) {
    navLink.classList.remove('tp-nav-active');
    navLink.textContent = '✨ Mein Feed';
    navLink.title = 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
  }
  if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}
