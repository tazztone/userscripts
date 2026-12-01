/**
 * Lightweight IndexedDB Backing Store (tp_suite_idb_v1)
 * Stores heavy price-history series, chronological deal sightings, and
 * custom-feed snapshots outside the ~5 MB localStorage origin quota.
 * Gracefully degrades to null/no-op when IndexedDB is unavailable.
 */

export const TP_IDB_NAME = 'tp_suite_idb_v1';
export const TP_IDB_VERSION = 1;
export const IDB_STORES = Object.freeze({
  HISTORY: 'history',
  SIGHTINGS: 'sightings',
  FEED_SNAPSHOTS: 'feedSnapshots'
});

let idbPromise = null;
let idbAvailableFlag = null;

export function isIdbAvailable() {
  if (idbAvailableFlag === false) return false;
  try {
    return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function';
  } catch {
    return false;
  }
}

export function resetIdbForTesting() {
  idbPromise = null;
  idbAvailableFlag = null;
}

function openIdb() {
  if (!isIdbAvailable()) return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise(resolve => {
    try {
      const req = indexedDB.open(TP_IDB_NAME, TP_IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORES.HISTORY)) {
          db.createObjectStore(IDB_STORES.HISTORY, { keyPath: 'k' });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.SIGHTINGS)) {
          db.createObjectStore(IDB_STORES.SIGHTINGS, { keyPath: 'pid' });
        }
        if (!db.objectStoreNames.contains(IDB_STORES.FEED_SNAPSHOTS)) {
          db.createObjectStore(IDB_STORES.FEED_SNAPSHOTS, { keyPath: 'profileId' });
        }
      };
      req.onsuccess = () => {
        idbAvailableFlag = true;
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch {}
          idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        idbAvailableFlag = false;
        idbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        idbPromise = null;
        resolve(null);
      };
    } catch {
      idbAvailableFlag = false;
      idbPromise = null;
      resolve(null);
    }
  });
  return idbPromise;
}

function runTx(storeName, mode, op) {
  return openIdb().then(db => {
    if (!db) return null;
    return new Promise(resolve => {
      let settled = false;
      const done = val => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      try {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = op(store);
        if (!req) {
          tx.oncomplete = () => done(true);
          tx.onerror = () => done(null);
          tx.onabort = () => done(null);
          return;
        }
        if (mode === 'readwrite') {
          let result = true;
          req.onsuccess = () => { result = req.result ?? true; };
          req.onerror = () => done(null);
          tx.oncomplete = () => done(result);
          tx.onerror = () => done(null);
          tx.onabort = () => done(null);
        } else {
          req.onsuccess = () => done(req.result ?? null);
          req.onerror = () => done(null);
        }
      } catch {
        done(null);
      }
    });
  });
}

export function idbGet(storeName, key) {
  if (key == null) return Promise.resolve(null);
  return runTx(storeName, 'readonly', s => s.get(key));
}

export function idbPut(storeName, record) {
  if (!record || typeof record !== 'object') return Promise.resolve(null);
  return runTx(storeName, 'readwrite', s => s.put(record));
}

export async function idbPutBatch(storeName, records) {
  if (!Array.isArray(records) || records.length === 0) return 0;
  const db = await openIdb();
  if (!db) return 0;
  return new Promise(resolve => {
    let settled = false;
    const done = val => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      let written = 0;
      for (const rec of records) {
        if (rec && typeof rec === 'object') {
          store.put(rec);
          written++;
        }
      }
      tx.oncomplete = () => done(written);
      tx.onerror = () => done(0);
      tx.onabort = () => done(0);
    } catch {
      done(0);
    }
  });
}

export function idbDelete(storeName, key) {
  if (key == null) return Promise.resolve(null);
  return runTx(storeName, 'readwrite', s => s.delete(key));
}

export function idbGetAll(storeName) {
  return runTx(storeName, 'readonly', s => s.getAll()).then(res => (Array.isArray(res) ? res : []));
}

export function idbClear(storeName) {
  return runTx(storeName, 'readwrite', s => s.clear()).then(res => res !== null);
}

export async function idbPrune(storeName, { maxEntries = 2000, maxAgeMs = 14 * 86400000, timeField = 't', keyField = 'k' } = {}) {
  const all = await idbGetAll(storeName);
  if (!all.length) return 0;
  const now = Date.now();
  const toDelete = [];
  const kept = [];
  for (const row of all) {
    const ts = Number(row?.[timeField]) || 0;
    if (!ts || (maxAgeMs > 0 && now - ts > maxAgeMs)) {
      if (row?.[keyField] != null) toDelete.push(row[keyField]);
    } else {
      kept.push(row);
    }
  }
  if (maxEntries > 0 && kept.length > maxEntries) {
    kept.sort((a, b) => (Number(a?.[timeField]) || 0) - (Number(b?.[timeField]) || 0));
    const target = Math.max(50, Math.round(maxEntries * 0.85));
    const excess = kept.length - target;
    for (let i = 0; i < excess; i++) {
      if (kept[i]?.[keyField] != null) toDelete.push(kept[i][keyField]);
    }
  }
  if (!toDelete.length) return 0;
  const db = await openIdb();
  if (!db) return 0;
  return new Promise(resolve => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const k of toDelete) store.delete(k);
      tx.oncomplete = () => resolve(toDelete.length);
      tx.onerror = () => resolve(0);
    } catch {
      resolve(0);
    }
  });
}
