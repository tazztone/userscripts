/**
 * Grid Sorting Engine
 * Handles flex column reparenting and sorting by offer count, discount percent,
 * and continuous weighted difference, with 100% natural DOM order restoration.
 */

import { CONFIG } from '../state/config.js';
import {
  basisMatchesFor,
  extractCardData,
  extractOfferCount,
  getCardEffectiveDiscount
} from './cards.js';
import { getDisplayDelta } from '../domain/deal-score.js';
import { hasUsablePriceStats } from '../scanner/cache.js';
import { getSighting } from '../state/sightings.js';
import { resolveCardCategory } from '../features/category-tree-model.js';
import { getFeedPoolProvider, triggerProcessListings, isNeueToppreisePage } from './adapter.js';

const collapsedCatGroups = new Set();

const SORT_SVG_PATHS = {
  spinner: '<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11"/>',
  check: '<path d="M20 6 9 17l-5-5"/>'
};

function setSortBtnContent(btn, iconName, text) {
  if (!btn) return;
  const sig = `${iconName || ''}:${text || ''}`;
  if (btn.dataset?.tpCatSig === sig) return;
  if (btn.dataset) btn.dataset.tpCatSig = sig;
  const body = iconName ? (SORT_SVG_PATHS[iconName] || '') : '';
  if (!body || typeof document === 'undefined' || typeof document.createElement !== 'function') {
    btn.textContent = text || '';
    return;
  }
  const span = document.createElement('span');
  span.textContent = text || '';
  btn.innerHTML = `<svg class="tp-cf-svg" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  btn.appendChild(span);
}

export function toggleCategoryGroupCollapsed(rootId) {
  if (!rootId) return false;
  if (collapsedCatGroups.has(rootId)) {
    collapsedCatGroups.delete(rootId);
    return false;
  }
  collapsedCatGroups.add(rootId);
  return true;
}

export function isCategoryGroupCollapsed(rootId) {
  return Boolean(rootId && collapsedCatGroups.has(rootId));
}

export function setCategoryGroupCollapsed(rootId, collapsed) {
  if (!rootId) return false;
  if (collapsed) {
    collapsedCatGroups.add(rootId);
    return true;
  }
  collapsedCatGroups.delete(rootId);
  return false;
}

export function resetCollapsedCategoryGroups() {
  collapsedCatGroups.clear();
}

function clearCategoryGroupingDom(root = (typeof document !== 'undefined' ? document : null)) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  for (const hdr of root.querySelectorAll('.tp-cat-group-header')) hdr.remove();
  for (const ftr of root.querySelectorAll('.tp-cat-group-footer')) ftr.remove();
  for (const el of root.querySelectorAll('.tp-cat-collapsed')) el.classList.remove('tp-cat-collapsed');
  for (const sep of root.querySelectorAll('[data-tp-cat-hidden="1"]')) {
    sep.style?.removeProperty?.('display');
    if (sep.dataset) delete sep.dataset.tpCatHidden;
  }
}

// Original placement (no synthetic ids on host parents): item → {parent, placeholder}.
// The placeholder comment marks the exact pre-sort position; restore inserts
// before it when still connected, else appends, then re-sorts by tpInitialOrder.
const origPlacement = new WeakMap();
export function getCardSortableUnit(card) {
  if (!card) return null;
  const collItem = card.closest?.('.Plugin_ProductCollItem');
  if (collItem) return collItem;
  const parent = card.parentElement;
  const docBody = card.ownerDocument?.body || (typeof document !== 'undefined' ? document.body : null);
  if (parent && parent !== docBody && parent.id !== 'product-list' && parent.id !== 'main-content' && !parent.classList?.contains('main-content-col') && !parent.classList?.contains('product-grid') && !parent.classList?.contains('row')) {
    if (Array.from(parent.classList || []).some(c => c.startsWith('col-') || c === 'cell')) {
      return parent;
    }
  }
  return card;
}

let nextInitialOrder = 0;
let minInitialOrder = 0;

function nextSiblingElement(parent, node) {
  if (node && 'nextElementSibling' in node) {
    return node.parentElement === parent ? node.nextElementSibling : undefined;
  }
  const children = parent.children;
  const idx = children.indexOf ? children.indexOf(node) : Array.prototype.indexOf.call(children, node);
  return idx !== -1 ? (children[idx + 1] || null) : undefined;
}

function reconcileSectionSlots(primaryRow, sliceChildren, targetItems, sectionEndAnchor) {
  const targetSet = new Set(targetItems);
  const desired = [];
  let cardCursor = 0;
  for (const c of sliceChildren) {
    if (targetSet.has(c)) {
      if (cardCursor < targetItems.length) desired.push(targetItems[cardCursor++]);
    } else {
      desired.push(c);
    }
  }
  while (cardCursor < targetItems.length) desired.push(targetItems[cardCursor++]);

  if (sliceChildren.length === desired.length && sliceChildren.every((c, i) => c === desired[i])) return;

  let anchor = sectionEndAnchor;
  for (let i = desired.length - 1; i >= 0; i--) {
    const node = desired[i];
    if (!node) continue;
    if (!targetSet.has(node)) {
      anchor = node;
      continue;
    }
    const nextEl = nextSiblingElement(primaryRow, node);
    if (nextEl !== anchor) {
      primaryRow.insertBefore(node, anchor);
    }
    anchor = node;
  }
}

export function applySorting(cards, pageHasOffers, cardDataList = null) {
  const list = cards || [];

  const isCustomSortActive = CONFIG.BESTPREISE_MODE_ACTIVE ||
                             CONFIG.SORT_BY_OFFERS === 'discount-desc' ||
                             CONFIG.SORT_BY_OFFERS === 'discovered-desc' ||
                             (pageHasOffers && CONFIG.SORT_BY_OFFERS !== 'none');
  // Grouping is suppressed on plain neue-toppreise (toggle hidden there), so a
  // stale per-profile CATEGORY_GROUP_ACTIVE cannot group invisibly.
  const isCategoryGroupActive = CONFIG.CATEGORY_GROUP_ACTIVE === true && !isNeueToppreisePage();
  const isSortEngineActive = isCustomSortActive || isCategoryGroupActive;

  if (!isCategoryGroupActive) {
    clearCategoryGroupingDom();
  }

  if (isSortEngineActive) {
    // Ordering needs 2+ visible cards; restore below must run regardless.
    if (list.length <= 1) {
      if (isCategoryGroupActive) clearCategoryGroupingDom();
      return;
    }
  } else {
    // Restore must run even with zero visible cards: getProductCards filters
    // hidden rows, so staging can hide every sorted card at disable time.
    const wasCustomSorted = list.some(c => {
      const u = getCardSortableUnit(c);
      return u?.style.order || (u && origPlacement.has(u));
    }) || (typeof document?.querySelector === 'function' && !!document.querySelector('.tp-empty-product-row-hidden, [data-tp-initial-order]'));
    if (!wasCustomSorted) return;
  }

  // Record initial order on every card plus the original placement of every
  // sortable item — independent of item identity (item === card included).
  const freshUnstamped = list.filter(c => !c.dataset.tpInitialOrder && (c.classList?.contains('tp-fresh-arrival') || getCardSortableUnit(c)?.classList?.contains('tp-fresh-arrival')));
  if (freshUnstamped.length > 0) {
    const startOrder = minInitialOrder - freshUnstamped.length;
    freshUnstamped.forEach((c, idx) => {
      c.dataset.tpInitialOrder = String(startOrder + idx);
    });
    minInitialOrder = startOrder;
  }
  const sepByParent = new Map();
  list.forEach(c => {
    if (!c.dataset.tpInitialOrder) {
      c.dataset.tpInitialOrder = String(nextInitialOrder++);
    }
    const item = getCardSortableUnit(c);
    if (!c.dataset.tpSection) {
      const targetEl = item || c;
      const sepParent = targetEl.parentElement;
      let sep = null;
      if (sepParent) {
        if (sepByParent.has(sepParent)) {
          sep = sepByParent.get(sepParent);
        } else {
          sep = sepParent.querySelector?.('.fillUpSeparator') || null;
          sepByParent.set(sepParent, sep);
        }
      }
      if (sep) {
        let isAfter = false;
        if (typeof targetEl.compareDocumentPosition === 'function') {
          isAfter = !!(sep.compareDocumentPosition(targetEl) & (typeof Node !== 'undefined' ? Node.DOCUMENT_POSITION_FOLLOWING : 4));
        } else if (Array.isArray(sepParent?.children)) {
          const sIdx = sepParent.children.indexOf(sep);
          const cIdx = sepParent.children.indexOf(targetEl);
          isAfter = sIdx !== -1 && cIdx > sIdx;
        }
        c.dataset.tpSection = isAfter ? '2' : '1';
      } else {
        c.dataset.tpSection = '1';
      }
    }
    if (item) {
      if (!item.dataset.tpInitialOrder) item.dataset.tpInitialOrder = c.dataset.tpInitialOrder;
      if (!item.dataset.tpSection) item.dataset.tpSection = c.dataset.tpSection;
      if (!origPlacement.has(item) && item.parentElement) {
        // Non-DOM harnesses (unit tests) have no Comment nodes, and single-row
        // custom feed restores by tpInitialOrder without needing 900+ comments.
        const inCustomFeed = Boolean(item.closest?.('#tp-custom-feed-list'));
        const placeholder = (!inCustomFeed && typeof document?.createComment === 'function') ? document.createComment('tp-orig') : null;
        if (placeholder) item.after(placeholder);
        origPlacement.set(item, { parent: item.parentElement, placeholder });
      }
    }
  });

  if (isSortEngineActive) {
    // Rows derive from visible cards — active sort only; restore below re-derives instead.
    const productRows = Array.from(new Set(list.map(c => getCardSortableUnit(c)?.parentElement).filter(r => r && !r.closest('header, nav, footer, .breadcrumb, #tp-suite-filter-bar, .Plugin_ProductHistoryDropdown, .AbstractDropDown, #Plugin_MainHead, .DropDownMenuList'))));
    if (productRows.length === 0) return;

    const primaryRow = productRows[0];

    let sortedEntries = [];

    const byCard = cardDataList ? new Map(cardDataList.map(cd => [cd.card, cd])) : null;
    const cdFor = c => byCard?.get(c) || extractCardData(c);

    if (CONFIG.SORT_BY_OFFERS === 'discovered-desc') {
      const scored = list.map(c => {
        const cd = cdFor(c);
        const rec = getSighting(cd.pid);
        const discoveredAt = rec ? Math.max(rec.lastDropAt || 0, rec.firstSeen || 0) : 0;
        const sortBasisOk = cd.basisMatches ?? basisMatchesFor(cd.stats, cd.cardPriceBasis);
        const vStats = cd.verifiedStats ?? (sortBasisOk ? cd.stats : null);
        const usable = hasUsablePriceStats(vStats);
        const displayDelta = cd.displayDelta ?? (vStats ? getDisplayDelta(cd.cardPrice, vStats) : null);
        const isDeal = !!cd.dealScore || (usable && (displayDelta?.kind === 'at-low' || displayDelta?.kind === 'new-low'));
        const tier = isDeal ? 2 : (usable ? 0 : 1);
        return {
          card: c,
          item: getCardSortableUnit(c),
          discoveredAt,
          tier,
          badgePct: getCardEffectiveDiscount(cd),
          initialOrder: parseInt(c.dataset.tpInitialOrder || '0', 10)
        };
      });
      scored.sort((a, b) => (b.discoveredAt - a.discoveredAt) || (b.tier - a.tier) || (b.badgePct - a.badgePct) || (a.initialOrder - b.initialOrder));
      sortedEntries = scored;
    } else if (CONFIG.BESTPREISE_MODE_ACTIVE || CONFIG.SORT_BY_OFFERS === 'discount-desc') {
      const scored = list.map(c => {
        const cd = cdFor(c);
        const sortBasisOk = cd.basisMatches ?? basisMatchesFor(cd.stats, cd.cardPriceBasis);
        const vStats = cd.verifiedStats ?? (sortBasisOk ? cd.stats : null);
        const usable = hasUsablePriceStats(vStats);
        const displayDelta = cd.displayDelta ?? (vStats ? getDisplayDelta(cd.cardPrice, vStats) : null);
        const isDeal = !!cd.dealScore || (usable && (displayDelta?.kind === 'at-low' || displayDelta?.kind === 'new-low'));
        const tier = isDeal ? 2 : (usable ? 0 : 1);
        return {
          card: c,
          item: getCardSortableUnit(c),
          tier,
          badgePct: getCardEffectiveDiscount(cd),
          initialOrder: parseInt(c.dataset.tpInitialOrder || '0', 10)
        };
      });
      scored.sort((a, b) => (b.tier - a.tier) || (b.badgePct - a.badgePct) || (a.initialOrder - b.initialOrder));
      sortedEntries = scored;
    } else if (pageHasOffers && CONFIG.SORT_BY_OFFERS !== 'none') {
      const scored = list.map(c => ({
        card: c,
        item: getCardSortableUnit(c),
        count: extractOfferCount(c),
        initialOrder: parseInt(c.dataset.tpInitialOrder || '0', 10)
      }));
      scored.sort((a, b) => (CONFIG.SORT_BY_OFFERS === 'desc' ? (b.count - a.count) : (a.count - b.count)) || (a.initialOrder - b.initialOrder));
      sortedEntries = scored;
    } else if (isCategoryGroupActive) {
      const scored = list.map(c => {
        const cd = cdFor(c);
        const sortBasisOk = cd.basisMatches ?? basisMatchesFor(cd.stats, cd.cardPriceBasis);
        const vStats = cd.verifiedStats ?? (sortBasisOk ? cd.stats : null);
        const usable = hasUsablePriceStats(vStats);
        const displayDelta = cd.displayDelta ?? (vStats ? getDisplayDelta(cd.cardPrice, vStats) : null);
        const isDeal = !!cd.dealScore || (usable && (displayDelta?.kind === 'at-low' || displayDelta?.kind === 'new-low'));
        const tier = isDeal ? 2 : (usable ? 0 : 1);
        return {
          card: c,
          item: getCardSortableUnit(c),
          tier,
          badgePct: getCardEffectiveDiscount(cd),
          initialOrder: parseInt(c.dataset.tpInitialOrder || '0', 10)
        };
      });
      scored.sort((a, b) => a.initialOrder - b.initialOrder);
      sortedEntries = scored;
    }

    // Deduplicate by item so grouped collection items appearing for multiple child cards are only moved once
    const seenItems = new Set();
    const uniqueEntries = [];
    for (const entry of sortedEntries) {
      if (entry.item && !seenItems.has(entry.item)) {
        seenItems.add(entry.item);
        uniqueEntries.push(entry);
      }
    }
    sortedEntries = uniqueEntries;

    const fillUpSeparator = primaryRow.querySelector?.('.fillUpSeparator') || null;
    const hasSectionSplit = !isCategoryGroupActive && !!fillUpSeparator && uniqueEntries.some(e => e.item?.dataset.tpSection === '2');

    if (isCategoryGroupActive) {
      if (fillUpSeparator) {
        fillUpSeparator.style.setProperty('display', 'none', 'important');
        if (fillUpSeparator.dataset) fillUpSeparator.dataset.tpCatHidden = '1';
      }
      const groupsMap = new Map();
      for (const entry of sortedEntries) {
        const cat = resolveCardCategory(entry.card);
        const rootId = cat.rootId || '__other__';
        let grp = groupsMap.get(rootId);
        if (!grp) {
          grp = {
            rootId,
            rootTitle: cat.rootTitle || 'Sonstige',
            entries: [],
            visibleCount: 0,
            bestTier: -1,
            bestBadgePct: -Infinity
          };
          groupsMap.set(rootId, grp);
        }
        grp.entries.push(entry);
        const isFiltered = entry.card?.classList?.contains?.('tp-filtered') || entry.item?.classList?.contains?.('tp-filtered');
        if (!isFiltered) {
          grp.visibleCount++;
          const t = Number.isFinite(entry.tier) ? entry.tier : 1;
          const pct = Number.isFinite(entry.badgePct) ? entry.badgePct : getCardEffectiveDiscount(cdFor(entry.card));
          if (t > grp.bestTier || (t === grp.bestTier && pct > grp.bestBadgePct)) {
            grp.bestTier = t;
            grp.bestBadgePct = pct;
          }
        }
      }

      const activeGroups = Array.from(groupsMap.values())
        .filter(g => g.visibleCount > 0)
        .sort((a, b) =>
          (b.bestTier - a.bestTier) ||
          (b.bestBadgePct - a.bestBadgePct) ||
          a.rootTitle.localeCompare(b.rootTitle, 'de')
        );

      const existingHeaders = new Map();
      const existingFooters = new Map();
      if (typeof primaryRow.querySelectorAll === 'function') {
        for (const h of primaryRow.querySelectorAll('.tp-cat-group-header')) {
          const rid = h.getAttribute?.('data-tp-cat-root') || h.dataset?.tpCatRoot;
          if (rid) existingHeaders.set(rid, h);
        }
        for (const f of primaryRow.querySelectorAll('.tp-cat-group-footer')) {
          const rid = f.getAttribute?.('data-tp-cat-footer') || f.dataset?.tpCatFooter;
          if (rid) existingFooters.set(rid, f);
        }
      }

      const activeRootIds = new Set(activeGroups.map(g => g.rootId));
      for (const [rid, h] of existingHeaders.entries()) {
        if (!activeRootIds.has(rid)) h.remove();
      }
      for (const [rid, f] of existingFooters.entries()) {
        if (!activeRootIds.has(rid)) f.remove();
      }

      const trailingAnchor = primaryRow.querySelector?.('.Plugin_ProductOfferSeparator, .Plugin_Offer') || null;
      const poolProvider = getFeedPoolProvider();
      const orderedNodes = [];
      let orderCursor = -10000;

      for (const grp of activeGroups) {
        const isCollapsed = collapsedCatGroups.has(grp.rootId);
        let hdr = existingHeaders.get(grp.rootId);
        if (!hdr && typeof document !== 'undefined' && typeof document.createElement === 'function') {
          hdr = document.createElement('div');
          hdr.className = 'tp-cat-group-header';
          hdr.setAttribute?.('data-tp-cat-root', grp.rootId);
          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'tp-cat-group-toggle';
          hdr.appendChild(toggleBtn);
          hdr.addEventListener?.('click', () => {
            toggleCategoryGroupCollapsed(grp.rootId);
            triggerProcessListings();
          });
        }
        if (hdr) {
          const chev = isCollapsed ? '▸' : '▾';
          const poolTotal = Number(poolProvider?.getCategoryTotalCount?.(grp.rootId)) || 0;
          const countStr = poolTotal > grp.visibleCount ? `${grp.visibleCount} / ${poolTotal}` : `${grp.visibleCount}`;
          const topPctStr = grp.bestBadgePct > 0 ? ` · top -${Math.round(grp.bestBadgePct)}%` : '';
          const nextText = `${chev} ${grp.rootTitle} (${countStr})${topPctStr}`;
          let toggleBtn = hdr.querySelector?.('.tp-cat-group-toggle');
          if (!toggleBtn && typeof document !== 'undefined' && typeof document.createElement === 'function') {
            toggleBtn = document.createElement('button');
            toggleBtn.type = 'button';
            toggleBtn.className = 'tp-cat-group-toggle';
            hdr.textContent = '';
            hdr.appendChild(toggleBtn);
          }
          if (toggleBtn) {
            if (toggleBtn.textContent !== nextText) toggleBtn.textContent = nextText;
            toggleBtn.setAttribute?.('aria-expanded', String(!isCollapsed));
          } else if (hdr.textContent !== nextText) {
            hdr.textContent = nextText;
          }
          hdr.removeAttribute?.('aria-expanded');
          hdr.classList?.toggle?.('tp-cat-group-collapsed', isCollapsed);
          hdr.querySelector?.('.tp-cat-group-actions')?.remove?.();

          if (hdr.parentElement !== primaryRow) {
            primaryRow.insertBefore(hdr, trailingAnchor);
          }
          const hdrOrder = String(orderCursor++);
          if (hdr.style && hdr.style.order !== hdrOrder) {
            hdr.style.setProperty('order', hdrOrder, 'important');
          }
          orderedNodes.push(hdr);
        }

        for (const entry of grp.entries) {
          const item = entry.item;
          if (!item) continue;
          if (item.parentElement !== primaryRow) {
            primaryRow.insertBefore(item, trailingAnchor);
          }
          item.classList?.toggle?.('tp-cat-collapsed', isCollapsed);
          const itemOrder = String(orderCursor++);
          if (item.style && item.style.order !== itemOrder) {
            item.style.setProperty('order', itemOrder, 'important');
          }
          orderedNodes.push(item);
        }

        const moreState = poolProvider?.getCategoryMoreState?.(grp.rootId) || null;
        let footer = existingFooters.get(grp.rootId);
        if (moreState?.available && !isCollapsed && typeof document !== 'undefined' && typeof document.createElement === 'function') {
          if (!footer) {
            footer = document.createElement('div');
            footer.className = 'tp-cat-group-footer';
            footer.setAttribute?.('data-tp-cat-footer', grp.rootId);
          }
          let moreBtn = footer.querySelector?.('.tp-cat-group-more');
          if (!moreBtn) {
            moreBtn = document.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'tp-cat-group-more';
            moreBtn.setAttribute?.('data-tp-cat-more', grp.rootId);
            moreBtn.addEventListener?.('click', e => {
              e?.stopPropagation?.();
              getFeedPoolProvider()?.loadMoreCategory?.(grp.rootId, grp.rootTitle);
            });
            footer.appendChild(moreBtn);
          }
          moreBtn.setAttribute?.('data-tp-cat-title', grp.rootTitle);
          const fetchCount = Number(moreState.fetchCount) || 0;
          const scopeLabel = `in „${grp.rootTitle}“`;
          const moreLabel = moreState.loading
            ? (moreState.progress ? `Lade (${moreState.progress.step}/${moreState.progress.totalSteps}) · Abbrechen` : 'Lade… · Abbrechen')
            : (moreState.exhausted ? `Alle Deals ${scopeLabel} geladen` : `Weitere Deals ${scopeLabel} laden`);
          const moreIcon = moreState.loading ? 'spinner' : (moreState.exhausted ? 'check' : null);
          setSortBtnContent(moreBtn, moreIcon, moreLabel);
          moreBtn.disabled = moreState.loading ? false : Boolean(moreState.exhausted || moreState.busy);
          moreBtn.classList?.toggle?.('tp-cat-more-loading', Boolean(moreState.loading));
          const costStr = `${fetchCount} ${fetchCount === 1 ? 'Abruf' : 'Abrufe'}`;
          moreBtn.title = moreState.loading
            ? 'Kategorie-Abruf abbrechen'
            : (moreState.exhausted
              ? `Alle verfügbaren Deals ${scopeLabel} geladen`
              : `${costStr} · Weitere Deals ${scopeLabel} laden`);

          let undoBtn = footer.querySelector?.('.tp-cat-group-undo');
          if (!undoBtn) {
            undoBtn = document.createElement('button');
            undoBtn.type = 'button';
            undoBtn.className = 'tp-cat-group-undo';
            undoBtn.setAttribute?.('data-tp-cat-undo', grp.rootId);
            setSortBtnContent(undoBtn, 'undo', 'Rückgängig');
            undoBtn.addEventListener?.('click', e => {
              e?.stopPropagation?.();
              getFeedPoolProvider()?.undoLastFetch?.();
            });
            footer.appendChild(undoBtn);
          }
          undoBtn.hidden = !moreState.canUndo;
          undoBtn.disabled = !moreState.canUndo;
          undoBtn.title = moreState.undoAdded > 0
            ? `Letzten Abruf ${scopeLabel} rückgängig machen (-${moreState.undoAdded} Deals)`
            : `Letzten Abruf ${scopeLabel} rückgängig machen`;

          if (footer.parentElement !== primaryRow) {
            primaryRow.insertBefore(footer, trailingAnchor);
          }
          const ftrOrder = String(orderCursor++);
          if (footer.style && footer.style.order !== ftrOrder) {
            footer.style.setProperty('order', ftrOrder, 'important');
          }
          orderedNodes.push(footer);
        } else if (footer) {
          footer.remove();
        }
      }

      // Ensure filtered-only group cards stay uncollapsed
      for (const grp of groupsMap.values()) {
        if (grp.visibleCount > 0) continue;
        for (const entry of grp.entries) {
          entry.item?.classList?.remove?.('tp-cat-collapsed');
        }
      }

      if (orderedNodes.length > 0) {
        const currentChildren = Array.from(primaryRow.children);
        reconcileSectionSlots(primaryRow, currentChildren, orderedNodes, null);
      }
    } else if (hasSectionSplit) {
      // Per-section sorting: Section 1 ("gefragte Produkte") above separator, Section 2 below separator
      const section1Entries = uniqueEntries.filter(e => (e.item?.dataset.tpSection || '1') === '1');
      const section2Entries = uniqueEntries.filter(e => e.item?.dataset.tpSection === '2');

      // Section 1 items: flex orders -N1 to -1
      section1Entries.forEach((entry, rank) => {
        const item = entry.item;
        if (item) {
          if (item.parentElement !== primaryRow) {
            primaryRow.insertBefore(item, fillUpSeparator);
          }
          const flexOrder = String(rank - section1Entries.length);
          if (item.style.order !== flexOrder) {
            item.style.setProperty('order', flexOrder, 'important');
          }
        }
      });

      // Keep .fillUpSeparator visible between sections with order 0
      if (fillUpSeparator.style.order !== '0') {
        fillUpSeparator.style.setProperty('order', '0');
      }
      fillUpSeparator.style.removeProperty('display');

      // Section 2 items: flex orders 1 to N2
      section2Entries.forEach((entry, rank) => {
        const item = entry.item;
        if (item) {
          if (item.parentElement !== primaryRow) {
            primaryRow.appendChild(item);
          }
          const flexOrder = String(rank + 1);
          if (item.style.order !== flexOrder) {
            item.style.setProperty('order', flexOrder, 'important');
          }
        }
      });

      let currentChildren = Array.from(primaryRow.children);
      let sepIndex = currentChildren.indexOf(fillUpSeparator);
      if (sepIndex !== -1) {
        reconcileSectionSlots(primaryRow, currentChildren.slice(0, sepIndex), section1Entries.map(e => e.item).filter(Boolean), fillUpSeparator);
        currentChildren = Array.from(primaryRow.children);
        sepIndex = currentChildren.indexOf(fillUpSeparator);
        if (sepIndex !== -1) {
          reconcileSectionSlots(primaryRow, currentChildren.slice(sepIndex + 1), section2Entries.map(e => e.item).filter(Boolean), null);
        }
      }
    } else {
      // Move sortable items into primaryRow and apply CSS flex order
      const trailingAnchor = primaryRow.querySelector?.('.Plugin_ProductOfferSeparator, .Plugin_Offer') || null;
      sortedEntries.forEach((entry, rank) => {
        const item = entry.item;
        if (item) {
          if (item.parentElement !== primaryRow) {
            primaryRow.insertBefore(item, trailingAnchor);
          }
          const flexOrder = String(rank - sortedEntries.length);
          if (item.style.order !== flexOrder) {
            item.style.setProperty('order', flexOrder, 'important');
          }
        }
      });

      // Ensure DOM order inside primaryRow matches sortedEntries order without unnecessary detach/re-attach
      const currentChildren = Array.from(primaryRow.children);
      const targetItems = sortedEntries.map(e => e.item).filter(Boolean);
      const targetSet = new Set(targetItems);
      const desired = [];
      let cardCursor = 0;
      for (const c of currentChildren) {
        if (targetSet.has(c)) {
          if (cardCursor < targetItems.length) desired.push(targetItems[cardCursor++]);
        } else {
          desired.push(c);
        }
      }
      while (cardCursor < targetItems.length) desired.push(targetItems[cardCursor++]);

      if (currentChildren.length !== desired.length || !currentChildren.every((c, i) => c === desired[i])) {
        let anchor = null;
        for (let i = desired.length - 1; i >= 0; i--) {
          const node = desired[i];
          if (!node) continue;
          if (!targetSet.has(node)) {
            anchor = node;
            continue;
          }
          const nextEl = nextSiblingElement(primaryRow, node);
          if (nextEl !== anchor) {
            primaryRow.insertBefore(node, anchor);
          }
          anchor = node;
        }
      }
    }

    // Hide empty secondary product rows
    if (productRows.length > 1) {
      productRows.slice(1).forEach(r => {
        if (!r.querySelector('.Plugin_Product, .mixedBrowsingListProduct')) {
          r.style.setProperty('display', 'none', 'important');
          r.classList.add('tp-empty-product-row-hidden');
        }
      });
    }
  } else {
    // Natural order restoration: return items to original parents in initial order
    const itemsToRestore = list.map(c => {
      const item = getCardSortableUnit(c);
      return {
        card: c,
        item,
        initialOrder: parseInt(c.dataset.tpInitialOrder || item?.dataset.tpInitialOrder || '0', 10)
      };
    });
    // cards skips hidden rows (getProductCards filters them), so re-derive
    // hidden previously-sorted units via their tpInitialOrder marker.
    const seenUnits = new Set(itemsToRestore.map(entry => entry.item).filter(Boolean));
    const markedNodes = typeof document?.querySelectorAll === 'function' ? document.querySelectorAll('[data-tp-initial-order]') : [];
    markedNodes.forEach(node => {
      const unit = node.matches?.('.Plugin_Product') ? getCardSortableUnit(node) : node;
      if (!unit || seenUnits.has(unit) || !origPlacement.has(unit)) return;
      seenUnits.add(unit);
      const card = unit.matches?.('.Plugin_Product') ? unit : unit.querySelector?.('.Plugin_Product');
      itemsToRestore.push({
        card: card || node,
        item: unit,
        initialOrder: parseInt(card?.dataset.tpInitialOrder || unit.dataset.tpInitialOrder || '0', 10)
      });
    });

    itemsToRestore.sort((a, b) => a.initialOrder - b.initialOrder);

    const hiddenRows = typeof document?.querySelectorAll === 'function' ? Array.from(document.querySelectorAll('.tp-empty-product-row-hidden')) : [];
    const allOrigParents = Array.from(new Set([...itemsToRestore.map(entry => {
      const saved = entry.item ? origPlacement.get(entry.item) : null;
      return (saved?.parent?.isConnected ? saved.parent : null) || entry.item?.parentElement;
    }), ...hiddenRows.filter(r => r.isConnected)].filter(Boolean)));

    itemsToRestore.forEach(entry => {
      const item = entry.item;
      if (!item) return;
      if (item.style.order) {
        item.style.removeProperty('order');
      }

      const saved = origPlacement.get(item);
      const target = (saved?.parent?.isConnected ? saved.parent : null) || item.parentElement;
      if (target && item.parentElement !== target) {
        if (saved?.placeholder?.isConnected) target.insertBefore(item, saved.placeholder);
        else target.appendChild(item);
      }
    });

    // Ensure each product row has its children in initial order and unhide without redundant re-appends
    allOrigParents.forEach(row => {
      const children = Array.from(row.children).filter(ch => ch.dataset.tpInitialOrder !== undefined);
      const isAlreadySorted = children.every((ch, i) => i === 0 || parseInt(ch.dataset.tpInitialOrder || '0', 10) >= parseInt(children[i - 1].dataset.tpInitialOrder || '0', 10));
      if (!isAlreadySorted) {
        children.sort((a, b) => parseInt(a.dataset.tpInitialOrder || '0', 10) - parseInt(b.dataset.tpInitialOrder || '0', 10));
        const childSet = new Set(children);
        const cardIndices = Array.from(row.children).map((c, i) => childSet.has(c) ? i : -1).filter(i => i !== -1);
        children.forEach((ch, idx) => {
          const saved = origPlacement.get(ch);
          if (saved?.placeholder?.isConnected && saved.placeholder.parentElement === row) {
            row.insertBefore(ch, saved.placeholder);
          } else {
            const targetPos = cardIndices[idx];
            if (targetPos !== undefined && row.children[targetPos]) {
              if (row.children[targetPos] !== ch) {
                row.insertBefore(ch, row.children[targetPos]);
              }
            } else {
              row.appendChild(ch);
            }
          }
        });
      }
      // Unhide only script-hidden rows: other inline display:none belongs to the host.
      if (row.classList.contains('tp-empty-product-row-hidden')) {
        row.classList.remove('tp-empty-product-row-hidden');
        row.style.removeProperty('display');
      }
    });

    // Clear any sort flex order and restore separators
    const separators = new Set(
      typeof document?.querySelectorAll === 'function' ? document.querySelectorAll('.fillUpSeparator') : []
    );
    allOrigParents.forEach(row => {
      const seps = row.querySelectorAll
        ? row.querySelectorAll('.fillUpSeparator')
        : (Array.isArray(row.children) ? row.children.filter(c => c.classList?.contains?.('fillUpSeparator')) : []);
      seps.forEach(sep => separators.add(sep));
    });
    separators.forEach(sep => {
      sep.style.removeProperty('order');
      sep.style.removeProperty('display');
    });
  }
}

