/**
 * Chronological Deal Sightings Ledger
 * Tracks firstSeen, lastSeen, price drops, and user-acknowledged seenAt per productId.
 * Synchronous RAM Map backed asynchronously by IndexedDB (fallback: localStorage).
 */

import { IDB_STORES, isIdbAvailable, idbGetAll, idbPut, idbClear, idbPrune } from './idb.js';

export const SIGHTINGS_LS_KEY = 'tp_sightings_v1';
const SIGHTINGS_MAX_AGE_MS = 90 * 86400000;
const SIGHTINGS_MAX_IDB_ITEMS = 10000;
const SIGHTINGS_MAX_LS_ITEMS = 500;

export const sightingsMap = new Map();
let sightingsHydrated = false;
let sightingsChangeListener = null;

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
  if (isIdbAvailable()) {
    rows = await idbGetAll(IDB_STORES.SIGHTINGS);
  }
  if (!rows.length) {
    rows = readLsSightings();
  }
  for (const row of rows) {
    if (!row?.pid) continue;
    const pid = String(row.pid);
    if (now - (row.lastSeen || row.firstSeen || 0) > SIGHTINGS_MAX_AGE_MS) continue;
    sightingsMap.set(pid, { ...row, pid });
  }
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

export function classifySighting(pid, currentPrice = 0) {
  const rec = getSighting(pid);
  if (!rec) return 'untracked';
  const latestEvent = Math.max(rec.firstSeen || 0, rec.lastDropAt || 0);
  if (rec.seenAt > 0 && rec.seenAt >= latestEvent) return 'seen';
  if (rec.lastDropAt > 0 && rec.prevPrice > 0 && (currentPrice <= 0 || currentPrice < rec.prevPrice - 0.005)) {
    return 'dropped';
  }
  return 'new';
}

export function recordFeedSightings(entries, now = Date.now()) {
  let freshCount = 0;
  let droppedCount = 0;
  let seenCount = 0;
  if (!Array.isArray(entries) || !entries.length) {
    return { freshCount, droppedCount, seenCount };
  }
  const changed = [];
  for (const item of entries) {
    const pid = item?.pid ? String(item.pid) : '';
    if (!pid) continue;
    const price = Number(item.price) > 0 ? Number(item.price) : 0;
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
        seenAt: 0,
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
      if (price > 0 && prev.lastPrice > 0 && price < prev.lastPrice - 0.005) {
        next.prevPrice = prev.lastPrice;
        next.lastDropAt = now;
        next.lastPrice = price;
        next.minPrice = prev.minPrice > 0 ? Math.min(prev.minPrice, price) : price;
        next.seenAt = 0;
        droppedCount++;
      } else {
        if (price > 0) {
          next.lastPrice = price;
          if (!next.minPrice || price < next.minPrice) next.minPrice = price;
        }
        const st = classifySighting(pid, price);
        if (st === 'seen') seenCount++;
        else if (st === 'dropped') droppedCount++;
        else freshCount++;
      }
      sightingsMap.set(pid, next);
      changed.push(next);
    }
  }
  if (changed.length) {
    if (isIdbAvailable()) {
      for (const rec of changed) idbPut(IDB_STORES.SIGHTINGS, rec);
    } else {
      writeLsSightings();
    }
  }
  return { freshCount, droppedCount, seenCount };
}

export function markSightingsSeen(pids = null, now = Date.now()) {
  const targetPids = Array.isArray(pids) ? pids.map(String) : Array.from(sightingsMap.keys());
  let marked = 0;
  const changed = [];
  for (const pid of targetPids) {
    const rec = sightingsMap.get(pid);
    if (!rec) continue;
    const latestEvent = Math.max(rec.firstSeen || 0, rec.lastDropAt || 0);
    if (rec.seenAt >= latestEvent && rec.seenAt > 0) continue;
    const next = { ...rec, seenAt: now };
    sightingsMap.set(pid, next);
    changed.push(next);
    marked++;
  }
  if (changed.length) {
    if (isIdbAvailable()) {
      for (const rec of changed) idbPut(IDB_STORES.SIGHTINGS, rec);
    } else {
      writeLsSightings();
    }
    try { sightingsChangeListener?.(); } catch {}
  }
  return marked;
}

export function clearSightings() {
  const count = sightingsMap.size;
  sightingsMap.clear();
  sightingsHydrated = false;
  if (isIdbAvailable()) {
    idbClear(IDB_STORES.SIGHTINGS);
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(SIGHTINGS_LS_KEY);
    }
  } catch {}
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
