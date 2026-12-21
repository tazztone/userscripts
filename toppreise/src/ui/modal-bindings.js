/**
 * Modal bindings (split from ui/modal.js): element table, layout preview,
 * field sync, dual control pairs. The els record replaces closure locals.
 */

import { CONFIG, DEFAULTS, syncUiControl, weightText, horizonText, horizonUiToStored, horizonStoredToUi, clampMinPoints, minPointsToIndex, minPointsFromIndex, MIN_POINTS_STEPS, clampIntensity01, HEATMAP_SCALE_MIN_SPAN, normalizeHeatmapScale } from '../state/config.js';
import { getInsetHeatStyle, getBadgeHeatStyle } from '../page/cards.js';
import { DEFAULT_LAYOUT, renderLayout, validateLayoutRecipe, getLayoutRecipeNotice, renderDiscordMarkdownPreview, layoutOverLimitSuffix } from '../features/discord-recipe.js';
import { isDiscordWebhookUrl } from '../features/share-discord.js';
import { countCachedPriceStats } from '../scanner/cache.js';
import { countSightings } from '../state/sightings.js';
import { expandKeywordWithPrice, formatSearchQuery } from '../features/tavily-search.js';
import { findUnknownSingleSearchTokens } from '../features/batch-actions.js';
import { collectAiSectionElements, syncAiSectionFromConfig } from './modal-ai-section.js';
import { escapeHtml } from '../utils/common.js';

// Element-lookup table: one record, shared by sync/bind/actions.
export function collectModalElements(shadow) {
  const dialog = shadow.getElementById('tp-settings-dialog');
  const fabButton = shadow.getElementById('tp-settings-fab');
  const btnResetDefaults = shadow.getElementById('tp-btn-reset-defaults');
  const btnClose = shadow.getElementById('tp-btn-close');
  const btnSave = shadow.getElementById('tp-btn-save');

  const marginRange = shadow.getElementById('tp-margin-range');
  const marginVal = shadow.getElementById('tp-margin-val');
  const filterRememberPerPageTypeToggle = shadow.getElementById('tp-filter-remember-per-page-type-toggle');
  const profileActiveBadge = shadow.getElementById('tp-profile-active-badge');
  const opacityRange = shadow.getElementById('tp-opacity-range');
  const opacityVal = shadow.getElementById('tp-opacity-val');
  const hideAdsToggle = shadow.getElementById('tp-hide-ads-toggle');
  const hidePriceBadgesToggle = shadow.getElementById('tp-hide-price-badges-toggle');
  const shippingToggle = shadow.getElementById('tp-shipping-toggle');
  const sortNone = shadow.getElementById('tp-sort-none');
  const sortDesc = shadow.getElementById('tp-sort-desc');
  const sortAsc = shadow.getElementById('tp-sort-asc');
  const sortDiscount = shadow.getElementById('tp-sort-discount');
  const alarmEnabledToggle = shadow.getElementById('tp-alarm-enabled-toggle');
  const alarmTargetRange = shadow.getElementById('tp-alarm-target-range');
  const alarmTargetVal = shadow.getElementById('tp-alarm-target-val');
  const alarmAutoSubmitToggle = shadow.getElementById('tp-alarm-autosubmit-toggle');
  const alarmAskPercentToggle = shadow.getElementById('tp-alarm-ask-percent-toggle');
  const heatmapIntensityRange = shadow.getElementById('tp-heatmap-intensity-range');
  const heatmapIntensityVal = shadow.getElementById('tp-heatmap-intensity-val');
  const heatmapScaleMinRange = shadow.getElementById('tp-heatmap-scale-min-range');
  const heatmapScaleMinVal = shadow.getElementById('tp-heatmap-scale-min-val');
  const heatmapScaleMaxRange = shadow.getElementById('tp-heatmap-scale-max-range');
  const heatmapScaleMaxVal = shadow.getElementById('tp-heatmap-scale-max-val');
  const heatmapScalePreview = shadow.getElementById('tp-heatmap-scale-preview');
  const bestpreiseModeToggle = shadow.getElementById('tp-bestpreise-mode-toggle');
  const bestpreiseWeightRange = shadow.getElementById('tp-bestpreise-weight-range');
  const bestpreiseWeightVal = shadow.getElementById('tp-bestpreise-weight-val');
  const bestpreiseWeightDesc = shadow.getElementById('tp-bestpreise-weight-desc');
  const bestpreiseMinPointsRange = shadow.getElementById('tp-bestpreise-minpoints-range');
  const bestpreiseMinPointsVal = shadow.getElementById('tp-bestpreise-minpoints-val');
  const bestpreiseHorizonRange = shadow.getElementById('tp-bestpreise-horizon-range');
  const bestpreiseHorizonVal = shadow.getElementById('tp-bestpreise-horizon-val');
  const bestpreiseHorizonDesc = shadow.getElementById('tp-bestpreise-horizon-desc');
  const cacheTtlSelect = shadow.getElementById('tp-cache-ttl-select');
  const cacheNegTtlSelect = shadow.getElementById('tp-cache-neg-ttl-select');
  const cacheMemoryRange = shadow.getElementById('tp-cache-memory-range');
  const cacheMemoryVal = shadow.getElementById('tp-cache-memory-val');
  const cacheDiskRange = shadow.getElementById('tp-cache-disk-range');
  const cacheDiskVal = shadow.getElementById('tp-cache-disk-val');
  const cacheStatsLabel = shadow.getElementById('tp-cache-stats-label');
  const cacheClearBtn = shadow.getElementById('tp-cache-clear-btn');
  const sightingsStatsLabel = shadow.getElementById('tp-sightings-stats-label');
  const sightingsClearBtn = shadow.getElementById('tp-sightings-clear-btn');
  const dataResetBtn = shadow.getElementById('tp-data-reset-btn');
  const realDealMinRange = shadow.getElementById('tp-real-deal-min-range');
  const realDealMinVal = shadow.getElementById('tp-real-deal-min-val');
  const sparklinesToggle = shadow.getElementById('tp-sparklines-toggle');
  const keepaChartToggle = shadow.getElementById('tp-keepa-chart-toggle');
  const reviewSearchToggle = shadow.getElementById('tp-review-search-toggle');
  const reviewKeywordInput = shadow.getElementById('tp-review-keyword-input');
  const reviewKeywordReset = shadow.getElementById('tp-review-keyword-reset');
  const reviewKeywordPreview = shadow.getElementById('tp-review-keyword-preview');
  const reviewKeywordPreviewNoPrice = shadow.getElementById('tp-review-keyword-preview-noprice');
  const reviewKeywordPreviewNoPriceRow = shadow.getElementById('tp-review-keyword-preview-noprice-row');
  const reviewKeywordPreviewWarn = shadow.getElementById('tp-review-keyword-preview-warn');
  const reviewAiModeToggle = shadow.getElementById('tp-review-ai-mode-toggle');
  const tavilyEnabledToggle = shadow.getElementById('tp-tavily-enabled-toggle');
  const tavilyApiKeyInput = shadow.getElementById('tp-tavily-api-key-input');
  const tavilyApiKeyReveal = shadow.getElementById('tp-tavily-api-key-reveal');
  const tavilyApiKeyEditor = shadow.getElementById('tp-tavily-api-key-editor');
  const tavilyApiKeyStatus = shadow.getElementById('tp-tavily-api-key-status');
  const tavilySearchDepth = shadow.getElementById('tp-tavily-search-depth');
  const tavilyMaxResults = shadow.getElementById('tp-tavily-max-results');
  const dealerAutofetchToggle = shadow.getElementById('tp-dealer-autofetch-toggle');
  const discordPrimaryName = shadow.getElementById('tp-discord-primary-name');
  const discordChannelsList = shadow.getElementById('tp-discord-channels-list');
  const discordExtraChannels = shadow.getElementById('tp-discord-extra-channels');
  const discordAddChannelBtn = shadow.getElementById('tp-discord-add-channel-btn');
  const discordWebhookInput = shadow.getElementById('tp-discord-webhook-input');
  const discordWebhookReveal = shadow.getElementById('tp-discord-webhook-reveal');
  const discordWebhookEditor = shadow.getElementById('tp-discord-webhook-editor');
  const discordWebhookStatus = shadow.getElementById('tp-discord-webhook-status');
  const discordDealerEmbedToggle = shadow.getElementById('tp-discord-dealer-embed-toggle');
  const discordProductEmbedToggle = shadow.getElementById('tp-discord-product-embed-toggle');
  const discordForumTitleToggle = shadow.getElementById('tp-discord-forum-title-toggle');
  const discordLayoutInput = shadow.getElementById('tp-discord-layout-input');
  const discordLayoutPreview = shadow.getElementById('tp-discord-layout-preview');
  const discordLayoutCount = shadow.getElementById('tp-discord-layout-count');
  const discordLayoutError = shadow.getElementById('tp-discord-layout-error');
  const discordLayoutReset = shadow.getElementById('tp-discord-layout-reset');
  const exportBtn = shadow.getElementById('tp-export-config-btn');
  const importBtn = shadow.getElementById('tp-import-config-btn');
  const importFile = shadow.getElementById('tp-import-config-file');
  const aboutVersion = shadow.getElementById('tp-about-version');
  const aboutHandler = shadow.getElementById('tp-about-handler');
  const aboutOpenDiagBtn = shadow.getElementById('tp-about-open-diag-btn');
  return { shadow, dialog, fabButton, btnResetDefaults, btnClose, btnSave, marginRange, marginVal, filterRememberPerPageTypeToggle, profileActiveBadge, opacityRange, opacityVal, hideAdsToggle, hidePriceBadgesToggle, shippingToggle, sortNone, sortDesc, sortAsc, sortDiscount, alarmEnabledToggle, alarmTargetRange, alarmTargetVal, alarmAutoSubmitToggle, alarmAskPercentToggle, heatmapIntensityRange, heatmapIntensityVal, heatmapScaleMinRange, heatmapScaleMinVal, heatmapScaleMaxRange, heatmapScaleMaxVal, heatmapScalePreview, bestpreiseModeToggle, bestpreiseWeightRange, bestpreiseWeightVal, bestpreiseWeightDesc, bestpreiseMinPointsRange, bestpreiseMinPointsVal, bestpreiseHorizonRange, bestpreiseHorizonVal, bestpreiseHorizonDesc, cacheTtlSelect, cacheNegTtlSelect, cacheMemoryRange, cacheMemoryVal, cacheDiskRange, cacheDiskVal, cacheStatsLabel, cacheClearBtn, sightingsStatsLabel, sightingsClearBtn, dataResetBtn, realDealMinRange, realDealMinVal, sparklinesToggle, keepaChartToggle, reviewSearchToggle, reviewKeywordInput, reviewKeywordReset, reviewKeywordPreview, reviewKeywordPreviewNoPrice, reviewKeywordPreviewNoPriceRow, reviewKeywordPreviewWarn, reviewAiModeToggle, tavilyEnabledToggle, tavilyApiKeyInput, tavilyApiKeyReveal, tavilyApiKeyEditor, tavilyApiKeyStatus, tavilySearchDepth, tavilyMaxResults, ...collectAiSectionElements(shadow), dealerAutofetchToggle, discordPrimaryName, discordChannelsList, discordExtraChannels, discordAddChannelBtn, discordWebhookInput, discordWebhookReveal, discordWebhookEditor, discordWebhookStatus, discordDealerEmbedToggle, discordProductEmbedToggle, discordForumTitleToggle, discordLayoutInput, discordLayoutPreview, discordLayoutCount, discordLayoutError, discordLayoutReset, exportBtn, importBtn, importFile, aboutVersion, aboutHandler, aboutOpenDiagBtn, layoutTimer: 0 };
}

// Built lazily (was setupUI-local): kompakt reads DEFAULT_LAYOUT, which
// initializes later in bundle concat order (features/share-discord.js).
export function getLayoutPresets() {
  return {
    kompakt: DEFAULT_LAYOUT,
    ausfuehrlich: '## {title}\n# {price}\n-# {dealer}\n-# {offers}\n{prevlow}\n{median}\n{comment}\n{link}',
    minimal: '## {title}\n# {price}\n{link}'
  };
}
const LAYOUT_SAMPLE = { title: 'URBANISTA Porto, Cloud White', url: 'https://www.toppreise.ch/preisvergleich/x-p802723', priceText: 'CHF 16.85', dealer: 'Amazon.de', dealerUrl: 'https://www.toppreise.ch/ext_de?pid=802723', offerCount: 25, prevLowText: 'CHF 29.70', prevLowPct: 43, medianText: 'Ø-Preis (90T): CHF 42.90', medianPct: 61, commentText: 'Gutscheincode: SALE10' };
function renderLayoutPreview(els) {
    if (!els.discordLayoutInput || !els.discordLayoutPreview) return;
    const recipe = els.discordLayoutInput.value;
    const error = validateLayoutRecipe(recipe);
    const notice = !error ? getLayoutRecipeNotice(recipe) : null;
    if (els.discordLayoutError) {
      els.discordLayoutError.textContent = error || notice || '';
      els.discordLayoutError.style.color = error ? 'var(--tp-danger-txt, #ef4444)' : notice ? 'var(--tp-warn-txt, #d97706)' : '';
    }
    const rendered = renderLayout({
      ...LAYOUT_SAMPLE,
      suppressDealerEmbed: els.discordDealerEmbedToggle ? !els.discordDealerEmbedToggle.checked : true,
      suppressProductEmbed: els.discordProductEmbedToggle ? !els.discordProductEmbedToggle.checked : true
    }, recipe);
    els.discordLayoutPreview.innerHTML = renderDiscordMarkdownPreview(rendered);
    if (els.discordLayoutCount) els.discordLayoutCount.textContent = `Rezept ${recipe.length} Zeichen · Nachricht ${rendered.length}/2000${layoutOverLimitSuffix(rendered.length, recipe)}`;
}
export function scheduleLayoutPreview(els) { clearTimeout(els.layoutTimer); els.layoutTimer = setTimeout(() => renderLayoutPreview(els), 150); }

export function renderExtraChannelsList(container, extras) {
  if (!container) return;
  container.innerHTML = '';
  for (const ch of extras) {
    const card = document.createElement('div');
    card.className = 'tp-discord-channel-card tp-discord-extra-card';
    card.dataset.channelId = ch.id;
    card.innerHTML = `
      <div class="tp-discord-channel-header">
        <input type="text" class="tp-field-dark tp-discord-channel-name" value="${escapeHtml(ch.name || '')}" placeholder="Kanalname (z.B. Gaming)" style="flex:1;">
        <button type="button" class="tp-btn tp-btn-danger tp-discord-remove-channel-btn" title="Kanal entfernen">🗑️</button>
      </div>
      <div class="tp-discord-extra-collapsed">
        <span class="tp-switch-desc tp-discord-extra-status">${isDiscordWebhookUrl(ch.url) ? '✅ Webhook hinterlegt' : 'Kein Webhook hinterlegt'}</span>
        <button type="button" class="tp-btn tp-btn-secondary tp-discord-extra-reveal" aria-expanded="false">🔑 Webhook ersetzen</button>
      </div>
      <div class="tp-discord-extra-editor" style="display: none;">
        <input type="password" class="tp-field-dark tp-discord-extra-url" placeholder="https://discord.com/api/webhooks/…" autocomplete="new-password">
        <span class="tp-switch-desc tp-field-hint">Leer = bisherigen Webhook behalten.</span>
      </div>
    `;
    container.appendChild(card);
  }
}

export function addExtraChannelRow(container) {
  if (!container) return null;
  const card = document.createElement('div');
  const id = `ch_${Date.now()}`;
  card.className = 'tp-discord-channel-card tp-discord-extra-card';
  card.dataset.channelId = id;
  card.innerHTML = `
    <div class="tp-discord-channel-header">
      <input type="text" class="tp-field-dark tp-discord-channel-name" value="" placeholder="Kanalname (z.B. Gaming)" style="flex:1;">
      <button type="button" class="tp-btn tp-btn-danger tp-discord-remove-channel-btn" title="Kanal entfernen">🗑️</button>
    </div>
    <div class="tp-discord-extra-editor">
      <input type="password" class="tp-field-dark tp-discord-extra-url" placeholder="https://discord.com/api/webhooks/…" autocomplete="new-password">
    </div>
  `;
  container.appendChild(card);
  const nameInput = card.querySelector('.tp-discord-channel-name');
  nameInput?.focus();
  return card;
}

export function syncFieldsFromConfig(els) {
    // Declaratively sync every config key to its UI control (radios, toggles,
    // sliders, selects, layout preview, alarm, and status labels).
    for (const k of Object.keys(CONFIG)) syncUiControl(k, CONFIG[k], { silent: true });

    if (els.cacheStatsLabel) {
      const count = countCachedPriceStats();
      els.cacheStatsLabel.textContent = `Lokaler Cache: ${count} / ${CONFIG.CACHE_DISK_LIMIT || DEFAULTS.CACHE_DISK_LIMIT} Einträge`;
    }
    if (els.sightingsStatsLabel) {
      els.sightingsStatsLabel.textContent = `Deal-Sichtungen: ${countSightings()} Einträge`;
    }

    if (els.tavilyApiKeyInput) els.tavilyApiKeyInput.value = '';
    if (els.tavilyApiKeyEditor) els.tavilyApiKeyEditor.style.display = 'none';
    if (els.tavilyApiKeyReveal) { els.tavilyApiKeyReveal.style.display = ''; els.tavilyApiKeyReveal.setAttribute('aria-expanded', 'false'); }
    syncAiSectionFromConfig(els);

    const channels = Array.isArray(CONFIG.DISCORD_CHANNELS) && CONFIG.DISCORD_CHANNELS.length > 0
      ? CONFIG.DISCORD_CHANNELS
      : (CONFIG.DISCORD_WEBHOOK_URL ? [{ id: 'default', name: 'Standard', url: CONFIG.DISCORD_WEBHOOK_URL }] : []);
    const primary = channels[0] || { id: 'default', name: 'Standard', url: CONFIG.DISCORD_WEBHOOK_URL || '' };
    if (els.discordPrimaryName) els.discordPrimaryName.value = primary.name || 'Standard';
    if (els.discordWebhookInput) els.discordWebhookInput.value = '';
    if (els.discordWebhookEditor) els.discordWebhookEditor.style.display = 'none';
    if (els.discordWebhookReveal) { els.discordWebhookReveal.style.display = ''; els.discordWebhookReveal.setAttribute('aria-expanded', 'false'); }
    if (els.discordWebhookStatus) els.discordWebhookStatus.textContent = isDiscordWebhookUrl(primary.url) ? '✅ Webhook hinterlegt' : 'Kein Webhook hinterlegt';

    if (els.discordExtraChannels) {
      renderExtraChannelsList(els.discordExtraChannels, channels.slice(1));
    }

    if (els.discordLayoutInput) delete els.discordLayoutInput.dataset.tpCursorReady;
    renderLayoutPreview(els);
    updateKeywordPreview(els);
    updateHeatmapPreview(els);
    if (els.aboutVersion) els.aboutVersion.textContent = `v${(typeof GM_info !== 'undefined' && GM_info?.script?.version) || 'dev'}`;
    if (els.aboutHandler) els.aboutHandler.textContent = (typeof GM_info !== 'undefined' && GM_info?.scriptHandler) || 'Browser';
}

export function updateHeatmapPreview(shadowOrEls) {
  if (!shadowOrEls) return;
  const shadow = typeof shadowOrEls.getElementById === 'function' ? shadowOrEls : shadowOrEls.shadow;
  const preview = shadowOrEls.heatmapScalePreview ?? shadow?.getElementById('tp-heatmap-scale-preview');
  if (!preview || typeof preview.querySelectorAll !== 'function') return;
  const intValEl = shadowOrEls.heatmapIntensityVal ?? shadow?.getElementById('tp-heatmap-intensity-val');
  const minValEl = shadowOrEls.heatmapScaleMinVal ?? shadow?.getElementById('tp-heatmap-scale-min-val');
  const maxValEl = shadowOrEls.heatmapScaleMaxVal ?? shadow?.getElementById('tp-heatmap-scale-max-val');
  const rawInt = intValEl ? parseFloat(intValEl.value) : NaN;
  const intensity = clampIntensity01(Number.isFinite(rawInt) ? rawInt / 100 : CONFIG.HEATMAP_INTENSITY);
  const rawMin = minValEl ? parseFloat(minValEl.value) : CONFIG.HEATMAP_SCALE_MIN;
  const rawMax = maxValEl ? parseFloat(maxValEl.value) : CONFIG.HEATMAP_SCALE_MAX;
  const scale = normalizeHeatmapScale(
    Number.isFinite(rawMin) ? rawMin : CONFIG.HEATMAP_SCALE_MIN,
    Number.isFinite(rawMax) ? rawMax : CONFIG.HEATMAP_SCALE_MAX
  );
  for (const item of preview.querySelectorAll('.tp-heatmap-preview-item[data-pct]')) {
    const pct = parseFloat(item.dataset.pct);
    const cardHeat = getInsetHeatStyle(pct, intensity, scale);
    const badgeHeat = getBadgeHeatStyle(-pct, false, intensity, scale);
    item.style.boxShadow = cardHeat ? cardHeat.glow : 'none';
    const badge = item.querySelector('.tp-heatmap-preview-badge');
    if (badge && badgeHeat) {
      badge.style.background = badgeHeat.background;
      badge.style.borderColor = badgeHeat.border;
      badge.style.color = badgeHeat.color;
      badge.style.boxShadow = badgeHeat.shadow;
    }
  }
}

export function updateKeywordPreview(els) {
  if (!els.reviewKeywordInput || !els.reviewKeywordPreview) return;
  const kw = els.reviewKeywordInput.value.trim();
  const sampleProduct = 'Sony WH-1000XM5';
  const samplePrice = 'CHF 279.00';
  const expandedWithPrice = formatSearchQuery(sampleProduct, kw, samplePrice);
  const expandedNoPrice = formatSearchQuery(sampleProduct, kw, '');

  els.reviewKeywordPreview.textContent = expandedWithPrice;
  if (els.reviewKeywordPreviewNoPrice) {
    els.reviewKeywordPreviewNoPrice.textContent = expandedNoPrice;
  }
  if (els.reviewKeywordPreviewNoPriceRow) {
    els.reviewKeywordPreviewNoPriceRow.style.display = kw.includes('{preis}') ? '' : 'none';
  }
  if (els.reviewKeywordPreviewWarn) {
    const unknown = findUnknownSingleSearchTokens(kw);
    if (unknown.length > 0) {
      els.reviewKeywordPreviewWarn.textContent = `Hinweis: Unbekannte(r) Platzhalter ${unknown.join(', ')}`;
      els.reviewKeywordPreviewWarn.hidden = false;
    } else {
      els.reviewKeywordPreviewWarn.textContent = '';
      els.reviewKeywordPreviewWarn.hidden = true;
    }
  }
}

export function bindDual(rangeEl, numEl, onInput = null) {
    if (!rangeEl || !numEl) return;
    rangeEl.addEventListener('input', e => {
      numEl.value = e.target.value;
      onInput?.(parseFloat(e.target.value), { source: 'range' });
    });
    numEl.addEventListener('input', e => {
      // Clamp typed values into the slider's range so the pair can't desync.
      const min = parseFloat(rangeEl.min);
      const max = parseFloat(rangeEl.max);
      const typed = parseFloat(e.target.value);
      if (!isNaN(min) && !isNaN(max) && !isNaN(typed)) {
        rangeEl.value = Math.min(max, Math.max(min, typed));
      } else {
        rangeEl.value = e.target.value;
      }
      onInput?.(parseFloat(e.target.value), { source: 'number' });
    });
}

export function updateWeightDesc(els, val) {
  if (!Number.isFinite(val)) return;
  if (els.bestpreiseWeightDesc) {
    els.bestpreiseWeightDesc.textContent = weightText(val / 100, 'desc');
  }
}

export function bindControlPairs(els) {
  bindDual(els.marginRange, els.marginVal);
  if (els.opacityRange && els.opacityVal) {
    els.opacityRange.addEventListener('input', e => {
      const v = parseFloat(e.target.value);
      els.opacityVal.value = Math.round(v * 100);
      document.documentElement.style.setProperty('--tp-dim-opacity', v);
    });
    els.opacityVal.addEventListener('input', e => {
      const v = Math.min(1, Math.max(0.05, (parseFloat(e.target.value) || 0) / 100));
      els.opacityRange.value = v;
      document.documentElement.style.setProperty('--tp-dim-opacity', v);
    });
  }
  bindDual(els.alarmTargetRange, els.alarmTargetVal);
  bindDual(els.heatmapIntensityRange, els.heatmapIntensityVal, () => updateHeatmapPreview(els));
  bindDual(els.heatmapScaleMinRange, els.heatmapScaleMinVal, (val, meta) => {
    if (!Number.isFinite(val)) return;
    const min = Math.max(0, Math.min(100 - HEATMAP_SCALE_MIN_SPAN, Math.round(val)));
    const curMax = parseInt(els.heatmapScaleMaxVal?.value, 10);
    if (Number.isFinite(curMax) && curMax < min + HEATMAP_SCALE_MIN_SPAN) {
      const nextMax = Math.min(100, min + HEATMAP_SCALE_MIN_SPAN);
      if (els.heatmapScaleMaxRange) els.heatmapScaleMaxRange.value = nextMax;
      if (els.heatmapScaleMaxVal) els.heatmapScaleMaxVal.value = nextMax;
    }
    if (meta?.source === 'range' && els.heatmapScaleMinVal) els.heatmapScaleMinVal.value = min;
    updateHeatmapPreview(els);
  });
  bindDual(els.heatmapScaleMaxRange, els.heatmapScaleMaxVal, (val, meta) => {
    if (!Number.isFinite(val)) return;
    const max = Math.max(HEATMAP_SCALE_MIN_SPAN, Math.min(100, Math.round(val)));
    const curMin = parseInt(els.heatmapScaleMinVal?.value, 10);
    if (Number.isFinite(curMin) && curMin > max - HEATMAP_SCALE_MIN_SPAN) {
      const nextMin = Math.max(0, max - HEATMAP_SCALE_MIN_SPAN);
      if (els.heatmapScaleMinRange) els.heatmapScaleMinRange.value = nextMin;
      if (els.heatmapScaleMinVal) els.heatmapScaleMinVal.value = nextMin;
    }
    if (meta?.source === 'range' && els.heatmapScaleMaxVal) els.heatmapScaleMaxVal.value = max;
    updateHeatmapPreview(els);
  });
  bindDual(els.realDealMinRange, els.realDealMinVal);
  bindDual(els.cacheMemoryRange, els.cacheMemoryVal);
  bindDual(els.cacheDiskRange, els.cacheDiskVal, () => {
    if (els.cacheStatsLabel && els.cacheDiskVal) {
      const count = countCachedPriceStats();
      els.cacheStatsLabel.textContent = `Lokaler Cache: ${count} / ${els.cacheDiskVal.value || DEFAULTS.CACHE_DISK_LIMIT} Einträge`;
    }
  });

  bindDual(els.bestpreiseWeightRange, els.bestpreiseWeightVal, v => updateWeightDesc(els, v));
  bindDual(els.bestpreiseHorizonRange, els.bestpreiseHorizonVal, (raw, meta) => {
    // Range tops out at the 760 Lifetime sentinel (>730 → 0); a typed number
    // is literal so values like 1000 round-trip through the schema (max 3650).
    const fromNumber = meta?.source === 'number';
    const v = fromNumber ? (isNaN(raw) ? 365 : raw) : horizonUiToStored(raw);
    if (els.bestpreiseHorizonDesc) els.bestpreiseHorizonDesc.textContent = `Ø-Vergleich: ${horizonText(v)} (0 = gesamte Historie / Lifetime, Vorgabe: 1J). Bestimmt den Vergleichszeitraum für den durchschnittlichen Marktpreis.`;
    if (v === 0) {
      if (els.bestpreiseHorizonRange) els.bestpreiseHorizonRange.value = 760;
      if (els.bestpreiseHorizonVal && meta?.source !== 'number') els.bestpreiseHorizonVal.value = 0;
    }
  });
  if (els.bestpreiseMinPointsRange && els.bestpreiseMinPointsVal) {
    els.bestpreiseMinPointsRange.addEventListener('input', e => {
      els.bestpreiseMinPointsVal.value = minPointsFromIndex(e.target.value);
    });
    els.bestpreiseMinPointsVal.addEventListener('input', e => {
      const typed = parseFloat(e.target.value);
      if (!isNaN(typed)) els.bestpreiseMinPointsRange.value = minPointsToIndex(clampMinPoints(typed));
    });
  }
}
