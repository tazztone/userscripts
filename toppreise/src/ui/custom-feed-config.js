/**
 * Custom Deal Feed Profile Configurator Dialog
 * Native <dialog> Top-Layer modal to create/edit/delete feed profiles,
 * configure Preiseinschätzung sources, category sync/whitelist, and server filters.
 */

import {
  PRICE_RATING_SOURCES,
  AVAILABILITY_OPTIONS,
  SOURCE_SORT_OPTIONS,
  normalizeFeedProfile
} from '../domain/custom-feed.js';
import { getRootCategoryCatalog, syncIgnoredCatsFromServer } from '../features/custom-feed-fetcher.js';
import {
  getIgnoredCatsSnapshot,
  getCachedCategoryTree,
  loadNativeCategoryTree,
  searchCategoryTree
} from '../features/category-tree-model.js';
import { CONFIG, updateConfig } from '../state/config.js';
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

export function openCustomFeedConfig(rawProfile, { canDelete = false, onSave, onDelete } = {}) {
  if (typeof document === 'undefined') return null;
  closeCustomFeedConfig();

  const prof = normalizeFeedProfile(rawProfile);
  const roots = getRootCategoryCatalog();
  const rootIdSet = new Set(roots.map(r => r.id));
  const selectedCatIds = new Set(prof.includeCatIds);
  const ignoredSnap = getIgnoredCatsSnapshot();
  const dlg = document.createElement('dialog');
  dlg.id = CONFIG_DIALOG_ID;

  const ratingChecks = Object.values(PRICE_RATING_SOURCES).map(r => {
    const checked = prof.ratings.includes(r.code) ? 'checked' : '';
    return `<label class="tp-cfc-chip"><input type="checkbox" name="tp-cfc-rating" value="${r.code}" ${checked}> ${escHtml(r.label)}</label>`;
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

  const hasNonDefaultAdvanced =
    prof.availability !== '1' ||
    prof.minYear > 0 ||
    !!prof.dealerId ||
    prof.sourceSort !== 'rd' ||
    prof.pagesPerSource !== 2;
  const ippRaw = document.querySelector('.f_PaginationItemsPerPage_NoOfItems')?.value;
  const ippVal = parseInt(ippRaw, 10);
  const showIppHint = Number.isFinite(ippVal) && ippVal > 0 && ippVal < 96;

  dlg.innerHTML = `
    <div class="tp-cfc-head">
      <span>⚙️ Feed konfigurieren</span>
      <button type="button" class="tp-cf-btn" id="tp-cfc-close" aria-label="Schliessen">✕</button>
    </div>
    <form class="tp-cfc-body" id="tp-cfc-form">
      <div class="tp-cfc-field">
        <label for="tp-cfc-name">Feed-Name</label>
        <input id="tp-cfc-name" class="tp-cfc-input" type="text" maxlength="50" value="${escHtml(prof.name)}">
      </div>
      <div class="tp-cfc-field">
        <label>Preiseinschätzung (Quellen — Doppeltreffer werden markiert)</label>
        <div class="tp-cfc-chips">${ratingChecks}</div>
      </div>
      <div class="tp-cfc-field">
        <label>Kategorien</label>
        <div class="tp-cfc-chips">
          <label class="tp-cfc-chip"><input type="radio" name="tp-cfc-catmode" value="sync" ${prof.categoryMode === 'sync' ? 'checked' : ''}> Sync von /neue-toppreise (<span id="tp-cfc-ignored-count">${ignoredSnap.ids.length}</span> ignoriert)</label>
          <label class="tp-cfc-chip"><input type="radio" name="tp-cfc-catmode" value="custom" ${prof.categoryMode === 'custom' ? 'checked' : ''}> Eigene Auswahl</label>
          <button type="button" class="tp-cf-btn" id="tp-cfc-sync-btn" title="Ignorierte Kategorien von /neue-toppreise aktualisieren">↻ Sync</button>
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
      <div class="tp-cfc-grid2">
        <div class="tp-cfc-field">
          <label for="tp-cfc-minp">Preis ab (CHF, 0 = egal)</label>
          <input id="tp-cfc-minp" class="tp-cfc-input" type="number" min="0" step="1" value="${prof.minPriceChf || ''}">
        </div>
        <div class="tp-cfc-field">
          <label for="tp-cfc-maxp">Preis bis (CHF, 0 = egal)</label>
          <input id="tp-cfc-maxp" class="tp-cfc-input" type="number" min="0" step="1" value="${prof.maxPriceChf || ''}">
        </div>
      </div>
      <details class="tp-cfc-advanced"${hasNonDefaultAdvanced ? ' open' : ''}>
        <summary>Erweitert (Verfügbarkeit, Jahr, Händler, Abruf)</summary>
        <div class="tp-cfc-advanced-body">
          <div class="tp-cfc-grid2">
            <div class="tp-cfc-field">
              <label for="tp-cfc-avail">Verfügbarkeit</label>
              <select id="tp-cfc-avail" class="tp-cfc-select">${availOpts}</select>
            </div>
            <div class="tp-cfc-field">
              <label for="tp-cfc-year">Gelistet ab Jahr (0 = alle)</label>
              <input id="tp-cfc-year" class="tp-cfc-input" type="number" min="0" max="2035" step="1" value="${prof.minYear || ''}">
            </div>
          </div>
          <div class="tp-cfc-grid2">
            <div class="tp-cfc-field">
              <label for="tp-cfc-sort">Quell-Sortierung</label>
              <select id="tp-cfc-sort" class="tp-cfc-select">${sortOpts}</select>
            </div>
            <div class="tp-cfc-field">
              <label for="tp-cfc-pages">Seiten pro Quelle (1–4)</label>
              <input id="tp-cfc-pages" class="tp-cfc-input" type="number" min="1" max="4" step="1" value="${prof.pagesPerSource}">
            </div>
          </div>
          <div class="tp-cfc-field">
            <label for="tp-cfc-dealer">Händler-ID (optional, z.B. 2066)</label>
            <input id="tp-cfc-dealer" class="tp-cfc-input" type="text" maxlength="40" placeholder="leer = alle Händler" value="${escHtml(prof.dealerId || '')}">
          </div>
          <div class="tp-cfc-field">
            <label class="tp-cfc-chip"><input type="checkbox" id="tp-cfc-autoverify" ${CONFIG.CUSTOM_FEED_AUTO_VERIFY ? 'checked' : ''}> Neue & gefallene Deals nach Refresh automatisch prüfen</label>
          </div>
          ${showIppHint ? `<div class="tp-cfc-hint">💡 Tipp: Toppreise liefert aktuell ${ippVal} Artikel/Seite. Wenn du in der Produktsuche auf 96/Seite umstellst, holt dein Feed bis zu 4× mehr Deals pro Request.</div>` : ''}
        </div>
      </details>
      <div id="tp-cfc-preview" class="tp-cfc-preview"></div>
    </form>
    <div class="tp-cfc-foot">
      <div>${canDelete ? '<button type="button" class="tp-cf-btn tp-cf-btn-danger" id="tp-cfc-delete">🗑️ Löschen</button>' : ''}</div>
      <div class="tp-cf-actions">
        <button type="button" class="tp-cf-btn" id="tp-cfc-cancel">Abbrechen</button>
        <button type="button" class="tp-cf-btn tp-cf-btn-primary" id="tp-cfc-save">💾 Speichern & laden</button>
      </div>
    </div>
  `;

  document.body.appendChild(dlg);

  const updatePreview = () => {
    const rCount = dlg.querySelectorAll('input[name="tp-cfc-rating"]:checked').length || 1;
    const pages = Math.max(1, Math.min(4, parseInt(dlg.querySelector('#tp-cfc-pages')?.value, 10) || 1));
    const prevEl = dlg.querySelector('#tp-cfc-preview');
    if (prevEl) prevEl.textContent = `Abrufplan: ${rCount} Quelle(n) × ${pages} Seite(n) = ${rCount * pages} Requests`;
  };
  updatePreview();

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
  dlg.addEventListener('close', () => {
    dlg.remove();
  });
  dlg.addEventListener('click', e => {
    if (e.target === dlg) closeCustomFeedConfig();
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
    const rootCb = dlg.querySelector(`input[name="tp-cfc-cat"][value="${pickId}"]`);
    if (rootCb) rootCb.checked = true;
    renderSelectedSubcatChips();
    if (searchInput) searchInput.value = '';
    resultsEl.innerHTML = '';
    resultsEl.hidden = true;
  });

  dlg.querySelectorAll('input[name="tp-cfc-catmode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const wrap = dlg.querySelector('#tp-cfc-cats-wrap');
      if (wrap) wrap.style.display = radio.value === 'custom' && radio.checked ? 'flex' : 'none';
    });
  });
  dlg.querySelectorAll('input[name="tp-cfc-rating"], #tp-cfc-pages').forEach(el => {
    el.addEventListener('change', updatePreview);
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
  dlg.querySelector('#tp-cfc-save')?.addEventListener('click', () => {
    const ratings = Array.from(dlg.querySelectorAll('input[name="tp-cfc-rating"]:checked')).map(el => el.value);
    const catMode = dlg.querySelector('input[name="tp-cfc-catmode"]:checked')?.value || 'sync';
    const includeCatIds = Array.from(selectedCatIds);
    const autoVerify = !!dlg.querySelector('#tp-cfc-autoverify')?.checked;
    updateConfig('CUSTOM_FEED_AUTO_VERIFY', autoVerify);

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
      dealerId: dlg.querySelector('#tp-cfc-dealer')?.value || '',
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
