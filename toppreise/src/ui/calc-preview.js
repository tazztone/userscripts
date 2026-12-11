import { sanitizeTimeSeries, recordRefForPrice, pctDrop, priceToCents, extractCanonicalPrice, computeHorizonMedian } from "../domain/price.js";
import { computeDealScore } from "../domain/deal-score.js";
import { getCardProductId, getCardStats } from "../page/cards.js";
import { extractShareData } from "../page/product-offers.js";
import { horizonText, horizonUiToStored, minPointsFromIndex, clampMinPoints } from "../state/config.js";
import { getCachedPriceStats, fullSeries } from "../scanner/cache.js";
import { SELECTORS } from "../page/selectors.js";
import { DAY_MS, PRESET_DATA_S26, PRESET_DATA_R5, PRESET_DATA_SSD990, PRESET_DATA_SYNTHETIC, expandRleSeries, PRESETS, getPreset } from './calc-preset-data.js';
import { escapeHtml } from '../utils/common.js';
export { DAY_MS, PRESET_DATA_S26, PRESET_DATA_R5, PRESET_DATA_SSD990, PRESET_DATA_SYNTHETIC, expandRleSeries, PRESETS, getPreset };


export const fmtPreviewMedian = v => String(Number(v.toFixed(2)));

export function previewStats(points, o) {
  const horizonDays = o?.horizonDays ?? 365;
  const wRaw = o?.weightRecord ?? 0.50;
  const weightRecord = Math.max(0, Math.min(1, wRaw));
  const minPoints = clampMinPoints(o?.minPoints ?? 5);
  const cardPrice = o?.cardPrice ?? 0;
  const now = o?.now ?? Date.now();

  const san = sanitizeTimeSeries(points, 0.50, 48, cardPrice > 0 ? cardPrice : null);
  const clean = san.cleanPoints || [];
  const prices = clean.map(p => p[1]);
  const tiefstpreis = prices.length ? Math.min(...prices) : 0;
  const hoechstpreis = prices.length ? Math.max(...prices) : 0;

  const { roundedMedian: median, windowCount, medianFallback } = computeHorizonMedian(clean, horizonDays, now);

  const mockStats = { tiefstpreis, hoechstpreis, medianPrice: median, timeSeries: clean };
  const score = computeDealScore(mockStats, cardPrice, { minPoints, weightRecord });
  const qualifies = score !== null;
  const badge = score ? score.weightedDiff : null;
  const live = recordRefForPrice({ timeSeries: clean }, cardPrice);
  const dMedian = score ? score.dMedian : (median > cardPrice ? pctDrop(median, cardPrice) : 0);
  const dRecord = score ? score.dRecord : ((live.isNewRecord && live.previousLow > cardPrice) ? pctDrop(live.previousLow, cardPrice) : 0);
  const recordLow = live.previousLow ?? 0;
  const cutoffTs = horizonDays > 0 && !medianFallback ? now - horizonDays * DAY_MS : null;
  let failReason = null;
  if (!qualifies) {
    const effectiveLow = Math.min(tiefstpreis || Infinity, cardPrice || Infinity);
    if (clean.length < minPoints) failReason = 'min-points';
    else if (hoechstpreis && effectiveLow > 0 && ((hoechstpreis - effectiveLow) / effectiveLow) < 0.02) failReason = 'flat-history';
    else if (tiefstpreis > 0 && cardPrice > 0 && priceToCents(cardPrice) > priceToCents(tiefstpreis)) failReason = 'above-low';
  }

  return { median, medianFallback, windowCount, activeCount: clean.length, tiefstpreis, dMedian, dRecord, badge, qualifies, failReason, clean, recordLow, cutoffTs };
}

const PV_MARGIN = { top: 8, right: 10, bottom: 16, left: 40 };

export function computeXAxisTicks(t0, t1, fracX) {
  const span = t1 - t0;
  if (span <= 0) return [];
  const DAY = 86400000;
  const spanDays = span / DAY;
  let stepDays, labelFn;
  if (spanDays <= 3) {
    stepDays = 0.5;
    labelFn = (d) => d === 0 ? 'Jetzt' : `-${Math.round(d * 24)}h`;
  } else if (spanDays <= 14) {
    stepDays = 2;
    labelFn = (d) => d === 0 ? 'Heute' : `-${d}T`;
  } else if (spanDays <= 35) {
    stepDays = 7;
    labelFn = (d) => d === 0 ? 'Heute' : `-${Math.round(d / 7)}W`;
  } else if (spanDays <= 120) {
    stepDays = 30;
    labelFn = (d) => d === 0 ? 'Heute' : `-${Math.round(d / 30)}M`;
  } else if (spanDays <= 450) {
    stepDays = 90;
    labelFn = (d) => d === 0 ? 'Heute' : `-${Math.round(d / 30)}M`;
  } else if (spanDays <= 1200) {
    stepDays = 365;
    labelFn = (d) => d === 0 ? 'Heute' : `-${Math.round(d / 365)}J`;
  } else {
    stepDays = 730;
    labelFn = (d) => d === 0 ? 'Heute' : `-${Math.round(d / 365)}J`;
  }

  const ticks = [];
  for (let d = 0; d <= spanDays + 0.001; d += stepDays) {
    const ts = t1 - d * DAY;
    if (ts < t0 - 1000) break;
    const x = fracX(ts);
    ticks.push({ x, label: labelFn(d), ts });
  }
  return ticks;
}

function decimateIndices(pts, maxPoints) {
  const n = pts.length;
  if (!(maxPoints > 0) || n <= maxPoints) return null;
  const buckets = Math.max(1, Math.floor((maxPoints - 2) / 2));
  const out = [0];
  const step = (n - 2) / buckets;
  for (let b = 0; b < buckets; b++) {
    const start = 1 + Math.floor(b * step);
    const end = 1 + Math.floor((b + 1) * step);
    if (start >= end) continue;
    let minIdx = start;
    let maxIdx = start;
    let minVal = pts[start][1];
    let maxVal = minVal;
    for (let i = start + 1; i < end; i++) {
      const v = pts[i][1];
      if (v < minVal) { minVal = v; minIdx = i; }
      if (v > maxVal) { maxVal = v; maxIdx = i; }
    }
    const [a, bIdx] = minIdx < maxIdx ? [minIdx, maxIdx] : [maxIdx, minIdx];
    if (out[out.length - 1] !== a) out.push(a);
    if (bIdx !== a) out.push(bIdx);
  }
  if (out[out.length - 1] !== n - 1) out.push(n - 1);
  return out;
}

export function previewCoords(clean, o = {}) {
  const w = o.w || 296;
  const h = o.h || 110;
  const m = o.marginRight != null ? { ...PV_MARGIN, right: o.marginRight } : PV_MARGIN;
  const innerW = w - m.left - m.right;
  const innerH = h - m.top - m.bottom;
  const rawPts = clean || [];
  const keepIdx = o.maxPoints > 0 ? decimateIndices(rawPts, o.maxPoints) : null;
  const pts = keepIdx ? keepIdx.map(i => rawPts[i]) : rawPts;
  const n = pts.length;
  const prices = rawPts.map(p => p[1]);
  const vals = [...prices];
  if (typeof o.cardPrice === 'number' && o.cardPrice > 0) vals.push(o.cardPrice);
  if (typeof o.median === 'number' && o.median > 0) vals.push(o.median);
  let lo = vals.length ? Math.min(...vals) : 0;
  let hi = vals.length ? Math.max(...vals) : 1;
  if (!(hi > lo)) hi = lo + 1;
  const pad = (hi - lo) * 0.05;
  const y = v => m.top + (1 - (v - (lo - pad)) / ((hi + pad) - (lo - pad))) * innerH;
  const t0 = n ? pts[0][0] : 0;
  const t1 = n ? pts[n - 1][0] : 0;
  const f1 = v => v.toFixed(1);
  const fracX = ts => m.left + (t1 > t0 ? Math.max(0, Math.min(1, (ts - t0) / (t1 - t0))) * innerW : 0);
  const pt = p => `${f1(fracX(p[0]))},${f1(y(p[1]))}`;
  const pointsAttr = pts.map(pt).join(' ');
  const recordY = (typeof o.recordLow === 'number' && o.recordLow > 0) ? y(o.recordLow) : null;
  const medianY = o.median > 0 ? y(o.median) : null;
  const anchor = (typeof o.cardPrice === 'number' && o.cardPrice > 0)
    ? { x: m.left + innerW, y: y(o.cardPrice) }
    : null;
  let anchorLink = null;
  if (n > 0 && anchor) {
    const y1 = y(pts[n - 1][1]);
    if (Math.abs(y1 - anchor.y) >= 0.5) anchorLink = { x1: anchor.x, y1, x2: anchor.x, y2: anchor.y };
  }
  const ticks = [{ y: y(hi), label: fmtPreviewMedian(hi) }, { y: y(lo), label: fmtPreviewMedian(lo) }];
  if (o.median > 0) { const my = y(o.median); if (Math.abs(my - y(hi)) >= 10 && Math.abs(my - y(lo)) >= 10) ticks.splice(1, 0, { y: my, label: fmtPreviewMedian(o.median) }); }
  const xTicks = n >= 2 ? computeXAxisTicks(t0, t1, fracX) : [];
  return { pointsAttr, medianY, anchor, anchorLink, ticks, xTicks, recordY, fracX };
}

let activePresetId = 's26';

export function buildCalcPreview() {
  const box = document.createElement('div');
  box.id = 'tp-calc-preview';
  const opts = `<optgroup label="Beispiel-Historien">${Object.values(PRESETS).map(p => `<option value="${p.id}"${p.id === 's26' ? ' selected' : ''}>${p.label}</option>`).join('')}</optgroup>`;
  box.innerHTML = `<div class="tp-preview-head"><span>Live-Vorschau</span><select id="tp-preview-preset-select" class="tp-preview-select" title="Beispiel-Historie für die Vorschau">${opts}</select></div>`
    + `<div id="tp-preview-key"><span><span class="tp-pv-k-main">—</span> Verlauf</span><span><span class="tp-pv-k-med">– –</span> Ø</span><span><span class="tp-pv-k-rec">····</span> Rekord</span><span><span class="tp-pv-k-demo">···</span> Demo</span></div>`
    + `<svg id="tp-preview-svg" viewBox="0 0 420 132" role="img" aria-label="Preisverlauf-Vorschau"></svg>`
    + `<div id="tp-preview-legend"></div><div id="tp-preview-blend"></div><div id="tp-preview-status"></div>`;
  const sel = box.querySelector('#tp-preview-preset-select');
  if (sel) sel.addEventListener('change', () => {
    activePresetId = sel.value || 's26';
    refreshCalcPreview();
  });
  return box;
}

export function getPageProductOptions(limit = 30) {
  const out = [];
  const seen = new Set();
  let cards = [];
  try {
    cards = Array.from(document.querySelectorAll(SELECTORS.cards.standard));
  } catch (e) { return out; }
  if (!cards.length) {
    try { cards = Array.from(document.querySelectorAll('a.Plugin_Product, .mixedBrowsingListProduct')); } catch (e) { return out; }
  }
  for (const card of cards) {
    if (out.length >= limit) break;
    const pid = getCardProductId(card) || card.dataset?.entityId || card.dataset?.tpProductId;
    if (!pid || seen.has(pid)) continue;
    seen.add(pid);
    const canonical = extractCanonicalPrice(card);
    let entry = null;
    try { entry = getCardStats(pid, canonical?.basis); } catch (e) { continue; }
    if (!entry || entry.unavailable || !Array.isArray(entry.timeSeries) || !entry.timeSeries.length) continue;
    const title = (extractShareData(card).title || card.querySelector('.title')?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    const med = typeof entry.medianPrice === 'number' && entry.medianPrice > 0 ? ` · Ø ${fmtPreviewMedian(entry.medianPrice)}` : '';
    out.push({ pid, label: escapeHtml(`${title || `pid ${pid}`}${med}`), card });
  }
  return out;
}

let cachedPageOpts = [];

export function refreshCalcPreview(opts = {}) {
  const svg = document.getElementById('tp-preview-svg');
  const legend = document.getElementById('tp-preview-legend');
  const blend = document.getElementById('tp-preview-blend');
  const status = document.getElementById('tp-preview-status');
  if (!svg || !legend || !blend || !status) return;
  const sel = document.getElementById('tp-preview-preset-select');
  const shouldRefreshSelect = opts?.refreshSelect === true || (sel && sel.options.length === 0);
  if (shouldRefreshSelect) {
    cachedPageOpts = getPageProductOptions();
    const prevVal = sel ? sel.value : activePresetId;
    if (sel) {
      sel.innerHTML = `<optgroup label="Beispiel-Historien">${Object.values(PRESETS).map(p => `<option value="${p.id}">${p.label}</option>`).join('')}</optgroup>`
        + (cachedPageOpts.length ? `<optgroup label="Geprüfte Produkte auf dieser Seite">${cachedPageOpts.map(o => `<option value="page:${escapeHtml(o.pid)}">${o.label}</option>`).join('')}</optgroup>` : '');
      const isValidSel = v => !!(PRESETS[v] || (typeof v === 'string' && v.startsWith('page:') && cachedPageOpts.some(o => `page:${o.pid}` === v)));
      if (!isValidSel(activePresetId)) activePresetId = 's26';
      sel.value = isValidSel(prevVal) ? prevVal : activePresetId;
    }
  }
  const selVal = sel ? sel.value : activePresetId;
  const now = Date.now();
  let points;
  let cardPrice;
  const pageHit = typeof selVal === 'string' && selVal.startsWith('page:') ? cachedPageOpts.find(o => `page:${o.pid}` === selVal) : null;
  if (pageHit) {
    activePresetId = selVal;
    const canonical = extractCanonicalPrice(pageHit.card);
    const entry = getCardStats(pageHit.pid, canonical?.basis) || {};
    const raw = fullSeries(entry);
    points = Array.isArray(raw) ? raw : [];
    const live = canonical?.price;
    cardPrice = (typeof live === 'number' && live > 0) ? live : (entry.anchorPrice || 0);
  } else {
    const preset = getPreset(selVal);
    activePresetId = preset.id;
    points = expandRleSeries(preset.rle, now);
    cardPrice = preset.cardPrice;
  }
  const num = (id, fb) => {
    const el = document.getElementById(id);
    if (!el) return fb;
    const v = parseInt(el.value, 10);
    return isNaN(v) ? fb : v;
  };
  const weightRecord = Math.max(0, Math.min(1, num('tp-bar-weight-range', 50) / 100));
  const hRaw = num('tp-bar-horizon-range', 365);
  const horizonDays = horizonUiToStored(hRaw);
  const rangeEl = document.getElementById('tp-bar-minpoints-range');
  const minPoints = minPointsFromIndex(rangeEl ? rangeEl.value : undefined);
  const st = previewStats(points, { horizonDays, weightRecord, minPoints, cardPrice, now });
  const SVG_W = 420;
  const SVG_H = 132;
  const SVG_MR = 64;
  const plotRight = SVG_W - SVG_MR;
  const plotBottom = SVG_H - PV_MARGIN.bottom;
  const co = previewCoords(st.clean, { w: SVG_W, h: SVG_H, marginRight: SVG_MR, median: st.median, cardPrice, recordLow: st.recordLow, maxPoints: 400 });
  const f1 = v => v.toFixed(1);
  const mainStroke = st.activeCount < minPoints ? '#94a3b8' : '#3b82f6';
  let s = '';
  if (st.cutoffTs != null) {
    const cx = co.fracX(st.cutoffTs);
    s += `<rect x="${PV_MARGIN.left}" y="${PV_MARGIN.top}" width="${f1(Math.max(0, cx - PV_MARGIN.left))}" height="${plotBottom - PV_MARGIN.top}" fill="var(--tp-mut, #64748b)" opacity="0.22"/>`;
    s += `<line class="tp-pv-cut" x1="${f1(cx)}" x2="${f1(cx)}" y1="${PV_MARGIN.top}" y2="${plotBottom}" stroke="var(--tp-mut, #64748b)" stroke-dasharray="3 2" stroke-width="1"/>`;
    s += `<text class="tp-pv-cut-lbl" x="${f1(cx + 3)}" y="${PV_MARGIN.top + 8}" font-size="8.5" fill="var(--tp-mut, #64748b)">${horizonText(horizonDays)}</text>`;
  }
  if (Array.isArray(co.xTicks)) {
    for (const xt of co.xTicks) {
      s += `<line class="tp-pv-xgrid" x1="${f1(xt.x)}" x2="${f1(xt.x)}" y1="${PV_MARGIN.top}" y2="${plotBottom}" stroke="var(--tp-txt-dim, #475569)" stroke-opacity="0.22" stroke-dasharray="2 2" stroke-width="0.8" vector-effect="non-scaling-stroke"/>`;
      s += `<text class="tp-pv-xlabel" x="${f1(xt.x)}" y="${plotBottom + 11}" font-size="8.5" fill="var(--tp-mut, #64748b)" text-anchor="middle">${xt.label}</text>`;
    }
  }
  for (const t of co.ticks) {
    s += `<line class="tp-pv-ygrid" x1="${PV_MARGIN.left}" x2="${plotRight}" y1="${f1(t.y)}" y2="${f1(t.y)}" stroke="var(--tp-txt-dim, #475569)" stroke-opacity="0.18" stroke-dasharray="2 2" stroke-width="0.8" vector-effect="non-scaling-stroke"/>`;
    s += `<text x="36" y="${f1(t.y + 3)}" font-size="9" fill="var(--tp-mut, #64748b)" text-anchor="end">${t.label}</text>`;
  }
  if (st.recordLow > 0 && st.dRecord > 0 && co.recordY !== null) {
    s += `<line class="tp-pv-rec" x1="${PV_MARGIN.left}" x2="${plotRight}" y1="${f1(co.recordY)}" y2="${f1(co.recordY)}" stroke="#f59e0b" stroke-dasharray="4 3" stroke-width="1" vector-effect="non-scaling-stroke" opacity="${0.25 + 0.75 * weightRecord}"/>`;
  }
  if (co.medianY !== null) {
    s += `<line class="tp-pv-med" x1="${PV_MARGIN.left}" x2="${plotRight}" y1="${f1(co.medianY)}" y2="${f1(co.medianY)}" stroke="var(--tp-mut, #64748b)" stroke-dasharray="4 3" stroke-width="1" vector-effect="non-scaling-stroke" opacity="${0.25 + 0.75 * (1 - weightRecord)}"/>`;
  }
  if (co.pointsAttr) {
    s += `<polyline class="tp-pv-main" points="${co.pointsAttr}" fill="none" stroke="${mainStroke}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
  }
  if (co.anchor) {
    if (co.anchorLink) s += `<line class="tp-pv-anchor-link" x1="${f1(co.anchorLink.x1)}" y1="${f1(co.anchorLink.y1)}" x2="${f1(co.anchorLink.x2)}" y2="${f1(co.anchorLink.y2)}" stroke="${mainStroke}" stroke-width="1.5" vector-effect="non-scaling-stroke"/>`;
    s += `<line x1="${PV_MARGIN.left}" x2="${f1(co.anchor.x)}" y1="${f1(co.anchor.y)}" y2="${f1(co.anchor.y)}" stroke="${mainStroke}" stroke-dasharray="2 2" stroke-width="1"/>`;
    s += `<circle cx="${f1(co.anchor.x)}" cy="${f1(co.anchor.y)}" r="3" fill="${mainStroke}" stroke="var(--tp-bg, #fff)" stroke-width="1"/>`;
  }
  // Right-gutter direct labels (Ø, Rekord, Demo) with vertical anti-collision spacing
  const gutterLabels = [];
  if (co.medianY !== null && st.median > 0) {
    gutterLabels.push({ y: co.medianY, text: `Ø ${fmtPreviewMedian(st.median)}`, fill: 'var(--tp-mut, #64748b)', cls: 'tp-pv-lbl-med' });
  }
  if (st.recordLow > 0 && st.dRecord > 0 && co.recordY !== null) {
    gutterLabels.push({ y: co.recordY, text: `Rek ${fmtPreviewMedian(st.recordLow)}`, fill: '#d97706', cls: 'tp-pv-lbl-rec' });
  }
  if (co.anchor && cardPrice > 0) {
    gutterLabels.push({ y: co.anchor.y, text: `CHF ${fmtPreviewMedian(cardPrice)}`, fill: mainStroke, cls: 'tp-pv-lbl-demo' });
  }
  gutterLabels.sort((a, b) => a.y - b.y);
  const minGap = 11;
  const minY = PV_MARGIN.top + 6;
  const maxY = plotBottom - 2;
  for (let i = 0; i < gutterLabels.length; i++) {
    gutterLabels[i].y = Math.max(minY, Math.min(maxY, gutterLabels[i].y));
    if (i > 0 && gutterLabels[i].y - gutterLabels[i - 1].y < minGap) {
      gutterLabels[i].y = gutterLabels[i - 1].y + minGap;
    }
  }
  for (let i = gutterLabels.length - 1; i >= 0; i--) {
    if (gutterLabels[i].y > maxY) gutterLabels[i].y = maxY;
    if (i > 0 && gutterLabels[i].y - gutterLabels[i - 1].y < minGap) {
      gutterLabels[i - 1].y = Math.max(minY, gutterLabels[i].y - minGap);
    }
  }
  for (const gl of gutterLabels) {
    s += `<text class="tp-pv-glbl ${gl.cls}" x="${plotRight + 5}" y="${f1(gl.y + 3)}" font-size="8.5" font-weight="600" fill="${gl.fill}">${gl.text}</text>`;
  }
  svg.innerHTML = s;
  legend.innerHTML = `<span class="tp-pv-chip">📊 ${st.windowCount} Pkt ${st.activeCount >= minPoints ? '✓' : '✗'}</span>`;
  if (st.qualifies) {
    const w = Math.round(weightRecord * 100);
    const wMed = 100 - w;
    if (st.badge === 0) {
      blend.innerHTML = `<div class="tp-pv-formula-card"><div class="tp-pv-eq">Preis entspricht Ø &amp; Rekord</div><div class="tp-pv-res"><span class="badge-dif tp-deal-alltime-low">⚖️ 0%</span><span class="tp-pv-formula-note">Neutraler 0%-Deal</span></div></div>`;
    } else {
      const terms = [];
      if (wMed > 0) terms.push(`<span class="tp-pv-term" data-term="median">Ø ${fmtPreviewMedian(st.median)} (−${st.dMedian}%) × ${wMed}%</span>`);
      if (w > 0) terms.push(`<span class="tp-pv-term" data-term="record">Rek ${st.recordLow > 0 ? fmtPreviewMedian(st.recordLow) : '–'} (−${st.dRecord}%) × ${w}%</span>`);
      blend.innerHTML = `<div class="tp-pv-formula-card"><div class="tp-pv-eq">${terms.join(' <span class="tp-pv-op">+</span> ')}</div><div class="tp-pv-res"><span class="badge-dif tp-deal-alltime-low">⚖️ −${st.badge}%</span><span class="tp-pv-formula"><i style="width:${wMed}%"></i><b style="width:${w}%"></b></span><span class="tp-pv-formula-note">Gewichtete Differenz</span></div></div>`;
    }
  } else if (st.failReason === 'min-points') {
    blend.innerHTML = `<div class="tp-pv-formula-card tp-pv-fallback">Fallback-Tief: ${st.activeCount} &lt; ${minPoints} Mindestpunkte – Badge zeigt Vortief-Abstand</div>`;
  } else if (st.failReason === 'flat-history') {
    blend.innerHTML = `<div class="tp-pv-formula-card tp-pv-fallback">Fallback-Tief: flache Historie (&lt;2% Schwankung) – Badge zeigt Vortief-Abstand</div>`;
  } else {
    const lowPart = st.tiefstpreis > 0 ? ` über Tiefstpreis CHF ${fmtPreviewMedian(st.tiefstpreis)}` : '';
    blend.innerHTML = `<div class="tp-pv-formula-card tp-pv-fallback">Demo-Preis CHF ${fmtPreviewMedian(cardPrice)}${lowPart} – kein Badge</div>`;
  }
  const windowPart = horizonDays === 0 ? `${st.windowCount} Punkte` : `${st.windowCount} im Fenster`;
  status.textContent = `\u00d8 ${fmtPreviewMedian(st.median)} \u00b7 ${horizonText(horizonDays)} \u00b7 ${windowPart} \u00b7 ${st.activeCount} aktiv (min. ${minPoints} ${st.activeCount >= minPoints ? '\u2713' : '\u2717'})`;
}
