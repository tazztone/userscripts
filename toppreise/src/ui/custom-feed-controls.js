/**
 * Custom Deal Feed Controls & Window Sentinel
 * Split from ui/custom-feed-view.js to keep UI modules under the 40 KB budget.
 * Owns navbar feed link, workspace header, unified bottom pagination bar,
 * and IntersectionObserver-driven auto-reveal for windowed deal pools.
 */

import { DEFAULT_FEED_PROFILE, normalizeFeedProfile } from '../domain/custom-feed.js';
import { hasNextCustomFeedPage, isCustomFeedFetching, cancelCustomFeedFetch } from '../features/custom-feed-fetcher.js';
import { CUSTOM_FEED_RENDER_WINDOW } from '../features/custom-feed-pool.js';
import { formatRelativeAge } from '../state/sightings.js';
import { isCustomFeedPage, isSearchPage } from '../page/adapter.js';
import { showToast } from './toast.js';
import { openCustomFeedConfig } from './custom-feed-config.js';

export const NAV_FEED_ID = 'tp-nav-custom-feed';
export const FEED_HEADER_ID = 'tp-custom-feed-header';
export const FEED_LIST_ID = 'tp-custom-feed-list';
export const FEED_LOAD_MORE_BAR_ID = 'tp-cf-load-more-bar';
export const FEED_WINDOW_SENTINEL_ID = 'tp-cf-window-sentinel';

const CF_SVG_PATHS = {
  feed: '<path d="M12 3l1.9 4.2L18 9l-4.1 1.8L12 15l-1.9-4.2L6 9l4.1-1.8L12 3z"/><path d="M5 17l.9 2 .1.1 2 .9-2 .9-.1.1-.9 2-.9-2-.1-.1-2-.9 2-.9.1-.1.9-2z"/>',
  refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.09a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  spinner: '<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  chevLeft: '<path d="m15 18-6-6 6-6"/>',
  chevRight: '<path d="m9 18 6-6-6-6"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>'
};

export function cfIconSvg(name) {
  const body = CF_SVG_PATHS[name] || '';
  return `<svg class="tp-cf-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

function setBtnIconLabel(btn, iconName, text, { iconAfter = false } = {}) {
  if (!btn) return;
  const sig = `${iconName || ''}:${text || ''}:${iconAfter ? 1 : 0}`;
  if (btn.dataset?.tpCfSig === sig) return;
  if (btn.dataset) btn.dataset.tpCfSig = sig;
  const svgHtml = iconName ? cfIconSvg(iconName) : '';
  const span = typeof document !== 'undefined' ? document.createElement('span') : null;
  if (!span) {
    btn.textContent = text || '';
    return;
  }
  span.textContent = text || '';
  btn.innerHTML = svgHtml;
  if (text) {
    if (iconAfter) btn.prepend(span);
    else btn.appendChild(span);
  }
}

let windowObserver = null;
let windowSentinelEl = null;

export function disconnectFeedWindowSentinel() {
  if (windowObserver) {
    try { windowObserver.disconnect(); } catch {}
    windowObserver = null;
  }
  windowSentinelEl?.remove?.();
  windowSentinelEl = null;
}

export function ensureFeedWindowSentinel(listWrap, hasMoreInWindow, onRevealMore) {
  if (typeof document === 'undefined' || !listWrap) return;
  if (!hasMoreInWindow) {
    disconnectFeedWindowSentinel();
    return;
  }
  let sentinel = document.getElementById(FEED_WINDOW_SENTINEL_ID);
  if (!sentinel) {
    sentinel = document.createElement('div');
    sentinel.id = FEED_WINDOW_SENTINEL_ID;
    sentinel.className = 'tp-cf-window-sentinel';
    sentinel.setAttribute('aria-hidden', 'true');
  }
  const bar = document.getElementById(FEED_LOAD_MORE_BAR_ID);
  if (bar && bar.parentElement === listWrap) {
    if (sentinel.nextElementSibling !== bar) {
      listWrap.insertBefore(sentinel, bar);
    }
  } else if (sentinel.parentElement !== listWrap) {
    listWrap.appendChild(sentinel);
  }
  windowSentinelEl = sentinel;

  if (!windowObserver && typeof IntersectionObserver === 'function') {
    windowObserver = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        onRevealMore?.();
      }
    }, { rootMargin: '400px 0px' });
    windowObserver.observe(sentinel);
  }
}

export function renderNavbarFeedLink({ onBeforeExit, onBeforeEnter } = {}) {
  if (typeof document === 'undefined') return null;
  let link = document.getElementById(NAV_FEED_ID);
  if (!link) {
    link = document.createElement('a');
    link.id = NAV_FEED_ID;
    link.href = '/produktsuche#tp-feed';
    link.title = 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
    link.addEventListener('click', e => {
      if (isCustomFeedPage()) {
        e.preventDefault();
        onBeforeExit?.();
        if (typeof location !== 'undefined') location.hash = '';
      } else if (isSearchPage()) {
        e.preventDefault();
        if (typeof location !== 'undefined') location.hash = '#tp-feed';
      } else {
        onBeforeEnter?.();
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
  const sig = active ? 'active' : 'idle';
  if (link.dataset?.tpNavSig !== sig) {
    if (link.dataset) link.dataset.tpNavSig = sig;
    link.innerHTML = active
      ? `${cfIconSvg('feed')}<span>Mein Feed</span>${cfIconSvg('close')}`
      : `${cfIconSvg('feed')}<span>Mein Feed</span>`;
  }
  link.title = active
    ? 'Zurück zur normalen Produktsuche'
    : 'Eigener chronologischer Tiefstpreis-Feed (Preiseinschätzung)';
  return link;
}

function ensureHeaderSkeleton(header, actions) {
  if (header.dataset.tpCfBound === '1') return;
  header.dataset.tpCfBound = '1';
  header.innerHTML = `
    <div class="tp-cf-left">
      <select id="tp-cf-profile-select" class="tp-cf-profile-select" aria-label="Feed-Profil" title="Aktives Feed-Profil wechseln" hidden></select>
      <button type="button" class="tp-cf-btn" id="tp-cf-cfg-btn" title="Aktiven Feed konfigurieren" aria-label="Aktiven Feed konfigurieren">${cfIconSvg('settings')}<span id="tp-cf-cfg-name" class="tp-cf-cfg-name"></span></button>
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
        <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-prev-btn" aria-label="Vorherige Feed-Seite" title="Vorherige Seite">${cfIconSvg('chevLeft')}</button>
        <span class="tp-cf-page-ind" id="tp-cf-page-ind"></span>
        <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-next-btn" aria-label="Nächste Feed-Seite" title="Nächste Seite">${cfIconSvg('chevRight')}</button>
      </div>
    </div>
  `;

  header.querySelector('#tp-cf-profile-select')?.addEventListener('change', e => {
    const pid = e.target?.value;
    if (pid) actions.onSelectProfile?.(pid);
  });
  header.querySelector('#tp-cf-stale-refresh')?.addEventListener('click', () => {
    actions.onRefresh?.();
  });

  const openCreateProfileDialog = () => {
    const freshProfiles = actions.getProfiles();
    const nextProf = normalizeFeedProfile({
      ...DEFAULT_FEED_PROFILE,
      id: `feed_${Date.now().toString(36)}`,
      name: `Feed ${freshProfiles.length + 1}`
    });
    openCustomFeedConfig(nextProf, {
      canDelete: false,
      onSave: saved => actions.onCreateProfileSave?.(saved)
    });
  };

  header.querySelector('#tp-cf-cfg-btn')?.addEventListener('click', () => {
    const freshProfiles = actions.getProfiles();
    const active = actions.getActiveProfile();
    openCustomFeedConfig(active, {
      canDelete: freshProfiles.length > 1,
      onCreateNew: openCreateProfileDialog,
      onSave: saved => actions.onEditProfileSave?.(saved),
      onDelete: delId => actions.onDeleteProfile?.(delId)
    });
  });
  header.querySelector('#tp-cf-refresh-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) {
      cancelCustomFeedFetch();
      actions.onRenderHeader?.();
      showToast('Feed-Aktualisierung abgebrochen');
    } else {
      actions.onRefresh?.();
    }
  });
  header.querySelector('#tp-cf-prev-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) return;
    const cur = actions.getCurrentPage();
    if (cur > 0) actions.onGoToPage?.(cur - 1);
  });
  header.querySelector('#tp-cf-next-btn')?.addEventListener('click', () => {
    if (isCustomFeedFetching()) return;
    actions.onGoToPage?.(actions.getCurrentPage() + 1);
  });
}

export function renderLoadMoreBarView({
  snapshot,
  activeProfile,
  lastPoolEval,
  renderWindowSize,
  isWindowed,
  activeFetchKind,
  progress = null,
  onShowMoreWindow,
  onShowAllWindow,
  onGoToPage,
  onRenderHeader
}) {
  if (typeof document === 'undefined') return;
  const listWrap = document.getElementById(FEED_LIST_ID);
  if (!listWrap) return;
  const items = Array.isArray(snapshot?.items) ? snapshot.items : [];
  let bar = document.getElementById(FEED_LOAD_MORE_BAR_ID);
  if (items.length === 0) {
    disconnectFeedWindowSentinel();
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
        <div class="tp-cf-pager tp-cf-pager-native">
          <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-prev-bottom-btn">${cfIconSvg('chevLeft')}<span>Zurück</span></button>
          <span class="tp-cf-page-ind" id="tp-cf-page-bottom-ind"></span>
          <button type="button" class="tp-cf-btn tp-cf-pager-btn" id="tp-cf-next-bottom-btn"><span>Weiter</span>${cfIconSvg('chevRight')}</button>
        </div>
      </div>
    `;
    bar.querySelector('#tp-cf-show-more-btn')?.addEventListener('click', () => onShowMoreWindow?.());
    bar.querySelector('#tp-cf-show-all-btn')?.addEventListener('click', () => onShowAllWindow?.());
    bar.querySelector('#tp-cf-prev-bottom-btn')?.addEventListener('click', () => {
      if (isCustomFeedFetching()) return;
      const cur = Number(bar._currentPage) || 0;
      if (cur > 0) onGoToPage?.(cur - 1);
    });
    bar.querySelector('#tp-cf-next-bottom-btn')?.addEventListener('click', () => {
      if (isCustomFeedFetching()) {
        cancelCustomFeedFetch();
        onRenderHeader?.();
        showToast('Feed-Aktualisierung abgebrochen');
      } else {
        const cur = Number(bar._currentPage) || 0;
        onGoToPage?.(cur + 1);
      }
    });
    listWrap.appendChild(bar);
  }

  const fetching = isCustomFeedFetching();
  const pageIdx = Number(snapshot?.feedPage) || 0;
  bar._currentPage = pageIdx;
  const pageNum = pageIdx + 1;
  const hasNext = hasNextCustomFeedPage(snapshot, activeProfile);
  const totalHits = Number(snapshot?.totalHits) || 0;
  const visibleTotal = isWindowed ? lastPoolEval.visibleEntries.length : items.length;
  const shownCount = isWindowed ? Math.min(renderWindowSize, visibleTotal) : items.length;
  const hasMoreInWindow = Boolean(isWindowed && shownCount < visibleTotal);

  ensureFeedWindowSentinel(listWrap, hasMoreInWindow, onShowMoreWindow);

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
  const cursors = snapshot?.cursorByRating || {};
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
      ? (progress ? `Lade (${progress.step}/${progress.totalSteps}) · Abbrechen` : 'Lade… · Abbrechen')
      : 'Weiter';
    setBtnIconLabel(nextBottomBtn, isPageFetching ? 'spinner' : 'chevRight', label, { iconAfter: !isPageFetching });
    nextBottomBtn.disabled = isPageFetching ? false : (fetching || !hasNext);
    nextBottomBtn.title = hasNext
      ? `Nächste Feed-Seite (${pageNum + 1}) laden`
      : 'Alle verfügbaren Seiten geladen';
  }
}

export function renderCustomFeedHeaderView({
  snapshot,
  profiles,
  activeProfile,
  counts,
  progress = null,
  actions
}) {
  if (typeof document === 'undefined') return;
  const header = document.getElementById(FEED_HEADER_ID);
  if (!header) return;
  ensureHeaderSkeleton(header, actions);

  const fetching = isCustomFeedFetching();
  const updatedText = snapshot?.updatedAt ? `Stand: ${formatRelativeAge(snapshot.updatedAt)}` : 'Noch nicht geladen';

  if (isCustomFeedPage()) {
    document.title = `✨ ${activeProfile.name} – Toppreise.ch`;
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
      if (selectEl.value !== activeProfile.id) selectEl.value = activeProfile.id;
      selectEl.hidden = false;
    }
    if (cfgNameEl) cfgNameEl.hidden = true;
    if (cfgBtnEl) cfgBtnEl.title = 'Aktiven Feed konfigurieren';
  } else {
    if (selectEl) selectEl.hidden = true;
    if (cfgNameEl) {
      cfgNameEl.textContent = activeProfile.name;
      cfgNameEl.hidden = false;
    }
    if (cfgBtnEl) cfgBtnEl.title = `Aktiven Feed konfigurieren (${activeProfile.name})`;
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
  const isStale = !!snapshot?.updatedAt && (Date.now() - snapshot.updatedAt > STALE_MS);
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
    ? (progress ? `Lade (${progress.step}/${progress.totalSteps}) · Abbrechen` : 'Lade… · Abbrechen')
    : 'Feed laden';
  const refreshBtnEl = header.querySelector('#tp-cf-refresh-btn');
  if (refreshBtnEl) {
    setBtnIconLabel(refreshBtnEl, fetching ? 'spinner' : 'refresh', refreshLabel);
    refreshBtnEl.title = fetching
      ? 'Laufenden Feed-Abruf abbrechen'
      : 'Deals von Toppreise neu laden (ohne automatische Preis-Verifizierung)';
  }
  const headerPager = header.querySelector('#tp-cf-header-pager');
  const hasItems = Boolean(snapshot?.items?.length);
  if (headerPager) {
    headerPager.hidden = !hasItems;
    if (hasItems) {
      const pageIdx = Number(snapshot?.feedPage) || 0;
      const pageNum = pageIdx + 1;
      const hasNext = hasNextCustomFeedPage(snapshot, activeProfile);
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
        setBtnIconLabel(nextBtn, fetching ? 'spinner' : 'chevRight', '');
        nextBtn.disabled = fetching || !hasNext;
        nextBtn.title = hasNext ? `Weiter zu Seite ${pageNum + 1}` : 'Alle verfügbaren Seiten geladen';
      }
    }
  }
}
