/**
 * Custom Deal Feed Virtual Workspace (/produktsuche#tp-feed)
 * Mounts navbar entry pill, isolated feed list container reusing native
 * .Plugin_Product CSS, profile switcher, instant IDB snapshot render,
 * live multi-source refresh, and 1-click "Alle als gesehen" workflow.
 */

import { DEFAULT_FEED_PROFILE, normalizeFeedProfile } from '../domain/custom-feed.js';
import {
  refreshCustomFeed,
  cancelCustomFeedFetch,
  isCustomFeedFetching,
  loadCustomFeedSnapshot,
  deleteCustomFeedSnapshot
} from '../features/custom-feed-fetcher.js';
import { classifySighting, markSightingsSeen, setSightingsChangeListener, formatRelativeAge } from '../state/sightings.js';
import { sanitizeImportedNode, hydrateImportedImages } from '../page/sanitize.js';
import { loadNativeCategoryTree } from '../features/category-tree-model.js';
import { isCustomFeedPage, isSearchPage, triggerProcessListings } from '../page/adapter.js';
import { CONFIG, updateConfig } from '../state/config.js';
import { showToast } from './toast.js';
import { openCustomFeedConfig, closeCustomFeedConfig } from './custom-feed-config.js';

export const NAV_FEED_ID = 'tp-nav-custom-feed';
export const FEED_HEADER_ID = 'tp-custom-feed-header';
export const FEED_LIST_ID = 'tp-custom-feed-list';
const PENDING_FEED_KEY = 'tp_pending_custom_feed';
const PENDING_FEED_TTL_MS = 15000;

let nativeListHiddenByUs = null;
let currentSnapshot = null;
let autoVerifyCallback = null;
let savedDocumentTitle = null;
let unloadListenerBound = false;
let snapshotLoadSeq = 0;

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

export function setCustomFeedAutoVerifyHook(fn) {
  autoVerifyCallback = typeof fn === 'function' ? fn : null;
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
  link.title = active
    ? 'Zurück zur normalen Produktsuche'
    : 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
  return link;
}

function computeStatusCounts(items) {
  let fresh = 0;
  let dropped = 0;
  let seen = 0;
  for (const it of items || []) {
    const st = classifySighting(it.pid, it.price);
    if (st === 'seen') seen++;
    else if (st === 'dropped') dropped++;
    else fresh++;
  }
  return { fresh, dropped, seen, total: (items || []).length };
}

function ensureHeaderSkeleton(header) {
  if (header.dataset.tpCfBound === '1') return;
  header.dataset.tpCfBound = '1';
  header.innerHTML = `
    <div class="tp-cf-left">
      <select id="tp-cf-profile-select" class="tp-cf-profile-select" aria-label="Feed-Profil" hidden></select>
      <span id="tp-cf-title" class="tp-cf-title"></span>
      <button type="button" class="tp-cf-btn" id="tp-cf-cfg-btn" title="Aktiven Feed konfigurieren">⚙️</button>
    </div>
    <div class="tp-cf-status">
      <span id="tp-cf-stat-new" class="tp-cf-stat-new"></span>
      <span>·</span>
      <span id="tp-cf-stat-drop" class="tp-cf-stat-drop"></span>
      <span>·</span>
      <button type="button" class="tp-cf-stat-seen tp-cf-stat-seen-link" id="tp-cf-jump-seen" title="Zu bereits gesehenen Deals scrollen" hidden></button>
      <span id="tp-cf-stat-seen" class="tp-cf-stat-seen"></span>
      <span>·</span>
      <button type="button" id="tp-cf-stale-refresh" class="tp-cf-stat-stale tp-cf-stat-seen-link" title="Feed-Daten sind älter als 6 Stunden – klicken zum Aktualisieren" hidden></button>
      <span id="tp-cf-updated"></span>
    </div>
    <div class="tp-cf-actions">
      <button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cf-refresh-btn"></button>
      <button type="button" class="tp-cf-btn" id="tp-cf-mark-seen-btn" title="Alle Deals als gesehen markieren">✓ Alle gesehen</button>
    </div>
  `;

  header.querySelector('#tp-cf-profile-select')?.addEventListener('change', e => {
    const pid = e.target?.value;
    const active = getActiveFeedProfile();
    if (!pid || pid === active.id) return;
    cancelCustomFeedFetch();
    updateConfig('CUSTOM_FEED_ACTIVE_ID', pid);
    loadActiveProfileSnapshot();
  });
  header.querySelector('#tp-cf-jump-seen')?.addEventListener('click', () => {
    document.getElementById('tp-custom-feed-seen-sep')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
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
  header.querySelector('#tp-cf-mark-seen-btn')?.addEventListener('click', () => {
    const pids = (currentSnapshot?.items || []).map(it => it.pid);
    const n = markSightingsSeen(pids);
    renderCustomFeedHeader();
    triggerProcessListings();
    showToast(n > 0 ? `✓ ${n} Deals als gesehen markiert` : 'Alle Deals sind bereits gesehen');
  });
}

export function renderCustomFeedHeader(progress = null) {
  if (typeof document === 'undefined') return;
  const header = document.getElementById(FEED_HEADER_ID);
  if (!header) return;
  ensureHeaderSkeleton(header);

  const profiles = getFeedProfiles();
  const active = getActiveFeedProfile();
  const counts = computeStatusCounts(currentSnapshot?.items || []);
  const fetching = isCustomFeedFetching();
  const updatedText = currentSnapshot?.updatedAt ? `Stand: ${formatRelativeAge(currentSnapshot.updatedAt)}` : 'Noch nicht geladen';

  if (isCustomFeedPage()) {
    document.title = `✨ ${active.name} – Toppreise.ch`;
  }

  const selectEl = header.querySelector('#tp-cf-profile-select');
  const titleEl = header.querySelector('#tp-cf-title');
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
    if (titleEl) titleEl.hidden = true;
  } else {
    if (selectEl) selectEl.hidden = true;
    if (titleEl) {
      titleEl.textContent = `✨ ${active.name}`;
      titleEl.hidden = false;
    }
  }

  const newEl = header.querySelector('#tp-cf-stat-new');
  if (newEl) newEl.textContent = `${counts.fresh} Neu`;
  const dropEl = header.querySelector('#tp-cf-stat-drop');
  if (dropEl) dropEl.textContent = `${counts.dropped} Gefallen`;

  const jumpSeenEl = header.querySelector('#tp-cf-jump-seen');
  const seenSpanEl = header.querySelector('#tp-cf-stat-seen');
  if (counts.seen > 0) {
    if (jumpSeenEl) {
      jumpSeenEl.textContent = `${counts.seen} Gesehen`;
      jumpSeenEl.hidden = false;
    }
    if (seenSpanEl) seenSpanEl.hidden = true;
  } else {
    if (jumpSeenEl) jumpSeenEl.hidden = true;
    if (seenSpanEl) {
      seenSpanEl.textContent = '0 Gesehen';
      seenSpanEl.hidden = false;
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
    : '🔄 Aktualisieren';
  const refreshBtnEl = header.querySelector('#tp-cf-refresh-btn');
  if (refreshBtnEl && refreshBtnEl.textContent !== refreshLabel) {
    refreshBtnEl.textContent = refreshLabel;
  }
}

export function renderSnapshotIntoFeedList(snapshot) {
  if (typeof document === 'undefined') return 0;
  const listWrap = document.getElementById(FEED_LIST_ID);
  if (!listWrap) return 0;
  const row = listWrap.querySelector('.row') || listWrap;
  currentSnapshot = snapshot || null;

  const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
  if (items.length === 0) {
    row.innerHTML = `<div class="tp-cf-empty">Noch keine Deals geladen. Klicke <strong>🔄 Aktualisieren</strong>, um deinen persönlichen Tiefstpreis-Feed abzurufen.</div>`;
    renderCustomFeedHeader();
    triggerProcessListings();
    return 0;
  }

  const frag = document.createDocumentFragment();
  const parser = typeof DOMParser === 'function' ? new DOMParser() : null;
  let rendered = 0;

  if (parser) {
    const wrappedHtml = `<div id="tp-snap-root">${items.map((it, idx) => (it?.html ? `<div data-tp-snap-idx="${idx}">${it.html}</div>` : '')).join('')}</div>`;
    const parsed = parser.parseFromString(wrappedHtml, 'text/html');
    const wrappers = parsed.getElementById('tp-snap-root')?.children || [];
    for (const wrap of Array.from(wrappers)) {
      const idx = parseInt(wrap.getAttribute('data-tp-snap-idx') || '-1', 10);
      const item = items[idx];
      const card = wrap.firstElementChild;
      if (!item || !card) continue;
      const adopted = typeof document.importNode === 'function' ? document.importNode(card, true) : card;
      if (sanitizeImportedNode(adopted) === null) continue;
      hydrateImportedImages(adopted);
      adopted.dataset.tpFeedSources = (item.sources || []).join(',');
      if (item.isDoubleHit) adopted.dataset.tpFeedDoubleHit = '1';
      frag.appendChild(adopted);
      rendered++;
    }
  }

  row.replaceChildren(frag);
  renderCustomFeedHeader();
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

export async function triggerCustomFeedRefresh({ onStart, onProgress, onEnd, customFetch } = {}) {
  if (isCustomFeedFetching()) {
    showToast('Feed wird bereits aktualisiert');
    return null;
  }
  const active = getActiveFeedProfile();
  onStart?.();
  renderCustomFeedHeader();
  showToast(`🔄 Lade „${active.name}“…`);

  try {
    const res = await refreshCustomFeed(active, {
      customFetch,
      onProgress: prog => {
        renderCustomFeedHeader(prog);
        onProgress?.(prog);
      }
    });
    if (!isCustomFeedPage() || getActiveFeedProfile().id !== active.id) return res;
    renderSnapshotIntoFeedList(res.snapshot);
    const { freshCount, droppedCount } = res.sightingsSummary;
    const msg = freshCount > 0 || droppedCount > 0
      ? `✨ ${res.snapshot.items.length} Deals (${freshCount} neu, ${droppedCount} gefallen)`
      : `✓ ${res.snapshot.items.length} Deals aktualisiert (keine neuen)`;
    showToast(msg);
    if (CONFIG.CUSTOM_FEED_AUTO_VERIFY && (freshCount > 0 || droppedCount > 0)) {
      autoVerifyCallback?.();
    }
    return res;
  } catch (err) {
    if (!err?.cancelled) {
      showToast(`Feed-Abruf fehlgeschlagen (${err?.message || 'Fehler'})`);
    }
    return null;
  } finally {
    renderCustomFeedHeader();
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

  setSightingsChangeListener(() => {
    if (isCustomFeedPage()) renderCustomFeedHeader();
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
  setSightingsChangeListener(null);
  closeCustomFeedConfig();
  document.documentElement.classList.remove('tp-custom-feed-active');
  if (nativeListHiddenByUs) {
    nativeListHiddenByUs.classList.remove('d-none');
    nativeListHiddenByUs = null;
  }
  document.getElementById(FEED_HEADER_ID)?.remove();
  document.getElementById(FEED_LIST_ID)?.remove();
  document.getElementById(NAV_FEED_ID)?.classList.remove('tp-nav-active');
  if (savedDocumentTitle !== null) {
    document.title = savedDocumentTitle;
    savedDocumentTitle = null;
  }
}
