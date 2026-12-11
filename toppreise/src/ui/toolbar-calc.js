/**
 * Toolbar calc controls (split from ui/toolbar.js): weight/min-points/horizon/
 * outlier slider pairs, calc popover assembly + reset, live sync.
 * Sections re-query the live bar by ID (bar can be removed + recreated).
 */

import { CONFIG, updateConfig, updateConfigs, weightText, horizonText, horizonUiToStored, horizonStoredToUi, clampMinPoints, minPointsToIndex, minPointsFromIndex, MIN_POINTS_STEPS, paintMinPoints } from '../state/config.js';
import { recomputeCachedMedians } from '../scanner/cache.js';
import { triggerProcessListings } from '../page/adapter.js';
import { showToast } from './toast.js';
import { buildCalcPreview, refreshCalcPreview } from './calc-preview.js';
import { setTextIfChanged } from './badges.js';

function pokePreviewFocus(kind) {
  const box = document.getElementById('tp-calc-preview');
  if (!box) return;
  box.dataset.focus = kind;
  clearTimeout(box._tpFocusT);
  box._tpFocusT = setTimeout(() => { if (box.dataset.focus === kind) delete box.dataset.focus; }, 600);
}

function bindDebouncedSlider(wrapper, { rangeId, labelId, read, paint, onCommit, focus }) {
  if (!wrapper) return;
  const range = wrapper.querySelector(rangeId);
  const label = wrapper.querySelector(labelId);
  if (!range) return;
  const doPaint = () => { if (label) paint(label, read(range)); };
  doPaint();
  let deb;
  let dragging = false;
  range.addEventListener('pointerdown', () => { dragging = true; clearTimeout(deb); });
  const endDrag = () => { dragging = false; };
  range.addEventListener('pointerup', endDrag);
  range.addEventListener('pointercancel', endDrag);
  range.oninput = () => {
    doPaint();
    if (focus) pokePreviewFocus(focus);
    clearTimeout(deb);
    if (!dragging) deb = setTimeout(() => onCommit(read(range), false), 450);
  };
  range.onchange = () => {
    dragging = false;
    clearTimeout(deb);
    const v = read(range);
    doPaint();
    onCommit(v, true);
  };
}

function createSliderWrapper({ id, extraClass = '', labelText, hint = '', labelId, rangeId, min, max, step, value, poles = null, chips = null, sliderConfig }) {
  const wrapper = document.createElement('div');
  wrapper.className = 'tp-threshold-wrapper' + (extraClass ? ` ${extraClass}` : '');
  wrapper.id = id;
  const polesHtml = poles
    ? `<div class="tp-calc-poles"><span>${poles[0]}</span><span>${poles[1]}</span></div>`
    : '';
  const chipsHtml = chips
    ? `<div class="tp-calc-chips">${chips.map(c => `<button type="button" class="tp-calc-chip" data-chip-val="${c.v}" aria-pressed="false">${c.label}</button>`).join('')}</div>`
    : '';
  wrapper.innerHTML = `
    <div class="tp-calc-row-head">
      <span class="tp-stepper-label">${labelText}</span>
      <span class="tp-weight-label" id="${labelId.replace('#', '')}"></span>
    </div>
    ${hint ? `<div class="tp-calc-hint">${hint}</div>` : ''}
    <input type="range" id="${rangeId.replace('#', '')}" min="${min}" max="${max}" step="${step}" value="${value}">
    ${polesHtml}${chipsHtml}`;
  bindDebouncedSlider(wrapper, { rangeId, labelId, ...sliderConfig });
  if (chips) {
    const range = wrapper.querySelector(rangeId);
    wrapper.querySelectorAll('.tp-calc-chip').forEach(btn => {
      btn.addEventListener('click', () => {
        if (!range) return;
        range.value = btn.dataset.chipVal;
        range.dispatchEvent(new Event('input', { bubbles: true }));
        range.dispatchEvent(new Event('change', { bubbles: true }));
      });
    });
  }
  return wrapper;
}

function syncWeightChips(weightRecord) {
  const pct = Math.round(weightRecord * 100);
  document.querySelectorAll('#tp-bar-weight-wrapper .tp-calc-chip').forEach(btn => {
    const active = Number(btn.dataset.chipVal) === pct;
    btn.classList.toggle('tp-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function syncHorizonChips(horizonDays) {
  const uiVal = horizonStoredToUi(horizonDays);
  document.querySelectorAll('#tp-bar-horizon-wrapper .tp-calc-chip').forEach(btn => {
    const active = Number(btn.dataset.chipVal) === uiVal;
    btn.classList.toggle('tp-active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function syncQualitySummary() {
  const el = document.getElementById('tp-calc-quality-summary');
  if (!el) return;
  const mpEl = document.getElementById('tp-bar-minpoints-range');
  const minPts = mpEl ? minPointsFromIndex(mpEl.value) : clampMinPoints(CONFIG.BESTPREISE_MIN_POINTS);
  setTextIfChanged(el, `Min. ${minPts} Pkt`);
}

function buildWeightWrapper() {
  const readWeight = range => Math.max(0, Math.min(1, (parseInt(range.value, 10) || 0) / 100));
  return createSliderWrapper({
    id: 'tp-bar-weight-wrapper',
    labelText: 'Gewichtung',
    hint: 'Mischt Rabatt zum Ø-Preis mit Abstand zum bisherigen Rekord-Tief.',
    labelId: '#tp-bar-weight-label',
    rangeId: '#tp-bar-weight-range',
    min: 0, max: 100, step: 5, value: 50,
    poles: ['← Ø-Rabatt', 'Rekord-Marge →'],
    chips: [
      { v: 0, label: '0% Ø' },
      { v: 50, label: '50/50' },
      { v: 75, label: '75% Rek' },
      { v: 100, label: '100% Rek' },
    ],
    sliderConfig: {
      read: readWeight,
      paint: (lbl, w) => {
        lbl.textContent = `⚖️ ${weightText(w, 'short')}`;
        syncWeightChips(w);
      },
      focus: 'weight',
      onCommit: (w, isChange) => {
        updateConfig('BESTPREISE_WEIGHT_RECORD', w);
        if (isChange) showToast(`Sortier-Gewichtung: ${Math.round((1 - w) * 100)}% Ø-Preis / ${Math.round(w * 100)}% Rekord (Reihenfolge + Farb-Emphase)`);
      }
    }
  });
}

function buildMinPointsWrapper() {
  const cur = clampMinPoints(CONFIG.BESTPREISE_MIN_POINTS);
  const readNum = range => minPointsFromIndex(range.value);
  return createSliderWrapper({
    id: 'tp-bar-minpoints-wrapper',
    extraClass: 'tp-deals-sep',
    labelText: 'Mindestpunkte',
    hint: 'Ø-Vergleich erst ab so vielen Tagen; darunter greift Fallback-Tief.',
    labelId: '#tp-bar-minpoints-label',
    rangeId: '#tp-bar-minpoints-range',
    min: 0, max: MIN_POINTS_STEPS.length - 1, step: 1, value: minPointsToIndex(cur),
    poles: ['1 Pkt', '100 Pkt'],
    sliderConfig: {
      read: readNum,
      paint: (lbl, n) => { lbl.textContent = `📊 ${n} Pkt`; syncQualitySummary(); },
      onCommit: (n, isChange) => {
        updateConfig('BESTPREISE_MIN_POINTS', n);
        if (isChange) showToast(`Mindestanzahl Datenpunkte in der Preishistorie: ${n} (≈ Tage)`);
      }
    }
  });
}

function buildHorizonWrapper() {
  const cur = CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS ?? 365;
  const readHorizon = range => horizonUiToStored(parseInt(range.value, 10));
  return createSliderWrapper({
    id: 'tp-bar-horizon-wrapper',
    extraClass: 'tp-deals-sep',
    labelText: 'Ø-Zeitraum',
    hint: 'Zeitfenster für den typischen Vergleichspreis (rollierender Median).',
    labelId: '#tp-bar-horizon-label',
    rangeId: '#tp-bar-horizon-range',
    min: 30, max: 760, step: 5, value: horizonStoredToUi(cur),
    poles: ['30T', 'Alle'],
    chips: [
      { v: 90, label: '90T' },
      { v: 180, label: '180T' },
      { v: 365, label: '1J' },
      { v: 760, label: 'Alle' },
    ],
    sliderConfig: {
      read: readHorizon,
      paint: (lbl, v) => {
        lbl.textContent = horizonText(v);
        syncHorizonChips(v);
      },
      focus: 'window',
      onCommit: (v, isChange) => {
        recomputeCachedMedians(v, undefined, { horizonOnly: true });
        updateConfig('BESTPREISE_MEDIAN_HORIZON_DAYS', v);
        if (isChange) showToast(`Ø-Vergleichszeitraum: ${horizonText(v)} — live aktualisiert`);
      }
    }
  });
}

export function buildCalcControls(popover, resetBtn) {
  if (!popover || !resetBtn) return;
  // Section 1: Deal-Formel (always visible)
  const formulaSec = document.createElement('div');
  formulaSec.className = 'tp-calc-section';
  formulaSec.innerHTML = '<div class="tp-calc-section-title">Deal-Formel</div>';
  formulaSec.appendChild(buildWeightWrapper());
  formulaSec.appendChild(buildHorizonWrapper());
  popover.insertBefore(formulaSec, resetBtn);

  // Section 2: Mindestpunkte (collapsible, collapsed by default)
  const qualityDetails = document.createElement('details');
  qualityDetails.className = 'tp-calc-details';
  qualityDetails.id = 'tp-calc-quality-details';
  qualityDetails.innerHTML = `
    <summary class="tp-calc-details-summary">
      <span class="tp-calc-details-title">Mindestpunkte</span>
      <span class="tp-calc-details-pill" id="tp-calc-quality-summary"></span>
    </summary>
    <div class="tp-calc-details-body"></div>`;
  const qBody = qualityDetails.querySelector('.tp-calc-details-body');
  qBody.appendChild(buildMinPointsWrapper());
  popover.insertBefore(qualityDetails, resetBtn);

  // Section 3: Live-Vorschau directly below controls
  popover.insertBefore(buildCalcPreview(), resetBtn);

  // Preview follows slider drags via 120ms trailing debounce and flushes immediately on change.
  let previewDeb;
  const schedulePreview = () => {
    clearTimeout(previewDeb);
    previewDeb = setTimeout(() => refreshCalcPreview(), 120);
  };
  const flushPreview = () => {
    clearTimeout(previewDeb);
    refreshCalcPreview();
  };
  for (const id of ['tp-bar-weight-range', 'tp-bar-horizon-range', 'tp-bar-minpoints-range']) {
    const el = popover.querySelector('#' + id);
    if (!el) continue;
    el.addEventListener('input', schedulePreview);
    el.addEventListener('change', flushPreview);
  }
  resetBtn.onclick = () => {
    updateConfigs({ BESTPREISE_WEIGHT_RECORD: 0.50, BESTPREISE_MEDIAN_HORIZON_DAYS: 365, BESTPREISE_MIN_POINTS: 5 }, { skipRender: true });
    recomputeCachedMedians(365);
    triggerProcessListings();
    const previewSel = document.getElementById('tp-preview-preset-select');
    if (previewSel) previewSel.value = 's26';
    refreshCalcPreview();
    showToast('Berechnungsparameter zurückgesetzt');
  };
}

export function syncCalcControls() {
  // Strictness lives in the Tiefstpreise mode now — no separate toggle to sync.
  const curWeight = typeof CONFIG.BESTPREISE_WEIGHT_RECORD === 'number' ? CONFIG.BESTPREISE_WEIGHT_RECORD : 0.50;
  const weightRange = document.getElementById('tp-bar-weight-range');
  // Skip while dragging: the input handler owns the label mid-drag.
  if (weightRange && document.activeElement !== weightRange) {
    weightRange.value = Math.round(curWeight * 100);
    const weightLabel = document.getElementById('tp-bar-weight-label');
    if (weightLabel) {
      weightLabel.textContent = `⚖️ ${weightText(curWeight, 'short')}`;
    }
    syncWeightChips(curWeight);
  }
  paintMinPoints();
  const horizonRange = document.getElementById('tp-bar-horizon-range');
  const curHorizon = CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS ?? 365;
  if (horizonRange && document.activeElement !== horizonRange) {
    horizonRange.value = horizonStoredToUi(curHorizon);
    const horizonLabel = document.getElementById('tp-bar-horizon-label');
    if (horizonLabel) {
      horizonLabel.textContent = horizonText(curHorizon);
    }
    syncHorizonChips(curHorizon);
  }
  syncQualitySummary();
  const calcSummary = document.getElementById('tp-bar-calc-summary');
  if (calcSummary) {
    setTextIfChanged(calcSummary, `${weightText(curWeight, 'short')} · ${horizonText(curHorizon)} · ${clampMinPoints(CONFIG.BESTPREISE_MIN_POINTS)} Pkt`);
  }
}
