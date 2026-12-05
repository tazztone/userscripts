/**
 * Chronological Deal Sightings & Verification Ledger
 * Tracks firstSeen, lastSeen, price drops, and price verification timestamps per productId.
 * Synchronous RAM Map backed asynchronously by IndexedDB (fallback: localStorage).
 */

import { IDB_STORES, isIdbAvailable, idbGetAllResult, idbPutBatch, idbClear, idbPrune } from './idb.js';

export const SIGHTINGS_LS_KEY = 'tp_sightings_v1';
const SIGHTINGS_BC_NAME = 'tp_suite_sightings_v1';
const SIGHTINGS_MAX_AGE_MS = 90 * 86400000;
const SIGHTINGS_MAX_IDB_ITEMS = 10000;
const SIGHTINGS_MAX_LS_ITEMS = 500;

export const sightingsMap = new Map();
let sightingsHydrated = false;
let sightingsChangeListener = null;
let sightingsChannel = null;
let sightingsRetryTimer = null;
let sessionStartedAt = Date.now();
const pendingVerificationWrites = new Map();
let verificationFlushTimer = null;

export function flushSightingsWrites() {
  if (verificationFlushTimer) {
    clearTimeout(verificationFlushTimer);
    verificationFlushTimer = null;
  }
  if (pendingVerificationWrites.size === 0) return 0;
  const batch = Array.from(pendingVerificationWrites.values());
  pendingVerificationWrites.clear();
  if (isIdbAvailable()) {
    idbPutBatch(IDB_STORES.SIGHTINGS, batch).then(n => { if (n === 0) writeLsSightings(); }).catch(() => writeLsSightings());
  } else {
    writeLsSightings();
  }
  broadcastSightings({ type: 'upsert', records: batch });
  return batch.length;
}

function scheduleVerificationFlush() {
  if (verificationFlushTimer) return;
  verificationFlushTimer = setTimeout(() => {
    verificationFlushTimer = null;
    flushSightingsWrites();
  }, 500);
  verificationFlushTimer.unref?.();
}

export function getSessionStartedAt() {
  return sessionStartedAt;
}

export function setSessionStartedAt(ts) {
  sessionStartedAt = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
}

function getSightingsChannel() {
  if (sightingsChannel) return sightingsChannel;
  try {
    const BC = typeof window !== 'undefined' ? globalThis.BroadcastChannel : null;
    if (typeof BC === 'function') {
      sightingsChannel = new BC(SIGHTINGS_BC_NAME);
      sightingsChannel.unref?.();
      sightingsChannel.onmessage = ev => {
        const msg = ev?.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.type === 'clear') {
          sightingsMap.clear();
          try { sightingsChangeListener?.(); } catch {}
        } else if (msg.type === 'upsert' && Array.isArray(msg.records)) {
          for (const rec of msg.records) {
            if (rec?.pid) sightingsMap.set(String(rec.pid), { ...rec, pid: String(rec.pid) });
          }
          try { sightingsChangeListener?.(); } catch {}
        }
      };
    }
  } catch {}
  return sightingsChannel;
}

function broadcastSightings(msg) {
  try { getSightingsChannel()?.postMessage(msg); } catch {}
}

export function setSightingsChangeListener(fn) {
  sightingsChangeListener = typeof fn === 'function' ? fn : null;
}

export function countSightings() {
  return sightingsMap.size;
}

function readLsSightings() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(SIGHTINGS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLsSightings() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const rows = Array.from(sightingsMap.values())
      .sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0))
      .slice(0, SIGHTINGS_MAX_LS_ITEMS);
    window.localStorage.setItem(SIGHTINGS_LS_KEY, JSON.stringify(rows));
  } catch {}
}

export async function hydrateSightings() {
  const now = Date.now();
  let rows = [];
  let idbOk = true;
  if (isIdbAvailable()) {
    const res = await idbGetAllResult(IDB_STORES.SIGHTINGS);
    if (!res.ok) {
      idbOk = false;
      rows = readLsSightings();
      if (!sightingsRetryTimer) {
        sightingsRetryTimer = setTimeout(() => {
          sightingsRetryTimer = null;
          hydrateSightings().then(n => { if (n > 0) try { sightingsChangeListener?.(); } catch {} }).catch(() => {});
        }, 1500);
        sightingsRetryTimer.unref?.();
      }
    } else {
      rows = res.rows;
    }
  }
  if (!rows.length && idbOk) {
    rows = readLsSightings();
  }
  for (const row of rows) {
    if (!row?.pid) continue;
    const pid = String(row.pid);
    if (now - (row.lastSeen || row.firstSeen || 0) > SIGHTINGS_MAX_AGE_MS) continue;
    sightingsMap.set(pid, { ...row, pid });
  }
  if (!idbOk) return sightingsMap.size;
  sightingsHydrated = true;
  if (isIdbAvailable()) {
    idbPrune(IDB_STORES.SIGHTINGS, {
      maxEntries: SIGHTINGS_MAX_IDB_ITEMS,
      maxAgeMs: SIGHTINGS_MAX_AGE_MS,
      timeField: 'lastSeen',
      keyField: 'pid'
    });
  }
  return sightingsMap.size;
}

export function isSightingsHydrated() {
  return sightingsHydrated;
}

export function getSighting(pid) {
  if (!pid) return null;
  return sightingsMap.get(String(pid)) || null;
}

export function classifySighting(pid, currentPrice = 0, sessionStart = sessionStartedAt) {
  const rec = getSighting(pid);
  if (!rec) return 'untracked';
  if (
    rec.lastDropAt >= sessionStart &&
    rec.prevPrice > 0 &&
    (currentPrice <= 0 || currentPrice < rec.prevPrice - 0.005)
  ) {
    return 'dropped';
  }
  if ((rec.firstSeen || 0) >= sessionStart) {
    return 'new';
  }
  return 'known';
}

export function recordFeedSightings(entries, now = Date.now(), priceBasis = '') {
  let freshCount = 0;
  let droppedCount = 0;
  if (!Array.isArray(entries) || !entries.length) {
    return { freshCount, droppedCount };
  }
  const changed = [];
  for (const item of entries) {
    const pid = item?.pid ? String(item.pid) : '';
    if (!pid) continue;
    const price = Number(item.price) > 0 ? Number(item.price) : 0;
    const entryBasis = String(item.priceBasis || priceBasis || '');
    const incomingSources = Array.isArray(item.sources) ? item.sources.map(String) : [];
    const prev = sightingsMap.get(pid);
    if (!prev) {
      const rec = {
        pid,
        firstSeen: now,
        lastSeen: now,
        firstPrice: price,
        lastPrice: price,
        minPrice: price,
        verifiedAt: 0,
        verifiedPrice: 0,
        priceBasis: entryBasis,
        lastDropAt: 0,
        prevPrice: null,
        sources: Array.from(new Set(incomingSources))
      };
      sightingsMap.set(pid, rec);
      changed.push(rec);
      freshCount++;
    } else {
      const mergedSources = Array.from(new Set([...(prev.sources || []), ...incomingSources]));
      const next = { ...prev, lastSeen: now, sources: mergedSources };
      const basisMatches = !entryBasis || !prev.priceBasis || entryBasis === prev.priceBasis;
      const refCandidates = [prev.verifiedPrice, prev.minPrice, prev.lastPrice].filter(v => Number(v) > 0);
      const refPrice = refCandidates.length ? Math.min(...refCandidates) : 0;
      if (basisMatches && price > 0 && refPrice > 0 && price < refPrice - 0.005) {
        next.prevPrice = prev.verifiedPrice > 0 ? prev.verifiedPrice : prev.lastPrice;
        next.lastDropAt = now;
        next.lastPrice = price;
        next.minPrice = prev.minPrice > 0 ? Math.min(prev.minPrice, price) : price;
        if (entryBasis) next.priceBasis = entryBasis;
        droppedCount++;
      } else {
        if (basisMatches && price > 0) {
          next.lastPrice = price;
          if (!next.minPrice || price < next.minPrice) next.minPrice = price;
          if (!prev.priceBasis && entryBasis) next.priceBasis = entryBasis;
        }
        const evalPrice = basisMatches ? price : (prev.lastPrice || 0);
        const st = classifySighting(pid, evalPrice);
        if (st === 'dropped') droppedCount++;
        else if (st === 'new') freshCount++;
      }
      sightingsMap.set(pid, next);
      changed.push(next);
    }
  }
  if (changed.length) {
    if (isIdbAvailable()) {
      idbPutBatch(IDB_STORES.SIGHTINGS, changed).then(n => { if (n === 0) writeLsSightings(); }).catch(() => writeLsSightings());
    } else {
      writeLsSightings();
    }
    broadcastSightings({ type: 'upsert', records: changed });
  }
  return { freshCount, droppedCount };
}

export function recordPriceVerification(pid, price = 0, priceBasis = '', now = Date.now(), { deferPersist = false } = {}) {
  if (!pid) return null;
  const pidStr = String(pid);
  const numPrice = Number(price) > 0 ? Number(price) : 0;
  const entryBasis = String(priceBasis || '');
  const prev = sightingsMap.get(pidStr);
  let next;
  if (!prev) {
    next = {
      pid: pidStr,
      firstSeen: now,
      lastSeen: now,
      firstPrice: numPrice,
      lastPrice: numPrice,
      minPrice: numPrice,
      verifiedAt: now,
      verifiedPrice: numPrice,
      priceBasis: entryBasis,
      lastDropAt: 0,
      prevPrice: null,
      sources: []
    };
  } else {
    const basisMatches = !entryBasis || !prev.priceBasis || entryBasis === prev.priceBasis;
    next = {
      ...prev,
      lastSeen: now,
      verifiedAt: now,
      verifiedPrice: numPrice > 0 ? numPrice : (prev.verifiedPrice || prev.lastPrice || 0)
    };
    if (basisMatches && numPrice > 0) {
      next.lastPrice = numPrice;
      if (!next.minPrice || numPrice < next.minPrice) next.minPrice = numPrice;
      if (!prev.priceBasis && entryBasis) next.priceBasis = entryBasis;
    }
  }
  sightingsMap.set(pidStr, next);
  if (deferPersist) {
    pendingVerificationWrites.set(pidStr, next);
    scheduleVerificationFlush();
  } else {
    if (isIdbAvailable()) {
      idbPutBatch(IDB_STORES.SIGHTINGS, [next]).then(n => { if (n === 0) writeLsSightings(); }).catch(() => writeLsSightings());
    } else {
      writeLsSightings();
    }
    broadcastSightings({ type: 'upsert', records: [next] });
  }
  return next;
}

export function clearSightings() {
  const count = sightingsMap.size;
  sightingsMap.clear();
  sightingsHydrated = false;
  pendingVerificationWrites.clear();
  if (verificationFlushTimer) { clearTimeout(verificationFlushTimer); verificationFlushTimer = null; }
  if (sightingsRetryTimer) { clearTimeout(sightingsRetryTimer); sightingsRetryTimer = null; }
  if (isIdbAvailable()) {
    idbClear(IDB_STORES.SIGHTINGS);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SIGHTINGS_LS_KEY);
    }
  } catch {}
  broadcastSightings({ type: 'clear' });
  try { sightingsChangeListener?.(); } catch {}
  return count;
}

export function formatRelativeAge(ts, now = Date.now()) {
  if (!ts || !Number.isFinite(ts) || ts <= 0) return '';
  const diffMs = Math.max(0, now - ts);
  const mins = Math.floor(diffMs / 60000);
  if (mins < 2) return 'gerade eben';
  if (mins < 60) return `vor ${mins} Min.`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `vor ${hours} Std.`;
  const days = Math.floor(hours / 24);
  return `vor ${days} T.`;
}
