/**
 * Pure Custom Deal Feed Query Engine
 * Builds verified Toppreise /produktsuche?cpsids=...&sfh=... URLs,
 * resolves synced/custom category lists, plans multi-source fetches,
 * and merges/deduplicates cards across sources. Zero DOM/network dependencies.
 */

export const PRICE_RATING_SOURCES = Object.freeze({
  '2': Object.freeze({ code: '2', key: 'very-low', label: 'sehr niedrig', badge: 'Sehr niedrig' }),
  '4': Object.freeze({ code: '4', key: 'all-time-low', label: 'bisher tiefster', badge: 'Bisher tiefster' }),
  '3': Object.freeze({ code: '3', key: 'low-12m', label: 'Tiefstpreis 12 Mt.', badge: '12-Mt.-Tief' }),
  '1': Object.freeze({ code: '1', key: 'low', label: 'niedrig', badge: 'Niedrig' })
});

export const PRICE_RATING_ORDER = Object.freeze(['4', '2', '3', '1']);

export const AVAILABILITY_OPTIONS = Object.freeze([
  { value: '', label: 'Alle' },
  { value: '1', label: 'ab Lager' },
  { value: '3', label: 'bis 1 Woche' },
  { value: '4', label: 'bis 2 Wochen' },
  { value: '5', label: 'bis 4 Wochen' }
]);

export const SOURCE_SORT_OPTIONS = Object.freeze([
  { value: 'rd', label: 'Beliebteste' },
  { value: 'od', label: 'Meiste Angebote' },
  { value: 'td', label: 'Neueste im Katalog' },
  { value: 'va', label: 'Lieferbare zuerst' }
]);

export const STATIC_ROOT_CATEGORIES = Object.freeze([
  { id: 'c651', title: 'Auto & Motorrad' },
  { id: 'c655', title: 'Bekleidung, Schuhe & Accessoires' },
  { id: 'c1816', title: 'Bürobedarf & Schreibwaren' },
  { id: 'c200', title: 'Computer & Zubehör' },
  { id: 'c643', title: 'Drogerie' },
  { id: 'c1388', title: 'Filme' },
  { id: 'c1316', title: 'Foto & Video' },
  { id: 'c650', title: 'Haus & Garten' },
  { id: 'c644', title: 'Haushalt & Küche' },
  { id: 'c653', title: 'HiFi & Audio' },
  { id: 'c3418', title: 'Lebensmittel & Getränke' },
  { id: 'c3009', title: 'Lust & Liebe' },
  { id: 'c2490', title: 'Musikinstrumente & Pro Audio' },
  { id: 'c2057', title: 'Navigation' },
  { id: 'c1788', title: 'Schmuck' },
  { id: 'c4112', title: 'Silvester-Specials' },
  { id: 'c1346', title: 'Smartphones & Mobiltelefone' },
  { id: 'c901', title: 'Spielwaren' },
  { id: 'c563', title: 'Sport & Freizeit' },
  { id: 'c652', title: 'Telefon & VoIP' },
  { id: 'c3345', title: 'Tierbedarf' },
  { id: 'c654', title: 'TV & Heimkino' },
  { id: 'c1783', title: 'Uhren' },
  { id: 'c900', title: 'Videogames' },
  { id: 'c3102', title: 'Weihnachts-Specials' },
  { id: 'c772', title: 'Werkzeuge & Werkstatt' }
]);

export const DEFAULT_FEED_PROFILE = Object.freeze({
  id: 'default',
  name: 'Mein Tiefstpreis-Feed',
  ratings: ['2'],
  categoryMode: 'sync',
  includeCatIds: [],
  minPriceChf: 0,
  maxPriceChf: 0,
  availability: '1',
  minYear: 2024,
  dealerId: '',
  sourceSort: 'rd',
  pagesPerSource: 2
});

export const MAX_DEALER_IDS = 10;

export function parseDealerIds(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return [];
  let body = '';
  const sfhMatch = s.match(/(?:^|[?&+=%]|2b)d~([0-9]+(?:\.[0-9]+)*)/i);
  if (sfhMatch) {
    body = sfhMatch[1];
  } else {
    const shopMatch = s.match(/\/shops\/[^/?#]+-([ds])(\d+)(?:[/?#]|$)/i);
    if (shopMatch) {
      body = shopMatch[2];
    } else if (/^\d+(?:[.,;\s]+\d+)*$/.test(s)) {
      body = s.replace(/[.,;\s]+/g, '.');
    }
  }
  if (!body) return [];
  return Array.from(new Set(body.split('.').filter(Boolean))).slice(0, MAX_DEALER_IDS);
}

export function parseDealerId(raw) {
  return parseDealerIds(raw).join('.');
}

export function normalizeCatId(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/^c\d+$/i.test(s)) return 'c' + s.slice(1);
  if (/^\d+$/.test(s)) return 'c' + s;
  return '';
}

export function normalizeFeedProfile(raw = {}) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const validRatings = Array.isArray(src.ratings)
    ? Array.from(new Set(src.ratings.map(String).filter(r => Object.hasOwn(PRICE_RATING_SOURCES, r))))
    : [];
  const ratings = validRatings.length > 0 ? validRatings : ['2'];
  const categoryMode = src.categoryMode === 'custom'
    ? 'custom'
    : (src.categoryMode === 'all' ? 'all' : 'sync');
  const includeCatIds = Array.isArray(src.includeCatIds)
    ? Array.from(new Set(src.includeCatIds.map(normalizeCatId).filter(Boolean)))
    : [];
  let minPriceChf = Math.max(0, Number.isFinite(Number(src.minPriceChf)) ? Number(src.minPriceChf) : 0);
  let maxPriceChf = Math.max(0, Number.isFinite(Number(src.maxPriceChf)) ? Number(src.maxPriceChf) : 0);
  if (minPriceChf > 0 && maxPriceChf > 0 && minPriceChf > maxPriceChf) {
    [minPriceChf, maxPriceChf] = [maxPriceChf, minPriceChf];
  }
  const availAllowed = new Set(['', '1', '3', '4', '5']);
  const availability = availAllowed.has(String(src.availability ?? '')) ? String(src.availability ?? '') : '1';
  const minYearNum = parseInt(src.minYear, 10);
  const minYear = Number.isFinite(minYearNum) && minYearNum >= 2000 && minYearNum <= 2035 ? minYearNum : 0;
  const dealerId = parseDealerId(src.dealerId);
  const sortAllowed = new Set(['rd', 'od', 'td', 'va', 'pa', 'pd']);
  const sourceSort = sortAllowed.has(String(src.sourceSort || '')) ? String(src.sourceSort) : 'rd';
  const pagesNum = parseInt(src.pagesPerSource, 10);
  const pagesPerSource = Number.isFinite(pagesNum) ? Math.max(1, Math.min(10, pagesNum)) : 2;
  const id = String(src.id || '').trim().slice(0, 40) || 'default';
  const name = String(src.name || '').trim().slice(0, 50) || DEFAULT_FEED_PROFILE.name;

  return {
    id,
    name,
    ratings,
    categoryMode,
    includeCatIds,
    minPriceChf,
    maxPriceChf,
    availability,
    minYear,
    dealerId,
    sourceSort,
    pagesPerSource
  };
}

function extractSlugFromHref(href) {
  if (!href || typeof href !== 'string') return '';
  const clean = href.split(/[?#]/)[0];
  const parts = clean.split('/').filter(Boolean);
  if (parts.length < 2) return '';
  const last = parts[parts.length - 1].replace(/-c\d+$/i, '').toLowerCase();
  return last;
}

const MAX_EXPANDED_CPSIDS = 60;

export function resolveFeedCategories(profile, { allRootIds = [], ignoredIds = [], categoryIndex = null } = {}) {
  const norm = normalizeFeedProfile(profile);
  if (norm.categoryMode === 'all') {
    return { cpsids: [], excludedSubcatSlugs: new Set() };
  }
  if (norm.categoryMode === 'custom') {
    return { cpsids: norm.includeCatIds, excludedSubcatSlugs: new Set() };
  }
  const roots = Array.from(new Set((allRootIds || []).map(normalizeCatId).filter(Boolean)));
  const rootSet = new Set(roots);
  const ignoredNorm = Array.from(new Set((ignoredIds || []).map(normalizeCatId).filter(Boolean)));
  const ignoredSet = new Set(ignoredNorm);
  const ignoredRoots = new Set();
  const ignoredSubIds = new Set();
  const excludedSubcatSlugs = new Set();

  for (const cid of ignoredNorm) {
    if (rootSet.has(cid)) {
      ignoredRoots.add(cid);
    } else {
      ignoredSubIds.add(cid);
      if (categoryIndex?.byId) {
        const startNode = categoryIndex.byId.get(cid) || categoryIndex.byId.get(cid.slice(1));
        if (!startNode) continue;
        const queue = [startNode];
        const visited = new Set([startNode.id]);
        while (queue.length > 0) {
          const node = queue.shift();
          const slug = extractSlugFromHref(node?.url || node?.href || '');
          if (slug) excludedSubcatSlugs.add(slug);
          const kids = categoryIndex.childrenOf?.get(node.id) || [];
          for (const child of kids) {
            if (child?.id && !visited.has(child.id)) {
              visited.add(child.id);
              queue.push(child);
            }
          }
        }
      }
    }
  }

  const baseCpsids = ignoredRoots.size > 0
    ? roots.filter(id => !ignoredRoots.has(id))
    : [];

  // Server-side subcategory exclusion: when ignored subcategories sit under active
  // roots, expand those roots into their non-ignored sibling IDs (capped to keep
  // URLs compact; falls back to parent root + excludedSubcatSlugs if cap exceeded
  // or tree is incomplete).
  if (ignoredSubIds.size > 0 && categoryIndex?.byId && categoryIndex?.childrenOf && roots.length > 0) {
    const ancestorsOfIgnored = new Set();
    for (const cid of ignoredSubIds) {
      let curr = categoryIndex.byId.get(cid) || categoryIndex.byId.get(cid.slice(1));
      let depth = 0;
      while (curr && curr.parentID && curr.parentID !== 'root' && curr.parentID !== 'start' && depth++ < 20) {
        const pNorm = normalizeCatId(curr.parentID);
        if (pNorm) ancestorsOfIgnored.add(pNorm);
        curr = categoryIndex.byId.get(curr.parentID) || categoryIndex.byId.get(pNorm) || categoryIndex.byId.get(pNorm.slice(1));
      }
    }

    const expandNode = (catId, seen = new Set()) => {
      if (seen.has(catId)) return null;
      seen.add(catId);
      const node = categoryIndex.byId.get(catId) || categoryIndex.byId.get(catId.slice(1));
      if (!node) return null;
      const kids = categoryIndex.childrenOf.get(node.id) || [];
      if (kids.length === 0) return null;
      const nonIgnored = kids.filter(k => {
        const kidId = normalizeCatId(k?.id);
        return kidId && !ignoredSet.has(kidId);
      });
      if (nonIgnored.length === 0) {
        // Single-child partial tree -> keep parent + client-side slug filter.
        return kids.length === 1 ? null : [];
      }
      const out = [];
      for (const k of nonIgnored) {
        const kidId = normalizeCatId(k.id);
        if (ancestorsOfIgnored.has(kidId)) {
          const sub = expandNode(kidId, seen);
          if (sub === null) return null;
          out.push(...sub);
        } else {
          out.push(kidId);
        }
      }
      return out;
    };

    const activeRoots = roots.filter(id => !ignoredRoots.has(id));
    const expanded = [];
    let didExpand = false;
    for (const r of activeRoots) {
      if (!ancestorsOfIgnored.has(r)) {
        expanded.push(r);
        continue;
      }
      const sub = expandNode(r);
      if (sub === null) {
        expanded.push(r);
      } else {
        expanded.push(...sub);
        didExpand = true;
      }
    }

    if (didExpand && expanded.length > 0 && expanded.length <= MAX_EXPANDED_CPSIDS) {
      return { cpsids: Array.from(new Set(expanded)), excludedSubcatSlugs };
    }
  }

  return { cpsids: baseCpsids, excludedSubcatSlugs };
}

/**
 * Resolves the server-side cpsids + client-side excludedSubcatSlugs for an
 * on-demand single-category fetch (e.g. clicking "+ Mehr" on a root category header).
 */
export function resolveSingleCategoryScope(rootId, profile, { ignoredIds = [], categoryIndex = null } = {}) {
  const cid = normalizeCatId(rootId);
  if (!cid) return { cpsids: [], excludedSubcatSlugs: new Set() };
  const norm = normalizeFeedProfile(profile);

  if (norm.categoryMode === 'all') {
    return { cpsids: [cid], excludedSubcatSlugs: new Set() };
  }
  if (norm.categoryMode === 'custom') {
    if (norm.includeCatIds.length > 0 && !norm.includeCatIds.includes(cid) && categoryIndex?.byId) {
      const matchingSubs = norm.includeCatIds.filter(incId => {
        let curr = categoryIndex.byId.get(incId) || categoryIndex.byId.get(incId.slice(1));
        let depth = 0;
        while (curr && curr.parentID && curr.parentID !== 'root' && curr.parentID !== 'start' && depth++ < 20) {
          const pNorm = normalizeCatId(curr.parentID);
          if (pNorm === cid) return true;
          curr = categoryIndex.byId.get(curr.parentID) || categoryIndex.byId.get(pNorm) || categoryIndex.byId.get(pNorm.slice(1));
        }
        return false;
      });
      if (matchingSubs.length > 0) {
        return { cpsids: matchingSubs, excludedSubcatSlugs: new Set() };
      }
    }
    return { cpsids: [cid], excludedSubcatSlugs: new Set() };
  }

  const ignoredWithoutRoot = (ignoredIds || [])
    .map(normalizeCatId)
    .filter(id => id && id !== cid);
  const res = resolveFeedCategories(norm, {
    allRootIds: [cid],
    ignoredIds: ignoredWithoutRoot,
    categoryIndex
  });
  return {
    cpsids: res.cpsids.length > 0 ? res.cpsids : [cid],
    excludedSubcatSlugs: res.excludedSubcatSlugs
  };
}

/**
 * Builds Toppreise /produktsuche URL with exact %2b delimiter in sfh=.
 * IMPORTANT: Never pass sfh through URLSearchParams.set() — Toppreise rejects %252b.
 */
export function buildProduktsucheUrl({
  cpsids = [],
  rating = '2',
  minPriceChf = 0,
  maxPriceChf = 0,
  availability = '',
  minYear = 0,
  dealerId = '',
  sourceSort = 'rd',
  page = 0,
  offset = 0,
  pageSize = 24,
  origin = 'https://www.toppreise.ch'
} = {}) {
  const sfhParts = [];
  if (rating && Object.hasOwn(PRICE_RATING_SOURCES, String(rating))) {
    sfhParts.push(`pr~${rating}`);
  }
  if (Number(minPriceChf) > 0) {
    sfhParts.push(`ip~${Math.round(Number(minPriceChf) * 100)}`);
  }
  if (Number(maxPriceChf) > 0) {
    sfhParts.push(`xp~${Math.round(Number(maxPriceChf) * 100)}`);
  }
  if (availability) {
    sfhParts.push(`a~${String(availability)}`);
  }
  if (Number(minYear) >= 2000) {
    sfhParts.push(`iy~${Math.round(Number(minYear))}`);
  }
  if (dealerId) {
    sfhParts.push(`d~${String(dealerId)}`);
  }
  if (sourceSort && sourceSort !== 'rd') {
    sfhParts.push(`s~${String(sourceSort)}`);
  }

  const safePageSize = Number.isFinite(Number(pageSize)) && Number(pageSize) > 0 ? Math.floor(Number(pageSize)) : 24;
  const effectiveOffset = Number(offset) > 0
    ? Math.floor(Number(offset))
    : (Number(page) > 0 ? Math.floor(Number(page)) * safePageSize : 0);

  const queryParts = [];
  const cleanCats = Array.from(new Set((cpsids || []).map(normalizeCatId).filter(Boolean)));
  if (cleanCats.length > 0) {
    queryParts.push(`cpsids=${cleanCats.join('.')}`);
  }
  if (sfhParts.length > 0) {
    // Toppreise ignores ?p=N whenever sfh= is present; pagination uses o~<offset> inside sfh=.
    if (effectiveOffset > 0) {
      sfhParts.push(`o~${effectiveOffset}`);
    }
    queryParts.push(`sfh=${sfhParts.join('%2b')}`);
  } else if (Number(page) > 0) {
    queryParts.push(`p=${Math.floor(Number(page))}`);
  }

  const base = `${String(origin || 'https://www.toppreise.ch').replace(/\/+$/, '')}/produktsuche`;
  return queryParts.length > 0 ? `${base}?${queryParts.join('&')}` : base;
}

export function buildFetchPlan(profile, categoryCtx = {}, origin = 'https://www.toppreise.ch', opts = {}) {
  const norm = normalizeFeedProfile(profile);
  const hasCpsidsOverride = Array.isArray(opts?.cpsidsOverride);
  const resolved = hasCpsidsOverride
    ? {
        cpsids: Array.from(new Set(opts.cpsidsOverride.map(normalizeCatId).filter(Boolean))),
        excludedSubcatSlugs: opts?.excludedSubcatSlugsOverride instanceof Set ? opts.excludedSubcatSlugsOverride : new Set()
      }
    : resolveFeedCategories(norm, categoryCtx);
  const { cpsids, excludedSubcatSlugs } = resolved;
  const startPageByRating = opts?.startPageByRating || {};
  const startOffsetByRating = opts?.startOffsetByRating || {};
  const skipRatings = opts?.skipRatings instanceof Set
    ? opts.skipRatings
    : new Set(Array.isArray(opts?.skipRatings) ? opts.skipRatings : []);
  const pageSize = Number.isFinite(Number(opts?.pageSize)) && Number(opts.pageSize) > 0
    ? Math.floor(Number(opts.pageSize))
    : 24;
  const pagesCount = Number.isFinite(Number(opts?.pagesOverride)) && Number(opts.pagesOverride) > 0
    ? Math.floor(Number(opts.pagesOverride))
    : norm.pagesPerSource;
  const plan = [];
  for (const rating of norm.ratings) {
    if (skipRatings.has(rating)) continue;
    const rawStart = parseInt(startPageByRating[rating], 10);
    const startPage = Number.isFinite(rawStart) && rawStart > 0 ? rawStart : 0;
    const rawOffset = parseInt(startOffsetByRating[rating], 10);
    const startOffset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : startPage * pageSize;
    for (let idx = 0; idx < pagesCount; idx++) {
      const page = startPage + idx;
      const offset = startOffset + idx * pageSize;
      plan.push({
        rating,
        page,
        offset,
        pageSize,
        url: buildProduktsucheUrl({
          cpsids,
          rating,
          minPriceChf: norm.minPriceChf,
          maxPriceChf: norm.maxPriceChf,
          availability: norm.availability,
          minYear: norm.minYear,
          dealerId: norm.dealerId,
          sourceSort: norm.sourceSort,
          page,
          offset,
          pageSize,
          origin
        })
      });
    }
  }
  return { plan, cpsids, excludedSubcatSlugs };
}

export function matchesExcludedSubcatSlug(dataLink, excludedSubcatSlugs) {
  if (!dataLink || !excludedSubcatSlugs || excludedSubcatSlugs.size === 0) return false;
  const m = String(dataLink).match(/\/preisvergleich\/([^/?#]+)\//i);
  if (!m) return false;
  return excludedSubcatSlugs.has(m[1].toLowerCase());
}

export function mergeFetchedCards(batches) {
  const byPid = new Map();
  for (const batch of batches || []) {
    const rating = String(batch?.rating || '');
    for (const item of batch?.items || []) {
      const pid = item?.pid ? String(item.pid) : '';
      if (!pid) continue;
      const existing = byPid.get(pid);
      if (!existing) {
        const sources = rating ? [rating] : (Array.isArray(item.sources) ? [...item.sources] : []);
        byPid.set(pid, {
          ...item,
          pid,
          sources,
          isDoubleHit: sources.includes('2') && sources.includes('4')
        });
      } else {
        if (rating && !existing.sources.includes(rating)) {
          existing.sources.push(rating);
        }
        existing.isDoubleHit = existing.sources.includes('2') && existing.sources.includes('4');
      }
    }
  }
  return Array.from(byPid.values());
}
