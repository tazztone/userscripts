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
import { getIgnoredCatsSnapshot } from '../features/category-tree-model.js';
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
        <div id="tp-cfc-cats-wrap" class="tp-cfc-cats-grid" style="display:${prof.categoryMode === 'custom' ? 'grid' : 'none'};">${catChecks}</div>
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
        <label class="tp-cfc-chip"><input type="checkbox" id="tp-cfc-autoverify" ${CONFIG.CUSTOM_FEED_AUTO_VERIFY ? 'checked' : ''}> Neue & gefallene Deals nach Refresh automatisch prüfen</label>
      </div>
      <div id="tp-cfc-preview" style="color:#94a3b8;font-size:11.5px;"></div>
    </form>
    <div class="tp-cfc-foot">
      <div>${canDelete ? '<button type="button" class="tp-cf-btn" id="tp-cfc-delete" style="color:#fca5a5;">🗑️ Löschen</button>' : ''}</div>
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

  dlg.querySelectorAll('input[name="tp-cfc-catmode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const wrap = dlg.querySelector('#tp-cfc-cats-wrap');
      if (wrap) wrap.style.display = radio.value === 'custom' && radio.checked ? 'grid' : 'none';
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
    const includeCatIds = Array.from(dlg.querySelectorAll('input[name="tp-cfc-cat"]:checked')).map(el => el.value);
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
