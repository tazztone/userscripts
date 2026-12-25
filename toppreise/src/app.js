import { STYLES } from './ui/styles.js';
import { SELECTORS } from './page/selectors.js';
import { closeSharePreviewModal } from './ui/modal-share-preview.js';
import {
  parsePrice,
  priceToCents,
  analyzePriceTimeSeries
} from './domain/price.js';
import { computeDealScore } from './domain/deal-score.js';
import { memoryCache, statsKey, trimMemoryCache, getSharedDeal, ensurePriceCacheHydrated, isPriceCacheHydrated, setPriceCacheChangeListener } from './scanner/cache.js';
import { hydrateSightings, flushSightingsWrites } from './state/sightings.js';
import { isIdbAvailable } from './state/idb.js';
import {
  getProductCards,
  extractCardData,
  extractActiveStores,
  getCardDealerRows
} from './page/cards.js';
import {
  parseNegativeTerms,
  applyCardFilters,
  isCardFilteredOut,
  dealerLoserFor,
  scanCandidateState
} from './page/card-filters.js';
import {
  isShippingPriceActive,
  isNeueToppreisePage,
  isSearchPage,
  isCustomFeedPage,
  isProductDetailPage,
  clearCardCache,
  registerDomMutationLock,
  registerCardPatcher,
  getFeedPoolProvider,
  triggerProcessListings,
  scheduleProcessListings,
  getPageProfileType,
  extractNativePriceRating
} from './page/adapter.js';
import { applySorting } from './page/sort.js';
import {
  renderCardEffects,
  renderEmptyState,
  clearDealerAutoTried
} from './ui/badges.js';
import { renderSuiteFilterBar } from './ui/toolbar.js';
import { renderFloatingCTA, hideFloatingCTA, startBatchCheck } from './ui/floating-cta.js';
import { closeBatchPopover } from './ui/batch-popover.js';
import { closeBatchDialogs } from './ui/batch-dialogs.js';
import { cancelActiveBatchJob } from './features/batch-runners.js';
import { setupUI, openSettingsAt } from './ui/modal.js';
import { openDiagModal } from './ui/diag-modal.js';
import { showToast, getLastToastMessage } from './ui/toast.js';
import {
  detectExistingSuiteInstance,
  showDuplicateInstanceWarning,
  watchForLateDuplicateInstance
} from './ui/duplicate-guard.js';
import { uiShadowRoot } from './ui/shell.js';
import { closeSparklinePopout } from './ui/sparkline.js';
import { cancelFeedRefresh, getFeedRefreshState } from './page/feed-refresh.js';
import { logActivity, getActivityLog, getPersistentActivityLog, clearPersistentActivityLog, subscribeActivityLog } from './state/activity-log.js';
import { closeAiPopover } from './ui/badges/card-ai-popover.js';
import { closeAiLauncherPopover } from './ui/ai-launcher-popover.js';
import {
  CONFIG,
  SECRET_KEYS,
  saveConfigKey,
  updateConfig,
  updateBodyClasses,
  migrateFilterSplit,
  realDealMinDiscount,
  initPageProfiles,
  PAGE_SCOPED_KEYS,
  setCacheLimitListener
} from './state/config.js';
import { syncUiControl } from './state/config-sync.js';
import {
  runBatchDealCheck,
  cancelBatchDealCheck
} from './scanner/scanner.js';
import { scanState } from './state/store.js';
import { processPriceAlarmModal, formatAlarmToast, closeFetchedAlarmDialogs, refreshAlarmBellDecor } from './features/price-alarm.js';
import { processProductDetailPage } from './features/product-detail.js';
import { enhanceCategorySidebar, disconnectCategoryObservers } from './features/category-tree.js';
import { getCachedCategoryTree, loadNativeCategoryTree, resolveCardCategory } from './features/category-tree-model.js';
import {
  ensureNavbarFeedLink,
  mountCustomFeedView,
  unmountCustomFeedView,
  renderCustomFeedHeader,
  isPendingCustomFeedFresh,
  clearPendingCustomFeed,
  consumeIntentionalCustomFeedExit
} from './ui/custom-feed-view.js';
import { cancelCustomFeedFetch } from './features/custom-feed-fetcher.js';
import { harvestDealersFromDoc } from './features/dealer-catalog.js';

// ==UserScript==
// @name         Toppreise.ch Suite: Power Filter & Price Alarm Auto-Filler
// @namespace    https://github.com/tazztone/userscripts
// @version      2.18.644
// @description  All-in-one suite for Toppreise.ch: Highlights best prices, discount heatmap, excludes negative keywords, sorts/filters by offer count/discount, checks real all-time Tiefstpreise, and automates price alarms.
// @author       tazztone
// @license      MIT
// @match        https://www.toppreise.ch/*
// @updateURL    https://raw.githubusercontent.com/tazztone/userscripts/main/toppreise/toppreise.user.js
// @downloadURL  https://raw.githubusercontent.com/tazztone/userscripts/main/toppreise/toppreise.user.js
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @connect      discord.com
// @connect      api.tavily.com
// @connect      openrouter.ai
// @connect      toppreise.ch
// @connect      amazon.de
// @connect      amazon.com
// @connect      amazon.fr
// @connect      amazon.it
// @connect      amazon.co.uk
// @connect      graph.keepa.com
// @connect      graph2.keepa.com
// @connect      keepa.com
// @noframes
// ==/UserScript==

(() => {
  'use strict';

  const suiteVersion = (typeof GM_info !== 'undefined' && GM_info?.script?.version) || '2.18.644';
  const diagVersion = typeof GM_info !== 'undefined' ? (GM_info.script?.version || 'dev') : 'dev';
  const existingInstance = detectExistingSuiteInstance(suiteVersion);
  if (existingInstance) {
    showDuplicateInstanceWarning({
      ownVersion: suiteVersion,
      otherVersion: existingInstance.version,
      aborted: true
    });
    return;
  }

  let styleEl = document.getElementById('tp-unified-settings-styles');
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = 'tp-unified-settings-styles';
    document.head.appendChild(styleEl);
  }
  if (styleEl.textContent !== STYLES) {
    styleEl.textContent = STYLES;
  }

  updateBodyClasses();
  setCacheLimitListener(trimMemoryCache);
  setPriceCacheChangeListener(() => scheduleProcessListings());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && !isPriceCacheHydrated()) {
      ensurePriceCacheHydrated().then(n => { if (n > 0) scheduleProcessListings(); }).catch(() => {});
    }
  });
  let initialListingsPainted = false;
  const paintInitialListings = () => {
    if (initialListingsPainted) return;
    initialListingsPainted = true;
    triggerProcessListings();
  };
  Promise.all([ensurePriceCacheHydrated(), hydrateSightings()])
    .then(([hCount, sCount]) => {
      if (isSearchPage() && !isCustomFeedPage() && isPendingCustomFeedFresh()) {
        try { history.replaceState(null, '', location.pathname + location.search + '#tp-feed'); } catch {}
        checkPageProfileTransition();
      }
      ensureNavbarFeedLink();
      if (isCustomFeedPage()) mountCustomFeedView();
      else if (!initialListingsPainted) paintInitialListings();
      else if (hCount > 0 || sCount > 0) triggerProcessListings();
    })
    .catch(() => { paintInitialListings(); });

  let isModifyingDOM = false;
  let mainObserver = null;
  let catTreeLazyTried = false;

  function withDomMutationLock(fn) {
    if (isModifyingDOM) return;
    isModifyingDOM = true;
    if (mainObserver) mainObserver.disconnect();
    try {
      return fn();
    } finally {
      isModifyingDOM = false;
      if (mainObserver) {
        mainObserver.takeRecords();
        mainObserver.observe(document.documentElement, OBSERVE_OPTS);
      }
    }
  }
  registerDomMutationLock(fn => (isModifyingDOM ? fn() : withDomMutationLock(fn)));

  function patchScannedCard(card) {
    if (!card || !card.isConnected || isProductDetailPage()) return;
    withDomMutationLock(() => {
      try {
        const isNeueFeed = isNeueToppreisePage();
        const termsList = parseNegativeTerms();
        const activeStores = extractActiveStores();
        const cd = extractCardData(card);
        const pageHasOffers = cd.offerCount > 0 || !!document.querySelector('.Plugin_DealerRelProdPriceInfo');
        cd.filters = applyCardFilters(cd, termsList, CONFIG.MIN_OFFERS, pageHasOffers);
        cd.filters.isDealerLoser = dealerLoserFor(card, activeStores);
        renderCardEffects(cd, cd.filters, isNeueFeed, activeStores);
      } catch (err) {
        if (CONFIG.DEBUG) console.warn('[Toppreise-Suite] patchScannedCard error:', err);
      }
    });
  }
  registerCardPatcher(patchScannedCard);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('pagehide', () => flushSightingsWrites());
  }

  function processListings() {
    const dismissChrome = () => { const staleBar = document.getElementById('tp-suite-filter-bar'); if (staleBar) staleBar.remove(); hideFloatingCTA(); };
    if (isProductDetailPage()) { dismissChrome(); return; }
    withDomMutationLock(() => {
      try {
        const isCustomFeed = isCustomFeedPage();
        const poolState = isCustomFeed ? (getFeedPoolProvider()?.syncWindow?.() || null) : null;
        const cards = getProductCards();
        if (cards.length === 0) {
          if (poolState?.active && poolState.totalItems > 0) {
            const emptyBatchCounts = { 'non-dimmed': 0, visible: 0, deals: 0, unsharedByScope: { 'non-dimmed': 0, visible: 0, deals: 0 } };
            renderEmptyState(cards, poolState.counts, poolState.totalItems);
            renderSuiteFilterBar(poolState.counts, poolState.pageHasOffers, false, true, true);
            renderFloatingCTA(poolState.counts, false, emptyBatchCounts);
            ensureNavbarFeedLink();
            renderCustomFeedHeader(null, { counts: poolState.headerCounts });
            return;
          }
          try { applySorting([], false, []); } catch {}
          if (isCustomFeed) {
            const staleBar = document.getElementById('tp-suite-filter-bar');
            if (staleBar) staleBar.remove();
            const emptyBatchCounts = { 'non-dimmed': 0, visible: 0, deals: 0, unsharedByScope: { 'non-dimmed': 0, visible: 0, deals: 0 } };
            renderFloatingCTA({ uncheckedDeals: 0 }, false, emptyBatchCounts);
            ensureNavbarFeedLink();
            renderCustomFeedHeader();
          } else {
            dismissChrome();
          }
          return;
        }

      // --- Extract ---
      const activeStores = extractActiveStores();
      const termsList = parseNegativeTerms();
      const isNeueFeed = isNeueToppreisePage();
      const isSortPage = isNeueFeed || isSearchPage() || isCustomFeed;
      const minDealDiscount = realDealMinDiscount();
      const cardDataList = cards.map(extractCardData);

      // --- Filter ---
      const counts = { neg: 0, min: 0, dealDisc: 0, price: 0, savings: 0, uncheckedDeals: 0, belowThresholdDeals: 0, unavailableDeals: 0, bestpreiseDeals: 0, vortief: 0, uncheckedHidden: 0, dealer: 0, dealerActive: activeStores.length > 0, filteredCount: 0, dimmed: 0 };
      const pageHasOffers = cardDataList.some(cd => cd.offerCount > 0);
      const seenUncheckedKeys = new Set();
      const seenUnavailableKeys = new Set();
      const seenBelowKeys = new Set();

      for (const cd of cardDataList) {
        cd.filters = applyCardFilters(cd, termsList, CONFIG.MIN_OFFERS, pageHasOffers);
        // Dealer verdict before counting: scanner and counter must agree.
        cd.filters.isDealerLoser = dealerLoserFor(cd.card, activeStores);
        // Scan bucket from the shared resolver: fresh unavailable markers
        // wait out the negative TTL (counted aside, CTA ignores them).
        const elig = scanCandidateState(cd, { isFeed: isNeueFeed, minDiscount: minDealDiscount });
        const scanKey = cd.pid ? `${cd.pid}:${cd.cardPriceBasis}` : null;
        if (elig?.canScan && scanKey) {
          seenUncheckedKeys.add(scanKey);
        } else if (elig?.state === 'unavailable' && scanKey) {
          seenUnavailableKeys.add(scanKey);
        } else if (isNeueFeed && minDealDiscount > 0 && scanKey && (cd.discountVal === null || cd.discountVal < minDealDiscount)) {
          const anyElig = scanCandidateState(cd, { isFeed: false, minDiscount: 0 });
          if (anyElig?.canScan) seenBelowKeys.add(scanKey);
          else if (anyElig?.state === 'unavailable') seenUnavailableKeys.add(scanKey);
        }
        // Verified markups are removed nowhere, so counted nowhere.
        // (No recompute here: extractCardData already scored with identical inputs.)
        if (cd.dealScore) counts.bestpreiseDeals++;
        else if ((cd.displayDelta?.kind === 'at-low' || cd.displayDelta?.kind === 'new-low') && CONFIG.BESTPREISE_INCLUDE_VORTIEF !== false) counts.bestpreiseDeals++;
      }
      counts.uncheckedDeals = seenUncheckedKeys.size;
      counts.unavailableDeals = seenUnavailableKeys.size;
      counts.belowThresholdDeals = [...seenBelowKeys].filter(k => !seenUncheckedKeys.has(k) && !seenUnavailableKeys.has(k)).length;

      // --- Render ---
      for (const cd of cardDataList) {
        renderCardEffects(cd, cd.filters, isNeueFeed, activeStores);
        if (cd.filters.isDimmed) counts.dimmed++;
        if (cd.filters.isHighlighted) counts.highlighted = (counts.highlighted || 0) + 1;
        if (cd.filters.isFiltered) counts.filteredCount++;
        if (cd.filters.wouldHide) counts.potentialFiltered = (counts.potentialFiltered || 0) + 1;
        if (cd.filters.wouldDim) counts.potentialDimmed = (counts.potentialDimmed || 0) + 1;
        if (cd.filters.wouldHighlight) counts.potentialHighlighted = (counts.potentialHighlighted || 0) + 1;
        if (cd.filters.isNeg) counts.neg++;
        if (cd.filters.isLowOffers) counts.min++;
        if (cd.filters.isBelowMinDiscount) counts.dealDisc++;
        if (cd.filters.isOutOfPriceRange) counts.price++;
        if (cd.filters.isBelowMinSavings) counts.savings++;
        if (cd.filters.isUnchecked) counts.uncheckedHidden++;
        if (cd.filters.isVortiefExcluded) counts.vortief++;
        if (cd.filters.isDealerLoser) counts.dealer++;
      }

      const batchCounts = { 'non-dimmed': 0, visible: 0, deals: 0, unsharedByScope: { 'non-dimmed': 0, visible: 0, deals: 0 } };
      for (const cd of cardDataList) {
        if (isCardFilteredOut(cd.card, cd.filters)) continue;
        batchCounts.visible++;
        const isDim = cd.filters.isDimmed;
        if (!isDim) batchCounts['non-dimmed']++;
        const isDeal = Boolean(cd.dealScore || cd.displayDelta?.kind === 'new-low' || cd.displayDelta?.kind === 'at-low');
        if (isDeal) {
          batchCounts.deals++;
          if (cd.pid && cd.cardPrice > 0 && !getSharedDeal(cd.pid, priceToCents(cd.cardPrice))) {
            batchCounts.unsharedByScope.visible++;
            if (!isDim) batchCounts.unsharedByScope['non-dimmed']++;
            batchCounts.unsharedByScope.deals++;
          }
        }
      }

      // --- Sort (deferred mid-scan: final passes sort once with flag cleared) ---
      if (!scanState.isBatchChecking) applySorting(cards, pageHasOffers, cardDataList);

      // --- Category grouping visibility & lazy tree hydrate ---
      const distinctRootCats = new Set();
      for (const cd of cardDataList) {
        const cat = resolveCardCategory(cd.card);
        if (cat.rootId) distinctRootCats.add(cat.rootId);
      }
      if (!catTreeLazyTried && !getCachedCategoryTree() && (isSearchPage() || CONFIG.CATEGORY_GROUP_ACTIVE === true)) {
        catTreeLazyTried = true;
        loadNativeCategoryTree().then(tree => { if (tree) scheduleProcessListings(); }).catch(() => {});
      }
      // Kategorien toggle stays off the plain neue-toppreise page (native
      // category sidebar lives there); Mein Feed/search keep it as before.
      const showCatGroupBtn = !isNeueFeed && (isCustomFeed || distinctRootCats.size >= 2 || CONFIG.CATEGORY_GROUP_ACTIVE === true);

      // --- Empty state, filter bar & floating verify CTA ---
      const effectiveCounts = poolState?.active ? poolState.counts : counts;
      const effectivePageHasOffers = poolState?.active ? poolState.pageHasOffers : pageHasOffers;
      renderEmptyState(cards, effectiveCounts, poolState?.active ? poolState.totalItems : 0);
      renderSuiteFilterBar(effectiveCounts, effectivePageHasOffers, isNeueFeed, isSortPage, showCatGroupBtn);
      renderFloatingCTA(effectiveCounts, isNeueFeed, batchCounts);
      refreshAlarmBellDecor();
      ensureNavbarFeedLink();
      if (isCustomFeed) renderCustomFeedHeader(null, poolState?.active ? { counts: poolState.headerCounts } : { cards });
      if (isNeueFeed) enhanceCategorySidebar();
      const mig = migrateFilterSplit();
      if (mig.hadMode || mig.modeWasActive) showToast(mig.modeWasActive ? '💎 sortiert jetzt nur noch — Filtern entfernt, Ansicht dimmt (👁️ zeigt sie)' : 'Neu: Filtern entfernt Karten, Ansicht dimmt nur (👁️ zeigt sie)');

      // Live Session Bridge Telemetry (MCP evaluate_script)
      updateDiagAttr({
        cards: cards.length,
        checked: counts.bestpreiseDeals,
        unchecked: counts.uncheckedDeals,
        belowThreshold: counts.belowThresholdDeals,
        unavailable: counts.unavailableDeals,
        filtered: counts.filteredCount,
        dimmed: counts.dimmed,
        isNeueFeed,
        lastError: null,
      });
      } catch (err) {
        console.error('[Toppreise-Suite] ❌ Error in processListings:', err);
        logActivity('error', 'app', 'processListings error', err?.message || String(err));
        updateDiagAttr({ lastError: { message: err?.message ?? String(err), stack: err?.stack ?? null, ts: Date.now() } });
      }
    });
  }

  let lastDiagBase = {};
  let diagAttrTimer = null;
  function updateDiagAttr(extra = null) {
    if (diagAttrTimer) {
      clearTimeout(diagAttrTimer);
      diagAttrTimer = null;
    }
    if (extra) lastDiagBase = { ...lastDiagBase, ...extra };
    const rootEl = document.getElementById('tp-root');
    if (!rootEl) return;
    rootEl.setAttribute('data-tp-diag', JSON.stringify({
      version: diagVersion,
      ...lastDiagBase,
      scan: { active: scanState.isBatchChecking, progress: scanState.progress },
      refresh: getFeedRefreshState(),
      recentLog: getActivityLog().slice(-10),
      persistentWarnCount: getPersistentActivityLog().length,
      ts: Date.now()
    }));
  }
  function scheduleDiagAttrUpdate() {
    if (diagAttrTimer) return;
    diagAttrTimer = setTimeout(() => {
      diagAttrTimer = null;
      updateDiagAttr();
    }, 250);
  }
  subscribeActivityLog(() => scheduleDiagAttrUpdate());

  // ─── OBSERVER & INITIALIZATION ───────────────────────────────────────────────
  let debounceTimer = null;
  let lastKnownHref = typeof location !== 'undefined' ? location.href : '';
  let lastKnownBaseUrl = typeof location !== 'undefined' ? `${location.pathname || ''}${location.search || ''}` : '';
  let lastNavWasTraverse = false;
  const OBSERVE_OPTS = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'href', 'data-entity-id', 'data-tp-product-id', 'data-current_url', 'data-current-url'] };
  const TP_OWNED_SEL = '#tp-root,#tp-duplicate-instance-banner,#tp-suite-filter-bar,#tp-floating-check-cta,#tp-batch-popover,#tp-batch-confirm-popout,#tp-batch-ai-popout,#tp-alarm-pct-popout,#tp-sparkline-popout,#tp-ai-launcher-popover,#tp-ai-popout,.tp-popout-backdrop,#tp-empty-state-notice,.tp-injected-badge,.tp-card-subline-row,.tp-card-meta-footer,.tp-card-dealer-row,.tp-sparkline-container,.tp-card-historical-price,.tp-share-btn,.tp-dealer-name,.tp-review-search-btn,#tp-detail-subline,.tp-detail-subline,#tp-detail-share-btn,#tp-detail-sparkline,.tp-detail-review-btn,.tp-native-chart-keepa,.tp-alarm-cog,.tp-card-alarm-group,.tp-card-alarm-btn,.tp-alarm-status,[data-tp-alarm-state],#tp-nav-custom-feed,#tp-custom-feed-header,#tp-custom-feed-config-dialog,#tp-cf-load-more-bar,.tp-sighting-badge,.tp-sighting-badge-wrap,.tp-cat-group-header,.tp-cat-group-footer,.tp-cat-subcat-pill';
  const TP_CARD_SEL = '.Plugin_Product,.mixedBrowsingListProduct';
  const isOwnedNode = n => n?.nodeType === 1 && !!n.closest?.(TP_OWNED_SEL);
  const cardOf = n => {
    if (n?.nodeType !== 1) return null;
    if (typeof n.matches === 'function' && n.matches(TP_CARD_SEL)) return n;
    return n.closest?.(TP_CARD_SEL) ?? null;
  };
  const NON_CARD_SEL = '.Plugin_ProductHeading, .productHeading, .product_title, h1, .priceContainer, .Plugin_Price, .Plugin_NewInfoMailForm, .AbstractDialog, .Plugin_NewInfoMailButton, .filters, .f_remove_filter, [data-tp-product-id]';
  const STRUCTURAL_SEL = '.Plugin_Product, .mixedBrowsingListProduct, .Plugin_TopPriceReductionProductListFull, .standardList, .f_browsingListContainer, #Plugin_MixedBrowsingList, .Plugin_MixedBrowsingList, .f_MixedBrowsingList, #product-list, .Plugin_NewInfoMailForm, .AbstractDialog, .Page_DetailProduct, .Plugin_ProductHeading, .Plugin_Price, .priceContainer, .Plugin_NewInfoMailButton, .filters, .f_remove_filter';
  const checkNode = node => {
    if (!node) return false;
    if (node.nodeType === 3) node = node.parentElement;
    if (!node || node.nodeType !== 1) return false;
    if (isOwnedNode(node)) return false;
    return node.matches?.(STRUCTURAL_SEL) || !!node.querySelector?.(STRUCTURAL_SEL);
  };
  mainObserver = new MutationObserver(mutations => {
    if (isModifyingDOM) return;
    if (typeof location !== 'undefined' && location.href !== lastKnownHref) {
      handleRouteTransition();
      return;
    }

    let dirtyCard = false;
    let structural = false;

    for (const m of mutations) {
      // Route-attribute swap on body matches no card selector: handle
      // explicitly so SPA navigation always schedules a pass.
      if (m.type === 'attributes' && (m.attributeName === 'data-current_url' || m.attributeName === 'data-current-url')) structural = true;
      const target = m.target;
      if (!target) continue;
      const targetEl = target.nodeType === 1 ? target : target.parentElement;
      // In-card host mutation (price text/attribute swap, node replacement):
      // invalidate the card memo so re-render rebuilds instead of repainting stale data.
      const hit = cardOf(targetEl);
      if (hit) {
        if (isOwnedNode(targetEl)) continue;
        if (
          m.type === 'attributes' &&
          m.attributeName === 'class' &&
          targetEl !== hit &&
          !targetEl.matches?.('.priceContainer, .shippingPrice, .productPrice, .Plugin_Price, .badge-dif, [class*="badge-dif"], .f_tab, .d-none') &&
          !targetEl.closest?.('.priceContainer, .Plugin_PriceInformation, .price_information_product')
        ) {
          continue;
        }
        // All-changes-owned skips only pure self-paint: a mixed record (own
        // badge plus a genuine host replacement) still invalidates, or the
        // host update is lost with the badge.
        const changes = [...m.addedNodes, ...m.removedNodes].filter(n => n?.nodeType === 1);
        if (changes.length > 0 && changes.every(isOwnedNode)) continue;
        clearCardCache(hit);
        dirtyCard = true;
        continue;
      }

      if (!structural) {
        for (let i = 0; i < m.addedNodes.length; i++) {
          if (checkNode(m.addedNodes[i])) { structural = true; break; }
        }
        if (!structural) for (let i = 0; i < m.removedNodes.length; i++) {
          if (checkNode(m.removedNodes[i])) { structural = true; break; }
        }
        if (!structural && targetEl && (m.type === 'childList' || m.type === 'characterData' || m.type === 'attributes')) {
          if (!isOwnedNode(targetEl) && (targetEl.matches?.(NON_CARD_SEL) || targetEl.closest?.(NON_CARD_SEL))) structural = true;
        }
      }
    }

    if (!dirtyCard && !structural) return;

    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      checkPageProfileTransition();
      triggerProcessListings();
    }, CONFIG.OBSERVER_DEBOUNCE_MS);
  });

  mainObserver.observe(document.documentElement, OBSERVE_OPTS);

  // Host price-basis toggle (product vs shipping): attribute-only observer on
  // body, separate from the main subtree observer. Rare event, no debounce.
  let lastPriceBasis = document.body?.classList.contains('showproductprice') ? 'p'
    : document.body?.classList.contains('showshippingprice') ? 's' : 'x';
  new MutationObserver(() => {
    const cur = document.body?.classList.contains('showproductprice') ? 'p'
      : document.body?.classList.contains('showshippingprice') ? 's' : 'x';
    if (cur === lastPriceBasis) return;
    lastPriceBasis = cur;
    cancelBatchDealCheck();
    cancelActiveBatchJob();
    closeBatchPopover();
    closeBatchDialogs();
    document.querySelectorAll(SELECTORS.cards.standard).forEach(clearCardCache);
    triggerProcessListings();
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('keydown', e => {
    // Skip if modifier keys other than none
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Escape always leaves the negative-input first, even while typing.
    if (e.key === 'Escape') {
      const negInput = document.getElementById('tp-inline-negative-input');
      if (negInput && document.activeElement === negInput) negInput.blur();
      return;
    }
    // Skip if user is typing in an input/textarea/select or contenteditable
    const tag = document.activeElement?.tagName;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag) || document.activeElement?.isContentEditable) return;
    // Skip if inside shadow root (settings modal)
    if (document.activeElement?.shadowRoot || uiShadowRoot?.activeElement) return;

    if (e.key === '/') {
      const input = document.getElementById('tp-inline-negative-input');
      if (input) {
        e.preventDefault();
        document.getElementById('tp-bar-filter-popover')?.classList.add('tp-show');
        document.getElementById('tp-bar-filter-btn')?.setAttribute('aria-expanded', 'true');
        input.focus();
        input.select();
      }
    }
  });

  let lastPageProfileType = getPageProfileType();

  function checkPageProfileTransition() {
    if (typeof location !== 'undefined' && location.href !== lastKnownHref) {
      handleRouteTransition();
      return;
    }
    const curType = getPageProfileType();
    if (curType !== lastPageProfileType) {
      lastPageProfileType = curType;
      initPageProfiles(curType);
      for (const k of PAGE_SCOPED_KEYS) {
        syncUiControl(k, CONFIG[k]);
      }
    }
  }

  function handleRouteTransition({ isHistoryTraverse = lastNavWasTraverse } = {}) {
    lastNavWasTraverse = false;
    const curBaseUrl = typeof location !== 'undefined' ? `${location.pathname || ''}${location.search || ''}` : '';
    const sameSearchBase = curBaseUrl === lastKnownBaseUrl;
    const intentionalExit = consumeIntentionalCustomFeedExit();
    const feedMounted = typeof document !== 'undefined' && Boolean(document.getElementById('tp-custom-feed-header'));

    if (feedMounted && isSearchPage() && !isCustomFeedPage() && sameSearchBase && !intentionalExit && !isHistoryTraverse) {
      // Third-party in-place hash mutation on /produktsuche: keep Mein Feed mounted.
      try { history.replaceState(null, '', `${curBaseUrl}#tp-feed`); } catch {}
      lastKnownHref = typeof location !== 'undefined' ? location.href : '';
      lastKnownBaseUrl = curBaseUrl;
      ensureNavbarFeedLink();
      return;
    }

    if (isSearchPage() && !isCustomFeedPage() && isPendingCustomFeedFresh()) {
      try { history.replaceState(null, '', location.pathname + location.search + '#tp-feed'); } catch {}
      lastKnownHref = typeof location !== 'undefined' ? location.href : '';
      lastKnownBaseUrl = curBaseUrl;
      checkPageProfileTransition();
      ensureNavbarFeedLink();
      if (!document.getElementById('tp-custom-feed-header')) mountCustomFeedView();
      return;
    }
    if (!isSearchPage()) clearPendingCustomFeed();
    lastKnownHref = typeof location !== 'undefined' ? location.href : '';
    lastKnownBaseUrl = curBaseUrl;
    closeSparklinePopout();
    closeAiPopover();
    closeAiLauncherPopover();
    closeSharePreviewModal();
    closeFetchedAlarmDialogs();
    closeBatchPopover();
    closeBatchDialogs();
    if (!isNeueToppreisePage()) disconnectCategoryObservers();
    cancelBatchDealCheck();
    cancelActiveBatchJob();
    cancelFeedRefresh();
    cancelCustomFeedFetch();
    logActivity('info', 'app', 'Route transition');
    clearDealerAutoTried();
    harvestDealersFromDoc(document);
    checkPageProfileTransition();
    ensureNavbarFeedLink();
    if (isCustomFeedPage()) {
      mountCustomFeedView();
    } else {
      unmountCustomFeedView();
    }
    triggerProcessListings();
  }
  const onRouteEvent = e => {
    const isHistoryTraverse = e?.type === 'popstate' || lastNavWasTraverse;
    if (typeof location !== 'undefined' && location.href === lastKnownHref) {
      lastNavWasTraverse = false;
      return;
    }
    handleRouteTransition({ isHistoryTraverse });
  };
  if (self.navigation?.addEventListener) {
    self.navigation.addEventListener('navigate', e => {
      lastNavWasTraverse = e?.navigationType === 'traverse';
    });
    self.navigation.addEventListener('navigatesuccess', onRouteEvent);
  } else {
    window.addEventListener('popstate', onRouteEvent);
    window.addEventListener('hashchange', onRouteEvent);
  }

  async function safeProcessProductDetailPage() {
    try {
      await processProductDetailPage(withDomMutationLock);
    } catch (err) {
      console.error('[Toppreise-Suite] ❌ Error in processProductDetailPage:', err);
      logActivity('error', 'app', 'processProductDetailPage error', err?.message || String(err));
      updateDiagAttr({
        pageType: 'detail',
        lastError: { message: err?.message ?? String(err), stack: err?.stack ?? null, ts: Date.now() },
      });
    }
  }

  if (typeof window !== 'undefined') {
    const isDebugHost = CONFIG.DEBUG === true || (typeof location !== 'undefined' && /^(localhost|127\.0\.0\.1)$/.test(location.hostname || ''));
    const isFileFixture = typeof location !== 'undefined' && location.protocol === 'file:';
    if (isDebugHost) {
      window.ToppreiseSuite = {
        processListings,
        processPriceAlarmModal,
        formatAlarmToast,
        processProductDetailPage: safeProcessProductDetailPage,
        updateConfig: (k, v, opts) => { if (SECRET_KEYS.has(k) && !isFileFixture) return; return updateConfig(k, v, opts); },
        openSettingsAt,
        saveConfigKey,
        initPageProfiles,
        handleRouteTransition,
        startBatchCheck,
        runBatchDealCheck,
        cancelBatchDealCheck,
        getCardDealerRows,
        isCardFilteredOut,
        clearCardCache,
        computeDealScore,
        analyzePriceTimeSeries,
        parsePrice,
        isShippingPriceActive,
        extractNativePriceRating,
        // Live view on CONFIG (test harness mutates flags through it), with the
        // secrets masked: page JS reads '' and cannot overwrite secrets.
        CONFIG: new Proxy(CONFIG, {
          get: (t, k) => (SECRET_KEYS.has(k) ? '' : Reflect.get(t, k)),
          set: (t, k, v) => (SECRET_KEYS.has(k) ? true : Reflect.set(t, k, v)),
          getOwnPropertyDescriptor: (t, k) => { const d = Reflect.getOwnPropertyDescriptor(t, k); return (d && SECRET_KEYS.has(k)) ? { ...d, value: '' } : d; },
          defineProperty: (t, k, desc) => (SECRET_KEYS.has(k) ? true : Reflect.defineProperty(t, k, desc)),
          deleteProperty: (t, k) => (SECRET_KEYS.has(k) ? true : Reflect.deleteProperty(t, k)),
        }),
        memoryCache,
        statsKey,
        showToast,
        openDiagLog: () => openDiagModal(uiShadowRoot),
        getActivityLog,
        getPersistentActivityLog,
        clearPersistentActivityLog,
        lastToast: getLastToastMessage
      };
    } else {
      // Production: frozen minimal handle. processListings stays — async
      // re-renders fall through to window.ToppreiseSuite.processListings.
      window.ToppreiseSuite = Object.freeze({
        version: suiteVersion,
        processListings,
        processProductDetailPage: safeProcessProductDetailPage,
        snapshot: () => ({
          checkedCount: scanState.progress.completed,
          queueLength: Math.max(0, scanState.progress.total - scanState.progress.completed),
          shippingActive: (() => { try { return isShippingPriceActive(); } catch { return false; } })()
        })
      });
    }
  }

  try {
    if (isSearchPage() && isPendingCustomFeedFresh()) {
      if (!isCustomFeedPage()) history.replaceState(null, '', location.pathname + location.search + '#tp-feed');
    }
  } catch {}
  initPageProfiles();
  harvestDealersFromDoc(document);
  setupUI();
  watchForLateDuplicateInstance({ ownVersion: suiteVersion, diagVersion, expectedStyles: STYLES });
  if (isCustomFeedPage()) {
    mountCustomFeedView({ deferSnapshot: true });
  }
  // Real pages: let IDB hydrate (<=80ms) before the first paint so cached cards
  // never flash as unverified. No IDB / already hydrated: paint synchronously.
  if (!isIdbAvailable() || isPriceCacheHydrated()) paintInitialListings();
  else setTimeout(paintInitialListings, 80);
})();
