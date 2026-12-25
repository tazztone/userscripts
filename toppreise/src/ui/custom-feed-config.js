/**
 * Custom Deal Feed Profile Configurator Dialog
 * Native <dialog> Top-Layer modal to create/edit/delete feed profiles,
 * configure Preiseinschätzung sources, category sync/whitelist, and server filters.
 */

import {
  PRICE_RATING_SOURCES,
  PRICE_RATING_ORDER,
  AVAILABILITY_OPTIONS,
  SOURCE_SORT_OPTIONS,
  MAX_DEALER_IDS,
  parseDealerIds,
  normalizeFeedProfile
} from '../domain/custom-feed.js';
import { getRootCategoryCatalog, syncIgnoredCatsFromServer } from '../features/custom-feed-fetcher.js';
import {
  harvestDealersFromDoc,
  getDealerCatalog,
  getDealerNameMap,
  queryDealers,
  syncDealerCatalogFromServer
} from '../features/dealer-catalog.js';
import {
  getIgnoredCatsSnapshot,
  getCachedCategoryTree,
  loadNativeCategoryTree,
  searchCategoryTree
} from '../features/category-tree-model.js';
import { showToast } from './toast.js';

export const CONFIG_DIALOG_ID = 'tp-custom-feed-config-dialog';

function escHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function closeCustomFeedConfig() {
  const dlg = typeof document !== 'undefined' ? document.getElementById(CONFIG_DIALOG_ID) : null;
  if (dlg) {
    try { if (dlg.open) dlg.close(); } catch {}
    dlg.remove();
  }
}

export function openCustomFeedConfig(rawProfile, { canDelete = false, onSave, onDelete, onCreateNew } = {}) {
  if (typeof document === 'undefined') return null;
  closeCustomFeedConfig();

  const prof = normalizeFeedProfile(rawProfile);
  const roots = getRootCategoryCatalog();
  const rootIdSet = new Set(roots.map(r => r.id));
  const selectedCatIds = new Set(prof.includeCatIds);
  const selectedDealerIds = new Set(parseDealerIds(prof.dealerId));
  harvestDealersFromDoc(document);
  let dealerCatalog = getDealerCatalog();
  let dealerNameMap = getDealerNameMap(dealerCatalog);
  const ignoredSnap = getIgnoredCatsSnapshot();
  const dlg = document.createElement('dialog');
  dlg.id = CONFIG_DIALOG_ID;

  const ratingChecks = PRICE_RATING_ORDER.map(code => PRICE_RATING_SOURCES[code]).filter(Boolean).map(r => {
    const checked = prof.ratings.includes(r.code) ? 'checked' : '';
    return `<label class="tp-cfc-chip"><input type="checkbox" name="tp-cfc-rating" value="${r.code}" ${checked}> <span>${escHtml(r.label)}</span></label>`;
  }).join('');

  const availOpts = AVAILABILITY_OPTIONS.map(o =>
    `<option value="${o.value}" ${prof.availability === o.value ? 'selected' : ''}>${escHtml(o.label)}</option>`
  ).join('');

  const sortOpts = SOURCE_SORT_OPTIONS.map(o =>
    `<option value="${o.value}" ${prof.sourceSort === o.value ? 'selected' : ''}>${escHtml(o.label)}</option>`
  ).join('');

  const catChecks = roots.map(c => {
    const checked = prof.includeCatIds.includes(c.id) ? 'checked' : '';
    return `<label class="tp-cfc-chip"><input type="checkbox" name="tp-cfc-cat" value="${c.id}" ${checked}> <span>${escHtml(c.title)}</span></label>`;
  }).join('');

  const ippRaw = document.querySelector('.f_PaginationItemsPerPage_NoOfItems')?.value;
  const ippVal = parseInt(ippRaw, 10);
  const showIppHint = Number.isFinite(ippVal) && ippVal > 0 && ippVal < 96;

  dlg.innerHTML = `
    <div class="tp-cfc-head">
      <span>⚙️ Feed konfigurieren</span>
      <button type="button" class="tp-cf-btn" id="tp-cfc-close" title="Schliessen" aria-label="Schliessen">✕</button>
    </div>
    <form class="tp-cfc-body" id="tp-cfc-form">
      <div class="tp-cfc-field">
        <label for="tp-cfc-name">Feed-Name</label>
        <input id="tp-cfc-name" class="tp-cfc-input" type="text" maxlength="50" value="${escHtml(prof.name)}">
      </div>
      <div class="tp-cfc-field">
        <label title="Mehrfach-Treffer werden auf ungeprüften Karten als Top-Treffer markiert">Deal-Quellen</label>
        <div class="tp-cfc-chips">${ratingChecks}</div>
      </div>
      <div class="tp-cfc-field">
        <label>Kategorien</label>
        <div class="tp-cfc-chips">
          <label class="tp-cfc-chip" title="Übernimmt automatisch deine ignorierten Kategorien von /neue-toppreise"><input type="radio" name="tp-cfc-catmode" value="sync" ${prof.categoryMode === 'sync' ? 'checked' : ''}> <span>Sync von /neue-toppreise (<span id="tp-cfc-ignored-count">${ignoredSnap.ids.length}</span> ignoriert)</span></label>
          <label class="tp-cfc-chip" title="Nur gewählte Haupt- und Unterkategorien laden"><input type="radio" name="tp-cfc-catmode" value="custom" ${prof.categoryMode === 'custom' ? 'checked' : ''}> <span>Eigene Auswahl</span></label>
          <label class="tp-cfc-chip" title="Alle Kategorien ohne Ausschlüsse laden"><input type="radio" name="tp-cfc-catmode" value="all" ${prof.categoryMode === 'all' ? 'checked' : ''}> <span>Alle Kategorien</span></label>
          <button type="button" class="tp-cf-btn" id="tp-cfc-sync-btn"${prof.categoryMode === 'sync' ? '' : ' hidden'} title="Ignorierte Kategorien von /neue-toppreise aktualisieren">↻ Sync</button>
        </div>
        <div id="tp-cfc-cats-wrap" style="display:${prof.categoryMode === 'custom' ? 'flex' : 'none'};flex-direction:column;gap:6px;">
          <div class="tp-cfc-search-wrap">
            <input id="tp-cfc-cat-search" class="tp-cfc-input" type="search" placeholder="Unterkategorie suchen (z.B. Grafikkarten, Kopfhörer)…" autocomplete="off">
            <div id="tp-cfc-cat-results" class="tp-cfc-cat-results" hidden></div>
          </div>
          <div id="tp-cfc-selected-subcats" class="tp-cfc-chips"></div>
          <div class="tp-cfc-cats-grid">${catChecks}</div>
        </div>
      </div>
      <div class="tp-cfc-field">
        <label for="tp-cfc-minp">Preis (CHF)</label>
        <div class="tp-cfc-range">
          <input id="tp-cfc-minp" class="tp-cfc-input" type="number" min="0" step="1" placeholder="Min" aria-label="Mindestpreis (CHF)" value="${prof.minPriceChf || ''}">
          <span class="tp-cfc-range-sep">–</span>
          <input id="tp-cfc-maxp" class="tp-cfc-input" type="number" min="0" step="1" placeholder="Max" aria-label="Höchstpreis (CHF)" value="${prof.maxPriceChf || ''}">
        </div>
      </div>
      <details class="tp-cfc-advanced">
        <summary id="tp-cfc-adv-summary">Erweitert</summary>
        <div class="tp-cfc-advanced-body">
          <div class="tp-cfc-grid2">
            <div class="tp-cfc-field">
              <label for="tp-cfc-avail">Verfügbarkeit</label>
              <select id="tp-cfc-avail" class="tp-cfc-select">${availOpts}</select>
            </div>
            <div class="tp-cfc-field">
              <label for="tp-cfc-year" title="Nur Produkte ab diesem Katalog-Erstellungsjahr auf Toppreise">Gelistet ab Jahr</label>
              <input id="tp-cfc-year" class="tp-cfc-input" type="number" min="0" max="2035" step="1" placeholder="alle" value="${prof.minYear || ''}">
            </div>
          </div>
          <div class="tp-cfc-grid2">
            <div class="tp-cfc-field">
              <label for="tp-cfc-sort" title="Serverseitige Sortierung der abgerufenen Toppreise-Seiten">Quell-Sortierung</label>
              <select id="tp-cfc-sort" class="tp-cfc-select">${sortOpts}</select>
            </div>
            <div class="tp-cfc-field">
              <label for="tp-cfc-pages" title="Anzahl abgerufener Toppreise-Seiten pro Quelle und Feed-Seite (mit ◀/▶ blätterbar)">Seiten pro Quelle (1–10)</label>
              <input id="tp-cfc-pages" class="tp-cfc-input" type="number" min="1" max="10" step="1" value="${prof.pagesPerSource}">
            </div>
          </div>
          <div class="tp-cfc-field">
            <label for="tp-cfc-dealer" title="Optional auf bestimmte Händler beschränken (Name suchen, ID oder Toppreise-Link einfügen)">Händler (optional)</label>
            <div class="tp-cfc-search-wrap tp-cfc-dealer-search-wrap">
              <div class="tp-cfc-dealer-row">
                <input id="tp-cfc-dealer" class="tp-cfc-input" type="search" maxlength="200" autocomplete="off" placeholder="Händler suchen (z.B. digitec, BRACK) oder ID/Link…">
                <button type="button" class="tp-cf-btn" id="tp-cfc-dealer-sync" title="Händlerliste von Toppreise (/shops) aktualisieren" aria-label="Händlerliste aktualisieren">↻</button>
              </div>
              <div id="tp-cfc-dealer-results" class="tp-cfc-cat-results tp-cfc-dealer-results" hidden></div>
            </div>
            <div id="tp-cfc-selected-dealers" class="tp-cfc-chips"></div>
          </div>
          ${showIppHint ? `<div class="tp-cfc-hint">💡 Tipp: Toppreise liefert aktuell ${ippVal} Artikel/Seite. Wenn du in der Produktsuche auf 96/Seite umstellst, holt dein Feed bis zu 4× mehr Deals pro Request.</div>` : ''}
        </div>
      </details>
    </form>
    <div class="tp-cfc-foot">
      <div class="tp-cfc-foot-left">
        ${canDelete ? '<button type="button" class="tp-cf-btn tp-cf-btn-danger" id="tp-cfc-delete" title="Aktives Feed-Profil und gespeicherten Snapshot löschen">🗑️ Löschen</button>' : ''}
        ${typeof onCreateNew === 'function' ? '<button type="button" class="tp-cf-btn" id="tp-cfc-new" title="Neues Feed-Profil erstellen">+ Neu</button>' : ''}
        <span id="tp-cfc-preview" class="tp-cfc-preview"></span>
      </div>
      <div class="tp-cf-actions">
        <button type="button" class="tp-cf-btn" id="tp-cfc-cancel">Abbrechen</button>
        <button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cfc-save" title="Profil speichern und Feed sofort neu laden">💾 Speichern & laden</button>
      </div>
    </div>
  `;

  document.body.appendChild(dlg);

  const updatePreview = () => {
    const rCount = dlg.querySelectorAll('input[name="tp-cfc-rating"]:checked').length || 1;
    const pages = Math.max(1, Math.min(10, parseInt(dlg.querySelector('#tp-cfc-pages')?.value, 10) || 1));
    const prevEl = dlg.querySelector('#tp-cfc-preview');
    if (prevEl) {
      prevEl.textContent = `≈ ${rCount * pages} Abrufe`;
      prevEl.title = `${rCount} Quelle(n) × ${pages} Seite(n)`;
    }
  };

  const updateAdvancedSummary = () => {
    const sumEl = dlg.querySelector('#tp-cfc-adv-summary');
    if (!sumEl) return;
    const availVal = dlg.querySelector('#tp-cfc-avail')?.value ?? '';
    const availLabel = AVAILABILITY_OPTIONS.find(o => o.value === availVal)?.label || '';
    const yearNum = parseInt(dlg.querySelector('#tp-cfc-year')?.value, 10);
    const sortVal = dlg.querySelector('#tp-cfc-sort')?.value || 'rd';
    const sortLabel = sortVal !== 'rd' ? (SOURCE_SORT_OPTIONS.find(o => o.value === sortVal)?.label || '') : '';
    const pages = Math.max(1, Math.min(10, parseInt(dlg.querySelector('#tp-cfc-pages')?.value, 10) || 1));
    const pendingDealerIds = parseDealerIds(dlg.querySelector('#tp-cfc-dealer')?.value || '');
    const effectiveDealerIds = Array.from(new Set([...selectedDealerIds, ...pendingDealerIds])).slice(0, MAX_DEALER_IDS);
    let dealerSummary = null;
    if (effectiveDealerIds.length > 0) {
      const names = effectiveDealerIds.slice(0, 2).map(id => dealerNameMap.get(id) || id);
      const extra = effectiveDealerIds.length > 2 ? ` +${effectiveDealerIds.length - 2}` : '';
      dealerSummary = `Händler: ${names.join(', ')}${extra}`;
    }
    const parts = [
      'Erweitert',
      availLabel || null,
      Number.isFinite(yearNum) && yearNum >= 2000 ? `ab ${yearNum}` : null,
      sortLabel || null,
      `${pages} ${pages === 1 ? 'Seite' : 'Seiten'}`,
      dealerSummary
    ].filter(Boolean);
    sumEl.textContent = parts.join(' · ');
  };

  updatePreview();
  updateAdvancedSummary();

  const renderSelectedSubcatChips = () => {
    const chipsEl = dlg.querySelector('#tp-cfc-selected-subcats');
    if (!chipsEl) return;
    const tree = getCachedCategoryTree();
    const subIds = Array.from(selectedCatIds).filter(id => !rootIdSet.has(id));
    if (subIds.length === 0) {
      chipsEl.innerHTML = '';
      return;
    }
    chipsEl.innerHTML = subIds.map(id => {
      const node = tree?.byId?.get(id) || tree?.byId?.get(id.replace(/^c/i, ''));
      const label = node?.title || id;
      return `<span class="tp-cfc-subcat-chip" data-subcat-id="${escHtml(id)}">${escHtml(label)} <button type="button" class="tp-cfc-subcat-rm" data-rm-id="${escHtml(id)}" aria-label="Entfernen">×</button></span>`;
    }).join('');
  };
  renderSelectedSubcatChips();
  loadNativeCategoryTree().then(() => { if (dlg.isConnected) renderSelectedSubcatChips(); }).catch(() => {});

  dlg.querySelector('#tp-cfc-form')?.addEventListener('submit', e => {
    e.preventDefault();
  });
  dlg.addEventListener('cancel', e => {
    const dealerRes = dlg.querySelector('#tp-cfc-dealer-results');
    const catRes = dlg.querySelector('#tp-cfc-cat-results');
    const dealerOpen = dealerRes && !dealerRes.hidden;
    const catOpen = catRes && !catRes.hidden;
    if (dealerOpen || catOpen) {
      e.preventDefault();
      if (dealerOpen) dealerRes.hidden = true;
      if (catOpen) catRes.hidden = true;
    }
  });
  dlg.addEventListener('close', () => {
    if (dealerSyncController) {
      dealerSyncController.abort();
      dealerSyncController = null;
    }
    if (dealerRenderTimer) {
      clearTimeout(dealerRenderTimer);
      dealerRenderTimer = null;
    }
    dlg.remove();
  });
  dlg.addEventListener('click', e => {
    if (e.target === dlg) {
      closeCustomFeedConfig();
      return;
    }
    if (!e.target?.closest?.('.tp-cfc-dealer-search-wrap')) {
      const dealerRes = dlg.querySelector('#tp-cfc-dealer-results');
      if (dealerRes && !dealerRes.hidden) dealerRes.hidden = true;
    }
  });

  dlg.querySelector('#tp-cfc-selected-subcats')?.addEventListener('click', e => {
    const rmBtn = e.target?.closest?.('.tp-cfc-subcat-rm');
    const rmId = rmBtn?.getAttribute('data-rm-id');
    if (!rmId) return;
    selectedCatIds.delete(rmId);
    renderSelectedSubcatChips();
  });

  dlg.querySelectorAll('input[name="tp-cfc-cat"]').forEach(cb => {
    cb.addEventListener('change', () => {
      if (cb.checked) selectedCatIds.add(cb.value);
      else selectedCatIds.delete(cb.value);
    });
  });

  const searchInput = dlg.querySelector('#tp-cfc-cat-search');
  const resultsEl = dlg.querySelector('#tp-cfc-cat-results');
  searchInput?.addEventListener('input', async () => {
    const q = searchInput.value.trim();
    if (!q || !resultsEl) {
      if (resultsEl) { resultsEl.innerHTML = ''; resultsEl.hidden = true; }
      return;
    }
    const tree = getCachedCategoryTree() || await loadNativeCategoryTree().catch(() => null);
    if (!dlg.isConnected || searchInput.value.trim() !== q) return;
    const hits = searchCategoryTree(tree, q, 10);
    if (!hits.length) {
      resultsEl.innerHTML = '<div class="tp-cfc-cat-empty">Keine Kategorien gefunden</div>';
      resultsEl.hidden = false;
      return;
    }
    resultsEl.innerHTML = hits.map(n => {
      const mark = selectedCatIds.has(n.id) ? '✓ ' : '';
      return `<button type="button" class="tp-cfc-cat-result-item" data-pick-id="${escHtml(n.id)}">${mark}${escHtml(n.breadcrumb || n.title)}</button>`;
    }).join('');
    resultsEl.hidden = false;
  });

  searchInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      resultsEl?.querySelector('.tp-cfc-cat-result-item')?.click();
    }
  });

  resultsEl?.addEventListener('click', e => {
    const btn = e.target?.closest?.('.tp-cfc-cat-result-item');
    const pickId = btn?.getAttribute('data-pick-id');
    if (!pickId) return;
    selectedCatIds.add(pickId);
    for (const cb of dlg.querySelectorAll('input[name="tp-cfc-cat"]')) {
      if (cb.value === pickId) { cb.checked = true; break; }
    }
    renderSelectedSubcatChips();
    if (searchInput) searchInput.value = '';
    resultsEl.innerHTML = '';
    resultsEl.hidden = true;
  });

  const dealerInput = dlg.querySelector('#tp-cfc-dealer');
  const dealerResultsEl = dlg.querySelector('#tp-cfc-dealer-results');
  const dealerChipsEl = dlg.querySelector('#tp-cfc-selected-dealers');
  const dealerSyncBtn = dlg.querySelector('#tp-cfc-dealer-sync');
  let dealerSyncController = null;
  let dealerSyncLoading = false;
  let dealerSyncProgress = null;
  let dealerActiveLetter = '';
  let dealerRenderTimer = null;
  let dealerAlphaSig = '';
  let dealerListSig = '';
  let dealerAlphaEl = null;
  let dealerListEl = null;
  let dealerFootEl = null;

  const ensureDealerShell = () => {
    if (!dealerResultsEl || dealerListEl) return;
    dealerResultsEl.innerHTML =
      '<div class="tp-cfc-dealer-alpha" hidden></div>' +
      '<div class="tp-cfc-dealer-list"></div>' +
      '<div class="tp-cfc-dealer-foot" hidden></div>';
    dealerAlphaEl = dealerResultsEl.querySelector('.tp-cfc-dealer-alpha');
    dealerListEl = dealerResultsEl.querySelector('.tp-cfc-dealer-list');
    dealerFootEl = dealerResultsEl.querySelector('.tp-cfc-dealer-foot');
  };

  const refreshDealerCatalogState = (nextCatalog) => {
    dealerCatalog = nextCatalog || getDealerCatalog();
    dealerNameMap = getDealerNameMap(dealerCatalog);
    dealerAlphaSig = '';
    dealerListSig = '';
    renderSelectedDealerChips();
    updateAdvancedSummary();
  };

  const renderSelectedDealerChips = () => {
    if (!dealerChipsEl) return;
    const ids = Array.from(selectedDealerIds);
    if (ids.length === 0) {
      dealerChipsEl.innerHTML = '';
      return;
    }
    dealerChipsEl.innerHTML = ids.map(id => {
      const label = dealerNameMap.get(id) || `#${id}`;
      return `<span class="tp-cfc-subcat-chip" data-dealer-id="${escHtml(id)}" title="Händler-ID ${escHtml(id)}">${escHtml(label)} <button type="button" class="tp-cfc-subcat-rm tp-cfc-dealer-rm" data-rm-dealer-id="${escHtml(id)}" aria-label="Entfernen">×</button></span>`;
    }).join('');
  };

  const renderDealerDropdown = ({ scrollIntoView = false, resetScroll = false } = {}) => {
    if (!dealerResultsEl || !dealerInput) return;
    ensureDealerShell();
    const q = dealerInput.value.trim();
    const parsedFromQuery = q ? parseDealerIds(q).filter(id => !selectedDealerIds.has(id)) : [];
    const activeFavOnly = !q && dealerActiveLetter === '__fav__';
    const activeLetterBucket = (!q && !activeFavOnly) ? dealerActiveLetter : '';
    const { items, totalCount, letters, hasFavorites } = queryDealers(dealerCatalog, {
      query: q,
      letter: activeLetterBucket,
      favoritesOnly: activeFavOnly,
      limit: 0
    });

    if (dealerAlphaEl) {
      const showAlpha = dealerCatalog.dealers.length > 30;
      dealerAlphaEl.hidden = !showAlpha;
      if (showAlpha) {
        const nextAlphaSig = `${q ? 1 : 0}|${dealerActiveLetter}|${hasFavorites ? 1 : 0}|${letters.join(',')}`;
        if (nextAlphaSig !== dealerAlphaSig) {
          dealerAlphaSig = nextAlphaSig;
          const btns = [];
          const effectiveActive = q ? '' : dealerActiveLetter;
          btns.push(`<button type="button" class="tp-cfc-alpha-btn${effectiveActive === '' ? ' active' : ''}" data-dealer-letter="">Alle</button>`);
          if (hasFavorites) {
            btns.push(`<button type="button" class="tp-cfc-alpha-btn${effectiveActive === '__fav__' ? ' active' : ''}" data-dealer-letter="__fav__" title="Favoriten">★</button>`);
          }
          for (const ch of letters) {
            btns.push(`<button type="button" class="tp-cfc-alpha-btn${effectiveActive === ch ? ' active' : ''}" data-dealer-letter="${escHtml(ch)}">${escHtml(ch)}</button>`);
          }
          dealerAlphaEl.innerHTML = btns.join('');
        }
      }
    }

    if (dealerListEl) {
      const nextListSig = `${dealerCatalog.updatedAt}|${dealerCatalog.dealers.length}|${dealerSyncLoading ? 1 : 0}|${q}|${activeLetterBucket}|${activeFavOnly ? 1 : 0}|${Array.from(selectedDealerIds).join('.')}`;
      if (nextListSig !== dealerListSig) {
        dealerListSig = nextListSig;
        const rows = [];
        if (parsedFromQuery.length > 0) {
          const display = parsedFromQuery.map(id => dealerNameMap.get(id) || id).join(', ');
          rows.push(`<button type="button" class="tp-cfc-cat-result-item tp-cfc-dealer-item" data-pick-dealer-ids="${escHtml(parsedFromQuery.join('.'))}"><span>+ Händler-ID ${escHtml(display)} hinzufügen</span></button>`);
        }
        for (const d of items) {
          const selected = selectedDealerIds.has(d.id);
          const favHtml = d.isFavorite ? '<span class="tp-cfc-dealer-fav" title="Favorit">★</span> ' : '';
          const mark = selected ? '✓ ' : '';
          const metaParts = [d.hits > 0 ? `${d.hits}` : null, `#${d.id}`].filter(Boolean).join(' · ');
          rows.push(`<button type="button" class="tp-cfc-cat-result-item tp-cfc-dealer-item" data-pick-dealer-id="${escHtml(d.id)}"><span>${mark}${favHtml}${escHtml(d.name)}</span><span class="tp-cfc-dealer-meta">${escHtml(metaParts)}</span></button>`);
        }
        if (rows.length === 0) {
          const emptyMsg = dealerSyncLoading
            ? 'Lade Händlerliste…'
            : (dealerCatalog.dealers.length === 0
                ? 'Keine Händler im Cache — ↻ klicken oder ID/Link einfügen'
                : 'Keine Händler gefunden');
          dealerListEl.innerHTML = `<div class="tp-cfc-cat-empty">${emptyMsg}</div>`;
        } else {
          dealerListEl.innerHTML = rows.join('');
        }
      }
      if (resetScroll) dealerListEl.scrollTop = 0;
    }

    if (dealerFootEl) {
      if (dealerSyncLoading && dealerSyncProgress) {
        dealerFootEl.textContent = `Lade Händlerliste (${dealerSyncProgress.step}/${dealerSyncProgress.total} · ${dealerSyncProgress.count} gefunden)…`;
        dealerFootEl.hidden = false;
      } else if (dealerSyncLoading) {
        dealerFootEl.textContent = 'Lade Händlerliste…';
        dealerFootEl.hidden = false;
      } else if (dealerCatalog.dealers.length > 0) {
        if (q) {
          dealerFootEl.textContent = `${totalCount} Treffer für „${q}“`;
        } else if (activeFavOnly) {
          dealerFootEl.textContent = `${totalCount} Favoriten`;
        } else if (activeLetterBucket) {
          dealerFootEl.textContent = `${totalCount} in „${activeLetterBucket}“`;
        } else {
          dealerFootEl.textContent = `${totalCount} Händler`;
        }
        dealerFootEl.hidden = false;
      } else {
        dealerFootEl.hidden = true;
      }
    }

    dealerResultsEl.hidden = false;
    if (scrollIntoView) dealerResultsEl.scrollIntoView?.({ block: 'nearest' });
  };

  const flushDealerRender = (opts) => {
    if (dealerRenderTimer) {
      clearTimeout(dealerRenderTimer);
      dealerRenderTimer = null;
    }
    renderDealerDropdown(opts);
  };

  const toggleDealerId = (rawId) => {
    const id = String(rawId || '').trim();
    if (!id) return;
    if (selectedDealerIds.has(id)) {
      selectedDealerIds.delete(id);
    } else if (selectedDealerIds.size < MAX_DEALER_IDS) {
      selectedDealerIds.add(id);
    } else {
      showToast(`Maximal ${MAX_DEALER_IDS} Händler auswählbar`);
      return;
    }
    dealerListSig = '';
    renderSelectedDealerChips();
    updateAdvancedSummary();
  };

  const triggerDealerSync = async () => {
    if (dealerSyncBtn) dealerSyncBtn.disabled = true;
    dealerSyncLoading = true;
    dealerSyncProgress = null;
    if (dealerSyncController) dealerSyncController.abort();
    dealerSyncController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const signal = dealerSyncController?.signal ?? null;
    if (dealerResultsEl && !dealerResultsEl.hidden) renderDealerDropdown();
    try {
      const res = await syncDealerCatalogFromServer(undefined, {
        force: true,
        signal,
        onProgress: (prog) => {
          dealerSyncProgress = prog;
          if (dlg.isConnected && dealerResultsEl && !dealerResultsEl.hidden) {
            renderDealerDropdown();
          }
        }
      });
      if (!dlg.isConnected) return;
      dealerSyncLoading = false;
      dealerSyncProgress = null;
      refreshDealerCatalogState(res.catalog);
      if (dealerResultsEl && !dealerResultsEl.hidden) renderDealerDropdown();
      if (!res.skippedCooldown) {
        if (res.failedPages > 0 || res.aborted) {
          const detail = res.failedPages > 0 ? `${res.failedPages} Seiten fehlgeschlagen` : 'abgebrochen';
          showToast(`⚠ ${res.catalog.dealers.length} Händler geladen (${detail})`);
        } else {
          const suffix = res.addedCount > 0 ? ` (+${res.addedCount} neu)` : '';
          showToast(`✓ ${res.catalog.dealers.length} Händler geladen${suffix}`);
        }
      }
    } catch (err) {
      dealerSyncLoading = false;
      dealerSyncProgress = null;
      if (!dlg.isConnected) return;
      if (dealerResultsEl && !dealerResultsEl.hidden) renderDealerDropdown();
      showToast(`Händler-Sync fehlgeschlagen (${err?.message || 'Fehler'})`);
    } finally {
      dealerSyncController = null;
      dealerSyncLoading = false;
      dealerSyncProgress = null;
      if (dealerSyncBtn) dealerSyncBtn.disabled = false;
    }
  };

  renderSelectedDealerChips();

  dealerChipsEl?.addEventListener('click', e => {
    const rmBtn = e.target?.closest?.('.tp-cfc-dealer-rm');
    const rmId = rmBtn?.getAttribute('data-rm-dealer-id');
    if (!rmId) return;
    selectedDealerIds.delete(rmId);
    dealerListSig = '';
    renderSelectedDealerChips();
    updateAdvancedSummary();
    if (dealerResultsEl && !dealerResultsEl.hidden) renderDealerDropdown();
  });

  dealerInput?.addEventListener('focus', () => {
    flushDealerRender({ scrollIntoView: true });
  });
  dealerInput?.addEventListener('click', () => {
    if (dealerResultsEl?.hidden) flushDealerRender({ scrollIntoView: true });
  });
  dealerInput?.addEventListener('input', () => {
    const isClearOnLarge = dealerInput.value.trim() === '' && dealerCatalog.dealers.length > 300;
    if (dealerRenderTimer) {
      clearTimeout(dealerRenderTimer);
      dealerRenderTimer = null;
    }
    if (isClearOnLarge) {
      dealerRenderTimer = setTimeout(() => {
        dealerRenderTimer = null;
        if (dlg.isConnected) renderDealerDropdown({ scrollIntoView: true, resetScroll: true });
      }, 60);
    } else {
      renderDealerDropdown({ scrollIntoView: true, resetScroll: true });
    }
  });
  dealerInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (dealerRenderTimer) flushDealerRender({ scrollIntoView: false });
      dealerResultsEl?.querySelector('.tp-cfc-dealer-list .tp-cfc-cat-result-item')?.click();
    }
  });

  dealerResultsEl?.addEventListener('click', e => {
    const letterBtn = e.target?.closest?.('[data-dealer-letter]');
    if (letterBtn) {
      const nextLetter = letterBtn.getAttribute('data-dealer-letter') || '';
      dealerActiveLetter = (nextLetter && nextLetter === dealerActiveLetter) ? '' : nextLetter;
      if (dealerInput && dealerInput.value) dealerInput.value = '';
      flushDealerRender({ scrollIntoView: false, resetScroll: true });
      return;
    }
    const btn = e.target?.closest?.('.tp-cfc-cat-result-item');
    if (!btn) return;
    const bulkIds = btn.getAttribute('data-pick-dealer-ids');
    const singleId = btn.getAttribute('data-pick-dealer-id');
    if (bulkIds) {
      for (const id of parseDealerIds(bulkIds)) {
        if (!selectedDealerIds.has(id)) toggleDealerId(id);
      }
    } else if (singleId) {
      toggleDealerId(singleId);
    } else {
      return;
    }
    if (dealerInput) dealerInput.value = '';
    dealerResultsEl.hidden = true;
    updateAdvancedSummary();
  });

  dealerSyncBtn?.addEventListener('click', () => {
    triggerDealerSync();
  });

  dlg.querySelectorAll('input[name="tp-cfc-catmode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const isCustom = radio.value === 'custom' && radio.checked;
      const isSync = radio.value === 'sync' && radio.checked;
      const wrap = dlg.querySelector('#tp-cfc-cats-wrap');
      if (wrap) wrap.style.display = isCustom ? 'flex' : 'none';
      const syncBtn = dlg.querySelector('#tp-cfc-sync-btn');
      if (syncBtn) syncBtn.hidden = !isSync;
    });
  });
  dlg.querySelectorAll('input[name="tp-cfc-rating"], #tp-cfc-pages').forEach(el => {
    el.addEventListener('change', updatePreview);
    el.addEventListener('input', updatePreview);
  });
  dlg.querySelectorAll('#tp-cfc-avail, #tp-cfc-year, #tp-cfc-sort, #tp-cfc-pages, #tp-cfc-dealer').forEach(el => {
    el.addEventListener('change', updateAdvancedSummary);
    el.addEventListener('input', updateAdvancedSummary);
  });

  dlg.querySelector('#tp-cfc-sync-btn')?.addEventListener('click', async () => {
    const btn = dlg.querySelector('#tp-cfc-sync-btn');
    if (btn) btn.disabled = true;
    try {
      const ids = await syncIgnoredCatsFromServer();
      const cntEl = dlg.querySelector('#tp-cfc-ignored-count');
      if (cntEl) cntEl.textContent = String(ids.length);
      showToast(`✓ ${ids.length} ignorierte Kategorien synchronisiert`);
    } catch (err) {
      showToast(`Sync fehlgeschlagen (${err?.message || 'Fehler'})`);
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  dlg.querySelector('#tp-cfc-close')?.addEventListener('click', closeCustomFeedConfig);
  dlg.querySelector('#tp-cfc-cancel')?.addEventListener('click', closeCustomFeedConfig);
  dlg.querySelector('#tp-cfc-delete')?.addEventListener('click', () => {
    closeCustomFeedConfig();
    onDelete?.(prof.id);
  });
  dlg.querySelector('#tp-cfc-new')?.addEventListener('click', () => {
    closeCustomFeedConfig();
    onCreateNew?.();
  });
  dlg.querySelector('#tp-cfc-save')?.addEventListener('click', () => {
    const ratings = Array.from(dlg.querySelectorAll('input[name="tp-cfc-rating"]:checked')).map(el => el.value);
    const catMode = dlg.querySelector('input[name="tp-cfc-catmode"]:checked')?.value || 'sync';
    const includeCatIds = Array.from(selectedCatIds);

    const mergedDealerIds = Array.from(
      new Set([...selectedDealerIds, ...parseDealerIds(dlg.querySelector('#tp-cfc-dealer')?.value || '')])
    ).slice(0, MAX_DEALER_IDS);

    const updated = normalizeFeedProfile({
      id: prof.id,
      name: dlg.querySelector('#tp-cfc-name')?.value,
      ratings: ratings.length ? ratings : ['2'],
      categoryMode: catMode,
      includeCatIds,
      minPriceChf: parseFloat(dlg.querySelector('#tp-cfc-minp')?.value) || 0,
      maxPriceChf: parseFloat(dlg.querySelector('#tp-cfc-maxp')?.value) || 0,
      availability: dlg.querySelector('#tp-cfc-avail')?.value ?? '1',
      minYear: parseInt(dlg.querySelector('#tp-cfc-year')?.value, 10) || 0,
      dealerId: mergedDealerIds.join('.'),
      sourceSort: dlg.querySelector('#tp-cfc-sort')?.value || 'rd',
      pagesPerSource: parseInt(dlg.querySelector('#tp-cfc-pages')?.value, 10) || 2
    });
    closeCustomFeedConfig();
    onSave?.(updated);
  });

  if (typeof dlg.showModal === 'function') {
    try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); }
  } else {
    dlg.setAttribute('open', '');
  }
  return dlg;
}
