/**
 * Card chrome (split from ui/badges.js): sparkline row, verified cue, share
 * button, dealer name, review button, fresh glow, empty state — plus the
 * renderCardEffects orchestrator (signature frozen, app.js untouched).
 */

import { CONFIG, updateConfig, updateConfigs, sanitizeReviewKeyword, realDealMinDiscount } from '../../state/config.js';
import { getDisplayDelta, getHeatInput, computeDealScore } from '../../domain/deal-score.js';
import { basisMatchesFor } from '../../page/cards.js';
import { FILTER_CAUSE_DEFS } from '../../page/card-filters.js';
import { getCachedDealer, setCachedDealer, getCachedAmazonOffer, getCachedAsin, lruSet, hasUsablePriceStats, currentCacheGen, fullSeries } from '../../scanner/cache.js';
import { priceToCents } from '../../domain/price.js';
import { withLivePrice } from '../../features/share-discord.js';
import { extractShareData, extractDealer, extractDealerUrl, extractAmazonOfferFromCard, isAmazonDealer, findCardTitleElement } from '../../page/product-offers.js';
import { showToast } from '../toast.js';
import { renderSparkline, openSparklinePopout } from '../sparkline.js';
import { getCardSortableUnit } from '../../page/sort.js';
import { openTabUrl } from '../../utils/common.js';
import { isShippingPriceActive, isCustomFeedPage, isNeueToppreisePage, scheduleProcessListings, triggerProcessListings } from '../../page/adapter.js';
import { scanState } from '../../state/store.js';
import { getSighting, classifySighting, formatRelativeAge } from '../../state/sightings.js';
import { resolveCardCategory } from '../../features/category-tree-model.js';
import { startBatchCheck } from '../floating-cta.js';
import { setTextIfChanged, setTitleIfChanged } from './dom-helpers.js';
import { renderHeat, renderFilterVerdict } from './deal-badge.js';
import { renderBadgeVerdict } from './deal-verdict.js';
import { renderShareButton } from './card-share.js';
import { openAiPopover } from './card-ai-popover.js';
import { openAiLauncherPopover } from '../ai-launcher-popover.js';
import { expandKeywordWithPrice, formatSearchQuery, formatReviewTooltip } from '../../features/tavily-search.js';
import { ensureDealerInfo, renderDealerName } from './card-dealer.js';
import { renderAlarmBell } from './card-alarm.js';

export { renderShareButton, ensureDealerInfo, renderDealerName, renderAlarmBell };

function getInlineListFooterHost(card) {
  if (!card || typeof card.querySelector !== 'function') return null;
  if (
    card.classList?.contains('f_collection') ||
    card.classList?.contains('medium-box') ||
    card.classList?.contains('mixedBrowsingBox') ||
    card.classList?.contains('mixedBrowsingExpert')
  ) {
    return null;
  }
  const nameBox = card.querySelector('.productNameBox');
  if (!nameBox) return null;
  const host =
    nameBox.closest?.('.col-12.col-md > .row') ||
    card.querySelector(':scope > .row > .col > .row > .col-12.col-md > .row') ||
    null;
  if (!host || host === card || host.classList?.contains('tp-card-subline-row')) return null;
  return host;
}

function ensureInlineMetaFooter(card, midColRow) {
  if (!midColRow) {
    card?.querySelector?.('.tp-card-meta-footer')?.remove();
    return null;
  }
  let footer = midColRow.querySelector(':scope > .tp-card-meta-footer');
  if (!footer) {
    footer = document.createElement('div');
    footer.className = 'col-12 tp-card-meta-footer';
    midColRow.appendChild(footer);
  }
  return footer;
}

function cleanupEmptyMetaFooter(card) {
  const footer = card?.querySelector?.('.tp-card-meta-footer');
  if (footer && footer.children.length === 0) footer.remove();
}

// Mini price-trend sparkline + history strip (step 5).
export function renderSparklineRow(ctx) {
  const { card, pid: rawPid, cardPrice, cardPriceEl, stats } = ctx;
  const pid = rawPid || card?.dataset?.tpProductId || null;
  // 5. Mini Price-Trend Sparkline + history strip (card-level bottom row:
  // pill spans from the share-button zone to the card's right edge, using
  // full card width instead of the narrow price-info column).
  const baseSeries = fullSeries(stats) || stats?.timeSeries;
  const hasSeries = CONFIG.ENABLE_SPARKLINES && Array.isArray(baseSeries) && baseSeries.length >= 2;
  let sparkContainer = hasSeries ? card.querySelector('.tp-sparkline-container') : null;
  if (hasSeries) {
    if (!sparkContainer) {
      sparkContainer = document.createElement('div');
      sparkContainer.className = 'tp-sparkline-container';
    }
    // Click pops the full Discord-style chart (same series incl. live price).
    sparkContainer._tpSeries = withLivePrice(baseSeries, cardPrice);
    // Revision-aware: same length/price/median with refreshed points (new
    // fetch, recomputed median) must rebuild instead of showing stale art.
    const lastTs = baseSeries.length ? +baseSeries[baseSeries.length - 1][0] || 0 : 0;
    const sig = [baseSeries.length, priceToCents(cardPrice), priceToCents(stats.medianPrice ?? 0), stats.time || 0, lastTs].join(':');
    const useShipping = isShippingPriceActive(card);
    sparkContainer._tpPopoutCtx = { pid, useShipping };
    const cachedDealer = getCachedDealer(pid, useShipping);
    const dealerName = cachedDealer?.dealer || extractDealer(card, useShipping) || '';
    const cachedAmz = pid ? getCachedAmazonOffer(pid) : null;
    const cachedAsin = pid ? getCachedAsin(pid) : null;
    const cardAmz = extractAmazonOfferFromCard(card, useShipping);
    const hasConfirmedAmazon = Boolean(
      isAmazonDealer(dealerName)
      || cardAmz
      || (cachedAmz?.hit && cachedAmz.url)
      || cachedAsin
    );
    const keepaEnabled = CONFIG.KEEPA_CHART_ENABLED !== false;
    const isAmazon = hasConfirmedAmazon && keepaEnabled;
    sparkContainer.classList.toggle('tp-sparkline-amazon', isAmazon);
    sparkContainer.style.cursor = 'pointer';
    sparkContainer.setAttribute('role', 'button');
    sparkContainer.setAttribute('tabindex', '0');
    const tip = isAmazon
      ? 'Preisverlauf vergrössern (inkl. Amazon / Keepa)'
      : keepaEnabled
        ? 'Preisverlauf vergrössern (inkl. Keepa-Prüfung)'
        : 'Preisverlauf vergrössern';
    sparkContainer.setAttribute('title', tip);
    sparkContainer.setAttribute('aria-label', tip);
    if (!sparkContainer.dataset.tpPopoutBound) {
      sparkContainer.dataset.tpPopoutBound = 'true';
      const openPopout = () => {
        const ctx = sparkContainer._tpPopoutCtx || { pid, useShipping };
        const shareData = extractShareData(card);
        const title = shareData?.title || '';
        const productUrl = shareData?.url || '';
        const currentCached = getCachedDealer(ctx.pid, ctx.useShipping);
        const currentDealer = currentCached?.dealer || extractDealer(card, ctx.useShipping) || '';
        const directUrl = currentCached?.url || (currentDealer ? extractDealerUrl(card, ctx.useShipping) : '');
        const liveCardAmz = extractAmazonOfferFromCard(card, ctx.useShipping);
        openSparklinePopout(sparkContainer._tpSeries, {
          title,
          pid: ctx.pid,
          productUrl,
          directUrl,
          dealer: currentDealer,
          amazonUrl: liveCardAmz?.url || '',
          amazonDealer: liveCardAmz?.dealer || '',
          amazonPrice: liveCardAmz?.price || 0,
          card,
          useShipping: ctx.useShipping
        });
      };
      sparkContainer.addEventListener('click', e => {
        e.preventDefault();
        e.stopPropagation();
        openPopout();
      });
      sparkContainer.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          openPopout();
        }
      });
    }
    if (sparkContainer.dataset.tpSparkSig !== sig) {
      sparkContainer.dataset.tpSparkSig = sig;
      const svg = renderSparkline(sparkContainer._tpSeries, 52, 16);
      if (svg) {
        sparkContainer.replaceChildren();
        sparkContainer.appendChild(svg);
      }
    }
  } else {
    card.querySelector('.tp-sparkline-container')?.remove();
  }
  const histPriceEl = card.querySelector('.tp-card-historical-price');
  const midColRow = getInlineListFooterHost(card);
  if (histPriceEl) {
    const inlineFooter = ensureInlineMetaFooter(card, midColRow);
    let subRow = card.querySelector('.tp-card-subline-row');
    if (!subRow) {
      subRow = document.createElement('div');
      subRow.className = 'tp-card-subline-row';
    }
    subRow.classList.toggle('tp-subline-inline', !!inlineFooter);
    const targetParent = inlineFooter || card;
    if (subRow.parentElement !== targetParent) {
      targetParent.appendChild(subRow);
    }
    if (histPriceEl.parentElement !== subRow) {
      subRow.insertBefore(histPriceEl, subRow.firstChild);
    }
    if (sparkContainer && sparkContainer.parentElement !== subRow) {
      subRow.appendChild(sparkContainer);
    }
  } else {
    card.querySelector('.tp-card-subline-row')?.remove();
    cleanupEmptyMetaFooter(card);
    if (sparkContainer) {
      const priceContainer = card.querySelector('.Plugin_PriceInformation, .price_information_product') ||
                             cardPriceEl?.closest('.priceContainer, .Plugin_PriceInformation, .price_information_product') ||
                             cardPriceEl?.parentElement ||
                             card;
      if (sparkContainer.parentElement !== priceContainer) {
        priceContainer.appendChild(sparkContainer);
      }
    }
  }
}

// Badge verified/unverified cue (step 6).
export function applyVerifiedCue(ctx) {
  const { card, stats } = ctx;
  // 6. Badge geprüft/ungeprüft cue (always on): striped-gray ribbon when
  // unchecked, solid heat ribbon when verified. Loading badge gets neither.
  const badgeEl = card.querySelector('.badge-dif, [class*="badge-dif"]');
  if (badgeEl) {
    if (badgeEl.classList.contains('tp-deal-loading')) {
      badgeEl.classList.remove('tp-is-unverified', 'tp-is-verified');
    } else if (!hasUsablePriceStats(stats)) {
      // Negative markers ({unavailable:true}) and thin histories are not
      // verified — truthiness of the stats object must not imply quality.
      badgeEl.classList.add('tp-is-unverified');
      badgeEl.classList.remove('tp-is-verified');
    } else {
      badgeEl.classList.add('tp-is-verified');
      badgeEl.classList.remove('tp-is-unverified');
    }
  }
}

// Review search on product name (step 9).
export function renderReviewButton(ctx) {
  const { card } = ctx;
  // 9. Review-Suche (🌐) am Produktnamen: Ansicht, immer wenn aktiviert.
  // Titelquelle ist extractShareData (single source of truth, kein 2. Parser).
  const reviewName = ((ctx.getShareData ? ctx.getShareData() : extractShareData(card)).title || '').replace(/\s+/g, ' ').trim();
  if (CONFIG.REVIEW_SEARCH_ENABLED !== false && reviewName) {
    const rawKw = sanitizeReviewKeyword(CONFIG.REVIEW_SEARCH_KEYWORD);
    const priceText = (ctx.cardPrice > 0 && hasUsablePriceStats(ctx.stats)) ? `CHF ${ctx.cardPrice.toFixed(2)}` : '';
    const fullQuery = formatSearchQuery(reviewName, rawKw, priceText);
    const aiMode = CONFIG.REVIEW_SEARCH_AI_MODE === true;
    let reviewBtn = card.querySelector('.tp-review-search-btn');
    if (!reviewBtn) {
      reviewBtn = document.createElement('a');
      reviewBtn.className = 'tp-review-search-btn';
      reviewBtn.textContent = '🌐';
      reviewBtn.target = '_blank';
      reviewBtn.rel = 'noopener';
      reviewBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        const aiCtx = reviewBtn._tpAiCtx || {};
        const q = aiCtx.fullQuery || fullQuery;
        const baseGoogle = 'https://www.google.com/search?q=' + encodeURIComponent(q);
        openAiLauncherPopover({
          mode: 'single',
          anchorEl: reviewBtn,
          title: aiCtx.title || reviewName,
          priceText: aiCtx.priceText || '',
          onLaunch: ({ engine, model }) => {
            if (engine === 'google') {
              openTabUrl(baseGoogle, { active: true });
            } else if (engine === 'google-ai') {
              openTabUrl(`${baseGoogle}&udm=50`, { active: true });
            } else if (engine === 'openrouter' || engine === 'tavily') {
              openAiPopover({
                title: aiCtx.title || reviewName,
                priceText: aiCtx.priceText || '',
                googleUrl: reviewBtn.href,
                card: aiCtx.card || card,
                pid: aiCtx.pid || ctx.pid,
                provider: engine,
                model
              });
            }
          }
        });
      });
    }
    reviewBtn._tpAiCtx = { title: reviewName, priceText, fullQuery, card, pid: ctx.pid };
    reviewBtn.href = 'https://www.google.com/search?q=' + encodeURIComponent(fullQuery) + (aiMode ? '&udm=50' : '');
    const { title: tipTitle, ariaLabel } = formatReviewTooltip(fullQuery, { hasTavily: true, aiMode });
    setTitleIfChanged(reviewBtn, tipTitle);
    reviewBtn.setAttribute('aria-label', ariaLabel);
    const titleEl = findCardTitleElement(card);
    if (titleEl && titleEl.tagName !== 'A' && reviewBtn.parentElement !== titleEl) titleEl.appendChild(reviewBtn);
    else if (titleEl && titleEl.tagName === 'A') {
      // The variant deal pill owns the slot directly after the title
      // (.bold + .tp-deal-pill); park the review button behind it so the
      // two inserters settle instead of ping-ponging every render pass.
      const anchor = titleEl.nextElementSibling?.classList?.contains('tp-deal-pill') ? titleEl.nextElementSibling : titleEl;
      if (reviewBtn.previousElementSibling !== anchor) anchor.insertAdjacentElement('afterend', reviewBtn);
    }
    else if (!titleEl && reviewBtn.parentElement !== card) card.appendChild(reviewBtn);
  } else {
    card.querySelector('.tp-review-search-btn')?.remove();
  }
}

// Fresh-deal glow for newly verified good deals.
export function applyFreshGlow(ctx) {
  const { card, pid, stats } = ctx;
  // Fresh-deal glow: only newly verified good deals pulse. The badge verdict
  // above is the single source of truth for "good deal" — no duplicate math.
  const freshBadge = ctx.badgeDifEl
    ? ((ctx.badgeDifEl.classList?.contains('tp-deal-new-record') || ctx.badgeDifEl.classList?.contains('tp-deal-alltime-low')) ? ctx.badgeDifEl : null)
    : card.querySelector('.tp-deal-new-record, .tp-deal-alltime-low');
  const isFresh = hasUsablePriceStats(stats) && scanState.freshPids.has(pid) && !!freshBadge;
  card.classList.toggle('tp-deal-fresh', isFresh);
}

export function renderEmptyState(cards, counts, totalOverride = 0) {
  let emptyNotice = document.getElementById('tp-empty-state-notice');

  const totalCards = totalOverride > 0 ? totalOverride : cards.length;
  const totalHidden = counts.filteredCount || 0;

  // Filtern removes cards: empty state whenever all cards are removed.
  if (totalCards > 0 && totalHidden >= totalCards) {
    // Static notice: skip rebuild + listener re-bind when nothing changed
    const isNeueFeed = typeof document?.body?.getAttribute === 'function' ? isNeueToppreisePage() : false;
    const emptySig = `${totalCards}:${totalHidden}:${counts.uncheckedDeals || 0}:${realDealMinDiscount()}:${isNeueFeed}:${CONFIG.BESTPREISE_HIDE_UNCHECKED}:${CONFIG.HIDE_UNCHECKED_MODE}:${counts.uncheckedHidden || 0}`;
    if (emptyNotice?.dataset.tpEmptySig === emptySig) return;
    if (!emptyNotice) {
      emptyNotice = document.createElement('div');
      emptyNotice.id = 'tp-empty-state-notice';
      emptyNotice.className = 'tp-empty-state-notice';
      const listParent = (cards[0] && (getCardSortableUnit(cards[0])?.parentElement || cards[0]?.parentElement))
        || document.querySelector('#tp-custom-feed-list .row')
        || document.getElementById('tp-custom-feed-list');
      if (listParent) {
        listParent.insertBefore(emptyNotice, listParent.firstChild);
      }
    }
    const minDisc = realDealMinDiscount();
    const verifyTitle = isNeueFeed
      ? `Verifiziert Differenzen ≥ ${minDisc}% (ungeprüft ≠ Tiefstpreis)`
      : 'Preishistorie aller Angebote verifizieren (ungeprüft ≠ Tiefstpreis)';
    const verifyLabel = isNeueFeed
      ? `💰 Tiefstpreise verifizieren (≥${minDisc}%)`
      : '💰 Tiefstpreise verifizieren';
    emptyNotice.innerHTML = `
      <div>🚫 <strong>Alle ${totalCards} Angebote auf dieser Seite sind durch aktive Filter ausgeblendet.</strong></div>
      <div class="tp-empty-state-actions">
        ${counts.uncheckedDeals > 0 ? `<button class="tp-empty-state-btn" id="tp-empty-check-deals-btn" title="${verifyTitle}">${verifyLabel}</button>` : ''}
        ${CONFIG.BESTPREISE_HIDE_UNCHECKED === true && CONFIG.HIDE_UNCHECKED_MODE === 'hide' ? `<button class="tp-empty-state-btn" id="tp-empty-hide-unchecked-btn" title="Ungeprüfte wieder einblenden (${counts.uncheckedHidden || 0})">Ungeprüfte einblenden</button>` : ''}
        <button class="tp-empty-state-btn" id="tp-empty-toggle-filters-btn" title="Alle Filter pausieren (alles anzeigen)">⏸️ Filter pausieren</button>
      </div>
    `;

    emptyNotice.dataset.tpEmptySig = emptySig;
    emptyNotice.querySelector('#tp-empty-check-deals-btn')?.addEventListener('click', () => {
      // Toolbar batch button removed: the floating CTA owns this action now.
      // startBatchCheck works even when the pill is collapsed or auto-hidden.
      startBatchCheck();
    });
    emptyNotice.querySelector('#tp-empty-hide-unchecked-btn')?.addEventListener('click', () => {
      updateConfig('BESTPREISE_HIDE_UNCHECKED', false);
      showToast('✓ Ungeprüfte aus — alle werden wieder angezeigt');
    });

    emptyNotice.querySelector('#tp-empty-toggle-filters-btn')?.addEventListener('click', () => {
      updateConfig('FILTERS_ENABLED', false);
      showToast('⏸️ Alle Filter pausiert (alle Angebote sichtbar)');
    });
  } else if (emptyNotice) {
    emptyNotice.remove();
  }
}

function renderSightingBadge(ctx) {
  const { card, pid, cardPrice, stats } = ctx;
  if (!card || !pid) return;
  const existing = card.querySelector('.tp-sighting-badge-wrap');
  const isCustomFeed = isCustomFeedPage();
  const midColRow = getInlineListFooterHost(card);
  const showSubcat = isCustomFeed || (CONFIG.CATEGORY_GROUP_ACTIVE === true && !!midColRow);
  if (!isCustomFeed && !showSubcat) {
    existing?.remove();
    cleanupEmptyMetaFooter(card);
    return;
  }
  const rec = isCustomFeed ? getSighting(pid) : null;
  const isDouble = isCustomFeed && card.dataset?.tpFeedDoubleHit === '1';
  const verified = hasUsablePriceStats(stats);
  const showDouble = isDouble && !verified;
  const verifiedAt = isCustomFeed ? (rec?.verifiedAt || (verified ? (stats?.time || 0) : 0)) : 0;
  const subcatTitle = showSubcat ? (resolveCardCategory(card).subcatTitle || '') : '';
  if (!rec && !showDouble && !verifiedAt && !subcatTitle) {
    existing?.remove();
    cleanupEmptyMetaFooter(card);
    return;
  }
  const st = rec ? classifySighting(pid, cardPrice) : 'untracked';
  const parts = [];
  if (st === 'new') {
    parts.push('<span class="tp-sighting-badge tp-sighting-new">● Neu</span>');
  } else if (st === 'dropped') {
    const prevStr = rec.prevPrice > 0 ? `CHF ${rec.prevPrice.toFixed(2)}` : '';
    const curStr = cardPrice > 0 ? `CHF ${cardPrice.toFixed(2)}` : '';
    parts.push(`<span class="tp-sighting-badge tp-sighting-dropped">📉 ${prevStr && curStr ? `${prevStr} → ${curStr}` : 'Weiter gefallen'}</span>`);
  }
  if (showDouble) {
    parts.push('<span class="tp-sighting-badge tp-sighting-double" title="Sehr niedrig + Bisher tiefster Preis (ungeprüft)">💎 Top-Treffer</span>');
  }
  if (verifiedAt > 0) {
    const age = formatRelativeAge(verifiedAt);
    parts.push(`<span class="tp-sighting-badge tp-sighting-verified" title="Zuletzt preisgeprüft">✓ Geprüft${age ? ' ' + age : ''}</span>`);
  }
  if (subcatTitle) {
    const escSub = subcatTitle.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    parts.push(`<span class="tp-sighting-badge tp-cat-subcat-pill">${escSub}</span>`);
  }
  const html = parts.join('');
  if (!html) {
    existing?.remove();
    cleanupEmptyMetaFooter(card);
    return;
  }
  const inlineFooter = ensureInlineMetaFooter(card, midColRow);
  let wrap = existing;
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'tp-sighting-badge-wrap';
  }
  if (inlineFooter) {
    if (wrap.parentElement !== inlineFooter) {
      inlineFooter.insertBefore(wrap, inlineFooter.firstChild);
    }
  } else if (!wrap.parentElement || wrap.parentElement.classList?.contains('tp-card-meta-footer')) {
    const prodNameEl = card.querySelector('.product-name');
    if (prodNameEl) {
      prodNameEl.insertBefore(wrap, prodNameEl.firstChild);
    } else {
      const titleEl = findCardTitleElement(card);
      if (titleEl && titleEl.parentElement) {
        titleEl.parentElement.insertBefore(wrap, titleEl);
      } else {
        card.insertBefore(wrap, card.firstChild);
      }
    }
  }
  if (wrap._tpLastHtml !== html) {
    wrap._tpLastHtml = html;
    wrap.innerHTML = html;
  }
}

// Orchestrator (signature frozen — app.js untouched): builds ctx once,
// paints heat + verdict, then chrome steps in the original order.
export function renderCardEffects(cd, filters, isNeueFeed, activeStores) {
  const { card, pid, cardPriceEl, cardPrice, cardPriceBasis, basisMatches, stats, diffVal } = cd;
  // Rejected verdicts (null) stay rejected: only an uncalculated verdict
  // (undefined, e.g. a partial struct) may compute — and only on a matching basis.
  const basisOk = basisMatches ?? basisMatchesFor(stats, cardPriceBasis);
  const vStats = cd.verifiedStats ?? (basisOk ? stats : null);
  const displayDelta = cd.displayDelta ?? (vStats ? getDisplayDelta(cardPrice, vStats) : { kind: 'unknown' });
  const dealData = cd.dealScore === undefined && vStats ? computeDealScore(vStats, cardPrice) : (cd.dealScore ?? null);
  const heatMode = CONFIG.BESTPREISE_MODE_ACTIVE ? 'bestpreise' : 'browse';
  const heatInfo = getHeatInput(cardPrice, vStats, diffVal, heatMode, dealData);
  const effectiveDiff = heatInfo.value;
  let _shareData;
  const ctx = {
    card, pid, cardPrice, cardPriceEl, stats: vStats, diffVal, dealData, displayDelta, heatInfo, effectiveDiff,
    badgeDifEl: null,
    getShareData: () => (_shareData ??= extractShareData(card))
  };
  renderBadgeVerdict(ctx, filters, isNeueFeed);
  renderHeat(ctx);
  renderFilterVerdict(ctx, filters, activeStores);
  renderSightingBadge(ctx);
  renderSparklineRow(ctx);
  applyVerifiedCue(ctx);
  renderShareButton(ctx, cd);
  renderDealerName(ctx, filters);
  renderAlarmBell(ctx);
  renderReviewButton(ctx);
  applyFreshGlow(ctx);
}
