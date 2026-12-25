/**
 * Bounded Price History Cache Contract
 * Provides in-memory LRU cache (default MAX_MEMORY_CACHE_ITEMS = 2000)
 * backed by IndexedDB (localStorage fallback) with configurable TTL and auto-pruning.
 */

import { analyzePriceTimeSeries, medianOf, pctDrop } from '../domain/price.js';
import { CONFIG } from '../state/config.js';
import { isShippingPriceActive } from '../page/adapter.js';
import { IDB_STORES, isIdbAvailable, idbGet, idbGetAllResult, idbPut, idbPutBatch, idbClear, idbPrune } from '../state/idb.js';

export const STATS_CACHE_PREFIX = 'tp_hist_v1_';
const STATS_DAY_MS = 86400000;
export const MAX_CACHE_BYTES = Math.round(2.5 * 1024 * 1024);

export function encodeTimeSeries(pts) {
  if (!Array.isArray(pts) || pts.length < 4) return pts;
  const t0 = pts[0]?.[0];
  if (!Number.isFinite(t0)) return pts;
  const s = [];
  let prevTs = t0 - STATS_DAY_MS;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const ts = p?.[0];
    const price = p?.[1];
    if (!Number.isFinite(ts) || !Number.isFinite(price)) return pts;
    const dt = ts - prevTs;
    const last = s[s.length - 1];
    if (dt === STATS_DAY_MS) {
      if (typeof last === 'number' && last === price) {
        s[s.length - 1] = [price, 2];
      } else if (Array.isArray(last) && last.length === 2 && last[0] === price) {
        last[1]++;
      } else {
        s.push(price);
      }
    } else {
      s.push([price, 1, dt]);
    }
    prevTs = ts;
  }
  return { rle: 1, t0, s };
}

export function decodeTimeSeries(stored) {
  if (!stored || Array.isArray(stored)) return stored;
  if (stored.rle !== 1 || !Number.isFinite(stored.t0) || !Array.isArray(stored.s)) return stored;
  let ts = stored.t0 - STATS_DAY_MS;
  const out = [];
  for (const item of stored.s) {
    if (typeof item === 'number') {
      ts += STATS_DAY_MS;
      out.push([ts, item]);
    } else if (Array.isArray(item)) {
      if (item.length === 2) {
        for (let k = 0; k < item[1]; k++) { ts += STATS_DAY_MS; out.push([ts, item[0]]); }
      } else if (item.length >= 3) {
        ts += item[2];
        out.push([ts, item[0]]);
      }
    }
  }
  return out;
}
const resolveShipping = v => (
  typeof v === 'boolean' ? v
    : (typeof v === 'string' ? v === 'shipping' : isShippingPriceActive())
);
export const statsKey = (productId, useShippingOverride) => {
  try { const s = resolveShipping(useShippingOverride); return `${STATS_CACHE_PREFIX}${productId}_${s ? 's' : 'p'}`; }
  catch { return `${STATS_CACHE_PREFIX}${productId}_p`; }
};
export const DEALER_CACHE_PREFIX = 'tp_dealer_v1_';
export const SHARED_CACHE_PREFIX = 'tp_shared_v1_';
export const ASIN_CACHE_PREFIX = 'tp_asin_v1_';
export const ALARM_CACHE_PREFIX = 'tp_alarm_v1_';
// Janitor-Funktionen (prune/count/clear) betreuen alle Prefixe: Händlerdaten,
// ASIN-Zuordnungen und Geteilt-Markierungen sind abgeleitete Produktdaten mit
// derselben TTL wie die Preishistorie. ALARM_CACHE_PREFIX bleibt bewusst
// ausserhalb (eigene Laufzeit 90–730 Tage; nur Ablaufdatum oder Voll-Reset).
const CACHE_PREFIXES = [STATS_CACHE_PREFIX, DEALER_CACHE_PREFIX, SHARED_CACHE_PREFIX, ASIN_CACHE_PREFIX];
export const MAX_MEMORY_CACHE_ITEMS = 2000;
let idbHistoryHydrated = false;
let idbHistoryCount = 0;

// Cross-tab + IDB bookkeeping. CONFIG is only read inside functions (this
// module loads before state/config.js in the bundle).
const CACHE_BC_NAME = 'tp_suite_cache_v1';
let cacheChannel = null;
let priceCacheChangeListener = null;
// Hoisted var (no initializer) so circular ESM registration never hits TDZ or resets to null.
var dealerCacheSyncListener;
var asinCacheSyncListener;
var alarmCacheSyncListener;
let hydratePromise = null;
let hydrateRetryTimer = null;
let touchFlushTimer = null;
const knownIdbKeys = new Set();
const pendingIdbReads = new Set();
const lastAccessMap = new Map();
const dirtyTouches = new Set();
const touchFlushedAt = new Map();
const TOUCH_FLUSH_MIN_MS = 30 * 60 * 1000;

export const isPriceCacheHydrated = () => idbHistoryHydrated;
export const isPriceCacheHydrating = () => hydratePromise !== null;

// localStorage key indexes: once IDB is hydrated, RAM-miss lookups must not
// probe localStorage per card. Re-scanned only when storage.length changes
// (or another tab fires a 'storage' event).
const lsStatsKeys = new Set();
let lsStatsLen = -1;
const sharedDealMem = new Map();
let sharedLsLen = -1;
const alarmMem = new Map();
let alarmLsLen = -1;
let storageListenerBound = false;
function bindStorageInvalidation() {
  if (storageListenerBound) return;
  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', () => { lsStatsLen = -1; sharedLsLen = -1; alarmLsLen = -1; });
      storageListenerBound = true;
    }
  } catch {}
}
function syncLsStatsIndex(storage) {
  if (!storage || storage.length === lsStatsLen) return;
  lsStatsKeys.clear();
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(STATS_CACHE_PREFIX)) lsStatsKeys.add(k);
    }
    lsStatsLen = storage.length;
  } catch { lsStatsLen = -1; }
}
function syncSharedDealsIndex(storage) {
  if (!storage || storage.length === sharedLsLen) return;
  sharedDealMem.clear();
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(SHARED_CACHE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(storage.getItem(k));
        if (parsed && typeof parsed === 'object') sharedDealMem.set(k.slice(SHARED_CACHE_PREFIX.length), parsed);
      } catch {}
    }
    sharedLsLen = storage.length;
  } catch { sharedLsLen = -1; }
}
function syncAlarmIndex(storage) {
  if (!storage || storage.length === alarmLsLen) return;
  alarmMem.clear();
  try {
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (!k || !k.startsWith(ALARM_CACHE_PREFIX)) continue;
      try {
        const parsed = JSON.parse(storage.getItem(k));
        if (parsed && typeof parsed === 'object') alarmMem.set(k.slice(ALARM_CACHE_PREFIX.length), parsed);
      } catch {}
    }
    alarmLsLen = storage.length;
  } catch { alarmLsLen = -1; }
}
export const hasKnownIdbKey = key => knownIdbKeys.has(key);
export function setPriceCacheChangeListener(fn) {
  priceCacheChangeListener = typeof fn === 'function' ? fn : null;
}
export function setDealerCacheSyncListener(fn) {
  dealerCacheSyncListener = typeof fn === 'function' ? fn : null;
}
export function setAsinCacheSyncListener(fn) {
  asinCacheSyncListener = typeof fn === 'function' ? fn : null;
}
export function setAlarmCacheSyncListener(fn) {
  alarmCacheSyncListener = typeof fn === 'function' ? fn : null;
}
const notifyPriceCacheChange = () => { try { priceCacheChangeListener?.(); } catch {} };
export function resetCacheHydrationForTesting() {
  idbHistoryHydrated = false;
  idbHistoryCount = 0;
  hydratePromise = null;
  if (hydrateRetryTimer) clearTimeout(hydrateRetryTimer);
  hydrateRetryTimer = null;
  if (touchFlushTimer) clearTimeout(touchFlushTimer);
  touchFlushTimer = null;
  knownIdbKeys.clear();
  pendingIdbReads.clear();
  lastAccessMap.clear();
  dirtyTouches.clear();
  touchFlushedAt.clear();
  lsStatsKeys.clear();
  lsStatsLen = -1;
  sharedDealMem.clear();
  sharedLsLen = -1;
  alarmMem.clear();
  alarmLsLen = -1;
}

// Negative entries expire fast (retry soon) — except "no shipping series"
// markers, whose answer is stable and shares the positive TTL.
export function cacheTtlMsFor(entry) {
  const hours = (entry?.unavailable && entry.noShippingSeries !== true)
    ? (CONFIG?.NEGATIVE_CACHE_HOURS || 2)
    : (CONFIG?.REAL_DEAL_CACHE_HOURS || 48);
  return hours * 3600 * 1000;
}

const activeBasisSuffix = () => { try { return resolveShipping(null) ? '_s' : '_p'; } catch { return '_p'; } };
const keyBasis = key => (typeof key === 'string' && (key.endsWith('_s') || key.endsWith('_p')) ? key.slice(-2) : '');
const rowAccess = row => Number(row?.a) || Number(row?.t) || Number(row?.v?.time) || 0;

function decodeEntryInPlace(entry) {
  if (entry?.timeSeries && !Array.isArray(entry.timeSeries)) entry.timeSeries = decodeTimeSeries(entry.timeSeries);
  return entry;
}

function getCacheChannel() {
  if (cacheChannel) return cacheChannel;
  try {
    const BC = typeof window !== 'undefined' ? globalThis.BroadcastChannel : null;
    if (typeof BC === 'function') {
      cacheChannel = new BC(CACHE_BC_NAME);
      cacheChannel.onmessage = ev => applyCacheBroadcast(ev?.data);
      cacheChannel.unref?.();
    }
  } catch {}
  return cacheChannel;
}
function broadcastCache(msg) {
  try { getCacheChannel()?.postMessage(msg); } catch {}
}

// Receiver side of the cross-tab channel (exported for tests).
export function applyCacheBroadcast(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'put' && msg.key && msg.entry) {
    const entry = decodeEntryInPlace({ ...msg.entry });
    if (!isCacheEntryFresh(entry, false)) return;
    lruSet(memoryCache, msg.key, ensureFreshAnalysis(entry));
    knownIdbKeys.add(msg.key);
    lastAccessMap.set(msg.key, Number(entry.time) || Date.now());
    idbHistoryCount = Math.max(idbHistoryCount, knownIdbKeys.size, memoryCache.size);
    notifyPriceCacheChange();
  } else if (msg.type === 'clear') {
    cacheGeneration++;
    memoryCache.clear();
    knownIdbKeys.clear();
    lastAccessMap.clear();
    dirtyTouches.clear();
    touchFlushedAt.clear();
    idbHistoryCount = 0;
    notifyPriceCacheChange();
  } else if (msg.type === 'recompute') {
    notifyPriceCacheChange();
  } else if (msg.type === 'shared' && msg.pid && msg.priceCents != null) {
    sharedDealMem.set(String(msg.pid), { time: Number(msg.time) || Date.now(), priceCents: msg.priceCents });
    notifyPriceCacheChange();
  } else if ((msg.type === 'dealer' || msg.type === 'dealer-del') && msg.pid) {
    try { dealerCacheSyncListener?.(msg); } catch {}
    notifyPriceCacheChange();
  } else if (msg.type === 'asin' && msg.pid) {
    try { asinCacheSyncListener?.(msg); } catch {}
  } else if (msg.type === 'alarm' && msg.pid && msg.entry) {
    alarmMem.set(String(msg.pid), msg.entry);
    try { alarmCacheSyncListener?.(msg); } catch {}
  } else if (msg.type === 'alarm-clear') {
    alarmMem.clear();
    alarmLsLen = -1;
    try { alarmCacheSyncListener?.(msg); } catch {}
  }
}

// TTL-aware, basis-aware, LRU-ordered disk prune (one atomic IDB tx).
export function pruneIdbHistory() {
  if (!isIdbAvailable()) return Promise.resolve(0);
  const activeSuffix = activeBasisSuffix();
  const accessOf = row => Math.max(lastAccessMap.get(row?.k) || 0, rowAccess(row));
  return idbPrune(IDB_STORES.HISTORY, {
    maxEntries: CONFIG?.CACHE_DISK_LIMIT ?? 2000,
    timeField: 't',
    keyField: 'k',
    isExpired: (row, now) => {
      const ts = Number(row?.v?.time) || Number(row?.t) || 0;
      return !row?.v || !ts || now - ts >= cacheTtlMsFor(row.v);
    },
    evictOrder: (a, b) => {
      const aAlt = keyBasis(a?.k) && keyBasis(a.k) !== activeSuffix;
      const bAlt = keyBasis(b?.k) && keyBasis(b.k) !== activeSuffix;
      if (aAlt !== bAlt) return aAlt ? -1 : 1;
      return accessOf(a) - accessOf(b);
    },
    onDeleted: keys => {
      for (const k of keys) {
        knownIdbKeys.delete(k);
        lastAccessMap.delete(k);
        dirtyTouches.delete(k);
        touchFlushedAt.delete(k);
      }
      idbHistoryCount = Math.max(knownIdbKeys.size, memoryCache.size);
    }
  }).then(removed => {
    idbHistoryCount = Math.max(knownIdbKeys.size, memoryCache.size);
    return removed;
  }).catch(() => 0);
}

function scheduleTouchFlush() {
  if (touchFlushTimer) return;
  touchFlushTimer = setTimeout(() => {
    touchFlushTimer = null;
    const rows = [];
    for (const k of dirtyTouches) {
      const e = memoryCache.get(k);
      if (e && !e.unavailable) rows.push({ k, v: serializeStatsForDisk(e), t: e.time, a: lastAccessMap.get(k) || Date.now() });
    }
    dirtyTouches.clear();
    if (rows.length) idbPutBatch(IDB_STORES.HISTORY, rows);
  }, 3000);
  touchFlushTimer.unref?.();
}
function touchAccess(key) {
  const now = Date.now();
  lastAccessMap.set(key, now);
  if (!isIdbAvailable() || !knownIdbKeys.has(key)) return;
  if (now - (touchFlushedAt.get(key) ?? 0) < TOUCH_FLUSH_MIN_MS) return;
  touchFlushedAt.set(key, now);
  dirtyTouches.add(key);
  scheduleTouchFlush();
}

export function ensurePriceCacheHydrated() {
  if (!isIdbAvailable()) return Promise.resolve(0);
  if (idbHistoryHydrated) return Promise.resolve(idbHistoryCount);
  if (!hydratePromise) {
    hydratePromise = hydratePriceCacheFromIdb().finally(() => { hydratePromise = null; });
  }
  return hydratePromise;
}

export async function hydratePriceCacheFromIdb() {
  if (!isIdbAvailable()) return 0;
  getCacheChannel();
  try {
    const res = await idbGetAllResult(IDB_STORES.HISTORY);
    if (!res.ok) {
      // Open/tx failure is not an empty store: stay un-hydrated and retry once.
      if (!hydrateRetryTimer) {
        hydrateRetryTimer = setTimeout(() => {
          hydrateRetryTimer = null;
          ensurePriceCacheHydrated().then(n => { if (n > 0) notifyPriceCacheChange(); }).catch(() => {});
        }, 1500);
        hydrateRetryTimer.unref?.();
      }
      return 0;
    }
    // Entries written/verified before hydration landed must stay MRU.
    const preExisting = Array.from(memoryCache.entries());
    const activeSuffix = activeBasisSuffix();
    const rows = res.rows;
    // Lowest priority first so lruSet keeps the best rows when over the RAM cap:
    // inactive basis before active, then oldest access first.
    rows.sort((a, b) => {
      const aAlt = keyBasis(a?.k) && keyBasis(a.k) !== activeSuffix ? 0 : 1;
      const bAlt = keyBasis(b?.k) && keyBasis(b.k) !== activeSuffix ? 0 : 1;
      return (aAlt - bAlt) || (rowAccess(a) - rowAccess(b));
    });
    let loaded = 0;
    for (const row of rows) {
      if (!row?.k || !row?.v) continue;
      const entry = decodeEntryInPlace({ ...row.v });
      if (!isCacheEntryFresh(entry, false)) continue;
      const fresh = ensureFreshAnalysis(entry);
      knownIdbKeys.add(row.k);
      lastAccessMap.set(row.k, rowAccess(row) || Number(entry.time) || 0);
      if (!memoryCache.has(row.k)) {
        lruSet(memoryCache, row.k, fresh);
      }
      loaded++;
    }
    for (const [k, v] of preExisting) lruSet(memoryCache, k, v);
    idbHistoryHydrated = true;
    idbHistoryCount = loaded;
    bindStorageInvalidation();
    syncLsStatsIndex(resolveStorage(null));
    pruneIdbHistory();
    return loaded;
  } catch {
    return 0;
  }
}

// Read-through for RAM-evicted keys that are still fresh on disk.
export async function hydrateKeyFromIdb(key) {
  if (!key || !isIdbAvailable()) return null;
  const row = await idbGet(IDB_STORES.HISTORY, key);
  if (!row?.v) { knownIdbKeys.delete(key); return null; }
  const entry = decodeEntryInPlace({ ...row.v });
  if (!isCacheEntryFresh(entry, false)) { knownIdbKeys.delete(key); return null; }
  const fresh = ensureFreshAnalysis(entry);
  lruSet(memoryCache, key, fresh);
  lastAccessMap.set(key, Date.now());
  return fresh;
}

export function lruSet(map, key, val, cap = (CONFIG?.CACHE_MEMORY_LIMIT ?? MAX_MEMORY_CACHE_ITEMS)) {
  map.delete(key);
  map.set(key, val);
  const limit = Math.max(0, Number.isFinite(cap) ? cap : MAX_MEMORY_CACHE_ITEMS);
  while (map.size > limit && map.size > 0) map.delete(map.keys().next().value);
}

export function trimMemoryCache(cap = (CONFIG?.CACHE_MEMORY_LIMIT ?? MAX_MEMORY_CACHE_ITEMS)) {
  const limit = Math.max(0, Number.isFinite(cap) ? cap : MAX_MEMORY_CACHE_ITEMS);
  while (memoryCache.size > limit && memoryCache.size > 0) {
    memoryCache.delete(memoryCache.keys().next().value);
  }
}

export const memoryCache = new Map();
// Default-arg `window.localStorage` access itself can throw (blocked
// third-party storage); resolve lazily inside a guard so persistence
// absence only disables disk, never the in-memory LRU.
const resolveStorage = s => { try { return s ?? (typeof window !== 'undefined' ? window.localStorage : null); } catch { return null; } };

let statsWriteCount = 0;
// Stale-write guard: every clear/reset/route invalidation bumps the
// generation; in-flight fetches capture it before network I/O and their
// writes no-op when a clear landed mid-flight (reset-during-pending).
let cacheGeneration = 0;
export const currentCacheGen = () => cacheGeneration;
export const bumpCacheGeneration = () => { cacheGeneration++; };
export function currentMedianSig(horizonDays = CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS) {
  return `${horizonDays}|v2`;
}
export function ensureFreshAnalysis(entry) {
  if (!entry || entry.unavailable || entry.medianSig === currentMedianSig()) return entry;
  const src = fullSeries(entry);
  if (!Array.isArray(src)) return entry;
  try {
    const fresh = analyzePriceTimeSeries(src, entry.anchorPrice ?? null, CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS);
    if (fresh) return { ...entry, ...fresh, time: entry.time, medianSig: currentMedianSig() };
  } catch {}
  return entry;
}
export function fullSeries(entry) {
  if (!entry) return null;
  if (Array.isArray(entry.rawTimeSeries)) return entry.rawTimeSeries;
  const decoded = decodeTimeSeries(entry.timeSeries);
  const base = Array.isArray(decoded) ? decoded : null;
  if (!base) return null;
  const extra = Array.isArray(entry.filteredOutliers)
    ? entry.filteredOutliers
        .map(o => (Array.isArray(o) ? o : [o?.timestamp ?? o?.[0], o?.price ?? o?.[1]]))
        .filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]))
    : [];
  if (!extra.length) return base;
  return [...base, ...extra].sort((a, b) => a[0] - b[0]);
}
export function isCacheEntryFresh(parsed, ignoreNegativeCache = false) {
  if (!parsed) return false;
  const ageMs = Date.now() - (parsed.time || 0);

  if (parsed.unavailable && ignoreNegativeCache) return false;
  return ageMs < cacheTtlMsFor(parsed);
}
export const hasUsablePriceStats = stats => !!stats && !stats.unavailable && (Number.isFinite(stats?.tiefstpreis) ? stats.tiefstpreis > 0 : Number.isFinite(stats?.medianPrice) && stats.medianPrice > 0);

function serializeStatsForDisk(entry) {
  if (!entry || entry.unavailable) return entry;
  const encodedSeries = Array.isArray(entry.timeSeries) ? encodeTimeSeries(entry.timeSeries) : entry.timeSeries;
  return {
    ...entry,
    ...(encodedSeries !== undefined ? { timeSeries: encodedSeries } : {}),
    rawTimeSeries: undefined
  };
}

export function safeStorageSet(storage, key, val) {
  if (!storage) return false;
  try {
    storage.setItem(key, val);
    return true;
  } catch (e) {
    if (e?.name === 'QuotaExceededError' || e?.code === 22) {
      try {
        prunePriceStatsCache(storage, true);
        storage.setItem(key, val);
        return true;
      } catch {}
    }
    return false;
  }
}

export function prunePriceStatsCache(storage = null, forceEvict = false) {
  storage = resolveStorage(storage);
  if (!storage) return;
  try {
    const now = Date.now();
    const maxAgeMs = 14 * 24 * 3600 * 1000;
    const realTtlMs = (CONFIG?.REAL_DEAL_CACHE_HOURS || 48) * 3600 * 1000;
    const diskLimit = CONFIG?.CACHE_DISK_LIMIT ?? 2000;
    const negTtlMs = (CONFIG?.NEGATIVE_CACHE_HOURS || 2) * 3600 * 1000;
    const entries = [];
    const keysToRemove = [];
    let totalBytes = 0;
    const activeSuffix = activeBasisSuffix();

    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && CACHE_PREFIXES.some(p => key.startsWith(p))) {
        try {
          const raw = storage.getItem(key) || '';
          const fastTime = raw.match(/^\{"time":(\d+)/);
          const itemTime = fastTime ? Number(fastTime[1]) : (JSON.parse(raw || '{}').time || 0);
          const age = now - itemTime;
          const isUnavailable = raw.includes('"unavailable":true');
          const isNoShipSeries = raw.includes('"noShippingSeries":true');
          if (!itemTime || age > maxAgeMs || (isUnavailable && !isNoShipSeries && age > negTtlMs)) {
            keysToRemove.push(key);
          } else {
            const bytes = (key.length + raw.length) * 2;
            totalBytes += bytes;
            entries.push({ key, time: itemTime, age, bytes, isShared: key.startsWith(SHARED_CACHE_PREFIX), isAlt: key.startsWith(STATS_CACHE_PREFIX) && !!keyBasis(key) && keyBasis(key) !== activeSuffix });
          }
        } catch (e) {
          keysToRemove.push(key);
        }
      } else if (key && key.startsWith(ALARM_CACHE_PREFIX)) {
        try {
          const parsed = JSON.parse(storage.getItem(key) || 'null');
          if (!isAlarmRecordActive(parsed, now)) keysToRemove.push(key);
        } catch {
          keysToRemove.push(key);
        }
      }
    }

    keysToRemove.forEach(k => storage.removeItem(k));
    lsStatsLen = -1;
    sharedLsLen = -1;
    alarmLsLen = -1;

    let active = entries;
    if (totalBytes > MAX_CACHE_BYTES && active.length > 0) {
      const targetBytes = Math.round(MAX_CACHE_BYTES * 0.8);
      const evicted = new Set();
      // 1) Evict non-shared entries past REAL_DEAL_CACHE_HOURS oldest-first
      const byEvict = (a, b) => (Number(b.isAlt) - Number(a.isAlt)) || (a.time - b.time);
      const stale = active.filter(e => !e.isShared && e.age > realTtlMs).sort(byEvict);
      for (const e of stale) {
        if (totalBytes <= targetBytes) break;
        storage.removeItem(e.key);
        evicted.add(e.key);
        totalBytes -= e.bytes;
      }
      // 2) If still over ceiling, evict oldest entries regardless of age
      if (totalBytes > targetBytes) {
        const rest = active.filter(e => !evicted.has(e.key)).sort(byEvict);
        for (const e of rest) {
          if (totalBytes <= targetBytes) break;
          storage.removeItem(e.key);
          evicted.add(e.key);
          totalBytes -= e.bytes;
        }
      }
      if (evicted.size > 0) active = active.filter(e => !evicted.has(e.key));
    }

    const evictOrder = (a, b) => (Number(b.isAlt) - Number(a.isAlt)) || (a.time - b.time);
    if (forceEvict && active.length > 0) {
      active.sort(evictOrder);
      const evictCount = Math.max(1, Math.ceil(active.length * 0.25));
      active.slice(0, evictCount).forEach(e => storage.removeItem(e.key));
    } else if (active.length > diskLimit) {
      active.sort(evictOrder);
      const target = Math.max(50, Math.round(diskLimit * 0.8));
      active.slice(0, Math.max(0, active.length - target)).forEach(e => storage.removeItem(e.key));
    }
  } catch (e) {}
}

export function getCachedPriceStats(productId, ignoreNegativeCache = false, storage = null, useShippingOverride = null) {
  if (!productId) return null;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const targetShipping = resolveShipping(useShippingOverride);
  const isModeMatch = entry => {
    if (typeof entry?.isShippingPrice !== 'boolean') return true;
    try {
      return entry.isShippingPrice === targetShipping;
    } catch (e) { return true; }
  };
  try {
    const key = statsKey(productId, targetShipping);
    if (memoryCache.has(key)) {
      const memData = memoryCache.get(key);
      if (isCacheEntryFresh(memData, ignoreNegativeCache)) {
        if (!isModeMatch(memData)) {
          memoryCache.delete(key);
        } else {
          const fresh = ensureFreshAnalysis(memData);
          lruSet(memoryCache, key, fresh);
          touchAccess(key);
          return fresh;
        }
      } else {
        memoryCache.delete(key);
      }
    }

    // Hydrated IDB + no matching localStorage key: skip both probes entirely.
    let skipLs = false;
    if (!explicitStorage && idbHistoryHydrated && storage) {
      syncLsStatsIndex(storage);
      skipLs = lsStatsLen >= 0 && !lsStatsKeys.has(key) && !lsStatsKeys.has(STATS_CACHE_PREFIX + productId);
    }
    let raw = skipLs ? null : storage?.getItem(key);
    let migratedLegacy = false;
    if (!raw && !skipLs) {
      try {
        const legacyKey = STATS_CACHE_PREFIX + productId;
        const legacy = storage?.getItem(legacyKey);
        if (legacy) {
          let parsedLegacy = null;
          try { parsedLegacy = JSON.parse(legacy); } catch {}
          if (parsedLegacy && isCacheEntryFresh(parsedLegacy, ignoreNegativeCache) && isModeMatch(parsedLegacy)) {
            raw = legacy;
            migratedLegacy = true;
            try { storage?.removeItem(legacyKey); } catch {}
          } else if (!parsedLegacy || !isCacheEntryFresh(parsedLegacy, ignoreNegativeCache)) {
            try { storage?.removeItem(legacyKey); } catch {}
          }
        }
      } catch {}
    }
    if (!raw) {
      // RAM-evicted but still fresh on disk: async read-through, repaint on landing.
      if (!explicitStorage && isIdbAvailable() && knownIdbKeys.has(key) && !pendingIdbReads.has(key)) {
        pendingIdbReads.add(key);
        hydrateKeyFromIdb(key)
          .then(found => { if (found) notifyPriceCacheChange(); })
          .catch(() => {})
          .finally(() => pendingIdbReads.delete(key));
      }
      return null;
    }
    let parsed = JSON.parse(raw);
    if (parsed?.timeSeries && !Array.isArray(parsed.timeSeries)) {
      parsed.timeSeries = decodeTimeSeries(parsed.timeSeries);
    }

    if (isCacheEntryFresh(parsed, ignoreNegativeCache)) {
      if (!isModeMatch(parsed)) { try { storage?.removeItem(key); } catch (e) {} return null; }
      const prevSig = parsed.medianSig;
      parsed = ensureFreshAnalysis(parsed);
      lruSet(memoryCache, key, parsed);
      if (migratedLegacy || parsed.medianSig !== prevSig) {
        safeStorageSet(storage, key, JSON.stringify(serializeStatsForDisk(parsed)));
      }
      return parsed;
    }
  } catch (e) {}
  return null;
}

export function setCachedPriceStats(productId, stats, isUnavailable = false, storage = null, useShippingOverride, expectedGen = null) {
  if (!productId) return;
  if (expectedGen !== null && expectedGen !== cacheGeneration) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const key = statsKey(productId, useShippingOverride);
  if (!isUnavailable && stats && !stats.medianPrice) {
    if (memoryCache.has(key)) {
      const prev = memoryCache.get(key);
      if (prev && !prev.unavailable && prev.medianPrice && isCacheEntryFresh(prev)) return;
    } else if (storage) {
      try {
        const raw = storage.getItem(key);
        if (raw) {
          const prev = JSON.parse(raw);
          if (prev && !prev.unavailable && prev.medianPrice && isCacheEntryFresh(prev)) {
            return;
          }
        }
      } catch {}
    }
  }
  const s = resolveShipping(useShippingOverride);
  const { time: _t, medianSig: _m, ...rest } = stats || {};
  const payload = isUnavailable
    ? { time: Date.now(), unavailable: true, isShippingPrice: s, ...(stats?.noShippingSeries ? { noShippingSeries: true } : null) }
    : { time: Date.now(), medianSig: currentMedianSig(), ...rest };

  lruSet(memoryCache, key, payload);
  lastAccessMap.set(key, payload.time);

  const persistPayload = serializeStatsForDisk(payload);
  statsWriteCount++;
  const useIdb = !explicitStorage && isIdbAvailable();
  if (useIdb) {
    const writeGen = cacheGeneration;
    knownIdbKeys.add(key);
    dirtyTouches.delete(key);
    idbHistoryCount = Math.max(idbHistoryCount, knownIdbKeys.size, memoryCache.size);
    broadcastCache({ type: 'put', key, entry: persistPayload });
    // localStorage copy is dropped only after IDB commits; a failed write
    // falls back to localStorage instead of silently losing the entry.
    idbPut(IDB_STORES.HISTORY, { k: key, v: persistPayload, t: payload.time, a: payload.time })
      .then(res => {
        if (writeGen !== cacheGeneration) return;
        if (res !== null) {
          try { storage?.removeItem?.(key); } catch {}
          lsStatsKeys.delete(key);
          lsStatsLen = storage?.length ?? -1;
        } else {
          knownIdbKeys.delete(key);
          safeStorageSet(storage, key, JSON.stringify(persistPayload));
          lsStatsLen = -1;
        }
      })
      .catch(() => {});
    if (statsWriteCount === 1 && storage) {
      prunePriceStatsCache(storage);
    }
    if (statsWriteCount % 50 === 0) {
      pruneIdbHistory();
    }
    return;
  }
  const diskLimit = CONFIG?.CACHE_DISK_LIMIT ?? 2000;
  if (statsWriteCount === 1 || (statsWriteCount % 25 === 0 && (storage?.length ?? 0) > Math.max(20, Math.round(diskLimit * 0.8)))) {
    prunePriceStatsCache(storage);
  }
  safeStorageSet(storage, key, JSON.stringify(persistPayload));
}

export function countCachedPriceStats(storage = null) {
  let count = 0;
  const explicitStorage = storage !== null;
  storage = resolveStorage(storage);
  try {
    if (storage) {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        // Geteilt-Markierungen sind keine gecachten Preise: Label zählt nur Historie + Händler.
        if (key && [STATS_CACHE_PREFIX, DEALER_CACHE_PREFIX].some(p => key.startsWith(p))) {
          count++;
        }
      }
    }
  } catch (e) {}
  if (!explicitStorage && idbHistoryHydrated) {
    return Math.max(count, idbHistoryCount, memoryCache.size);
  }
  return count;
}


export function clearPriceStatsCache(storage = null, onlyPrefixes = null) {
  const explicitStorage = storage !== null;
  const prefixes = Array.isArray(onlyPrefixes) && onlyPrefixes.length > 0 ? onlyPrefixes : CACHE_PREFIXES;
  let prevIdbCount = 0;
  if (prefixes.includes(STATS_CACHE_PREFIX)) {
    if (!explicitStorage && isIdbAvailable()) {
      prevIdbCount = Math.max(idbHistoryCount, memoryCache.size);
    }
    cacheGeneration++;
    memoryCache.clear();
    knownIdbKeys.clear();
    lastAccessMap.clear();
    dirtyTouches.clear();
    touchFlushedAt.clear();
    pendingIdbReads.clear();
    lsStatsKeys.clear();
    lsStatsLen = -1;
    if (touchFlushTimer) { clearTimeout(touchFlushTimer); touchFlushTimer = null; }
    if (!explicitStorage && isIdbAvailable()) {
      idbHistoryCount = 0;
      idbClear(IDB_STORES.HISTORY);
      broadcastCache({ type: 'clear' });
    }
  }
  storage = resolveStorage(storage);
  sharedDealMem.clear();
  sharedLsLen = -1;
  lsStatsLen = -1;
  let lsStatsRemoved = 0;
  let lsOtherRemoved = 0;
  try {
    if (storage) {
      const keysToRemove = [];
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key && prefixes.some(p => key.startsWith(p))) {
          keysToRemove.push(key);
        }
      }
      for (const k of keysToRemove) {
        if (k.startsWith(STATS_CACHE_PREFIX)) lsStatsRemoved++;
        else lsOtherRemoved++;
        storage.removeItem(k);
      }
    }
  } catch (e) {}
  return lsOtherRemoved + Math.max(lsStatsRemoved, prevIdbCount);
}

// Horizon-Wechsel ohne Netz: jede gecachte Analyse trägt ihre Rohserie
// (timeSeries) — der Median wird lokal für den neuen Horizont neu gerechnet.
// `time` bleibt unangetastet, Einträge bleiben fresh, kein Refetch.
// Serienlose Einträge (Fallback/negativ) werden übersprungen.
export function recomputeCachedMedians(horizonDays, storage = null, { horizonOnly = false } = {}) {
  let count = 0;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const useIdb = !explicitStorage && isIdbAvailable();
  const sig = currentMedianSig(horizonDays);
  const nowMs = Date.now();
  const hDays = typeof horizonDays === 'number' ? horizonDays : (typeof CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS === 'number' ? CONFIG.BESTPREISE_MEDIAN_HORIZON_DAYS : 365);

  const rewriteHorizonOnly = entry => {
    const pts = decodeTimeSeries(entry?.timeSeries);
    if (!Array.isArray(pts) || pts.length === 0) return null;
    let windowPrices;
    let medianFallback = false;
    if (hDays > 0) {
      const cutoff = nowMs - hDays * STATS_DAY_MS;
      const wp = pts.filter(p => p[0] >= cutoff);
      if (wp.length >= 3) {
        windowPrices = wp.map(p => p[1]);
      } else {
        windowPrices = pts.map(p => p[1]);
        medianFallback = true;
      }
    } else {
      windowPrices = pts.map(p => p[1]);
    }
    const sorted = windowPrices.sort((a, b) => a - b);
    const medianPrice = Math.round(medianOf(sorted) * 100) / 100;
    const curr = (typeof entry.anchorPrice === 'number' && entry.anchorPrice > 0) ? entry.anchorPrice : pts[pts.length - 1][1];
    const realDiscountVsMedian = (medianPrice > curr) ? pctDrop(medianPrice, curr) : 0;
    return { ...entry, medianPrice, medianFallback, horizonDays: hDays, realDiscountVsMedian, time: entry.time, medianSig: sig };
  };

  const rewrite = entry => {
    if (horizonOnly) return rewriteHorizonOnly(entry);
    const src = fullSeries(entry);
    if (!Array.isArray(src)) return null;
    const fresh = analyzePriceTimeSeries(src, entry?.anchorPrice ?? null, hDays);
    if (!fresh) return null;
    return { ...entry, ...fresh, time: entry.time, medianSig: sig, ...(entry.rawTimeSeries && fresh.rawTimeSeries === undefined ? { rawTimeSeries: entry.rawTimeSeries } : {}) };
  };

  const pendingIdbRows = [];
  for (const [cacheKey, entry] of memoryCache) {
    const next = rewrite(entry);
    if (!next) continue;
    memoryCache.set(cacheKey, next);
    const persistPayload = serializeStatsForDisk(next);
    if (useIdb) {
      pendingIdbRows.push({ k: cacheKey, v: persistPayload, t: next.time, a: lastAccessMap.get(cacheKey) || next.time });
    } else {
      safeStorageSet(storage, cacheKey, JSON.stringify(persistPayload));
    }
    count++;
  }
  if (pendingIdbRows.length) {
    idbPutBatch(IDB_STORES.HISTORY, pendingIdbRows);
  }
  if (useIdb && count > 0) broadcastCache({ type: 'recompute', horizonDays: hDays });
  return count;
}

// Händlername + Angebotslink pro Produkt, je Preisbasis (p/s-Slot): wird beim
// 🏬-Klick zusammen mit dem Produktseiten-Fetch geschrieben und überlebt so
// Reloads — gleiche TTL wie die Preishistorie (REAL_DEAL_CACHE_HOURS).
let dealerCacheInvalidateListener = null;
export function setDealerCacheInvalidateListener(fn) {
  dealerCacheInvalidateListener = typeof fn === 'function' ? fn : null;
}

export function deleteCachedDealer(productId, storage = null) {
  if (!productId) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  try { storage?.removeItem(DEALER_CACHE_PREFIX + productId); } catch {}
  try { dealerCacheInvalidateListener?.(String(productId)); } catch {}
  if (!explicitStorage) broadcastCache({ type: 'dealer-del', pid: String(productId) });
}

export function getCachedDealer(productId, useShipping, storage = null) {
  if (!productId) return null;
  storage = resolveStorage(storage);
  try {
    const raw = storage?.getItem(DEALER_CACHE_PREFIX + productId);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const entry = useShipping ? parsed?.s : parsed?.p;
    if (!entry?.dealer) return null;
    // Per-slot expiry; legacy entries carry top-level time only.
    const slotTime = entry.time ?? parsed?.time ?? 0;
    if (!isCacheEntryFresh({ time: slotTime })) return null;
    return { dealer: entry.dealer, url: entry.url || '', offers: entry.offers || 0, totalOffers: entry.totalOffers || 0 };
  } catch (e) {}
  return null;
}

export function setCachedDealer(productId, useShipping, dealer, url, storage = null, offers = 0, totalOffers = 0) {
  if (!productId || !dealer) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  try {
    let prev = {};
    try { prev = JSON.parse(storage?.getItem(DEALER_CACHE_PREFIX + productId) || '{}'); } catch (e) { /* korrupt: neu schreiben */ }
    const slot = useShipping ? 's' : 'p';
    const prevSlot = (prev && typeof prev[slot] === 'object' && prev[slot] !== null) ? prev[slot] : {};
    const now = Date.now();
    const slotEntry = { ...prevSlot, dealer, url: url || '', offers: Number.isFinite(+offers) ? Math.round(+offers) : 0, totalOffers: Number.isFinite(+totalOffers) ? Math.round(+totalOffers) : 0, time: now };
    const next = { ...prev, time: now, [slot]: slotEntry };
    safeStorageSet(storage, DEALER_CACHE_PREFIX + productId, JSON.stringify(next));
    if (!explicitStorage) broadcastCache({ type: 'dealer', pid: String(productId), useShipping: !!useShipping, entry: slotEntry });
  } catch (e) {}
}

export function getCachedAmazonOffer(productId, storage = null) {
  if (!productId) return { hit: false, checked: false, dealer: '', url: '', product: 0, shipping: 0 };
  storage = resolveStorage(storage);
  try {
    const raw = storage?.getItem(DEALER_CACHE_PREFIX + productId);
    if (!raw) return { hit: false, checked: false, dealer: '', url: '', product: 0, shipping: 0 };
    const parsed = JSON.parse(raw);
    const amz = parsed?.amz;
    if (!amz || typeof amz !== 'object') return { hit: false, checked: false, dealer: '', url: '', product: 0, shipping: 0 };
    const slotTime = amz.time ?? parsed?.time ?? 0;
    if (!isCacheEntryFresh({ time: slotTime })) return { hit: false, checked: false, dealer: '', url: '', product: 0, shipping: 0 };
    return {
      hit: true,
      checked: Boolean(amz.checked),
      dealer: typeof amz.dealer === 'string' ? amz.dealer : '',
      url: typeof amz.url === 'string' ? amz.url : '',
      product: Number.isFinite(+amz.product) && +amz.product > 0 ? +amz.product : 0,
      shipping: Number.isFinite(+amz.shipping) && +amz.shipping > 0 ? +amz.shipping : 0
    };
  } catch (e) {}
  return { hit: false, checked: false, dealer: '', url: '', product: 0, shipping: 0 };
}

export function setCachedAmazonOffer(productId, amazonOffer, storage = null) {
  if (!productId || !amazonOffer || typeof amazonOffer !== 'object') return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  try {
    let prev = {};
    try { prev = JSON.parse(storage?.getItem(DEALER_CACHE_PREFIX + productId) || '{}'); } catch (e) { /* korrupt: neu schreiben */ }
    const now = Date.now();
    const amzEntry = {
      checked: Boolean(amazonOffer.checked),
      dealer: typeof amazonOffer.dealer === 'string' ? amazonOffer.dealer : '',
      url: typeof amazonOffer.url === 'string' ? amazonOffer.url : '',
      product: Number.isFinite(+amazonOffer.product) && +amazonOffer.product > 0 ? +amazonOffer.product : 0,
      shipping: Number.isFinite(+amazonOffer.shipping) && +amazonOffer.shipping > 0 ? +amazonOffer.shipping : 0,
      time: now
    };
    const next = { ...prev, time: Math.max(Number(prev?.time) || 0, now), amz: amzEntry };
    safeStorageSet(storage, DEALER_CACHE_PREFIX + productId, JSON.stringify(next));
    if (!explicitStorage) broadcastCache({ type: 'dealer', pid: String(productId), amz: amzEntry });
  } catch (e) {}
}

// Geteilt-Markierung pro Produkt+Preis: pid + Preis-Cents als Identität, damit
// eine Preisänderung die Markierung löst und der Deal neu scharf wird.
// TTL via isCacheEntryFresh (REAL_DEAL_CACHE_HOURS); clear/prune laufen über
// CACHE_PREFIXES mit — kein eigener Lifecycle.
export function getSharedDeal(productId, priceCents, storage = null) {
  if (!productId) return false;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  if (!explicitStorage && storage) {
    bindStorageInvalidation();
    syncSharedDealsIndex(storage);
    const mem = sharedDealMem.get(String(productId));
    return !!mem && isCacheEntryFresh(mem) && mem.priceCents === priceCents;
  }
  try {
    const raw = storage?.getItem(SHARED_CACHE_PREFIX + productId);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return isCacheEntryFresh(parsed) && parsed.priceCents === priceCents;
  } catch (e) {}
  return false;
}

export function setSharedDeal(productId, priceCents, storage = null) {
  if (!productId || priceCents == null) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const entry = { time: Date.now(), priceCents };
  if (!explicitStorage && storage) { bindStorageInvalidation(); syncSharedDealsIndex(storage); }
  safeStorageSet(storage, SHARED_CACHE_PREFIX + productId, JSON.stringify(entry));
  if (!explicitStorage && storage) {
    sharedDealMem.set(String(productId), entry);
    sharedLsLen = storage.length;
  }
  if (!explicitStorage) broadcastCache({ type: 'shared', pid: String(productId), priceCents, time: entry.time });
}

// Gesetzte Preisalarme pro Produkt-ID: eigene Laufzeit (90–730 Tage) statt
// 48h-Cache-TTL; bleibt bei Preisänderungen und regulärem "Cache leeren"
// erhalten und wird erst bei Ablauf oder "Alle Daten löschen" entfernt.
function isAlarmRecordActive(entry, now = Date.now()) {
  if (!entry || typeof entry !== 'object') return false;
  const time = Number(entry.time);
  const days = Number(entry.durationDays);
  if (!Number.isFinite(time) || time <= 0 || !Number.isFinite(days) || days <= 0) return false;
  return now < time + days * STATS_DAY_MS;
}

export function getAlarmRecord(productId, storage = null) {
  if (!productId) return null;
  const pidKey = String(productId);
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  if (!explicitStorage && storage) {
    bindStorageInvalidation();
    syncAlarmIndex(storage);
    const mem = alarmMem.get(pidKey);
    return isAlarmRecordActive(mem) ? mem : null;
  }
  try {
    const raw = storage?.getItem(ALARM_CACHE_PREFIX + pidKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return isAlarmRecordActive(parsed) ? parsed : null;
  } catch (e) {}
  return null;
}

export function setAlarmRecord(productId, { targetPriceCents = 0, targetPct = 0, durationDays = 730 } = {}, storage = null) {
  if (!productId) return null;
  const pidKey = String(productId);
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const durNum = Number(durationDays);
  const cleanDur = Number.isFinite(durNum) && durNum > 0 ? durNum : 730;
  const cleanPrice = Number.isFinite(Number(targetPriceCents)) && Number(targetPriceCents) > 0
    ? Math.round(Number(targetPriceCents))
    : 0;
  const cleanPct = Number.isFinite(Number(targetPct)) && Number(targetPct) > 0
    ? Math.round(Number(targetPct))
    : 0;
  const entry = {
    time: Date.now(),
    targetPriceCents: cleanPrice,
    targetPct: cleanPct,
    durationDays: cleanDur
  };
  if (!explicitStorage && storage) { bindStorageInvalidation(); syncAlarmIndex(storage); }
  safeStorageSet(storage, ALARM_CACHE_PREFIX + pidKey, JSON.stringify(entry));
  if (!explicitStorage && storage) {
    alarmMem.set(pidKey, entry);
    alarmLsLen = storage.length;
  }
  if (!explicitStorage) broadcastCache({ type: 'alarm', pid: pidKey, entry });
  return entry;
}

export function clearAlarmRecords(storage = null) {
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  alarmMem.clear();
  alarmLsLen = -1;
  let removed = 0;
  try {
    if (storage) {
      const keysToRemove = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith(ALARM_CACHE_PREFIX)) keysToRemove.push(k);
      }
      for (const k of keysToRemove) {
        storage.removeItem(k);
        removed++;
      }
      alarmLsLen = storage.length;
    }
  } catch (e) {}
  if (!explicitStorage) broadcastCache({ type: 'alarm-clear' });
  return removed;
}

export function getCachedAsinState(productId, storage = null) {
  if (!productId) return { hit: false, asin: null, unavailable: false, domain: '' };
  storage = resolveStorage(storage);
  try {
    const raw = storage?.getItem(ASIN_CACHE_PREFIX + productId);
    if (!raw) return { hit: false, asin: null, unavailable: false, domain: '' };
    const entry = JSON.parse(raw);
    if (entry?.asin && isCacheEntryFresh({ time: entry.time ?? 0 })) {
      return { hit: true, asin: entry.asin, unavailable: false, domain: typeof entry.domain === 'string' ? entry.domain : '' };
    }
    if (entry?.unavailable === true && isCacheEntryFresh(entry)) {
      return { hit: true, asin: null, unavailable: true, domain: '' };
    }
  } catch (e) {}
  return { hit: false, asin: null, unavailable: false, domain: '' };
}

export function getCachedAsin(productId, storage = null) {
  const st = getCachedAsinState(productId, storage);
  return st.hit && !st.unavailable ? st.asin : null;
}

export function setCachedAsin(productId, asin, storage = null, domain = null) {
  if (!productId || !asin) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const clean = String(asin).toUpperCase();
  const cleanDomain = typeof domain === 'string' && domain.trim() ? domain.trim().toLowerCase() : '';
  const time = Date.now();
  const payload = cleanDomain ? { time, asin: clean, domain: cleanDomain } : { time, asin: clean };
  safeStorageSet(storage, ASIN_CACHE_PREFIX + productId, JSON.stringify(payload));
  if (!explicitStorage) broadcastCache({ type: 'asin', pid: String(productId), asin: clean, domain: cleanDomain, unavailable: false, time });
}

export function setCachedAsinUnavailable(productId, storage = null) {
  if (!productId) return;
  const explicitStorage = storage !== null && storage !== undefined;
  storage = resolveStorage(storage);
  const time = Date.now();
  safeStorageSet(storage, ASIN_CACHE_PREFIX + productId, JSON.stringify({ time, unavailable: true }));
  if (!explicitStorage) broadcastCache({ type: 'asin', pid: String(productId), asin: null, domain: '', unavailable: true, time });
}
