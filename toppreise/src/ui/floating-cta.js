/**
 * Floating Check-Deals CTA Component
 * Primary one-click entry point for Tiefstpreis verification.
 *
 * Why this exists: the toolbar packs ~8 controls into one row (filter + view
 * + deals groups) and the highest-value action — verifying N unchecked
 * deals — drowns at the far right as just another small button. This
 * floating pill (bottom-left, thumb-reachable, above page content but clear
 * of the bottom-right settings FAB) carries that single action with live
 * progress, threshold selection, and session collapse (minimizable, never
 * fully closable — the primary action must stay one click away). The pill
 * never auto-hides on empty: with 0 deals left it stays visible in dimmed
 * form (grey instead of green) so users always find it in the same spot.
 *
 * Architecture: create-once + sync. The node is built and bound exactly
 * once (listeners never re-attached); every render only updates textContent
 * / classes when changed, so focus and in-flight scan callbacks survive
 * re-renders. Pure label logic lives in ctaStateFor() for unit testing
 * without a DOM.
 */

import { CONFIG, updateConfig, realDealMinDiscount } from "../state/config.js";
import { scanState } from "../state/store.js";
import {
  runBatchDealCheck,
  cancelBatchDealCheck
} from "../scanner/scanner.js";
import { setTextIfChanged, setHtmlIfChanged } from "./badges.js";
import { showToast } from "./toast.js";
import { triggerProcessListings, isCustomFeedPage, getFeedPoolProvider } from "../page/adapter.js";
import { markFreshVerified } from "./fresh-glow.js";
import { getCardProductId } from "../page/cards.js";
import { refreshFeed, isFeedRefreshing, cancelFeedRefresh, getFeedRefreshState } from "../page/feed-refresh.js";
import { getBatchScopeCounts } from "../features/batch-actions.js";
import { getActiveBatchJob } from "../features/batch-runners.js";
import { toggleBatchPopover, closeBatchPopover, syncBatchPopover } from "./batch-popover.js";
import { isPriceCacheHydrated, isPriceCacheHydrating } from "../scanner/cache.js";
import { isIdbAvailable } from "../state/idb.js";

const cacheHydratingNow = () => isIdbAvailable() && !isPriceCacheHydrated() && isPriceCacheHydrating();

export const FLOATING_CTA_ID = 'tp-floating-check-cta';

let collapsedForSession = false;
let lastCounts = { uncheckedDeals: 0 };
let lastIsDealFeed = false;
let lastBatchCounts = null;

/**
 * Pure label state machine (no DOM): idle → scanning → refreshing → done (empty).
 * The done state keeps the action name with a 0 count so the CTA never
 * disappears — syncFloatingCTA dims it via the .tp-empty class instead.
 * Unit-tested in tests/unit/floating-cta.test.js.
 */
export function ctaStateFor({
  unchecked = 0,
  belowThreshold = 0,
  unavailable = 0,
  minDisc = 0,
  isScanning = false,
  isRefreshing = false,
  isHydrating = false,
  completed = 0,
  total = 0,
  refreshStage = null,
  refreshElapsedSec = 0,
  refreshStep = 0,
  refreshTotalSteps = 0,
} = {}) {
  if (isScanning) {
    const progress = total > 0 ? ` (${completed}/${total})` : '';
    return { mode: 'scanning', mainLabel: `⏳ Verifiziere${progress}`, subLabel: 'Klicken = Abbrechen' };
  }
  if (isRefreshing) {
    if (refreshTotalSteps > 0 || refreshStep > 0) {
      const progress = refreshTotalSteps > 0 ? ` (${refreshStep}/${refreshTotalSteps})` : '';
      return { mode: 'refreshing', mainLabel: `⏳ Lade Feed${progress}`, subLabel: 'Klicken = Abbrechen' };
    }
    if (refreshStage === 'custom') {
      return { mode: 'refreshing', mainLabel: '⏳ Lade Feed...', subLabel: 'Klicken = Abbrechen' };
    }
    if (refreshStage == null && refreshElapsedSec === 0) {
      return { mode: 'refreshing', mainLabel: '⏳ Suche neue Deals...', subLabel: 'Feed wird aktualisiert' };
    }
    const mainLabel = refreshElapsedSec >= 1 ? `⏳ Suche… (${refreshElapsedSec}s)` : '⏳ Suche neue Deals...';
    const stageLabel = refreshStage === 'parsing'
      ? 'Verarbeite...'
      : refreshStage === 'reconciling'
        ? 'Gleiche ab...'
        : 'Feed wird aktualisiert';
    return { mode: 'refreshing', mainLabel, subLabel: `${stageLabel} · Klicken = Abbrechen` };
  }
  if (isHydrating) {
    return { mode: 'hydrating', mainLabel: '⏳ Lade Cache...', subLabel: 'Preishistorie wird geladen' };
  }
  if (unchecked > 0) {
    return { mode: 'idle', mainLabel: `💰 ${unchecked} verifizieren`, subLabel: 'Preishistorie abgleichen' };
  }
  if (belowThreshold > 0) {
    return { mode: 'done', mainLabel: '💰 0 verifizieren', subLabel: `${belowThreshold} unter ≥${minDisc}%` };
  }
  if (unavailable > 0) {
    return { mode: 'done', mainLabel: '💰 0 verifizieren', subLabel: `Alle geprüft · ${unavailable} n/v` };
  }
  return { mode: 'done', mainLabel: '💰 0 verifizieren', subLabel: 'Alle verifiziert' };
}

/**
 * Pure completion toast message generator (no DOM).
 * Formats verified vs rejected counts after a batch check.
 * Unit-tested in tests/unit/floating-cta.test.js.
 */
export function batchCompletionToast({ completed = 0, total = 0, fresh = 0, checked = 0, unchecked = 0, minDisc = 30 } = {}) {
  const scanned = completed > 0 ? completed : total;
  if (scanned > 0) {
    const rejected = Math.max(0, scanned - fresh);
    if (fresh > 0) {
      if (rejected > 0) {
        return `${fresh} verifiziert · ${rejected} verworfen`;
      }
      return fresh === 1 ? '1 Tiefstpreis verifiziert' : `${fresh} Tiefstpreise verifiziert`;
    }
    return checked > 0 ? `Keine Tiefstpreise dabei · ${scanned} verworfen` : 'Keine Verifizierung möglich';
  }
  return unchecked > 0 ? `Keine Deals ab ≥${minDisc}% zum Verifizieren` : 'Keine ungeprüften Deals vorhanden';
}


export function hideFloatingCTA() {
  if (typeof document === 'undefined') return;
  // Stylesheet pins display:flex !important (host-site override convention),
  // so hiding must go through the .tp-hidden class, not an inline style.
  // The scanning marker is cleared too: hidden implies nothing to show, and
  // syncFloatingCTA re-applies it whenever a scan is actually running.
  const el = document.getElementById(FLOATING_CTA_ID);
  if (!el) return;
  el.classList.add('tp-hidden');
  el.classList.remove('tp-scanning');
  closeBatchPopover();
}

function activeCustomFeedProvider() {
  return isCustomFeedPage() ? getFeedPoolProvider() : null;
}

function isAnyFeedRefreshing() {
  return isFeedRefreshing() || Boolean(activeCustomFeedProvider()?.isRefreshing?.());
}

function triggerActiveFeedRefresh(neueOpts = {}) {
  const provider = activeCustomFeedProvider();
  if (provider?.refreshFeed) {
    provider.refreshFeed({ onStart: syncFloatingCTA, onProgress: syncFloatingCTA, onEnd: syncFloatingCTA });
    return true;
  }
  if (!lastIsDealFeed) return false;
  refreshFeed({ onStart: syncFloatingCTA, onProgress: syncFloatingCTA, onEnd: syncFloatingCTA, ...neueOpts });
  return true;
}

/**
 * Entry point for starting (or cancelling) a batch check from any UI surface:
 * the CTA main button, the empty-state notice, or tests. Clicking the dimmed
 * empty CTA refreshes the active feed on /neue-toppreise and Mein Feed, or
 * toasts on plain catalog/search pages (unchecked <= 0 guard below).
 */
export function startBatchCheck() {
  const { isBatchChecking } = scanState;
  if (isBatchChecking) {
    cancelBatchDealCheck();
    showToast('Verifizierung abgebrochen');
    syncFloatingCTA();
    return;
  }
  if (isAnyFeedRefreshing()) {
    if (isFeedRefreshing()) cancelFeedRefresh();
    else activeCustomFeedProvider()?.cancelRefresh?.();
    showToast('Feed-Aktualisierung abgebrochen');
    syncFloatingCTA();
    return;
  }
  const unchecked = lastCounts.uncheckedDeals || 0;
  if (unchecked <= 0) {
    if (cacheHydratingNow()) return;
    if (isCustomFeedPage()) {
      if (!triggerActiveFeedRefresh()) showToast('Alle Deals bereits verifiziert');
      return;
    }
    if (!lastIsDealFeed) {
      showToast('Keine ungeprüften Produkte auf dieser Seite');
      return;
    }
    const belowThreshold = lastCounts.belowThresholdDeals || 0;
    const minDisc = realDealMinDiscount();
    triggerActiveFeedRefresh(belowThreshold > 0 ? {
      noChangeToast: `Keine neuen Deals · ${belowThreshold} ungeprüft unter ≥${minDisc}%`,
      noChangeToastOpts: {
        actionLabel: 'Alle prüfen (≥0%)',
        onAction: () => {
          updateConfig('REAL_DEAL_MIN_DISCOUNT', 0);
          startBatchCheck();
        }
      }
    } : {});
    return;
  }
  const minDisc = realDealMinDiscount();
  // Progress + cancel live in the expanded form — a check always expands.
  setCollapsed(false);
  runBatchDealCheck(
    minDisc,
    () => syncFloatingCTA(),
    (completed, total, newlyVerified, meta) => {
      for (const item of newlyVerified || []) markFreshVerified(item.pid);
      // Recompute counts → CTA flips to its dimmed empty form when nothing is left.
      triggerProcessListings();
      if (meta?.abortedByCooldown || meta?.cancelled) return;
      const batchPids = new Set((newlyVerified || []).map(i => i?.pid).filter(Boolean));
      const fresh = new Set(
        Array.from(document.querySelectorAll('.tp-deal-fresh'), el => getCardProductId(el))
          .filter(p => p && batchPids.has(p))
      ).size;
      const checked = (newlyVerified || []).length;
      showToast(batchCompletionToast({ completed, total, fresh, checked, unchecked, minDisc }));
    }
  );
  syncFloatingCTA();
}

function setCollapsed(collapsed) {
  collapsedForSession = !!collapsed;
  if (collapsedForSession) closeBatchPopover();
  if (typeof document === 'undefined') return;
  syncFloatingCTA();
}

function onMainClick() {
  // The collapsed pill is an expand affordance, never a check trigger:
  // the primary action must stay deliberate, not accidental.
  if (collapsedForSession) {
    setCollapsed(false);
    return;
  }
  startBatchCheck();
}

function onCollapseToggle() {
  setCollapsed(!collapsedForSession);
}

function ensureCta() {
  let el = document.getElementById(FLOATING_CTA_ID);
  if (el) {
    el.classList.remove('tp-hidden');
    return el;
  }
  el = document.createElement('div');
  el.id = FLOATING_CTA_ID;
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', 'Tiefstpreise verifizieren');
  el.innerHTML = `
    <div id="tp-floating-check-col">
      <button type="button" id="tp-floating-check-btn" title="Preishistorie abgleichen &amp; echte Tiefstpreise verifizieren (ungeprüft ≠ Tiefstpreis)">
        <span id="tp-floating-check-labels">
          <span id="tp-floating-check-main">💰 verifizieren</span>
          <span id="tp-floating-check-sub">Preishistorie abgleichen</span>
        </span>
        <span id="tp-floating-check-count">💰</span>
      </button>
    </div>
    <button type="button" id="tp-floating-batch-btn" aria-expanded="false" aria-haspopup="true" title="Batch-Aktionen für gelistete Angebote">⚡ <span id="tp-floating-batch-count">0</span> <span class="tp-batch-caret">▴</span></button>
    <button type="button" id="tp-floating-refresh-btn" class="tp-floating-refresh-btn" title="Feed nach neuen Deals durchsuchen" aria-label="Feed aktualisieren">🔄</button>
    <input type="text" id="tp-floating-threshold-input" inputmode="numeric" size="4" title="Nur Differenzen ab Schwelle verifizieren (z.B. 20%)" aria-label="Mindestrabatt in Prozent" autocomplete="off" spellcheck="false">
    <button type="button" id="tp-floating-cta-collapse" title="Minimieren">«</button>
  `;

  el.querySelector('#tp-floating-check-btn').onclick = onMainClick;
  el.querySelector('#tp-floating-cta-collapse').onclick = onCollapseToggle;
  const refreshBtnEl = el.querySelector('#tp-floating-refresh-btn');
  if (refreshBtnEl) {
    refreshBtnEl.onclick = () => {
      triggerActiveFeedRefresh();
    };
  }

  const threshInput = el.querySelector('#tp-floating-threshold-input');
  if (threshInput) {
    const commitThreshold = () => {
      const raw = threshInput.value.trim();
      const parsed = parseInt(raw.replace(/[^0-9]/g, ''), 10);
      const current = realDealMinDiscount();
      if (Number.isFinite(parsed)) {
        const nextVal = Math.max(0, Math.min(90, parsed));
        if (nextVal !== current) {
          threshInput.value = `≥${nextVal}%`;
          updateConfig('REAL_DEAL_MIN_DISCOUNT', nextVal);
          showToast(`Nur Differenzen ab ${nextVal}% werden verifiziert`);
          return;
        }
      }
      threshInput.value = `≥${current}%`;
    };

    threshInput.onfocus = () => {
      threshInput.value = String(realDealMinDiscount());
      threshInput.select();
    };
    threshInput.onkeydown = e => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        threshInput.blur();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        threshInput.value = `≥${realDealMinDiscount()}%`;
        threshInput.blur();
      }
    };
    threshInput.onkeyup = e => e.stopPropagation();
    threshInput.onchange = () => commitThreshold();
    threshInput.onblur = () => commitThreshold();
  }
  el.querySelector('#tp-floating-batch-btn').onclick = () => toggleBatchPopover();

  document.body.appendChild(el);
  return el;
}

export function syncFloatingCTA(precomputedBatchCounts = undefined) {
  if (typeof document === 'undefined') return;
  const el = document.getElementById(FLOATING_CTA_ID);
  if (!el) return;
  const state = scanState;
  const unchecked = lastCounts.uncheckedDeals || 0;
  const minDisc = realDealMinDiscount();
  const belowThreshold = lastIsDealFeed ? (lastCounts.belowThresholdDeals || 0) : 0;
  const unavailable = lastCounts.unavailableDeals || 0;
  const customProvider = activeCustomFeedProvider();
  const isCustomRefreshing = Boolean(customProvider?.isRefreshing?.());
  const customProg = isCustomRefreshing ? (customProvider?.getRefreshProgress?.() || null) : null;
  const neueRefreshing = isFeedRefreshing();
  const refreshing = neueRefreshing || isCustomRefreshing;
  const refreshState = neueRefreshing ? getFeedRefreshState() : null;
  const { mainLabel, subLabel, mode } = ctaStateFor({
    unchecked,
    belowThreshold,
    unavailable,
    minDisc,
    isScanning: state.isBatchChecking,
    isRefreshing: refreshing,
    isHydrating: cacheHydratingNow(),
    completed: state.progress?.completed || 0,
    total: state.progress?.total || 0,
    refreshStage: isCustomRefreshing ? 'custom' : (refreshState?.stage ?? null),
    refreshElapsedSec: refreshState?.elapsedSec ?? 0,
    refreshStep: customProg?.step || 0,
    refreshTotalSteps: customProg?.totalSteps || 0,
  });

  const completed = state.progress?.completed || 0;
  const total = state.progress?.total || 0;
  const countMatch = mainLabel.match(/^💰\s*(\d+)\s+verifizieren/);
  if (countMatch) {
    const count = countMatch[1];
    setHtmlIfChanged(
      el.querySelector('#tp-floating-check-main'),
      `<span class="tp-label-full">${mainLabel}</span><span class="tp-label-short">💰 ${count} verif.</span>`
    );
  } else if (mode === 'scanning') {
    const shortScan = total > 0 ? `⏳ ${completed}/${total}` : '⏳ Verif.';
    setHtmlIfChanged(
      el.querySelector('#tp-floating-check-main'),
      `<span class="tp-label-full">${mainLabel}</span><span class="tp-label-short">${shortScan}</span>`
    );
  } else {
    setTextIfChanged(el.querySelector('#tp-floating-check-main'), mainLabel);
  }
  const subEl = el.querySelector('#tp-floating-check-sub');
  setTextIfChanged(subEl, subLabel);
  subEl.style.display = subLabel ? 'block' : 'none';
  el.classList.toggle('tp-scanning', mode === 'scanning');
  el.classList.toggle('tp-refreshing', mode === 'refreshing');
  // Empty (0 deals) stays visible but dimmed via .tp-empty (grey instead of
  // green) — the CTA must never disappear, only de-emphasize.
  el.classList.toggle('tp-empty', mode === 'done');
  // Collapsed form: compact count instead of labels, flipped chevron.
  // The count keeps working as a progress signal mid-scan.
  el.classList.toggle('tp-collapsed', collapsedForSession);
  setTextIfChanged(
    el.querySelector('#tp-floating-check-count'),
    mode === 'hydrating' ? '⏳' : mode === 'scanning'
      ? (total > 0 ? `⏳${completed}/${total}` : '⏳')
      : (mode === 'refreshing'
        ? (isCustomRefreshing
            ? (customProg?.totalSteps > 0 ? `⏳${customProg.step}/${customProg.totalSteps}` : '⏳')
            : (refreshState?.elapsedSec >= 1 ? `⏳${refreshState.elapsedSec}s` : '⏳'))
        : `💰 ${unchecked}`)
  );
  const showRefreshBtn = lastIsDealFeed || isCustomFeedPage();
  const refreshBtn = el.querySelector('#tp-floating-refresh-btn');
  if (refreshBtn) {
    refreshBtn.classList.toggle('tp-spinning', refreshing);
    refreshBtn.disabled = refreshing;
    refreshBtn.style.setProperty('display', showRefreshBtn ? '' : 'none', 'important');
    refreshBtn.title = isCustomFeedPage()
      ? 'Deals von Toppreise neu laden (ohne automatische Preis-Verifizierung)'
      : 'Feed nach neuen Deals durchsuchen';
  }
  const collapseBtn = el.querySelector('#tp-floating-cta-collapse');
  setTextIfChanged(collapseBtn, collapsedForSession ? '»' : '«');
  collapseBtn.title = collapsedForSession ? 'Erweitern' : 'Minimieren';

  const checkBtn = el.querySelector('#tp-floating-check-btn');
  if (checkBtn) {
    if (mode === 'done' && belowThreshold > 0) {
      checkBtn.title = `Alle Angebote ab ≥${minDisc}% verifiziert · ${belowThreshold} ungeprüft unter ≥${minDisc}% (Schwelle senken oder klicken für Feed-Aktualisierung)`;
    } else if (mode === 'done' && unavailable > 0) {
      checkBtn.title = `Alle verfügbaren Angebote verifiziert · ${unavailable} ohne Preishistorie (Klicken für Feed-Aktualisierung)`;
    } else if (mode === 'done' && showRefreshBtn) {
      checkBtn.title = 'Alle Angebote verifiziert (Klicken für Feed-Aktualisierung)';
    } else {
      checkBtn.title = 'Preishistorie abgleichen & echte Tiefstpreise verifizieren (ungeprüft ≠ Tiefstpreis)';
    }
  }
  const threshInput = el.querySelector('#tp-floating-threshold-input');
  if (threshInput) {
    // Threshold is a /neue-toppreise deal-feed concept: custom feed and
    // catalog pages do not filter batch scans by site discount badge.
    const showThreshold = lastIsDealFeed;
    if (showThreshold) {
      threshInput.style.removeProperty('display');
    } else {
      threshInput.style.setProperty('display', 'none', 'important');
    }
    if (document.activeElement !== threshInput) {
      threshInput.value = `≥${minDisc}%`;
    }
    threshInput.title = showThreshold
      ? `Nur Differenzen ≥ ${minDisc}% verifizieren (ungeprüft ≠ Tiefstpreis)`
      : `Nur Produkte mit Differenz ≥ ${minDisc}% verifizieren`;
  }
  const counts = (precomputedBatchCounts && typeof precomputedBatchCounts['non-dimmed'] === 'number')
    ? precomputedBatchCounts
    : (lastBatchCounts || getBatchScopeCounts());
  syncBatchPopover(counts);
}

/**
 * Create-once, then sync. The pill always stays visible on listing pages —
 * with 0 deals left it renders dimmed (see .tp-empty), never hidden.
 * hideFloatingCTA is reserved for non-list contexts (product detail,
 * zero cards). Collapse state is sticky within the session.
 */
export function renderFloatingCTA(counts = {}, isDealFeed = false, batchCounts = null) {
  if (typeof document === 'undefined') return;
  lastCounts = counts || { uncheckedDeals: 0 };
  lastIsDealFeed = !!isDealFeed;
  lastBatchCounts = batchCounts || null;
  ensureCta();
  syncFloatingCTA(batchCounts);
}
