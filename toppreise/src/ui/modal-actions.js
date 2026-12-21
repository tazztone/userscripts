/**
 * Modal actions (split from ui/modal.js): cache/webhook/layout/data/export/
 * import/open-close/save handlers + openSettingsAt entry point.
 */

import { showToast } from './toast.js';
import { CONFIG, DEFAULTS, SECRET_KEYS, PAGE_SCOPED_KEYS, RESET_GROUPS, updateConfigs, resetConfigToDefaults, updateBodyClasses, clampIntensity01, clampMinPoints, normalizeHeatmapScale, sanitizeReviewKeyword, sanitizeConfigValue, _getValue, _setValue } from '../state/config.js';
import { clearPriceStatsCache, clearAlarmRecords, recomputeCachedMedians, STATS_CACHE_PREFIX } from '../scanner/cache.js';
import { clearSightings } from '../state/sightings.js';
import { IDB_STORES, isIdbAvailable, idbClear } from '../state/idb.js';
import { IGNORED_CATS_SNAPSHOT_KEY } from '../features/category-tree-model.js';
import { clearDealerMemory } from './badges.js';
import { triggerProcessListings, clearCardCache } from '../page/adapter.js';
import { clearMemoryAsinCache } from '../page/product-offers.js';
import { clearTavilyCache } from '../features/tavily-search.js';
import { clearOpenRouterCache } from '../features/openrouter-search.js';
import { bindAiSectionEvents, collectAiSectionUpdates } from './modal-ai-section.js';
import { bindSecretReveal, revealSecretEditor, trackTextareaCursor, insertTokenAtTextareaCursor } from './modal-template-sections.js';
import { getProductCards } from '../page/cards.js';
import { cancelBatchDealCheck } from '../scanner/scanner.js';
import { DEFAULT_LAYOUT, validateLayoutRecipe } from '../features/discord-recipe.js';
import { discordForumFlagKey, isDiscordWebhookUrl } from '../features/share-discord.js';
import { syncFieldsFromConfig, scheduleLayoutPreview, getLayoutPresets, updateKeywordPreview, addExtraChannelRow } from './modal-bindings.js';
import { bindDiagTrigger, openDiagModal } from './diag-modal.js';
import { ensureSkeleton } from './shell.js';
import { writeCollapsed, clearCollapsedState, applyCollapsed, syncCollapseAllBtn, syncActiveNav } from './modal-template.js';

export function wireModalActions(els) {
  els.cacheClearBtn?.addEventListener('click', () => {
    const removed = clearPriceStatsCache();
    clearDealerMemory();
    clearMemoryAsinCache();
    clearTavilyCache();
    clearOpenRouterCache();
    const diskLimit = (els.cacheDiskVal && parseInt(els.cacheDiskVal.value, 10)) || CONFIG.CACHE_DISK_LIMIT || DEFAULTS.CACHE_DISK_LIMIT;
    if (els.cacheStatsLabel) els.cacheStatsLabel.textContent = `Lokaler Cache: 0 / ${diskLimit} Einträge`;
    triggerProcessListings();
    showToast(`Cache geleert (${removed} Produkte entfernt)`);
  });

  els.sightingsClearBtn?.addEventListener('click', () => {
    const removed = clearSightings();
    if (els.sightingsStatsLabel) els.sightingsStatsLabel.textContent = 'Deal-Sichtungen: 0 Einträge';
    triggerProcessListings();
    showToast(`Sichtungen geleert (${removed} Einträge)`);
  });

  bindAiSectionEvents(els);

  bindSecretReveal(els.tavilyApiKeyReveal, els.tavilyApiKeyEditor, els.tavilyApiKeyInput);
  // Replace, never reveal: the secret is write-only. The status line is
  // the only configured indicator — Shadow DOM is not a security boundary.
  bindSecretReveal(els.discordWebhookReveal, els.discordWebhookEditor, els.discordWebhookInput);

  els.discordAddChannelBtn?.addEventListener('click', () => {
    if (els.discordExtraChannels) {
      addExtraChannelRow(els.discordExtraChannels);
    }
  });

  els.discordExtraChannels?.addEventListener('click', e => {
    const removeBtn = e.target.closest('.tp-discord-remove-channel-btn');
    if (removeBtn) {
      const card = removeBtn.closest('.tp-discord-extra-card');
      card?.remove();
      return;
    }
    const revealBtn = e.target.closest('.tp-discord-extra-reveal');
    if (revealBtn) {
      const card = revealBtn.closest('.tp-discord-extra-card');
      revealSecretEditor(
        revealBtn,
        card?.querySelector('.tp-discord-extra-editor'),
        card?.querySelector('.tp-discord-extra-url')
      );
    }
  });

  trackTextareaCursor(els.discordLayoutInput);
  els.discordLayoutInput?.addEventListener('input', () => scheduleLayoutPreview(els));
  els.discordDealerEmbedToggle?.addEventListener('change', () => scheduleLayoutPreview(els));
  els.discordProductEmbedToggle?.addEventListener('change', () => scheduleLayoutPreview(els));
  for (const [name, recipe] of Object.entries(getLayoutPresets())) {
    els.shadow.getElementById(`tp-discord-layout-preset-${name}`)?.addEventListener('click', () => {
      if (!els.discordLayoutInput) return;
      const current = els.discordLayoutInput.value;
      if (!Object.values(getLayoutPresets()).includes(current) && !window.confirm('Layout ersetzen?')) return;
      els.discordLayoutInput.value = recipe;
      scheduleLayoutPreview(els);
    });
  }
  els.shadow.getElementById('tp-discord-layout-chips')?.addEventListener('click', e => {
    const token = e.target?.closest?.('button')?.dataset?.token;
    if (!token || !els.discordLayoutInput) return;
    insertTokenAtTextareaCursor(els.discordLayoutInput, token);
    scheduleLayoutPreview(els);
  });
  els.reviewKeywordInput?.addEventListener('input', () => updateKeywordPreview(els));
  els.reviewKeywordReset?.addEventListener('click', () => {
    if (!els.reviewKeywordInput) return;
    els.reviewKeywordInput.value = DEFAULTS.REVIEW_SEARCH_KEYWORD;
    updateKeywordPreview(els);
    els.reviewKeywordInput.focus();
  });
  els.discordLayoutReset?.addEventListener('click', () => {
    if (!els.discordLayoutInput) return;
    els.discordLayoutInput.value = DEFAULT_LAYOUT;
    scheduleLayoutPreview(els);
  });

  els.dataResetBtn?.addEventListener('click', () => {
    if (!window.confirm('Wirklich ALLE Suite-Daten löschen? Preis-/Händler-Cache und sämtliche Einstellungen (inkl. Discord-Webhook) werden auf Standard zurückgesetzt.')) return;
    cancelBatchDealCheck();
    const removed = clearPriceStatsCache();
    clearAlarmRecords();
    clearSightings();
    if (isIdbAvailable()) idbClear(IDB_STORES.FEED_SNAPSHOTS);
    clearDealerMemory();
    clearMemoryAsinCache();
    clearTavilyCache();
    clearOpenRouterCache();
    clearCollapsedState();
    els.shadow?.querySelectorAll('section.tp-section-card.tp-collapsed').forEach(c => {
      c.classList.remove('tp-collapsed');
      c.querySelector('[data-collapse]')?.setAttribute('aria-expanded', 'true');
    });
    if (els.shadow) {
      applyCollapsed(els.shadow);
      syncCollapseAllBtn(els.shadow);
    }
    getProductCards().forEach(clearCardCache);
    try { localStorage.removeItem('tp_vcat_ident_v1'); } catch (e) {}
    try { localStorage.removeItem(IGNORED_CATS_SNAPSHOT_KEY); } catch (e) {}
    try { sessionStorage.removeItem('tp_cat_expanded_branches'); } catch (e) {}
    try { localStorage.removeItem('tp_cat_expanded_branches'); } catch (e) {}
    try {
      const dead = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.includes('DISCORD_FORUM:') || k.startsWith('tp_custom_feed_snap_v1_'))) dead.push(k);
      }
      dead.forEach(k => localStorage.removeItem(k));
    } catch (e) {}
    try {
      const hooks = new Set([
        (CONFIG.DISCORD_WEBHOOK_URL || '').trim(),
        ...(CONFIG.DISCORD_CHANNELS || []).map(c => (c?.url || '').trim())
      ].filter(Boolean));
      if (typeof GM_deleteValue !== 'undefined') {
        for (const hook of hooks) GM_deleteValue(discordForumFlagKey(hook));
      }
    } catch (e) {}
    resetConfigToDefaults({ includeSecrets: true, skipRender: true });
    triggerProcessListings();
    syncFieldsFromConfig(els);
    if (els.cacheStatsLabel) els.cacheStatsLabel.textContent = `Lokaler Cache: 0 / ${CONFIG.CACHE_DISK_LIMIT || DEFAULTS.CACHE_DISK_LIMIT} Einträge`;
    if (els.sightingsStatsLabel) els.sightingsStatsLabel.textContent = 'Deal-Sichtungen: 0 Einträge';
    showToast(`Alle Daten gelöscht (${removed} Cache-Einträge, Einstellungen zurückgesetzt)`);
  });

  els.exportBtn?.addEventListener('click', () => {
    const exportData = {
      _meta: {
        version: (typeof GM_info !== 'undefined' && GM_info?.script?.version) || 'dev',
        exported: new Date().toISOString()
      },
      // Bearer-Secrets nie exportieren (dynamisch aus SECRET_KEYS strippen).
      config: Object.fromEntries(Object.entries(CONFIG).filter(([k]) => !SECRET_KEYS.has(k))),
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `toppreise-suite-config-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('Einstellungen exportiert');
  });

  els.importBtn?.addEventListener('click', () => {
    els.importFile?.click();
  });

  const captureResetSnapshot = () => ({
    shipping: CONFIG.USE_SHIPPING_PRICE,
    horizon: CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS
  });

  const applyPostResetEffects = (prev, keys = null) => {
    const has = k => !keys || keys.includes(k);
    if (has('USE_SHIPPING_PRICE') && CONFIG.USE_SHIPPING_PRICE !== prev.shipping) {
      cancelBatchDealCheck();
      getProductCards().forEach(clearCardCache);
    }
    if (has('BESTPREISE_MEDIAN_HORIZON_DAYS') && CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS !== prev.horizon) {
      recomputeCachedMedians(CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS);
    }
    if (!keys || keys.includes('DIM_OPACITY') || keys.includes('HIDE_ADS') || keys.includes('HIDE_PRICE_BADGES')) {
      updateBodyClasses();
    }
    triggerProcessListings();
    syncFieldsFromConfig(els);
  };

  els.importFile?.addEventListener('change', e => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(reader.result);
        const importConfig = data.config || data;
        const prev = captureResetSnapshot();
        const updates = {};
        let count = 0;
        for (const [key, val] of Object.entries(importConfig)) {
          if (!Object.hasOwn(DEFAULTS, key) || key === 'DEBUG' || SECRET_KEYS.has(key)) continue;
          // Single schema: sanitize each imported key, drop unknowns/invalid.
          if (key === 'DISCORD_LAYOUT' && validateLayoutRecipe(String(val))) continue;
          const clean = sanitizeConfigValue(key, val);
          if (clean === undefined) continue;
          updates[key] = clean;
          count++;
        }
        if (count > 0) updateConfigs(updates, { skipRender: true });
        applyPostResetEffects(prev);
        showToast(`${count} Einstellungen importiert`);
      } catch (err) {
        showToast('Import fehlgeschlagen: Ungültige JSON-Datei');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  const openModal = () => {
    if (els.dialog.open || els.dialog.hasAttribute?.('open')) return;
    syncFieldsFromConfig(els);
    if (typeof els.dialog.showModal === 'function') els.dialog.showModal();
    else els.dialog.setAttribute('open', '');
    syncActiveNav(els.shadow);
  };

  // Never leave a typed secret in the editor across sessions of the dialog.
  const clearWebhookEditor = () => {
    if (els.discordWebhookInput) els.discordWebhookInput.value = '';
    if (els.tavilyApiKeyInput) els.tavilyApiKeyInput.value = '';
    if (els.openrouterApiKeyInput) els.openrouterApiKeyInput.value = '';
    els.shadow?.querySelectorAll('.tp-discord-extra-url')?.forEach(input => { input.value = ''; });
  };
  const closeModal = () => {
    clearWebhookEditor();
    document.documentElement.style.setProperty('--tp-dim-opacity', CONFIG.DIM_OPACITY);
    document.documentElement.classList.toggle('tp-hide-ads', !!CONFIG.HIDE_ADS);
    document.documentElement.classList.toggle('tp-hide-price-badges', !!CONFIG.HIDE_PRICE_BADGES);
    if (typeof els.dialog.close === 'function') els.dialog.close();
    else els.dialog.removeAttribute('open');
  };

  bindDiagTrigger(els.fabButton, els.shadow);
  els.aboutOpenDiagBtn?.addEventListener('click', () => openDiagModal(els.shadow));
  els.fabButton.addEventListener('click', openModal);
  els.btnResetDefaults?.addEventListener('click', () => {
    if (!window.confirm('Wirklich alle Einstellungen auf die Standardwerte zurücksetzen?')) return;
    const prev = captureResetSnapshot();
    resetConfigToDefaults({ includeSecrets: false, skipRender: true });
    applyPostResetEffects(prev);
    showToast('Einstellungen auf Standard zurückgesetzt');
  });

  els.shadow?.addEventListener('click', e => {
    const btn = e.target.closest('.tp-btn-group-reset');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();

    const groupId = btn.dataset.resetGroup;
    const group = RESET_GROUPS[groupId];
    if (!group) return;

    if (!window.confirm(`${group.label} auf Standardwerte zurücksetzen?`)) return;

    const prev = captureResetSnapshot();

    // Selectively reset page profiles for this group's keys without wiping other scopes
    const profiles = _getValue('PAGE_PROFILES', null);
    if (profiles && typeof profiles === 'object') {
      for (const prof of Object.values(profiles)) {
        if (prof && typeof prof === 'object') {
          for (const k of group.keys) {
            if (PAGE_SCOPED_KEYS.has(k)) prof[k] = DEFAULTS[k];
          }
        }
      }
      _setValue('PAGE_PROFILES', profiles);
    }

    const updates = {};
    for (const k of group.keys) {
      if (k in DEFAULTS && !SECRET_KEYS.has(k)) {
        updates[k] = DEFAULTS[k];
      }
    }
    updateConfigs(updates, { skipRender: true });
    applyPostResetEffects(prev, group.keys);
    showToast(`${group.label} auf Standard zurückgesetzt`);
  });
  els.btnClose.addEventListener('click', closeModal);
  els.shadow?.getElementById('tp-btn-close-x')?.addEventListener('click', closeModal);
  // Native `cancel` (Escape) fires synchronously before `[open]` is removed,
  // avoiding a race with async `close` delivery when clearing secret inputs.
  const resetOnDismiss = () => {
    clearWebhookEditor();
    document.documentElement.style.setProperty('--tp-dim-opacity', CONFIG.DIM_OPACITY);
    document.documentElement.classList.toggle('tp-hide-ads', !!CONFIG.HIDE_ADS);
    document.documentElement.classList.toggle('tp-hide-price-badges', !!CONFIG.HIDE_PRICE_BADGES);
  };
  els.dialog.addEventListener('cancel', resetOnDismiss);
  els.dialog.addEventListener('close', resetOnDismiss);

  els.hideAdsToggle?.addEventListener('change', e => {
    document.documentElement.classList.toggle('tp-hide-ads', e.target.checked);
  });
  els.hidePriceBadgesToggle?.addEventListener('change', e => {
    document.documentElement.classList.toggle('tp-hide-price-badges', e.target.checked);
  });

  els.btnSave.addEventListener('click', () => {
    const updates = {};

    updates.MARGIN_PERCENT = Math.max(0, Math.min(50, parseFloat(els.marginVal.value) || 0));
    updates.DIM_OPACITY = Math.max(0.05, Math.min(1, parseFloat(els.opacityRange.value) || 0.25));
    // Cache entries are keyed per shipping basis, so a mode change only needs
    // fresh card memos (below) — the other slot stays warm for toggling back.
    const shippingChanged = !!els.shippingToggle && CONFIG.USE_SHIPPING_PRICE !== els.shippingToggle.checked;
    if (els.shippingToggle) updates.USE_SHIPPING_PRICE = els.shippingToggle.checked;
    // Cached analyses bake in the median horizon — recompute them locally
    // from the retained series (no network) before the single repaint below.
    // Single schema: bounds live in config-store (min 0, max 3650), not here.
    const rawHorizon = els.bestpreiseHorizonVal ? parseInt(els.bestpreiseHorizonVal.value, 10)
      : (els.bestpreiseHorizonRange ? parseInt(els.bestpreiseHorizonRange.value, 10) : NaN);
    const newHorizon = sanitizeConfigValue('BESTPREISE_MEDIAN_HORIZON_DAYS', rawHorizon);
    const horizonChanged = !!(els.bestpreiseHorizonVal || els.bestpreiseHorizonRange) && CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS !== newHorizon;
    const checkedSort = els.shadow.querySelector('input[name="tp-sort-offers"]:checked');
    if (checkedSort) updates.SORT_BY_OFFERS = checkedSort.value;

    updates.ALARM_ENABLED = els.alarmEnabledToggle.checked;
    const rawAlarmTarget = parseInt(els.alarmTargetVal.value, 10);
    updates.ALARM_TARGET_PERCENT = Math.max(0.05, Math.min(0.99, (isNaN(rawAlarmTarget) ? 60 : rawAlarmTarget) / 100));

    const checkedDur = els.shadow.querySelector('input[name="tp-alarm-duration"]:checked');
    if (checkedDur) updates.ALARM_DURATION_DAYS = String(parseInt(checkedDur.value, 10) || 730);

    updates.ALARM_AUTO_SUBMIT = els.alarmAutoSubmitToggle.checked;
    if (els.alarmAskPercentToggle) updates.ALARM_ASK_PERCENT = els.alarmAskPercentToggle.checked;
    const rawHeat = parseInt(els.heatmapIntensityVal.value, 10);
    updates.HEATMAP_INTENSITY = clampIntensity01((isNaN(rawHeat) ? 100 : rawHeat) / 100);
    if (els.heatmapScaleMinVal || els.heatmapScaleMaxVal) {
      const rawHeatMin = els.heatmapScaleMinVal ? parseInt(els.heatmapScaleMinVal.value, 10) : CONFIG.HEATMAP_SCALE_MIN;
      const rawHeatMax = els.heatmapScaleMaxVal ? parseInt(els.heatmapScaleMaxVal.value, 10) : CONFIG.HEATMAP_SCALE_MAX;
      const normScale = normalizeHeatmapScale(
        isNaN(rawHeatMin) ? DEFAULTS.HEATMAP_SCALE_MIN : rawHeatMin,
        isNaN(rawHeatMax) ? DEFAULTS.HEATMAP_SCALE_MAX : rawHeatMax
      );
      updates.HEATMAP_SCALE_MIN = normScale.min;
      updates.HEATMAP_SCALE_MAX = normScale.max;
    }

    if (els.bestpreiseModeToggle) updates.BESTPREISE_MODE_ACTIVE = els.bestpreiseModeToggle.checked;
    if (els.bestpreiseWeightVal) {
      const rawW = parseInt(els.bestpreiseWeightVal.value, 10);
      const weightNum = isNaN(rawW) ? 50 : rawW;
      updates.BESTPREISE_WEIGHT_RECORD = Math.max(0, Math.min(1.0, weightNum / 100));
    }
    if (els.bestpreiseHorizonVal || els.bestpreiseHorizonRange) {
      updates.BESTPREISE_MEDIAN_HORIZON_DAYS = newHorizon;
    }
    if (els.bestpreiseMinPointsVal) {
      updates.BESTPREISE_MIN_POINTS = clampMinPoints(els.bestpreiseMinPointsVal.value);
    }
    if (els.cacheTtlSelect) { const rawC = parseInt(els.cacheTtlSelect.value, 10); updates.REAL_DEAL_CACHE_HOURS = isNaN(rawC) ? 48 : rawC; }
    if (els.cacheNegTtlSelect) { const rawN = parseFloat(els.cacheNegTtlSelect.value); updates.NEGATIVE_CACHE_HOURS = isNaN(rawN) ? 2 : rawN; }
    if (els.cacheMemoryVal) { const rawM = parseInt(els.cacheMemoryVal.value, 10); updates.CACHE_MEMORY_LIMIT = isNaN(rawM) ? DEFAULTS.CACHE_MEMORY_LIMIT : rawM; }
    if (els.cacheDiskVal) { const rawD = parseInt(els.cacheDiskVal.value, 10); updates.CACHE_DISK_LIMIT = isNaN(rawD) ? DEFAULTS.CACHE_DISK_LIMIT : rawD; }
    if (els.realDealMinVal) { const rawMin = parseInt(els.realDealMinVal.value, 10); updates.REAL_DEAL_MIN_DISCOUNT = Number.isFinite(rawMin) ? Math.max(0, Math.min(90, rawMin)) : 30; }
    if (els.hideAdsToggle) updates.HIDE_ADS = els.hideAdsToggle.checked;
    if (els.hidePriceBadgesToggle) updates.HIDE_PRICE_BADGES = els.hidePriceBadgesToggle.checked;
    if (els.filterRememberPerPageTypeToggle) updates.FILTER_REMEMBER_PER_PAGE_TYPE = els.filterRememberPerPageTypeToggle.checked;
    if (els.sparklinesToggle) updates.ENABLE_SPARKLINES = els.sparklinesToggle.checked;
    if (els.keepaChartToggle) updates.KEEPA_CHART_ENABLED = els.keepaChartToggle.checked;
    if (els.dealerAutofetchToggle) updates.DEALER_AUTOFETCH = els.dealerAutofetchToggle.checked;
    if (els.reviewSearchToggle) updates.REVIEW_SEARCH_ENABLED = els.reviewSearchToggle.checked;
    if (els.reviewKeywordInput) updates.REVIEW_SEARCH_KEYWORD = sanitizeReviewKeyword(els.reviewKeywordInput.value);
    if (els.reviewAiModeToggle) updates.REVIEW_SEARCH_AI_MODE = els.reviewAiModeToggle.checked;
    if (els.tavilyEnabledToggle) updates.TAVILY_ENABLED = els.tavilyEnabledToggle.checked;
    if (els.tavilyApiKeyInput && els.tavilyApiKeyEditor && els.tavilyApiKeyEditor.style.display !== 'none') {
      updates.TAVILY_API_KEY = String(els.tavilyApiKeyInput.value || '').trim();
    }
    if (els.tavilySearchDepth) updates.TAVILY_SEARCH_DEPTH = els.tavilySearchDepth.value === 'advanced' ? 'advanced' : 'basic';
    if (els.tavilyMaxResults) {
      const rawMax = parseInt(els.tavilyMaxResults.value, 10);
      updates.TAVILY_MAX_RESULTS = Number.isFinite(rawMax) ? Math.max(1, Math.min(10, rawMax)) : 5;
    }
    collectAiSectionUpdates(els, updates);
    let primaryUrl = CONFIG.DISCORD_CHANNELS?.[0]?.url || CONFIG.DISCORD_WEBHOOK_URL || '';
    if (els.discordWebhookInput && els.discordWebhookEditor && els.discordWebhookEditor.style.display !== 'none') {
      const rawWebhook = String(els.discordWebhookInput.value || '').trim();
      if (rawWebhook && !isDiscordWebhookUrl(rawWebhook)) {
        els.shadow.getElementById('tp-section-discord')?.classList.remove('tp-collapsed');
        els.shadow.querySelector('#tp-section-discord [data-collapse]')?.setAttribute('aria-expanded', 'true');
        els.discordWebhookInput.focus();
        showToast('Ungültige Discord-Webhook-URL');
        return;
      }
      primaryUrl = rawWebhook;
    }
    const primaryName = els.discordPrimaryName ? String(els.discordPrimaryName.value || '').trim() || 'Standard' : 'Standard';

    const channels = [];
    if (primaryUrl) {
      channels.push({ id: 'default', name: primaryName, url: primaryUrl });
    }

    if (els.discordExtraChannels) {
      const extraCards = els.discordExtraChannels.querySelectorAll('.tp-discord-extra-card');
      for (const card of extraCards) {
        const cId = card.dataset.channelId || `ch_${Date.now()}`;
        const cName = String(card.querySelector('.tp-discord-channel-name')?.value || '').trim() || 'Kanal';
        const existing = (CONFIG.DISCORD_CHANNELS || []).find(c => c.id === cId);
        const urlInput = card.querySelector('.tp-discord-extra-url');
        const editor = card.querySelector('.tp-discord-extra-editor');
        let cUrl = existing?.url || '';
        if (editor && editor.style.display !== 'none') {
          const typed = String(urlInput?.value || '').trim();
          if (typed) {
            if (!isDiscordWebhookUrl(typed)) {
              els.shadow.getElementById('tp-section-discord')?.classList.remove('tp-collapsed');
              els.shadow.querySelector('#tp-section-discord [data-collapse]')?.setAttribute('aria-expanded', 'true');
              urlInput?.focus();
              showToast('Ungültige Discord-Webhook-URL');
              return;
            }
            cUrl = typed;
          }
        }
        if (cUrl) {
          channels.push({ id: cId, name: cName, url: cUrl });
        }
      }
    }
    updates.DISCORD_CHANNELS = channels;
    updates.DISCORD_WEBHOOK_URL = channels[0]?.url || '';
    if (els.discordDealerEmbedToggle) updates.DISCORD_SUPPRESS_DEALER_EMBED = !els.discordDealerEmbedToggle.checked;
    if (els.discordProductEmbedToggle) updates.DISCORD_SUPPRESS_PRODUCT_EMBED = !els.discordProductEmbedToggle.checked;
    if (els.discordForumTitleToggle) updates.DISCORD_FORUM_TITLE = els.discordForumTitleToggle.checked;
    if (els.discordLayoutInput) {
      const value = String(els.discordLayoutInput.value || '');
      const err = validateLayoutRecipe(value);
      if (err) {
        if (els.discordLayoutError) els.discordLayoutError.textContent = err;
        els.shadow.getElementById('tp-section-discord')?.classList.remove('tp-collapsed');
        els.shadow.querySelector('#tp-section-discord [data-collapse]')?.setAttribute('aria-expanded', 'true');
        const layoutSub = els.shadow.querySelector('#tp-section-discord details[data-sub="discord-layout"]');
        if (layoutSub) layoutSub.open = true;
        els.discordLayoutInput.focus();
        return;
      }
      updates.DISCORD_LAYOUT = value;
    }
    // Basis toggle keeps both cache slots (entries are keyed per basis): only
    // card memos clear + repaint, no whole-cache wipe, no generation bump.
    if (shippingChanged) {
      cancelBatchDealCheck();
      getProductCards().forEach(clearCardCache);
    }
    updateConfigs(updates, { skipRender: true });
    if (horizonChanged) recomputeCachedMedians(newHorizon);
    triggerProcessListings();
    showToast('Toppreise Suite Einstellungen gespeichert');
    closeModal();
  });
}

// Bell-cog entry point: opens settings via the FAB path (identical sync +
// show behavior), then scrolls to the requested section with a one-shot
// flash.
export function openSettingsAt(sectionId) {
  const { shadow } = ensureSkeleton();
  shadow.getElementById('tp-settings-fab')?.click();
  const anchor = shadow.getElementById(sectionId);
  if (!anchor) return;
  if (anchor.classList.contains('tp-collapsed')) {
    anchor.classList.remove('tp-collapsed');
    anchor.querySelector('[data-collapse]')?.setAttribute('aria-expanded', 'true');
    const current = [...shadow.querySelectorAll('#tp-settings-sections section.tp-collapsed')].map(s => s.id);
    writeCollapsed(current);
  }
  syncCollapseAllBtn(shadow);
  anchor.scrollIntoView({ block: 'start' });
  syncActiveNav(shadow, sectionId);
  anchor.classList.add('tp-flash');
  setTimeout(() => anchor.classList.remove('tp-flash'), 2000);
}
