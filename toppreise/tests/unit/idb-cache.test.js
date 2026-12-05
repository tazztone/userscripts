import test from 'node:test';
import assert from 'node:assert/strict';

import { isIdbAvailable, idbGet, idbPut, idbPutBatch, idbGetAll, idbClear, resetIdbForTesting } from '../../src/state/idb.js';
import { hydratePriceCacheFromIdb, memoryCache, MAX_MEMORY_CACHE_ITEMS, ensurePriceCacheHydrated, isPriceCacheHydrated, resetCacheHydrationForTesting, setCachedPriceStats, statsKey, pruneIdbHistory, hydrateKeyFromIdb, applyCacheBroadcast, clearPriceStatsCache } from '../../src/scanner/cache.js';
import { CONFIG } from '../../src/state/config.js';
import { SETTING_SCHEMA, sanitizeConfigValue } from '../../src/state/config-store.js';

test('idb: degrades cleanly to no-op when indexedDB is unavailable in Node', async () => {
  resetIdbForTesting();
  assert.equal(isIdbAvailable(), false);
  assert.equal(await idbGet('history', 'k1'), null);
  assert.equal(await idbPut('history', { k: 'k1', v: {} }), null);
  assert.equal(await idbPutBatch('history', [{ k: 'k1', v: {} }]), 0);
  assert.deepEqual(await idbGetAll('history'), []);
  assert.equal(await idbClear('history'), false);
  assert.equal(await hydratePriceCacheFromIdb(), 0);
});

test('idb: idbPutBatch uses 1 tx, readwrite waits for tx.oncomplete, onblocked recovers, hydrate keeps newest', async () => {
  const prevIdb = globalThis.indexedDB;
  const prevMemLimit = CONFIG.CACHE_MEMORY_LIMIT;
  let txCount = 0;
  let blockFirstOpen = true;
  const stores = {
    history: new Map(),
    sightings: new Map(),
    feedSnapshots: new Map()
  };

  const makeFakeDb = () => ({
    objectStoreNames: { contains: name => name in stores },
    createObjectStore: () => {},
    close: () => {},
    transaction: (storeName, mode) => {
      txCount++;
      const map = stores[storeName];
      const tx = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        objectStore: () => ({
          put: rec => {
            const key = rec.k ?? rec.pid ?? rec.profileId;
            map.set(key, rec);
            const req = { result: key, onsuccess: null, onerror: null };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          getAll: () => {
            // Return in lexicographical key order (like real IDB)
            const rows = Array.from(map.entries())
              .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
              .map(([, v]) => v);
            const req = { result: rows, onsuccess: null, onerror: null };
            queueMicrotask(() => req.onsuccess?.());
            return req;
          },
          delete: k => {
            map.delete(k);
          }
        })
      };
      if (mode === 'readwrite') {
        setTimeout(() => tx.oncomplete?.(), 0);
      }
      return tx;
    }
  });

  globalThis.indexedDB = {
    open: () => {
      const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        if (blockFirstOpen) {
          blockFirstOpen = false;
          req.onblocked?.();
          return;
        }
        req.result = makeFakeDb();
        req.onsuccess?.();
      });
      return req;
    }
  };

  try {
    resetIdbForTesting();
    memoryCache.clear();

    // 1. First open is blocked -> returns 0/null, but clears idbPromise so retry succeeds
    assert.equal(await idbPut('history', { k: 'blocked', v: {}, t: Date.now() }), null);

    // 2. idbPutBatch writes 5 records in ONE transaction
    const now = Date.now();
    txCount = 0;
    const written = await idbPutBatch('history', [
      { k: 'tp_hist_v1_a', v: { time: now - 5000, medianPrice: 100, tiefstpreis: 90 }, t: now - 5000 },
      { k: 'tp_hist_v1_b', v: { time: now - 1000, medianPrice: 100, tiefstpreis: 90 }, t: now - 1000 },
      { k: 'tp_hist_v1_c', v: { time: now - 4000, medianPrice: 100, tiefstpreis: 90 }, t: now - 4000 },
      { k: 'tp_hist_v1_d', v: { time: now - 2000, medianPrice: 100, tiefstpreis: 90 }, t: now - 2000 },
      { k: 'tp_hist_v1_e', v: { time: now - 3000, medianPrice: 100, tiefstpreis: 90 }, t: now - 3000 }
    ]);
    assert.equal(written, 5);
    assert.equal(txCount, 1);

    // 3. Hydrate with RAM cap = 3 retains the 3 NEWEST by t (b, d, e), not alphabetically last (c, d, e)
    CONFIG.CACHE_MEMORY_LIMIT = 3;
    memoryCache.clear();
    await hydratePriceCacheFromIdb();
    assert.equal(memoryCache.size, 3);
    assert.equal(memoryCache.has('tp_hist_v1_b'), true);
    assert.equal(memoryCache.has('tp_hist_v1_d'), true);
    assert.equal(memoryCache.has('tp_hist_v1_e'), true);
    assert.equal(memoryCache.has('tp_hist_v1_a'), false);
    assert.equal(memoryCache.has('tp_hist_v1_c'), false);
  } finally {
    CONFIG.CACHE_MEMORY_LIMIT = prevMemLimit;
    memoryCache.clear();
    globalThis.indexedDB = prevIdb;
    resetIdbForTesting();
  }
});

test('cache & config bounds: expanded defaults and ceilings', () => {
  assert.equal(MAX_MEMORY_CACHE_ITEMS, 2000);
  assert.equal(SETTING_SCHEMA.CACHE_MEMORY_LIMIT.default, 2000);
  assert.equal(SETTING_SCHEMA.CACHE_MEMORY_LIMIT.max, 5000);
  assert.equal(SETTING_SCHEMA.CACHE_DISK_LIMIT.default, 2000);
  assert.equal(SETTING_SCHEMA.CACHE_DISK_LIMIT.max, 5000);
  assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 3500), 3500);
  assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 99999), 5000);
  assert.equal(sanitizeConfigValue('SORT_BY_OFFERS', 'discovered-desc'), 'discovered-desc');
  assert.deepEqual(sanitizeConfigValue('CUSTOM_FEED_PROFILES', [{ id: 'a' }, null, 'bad']), [{ id: 'a' }]);
});

// ── Phase 1: reconnect, error status, atomic prune ──────────────────────────
import { idbGetAllResult, idbPrune } from '../../src/state/idb.js';

function makeIdbHarness({ failOpen = false, throwOnce = false } = {}) {
  const stores = { history: new Map(), sightings: new Map(), feedSnapshots: new Map() };
  const h = { stores, txCount: 0, opens: 0, dbs: [], failOpen, throwOnce };
  const makeDb = () => {
    const db = {
      onclose: null,
      objectStoreNames: { contains: n => n in stores },
      createObjectStore: () => {},
      close: () => {},
      transaction: (storeName, mode) => {
        if (h.throwOnce) {
          h.throwOnce = false;
          throw Object.assign(new Error('The database connection is closing.'), { name: 'InvalidStateError' });
        }
        h.txCount++;
        const map = stores[storeName];
        if (h.failTx) throw new Error('quota');
        const tx = { oncomplete: null, onerror: null, onabort: null };
        let pending = 0;
        const finish = () => { if (pending === 0) setTimeout(() => tx.oncomplete?.(), 0); };
        tx.objectStore = () => ({
          put: rec => {
            map.set(rec.k ?? rec.pid ?? rec.profileId, rec);
            const req = { result: true };
            pending++;
            queueMicrotask(() => { pending--; req.onsuccess?.(); finish(); });
            return req;
          },
          getAll: () => {
            const req = { result: Array.from(map.values()) };
            pending++;
            queueMicrotask(() => { req.onsuccess?.(); pending--; finish(); });
            return req;
          },
          get: k => {
            const req = { result: map.get(k) };
            pending++;
            queueMicrotask(() => { req.onsuccess?.(); pending--; finish(); });
            return req;
          },
          delete: k => { map.delete(k); }
        });
        if (mode === 'readwrite') queueMicrotask(finish);
        return tx;
      }
    };
    h.dbs.push(db);
    return db;
  };
  h.install = () => {
    h.prev = globalThis.indexedDB;
    globalThis.indexedDB = {
      open: () => {
        h.opens++;
        const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          if (h.failOpen) { req.onblocked?.(); return; }
          req.result = makeDb();
          req.onsuccess?.();
        });
        return req;
      }
    };
    resetIdbForTesting();
  };
  h.restore = () => { globalThis.indexedDB = h.prev; resetIdbForTesting(); };
  return h;
}

test('idb: db.onclose drops the dead handle so the next op re-opens', async () => {
  const h = makeIdbHarness();
  h.install();
  try {
    await idbPut('history', { k: 'a', v: {}, t: 1 });
    assert.equal(h.opens, 1);
    h.dbs[0].onclose();
    await idbPut('history', { k: 'b', v: {}, t: 2 });
    assert.equal(h.opens, 2);
    assert.equal(h.stores.history.has('b'), true);
  } finally { h.restore(); }
});

test('idb: InvalidStateError on transaction() reconnects once and succeeds', async () => {
  const h = makeIdbHarness({ throwOnce: true });
  h.install();
  try {
    const r = await idbPut('history', { k: 'x', v: {}, t: 1 });
    assert.notEqual(r, null);
    assert.equal(h.opens, 2);
    assert.equal(h.stores.history.has('x'), true);
  } finally { h.restore(); }
});

test('idb: idbGetAllResult separates failure from empty store', async () => {
  const blocked = makeIdbHarness({ failOpen: true });
  blocked.install();
  try {
    assert.deepEqual(await idbGetAllResult('history'), { ok: false, rows: [] });
  } finally { blocked.restore(); }
  const good = makeIdbHarness();
  good.install();
  try {
    assert.deepEqual(await idbGetAllResult('history'), { ok: true, rows: [] });
    await idbPut('history', { k: 'a', v: {}, t: 1 });
    const r = await idbGetAllResult('history');
    assert.equal(r.ok, true);
    assert.equal(r.rows.length, 1);
  } finally { good.restore(); }
});

test('idb: idbPrune is one readwrite tx, expires before evicting, honors evictOrder', async () => {
  const h = makeIdbHarness();
  h.install();
  try {
    const now = Date.now();
    const rows = [];
    for (let i = 0; i < 60; i++) rows.push({ k: `k${i}`, t: now - (100 - i) * 1000, v: {} });
    rows.push({ k: 'dead', t: now - 5000, v: { expired: true } });
    await idbPutBatch('history', rows);
    h.txCount = 0;
    const removed = await idbPrune('history', {
      maxEntries: 55,
      isExpired: row => row.v?.expired === true,
      // evict highest index first (reverse of default oldest-first)
      evictOrder: (a, b) => Number(b.k.slice(1)) - Number(a.k.slice(1))
    });
    assert.equal(h.txCount, 1);
    // 1 expired + (60 - max(50, round(55*.85)=47 -> 50)) = 10 evicted
    assert.equal(removed, 11);
    assert.equal(h.stores.history.has('dead'), false);
    assert.equal(h.stores.history.has('k59'), false);
    assert.equal(h.stores.history.has('k0'), true);
  } finally { h.restore(); }
});

// ── Phase 2: hydration, fallback, TTL/basis prune, read-through, sync ───────
const tick = (ms = 25) => new Promise(r => setTimeout(r, ms));
const freshRow = (k, extra = {}, ageMs = 1000) => {
  const time = Date.now() - ageMs;
  return { k, t: time, v: { time, tiefstpreis: 10, medianPrice: 12, ...extra } };
};

test('cache: failed IDB open leaves the cache un-hydrated and a retry loads rows', async () => {
  const h = makeIdbHarness({ failOpen: true });
  h.install();
  resetCacheHydrationForTesting();
  memoryCache.clear();
  try {
    assert.equal(await ensurePriceCacheHydrated(), 0);
    assert.equal(isPriceCacheHydrated(), false);
    h.failOpen = false;
    resetIdbForTesting();
    await idbPut('history', freshRow('tp_hist_v1_9_p'));
    assert.equal(await ensurePriceCacheHydrated(), 1);
    assert.equal(isPriceCacheHydrated(), true);
    assert.equal(memoryCache.has('tp_hist_v1_9_p'), true);
  } finally { resetCacheHydrationForTesting(); memoryCache.clear(); h.restore(); }
});

test('cache: hydration keeps pre-hydration entries MRU even when IDB exceeds the RAM cap', async () => {
  const h = makeIdbHarness();
  h.install();
  resetCacheHydrationForTesting();
  memoryCache.clear();
  const prev = CONFIG.CACHE_MEMORY_LIMIT;
  try {
    CONFIG.CACHE_MEMORY_LIMIT = 3;
    memoryCache.set('pre_p', { time: Date.now(), tiefstpreis: 1, medianPrice: 2 });
    for (let i = 0; i < 5; i++) await idbPut('history', freshRow(`tp_hist_v1_${i}_p`, {}, 1000 + i * 100));
    await hydratePriceCacheFromIdb();
    assert.equal(memoryCache.size, 3);
    assert.equal(memoryCache.has('pre_p'), true);
  } finally { CONFIG.CACHE_MEMORY_LIMIT = prev; resetCacheHydrationForTesting(); memoryCache.clear(); h.restore(); }
});

test('cache: setCachedPriceStats falls back to localStorage when the IDB write fails', async () => {
  const h = makeIdbHarness({});
  h.install();
  const store = new Map();
  const ls = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const prevWin = globalThis.window;
  const prevBC = globalThis.BroadcastChannel;
  // Real BroadcastChannel would keep the node test process alive.
  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.window = { localStorage: ls };
  memoryCache.clear();
  try {
    h.failTx = true;
    setCachedPriceStats('fb1', { tiefstpreis: 10, medianPrice: 12 }, false, null, false);
    await tick();
    assert.equal(store.has(statsKey('fb1', false)), true, 'failed IDB write must fall back to localStorage');
    // successful write removes a stale localStorage copy only after commit
    h.failTx = false;
    store.set(statsKey('fb2', false), '{}');
    setCachedPriceStats('fb2', { tiefstpreis: 10, medianPrice: 12 }, false, null, false);
    assert.equal(store.has(statsKey('fb2', false)), true, 'removal waits for IDB commit');
    await tick();
    assert.equal(store.has(statsKey('fb2', false)), false);
    assert.equal(h.stores.history.has(statsKey('fb2', false)), true);
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    globalThis.BroadcastChannel = prevBC;
    memoryCache.clear(); resetCacheHydrationForTesting(); h.restore();
  }
});

test('cache: pruneIdbHistory drops expired negatives first and evicts the inactive basis before the active one', async () => {
  const h = makeIdbHarness();
  h.install();
  const prevShip = CONFIG.USE_SHIPPING_PRICE;
  const prevDisk = CONFIG.CACHE_DISK_LIMIT;
  try {
    CONFIG.USE_SHIPPING_PRICE = true; // Node: no document -> active basis is '_s'
    CONFIG.CACHE_DISK_LIMIT = 100;
    const HOUR_MS = 3600 * 1000;
    const neg = Date.now() - 3 * HOUR_MS;
    await idbPut('history', { k: 'tp_hist_v1_neg_s', t: neg, v: { time: neg, unavailable: true } });
    const pos = Date.now() - 10 * HOUR_MS;
    await idbPut('history', { k: 'tp_hist_v1_pos_s', t: pos, v: { time: pos, tiefstpreis: 5, medianPrice: 6 } });
    const rows = [];
    for (let i = 0; i < 60; i++) rows.push(freshRow(`tp_hist_v1_a${i}_p`, {}, 500));
    for (let i = 0; i < 41; i++) rows.push(freshRow(`tp_hist_v1_b${i}_s`, {}, 500));
    await idbPutBatch('history', rows);
    const removed = await pruneIdbHistory();
    assert.equal(h.stores.history.has('tp_hist_v1_neg_s'), false, 'expired negative purged');
    assert.equal(h.stores.history.has('tp_hist_v1_pos_s'), true, 'older but fresh positive kept');
    // 103 rows - 1 expired = 102 > 100 -> target 85 -> 17 evicted, all inactive-basis
    assert.equal(removed, 18);
    for (let i = 0; i < 41; i++) assert.equal(h.stores.history.has(`tp_hist_v1_b${i}_s`), true);
  } finally { CONFIG.USE_SHIPPING_PRICE = prevShip; CONFIG.CACHE_DISK_LIMIT = prevDisk; resetCacheHydrationForTesting(); h.restore(); }
});

test('cache: hydrateKeyFromIdb recovers a RAM-evicted fresh entry', async () => {
  const h = makeIdbHarness();
  h.install();
  memoryCache.clear();
  try {
    await idbPut('history', freshRow('tp_hist_v1_rt_p'));
    assert.equal(memoryCache.has('tp_hist_v1_rt_p'), false);
    const got = await hydrateKeyFromIdb('tp_hist_v1_rt_p');
    assert.equal(got.tiefstpreis, 10);
    assert.equal(memoryCache.has('tp_hist_v1_rt_p'), true);
    assert.equal(await hydrateKeyFromIdb('missing'), null);
  } finally { memoryCache.clear(); resetCacheHydrationForTesting(); h.restore(); }
});

test('cache: cross-tab put/clear broadcasts sync memoryCache', () => {
  memoryCache.clear();
  const time = Date.now();
  applyCacheBroadcast({ type: 'put', key: 'tp_hist_v1_bc_p', entry: { time, tiefstpreis: 7, medianPrice: 9 } });
  assert.equal(memoryCache.get('tp_hist_v1_bc_p').tiefstpreis, 7);
  applyCacheBroadcast({ type: 'put', key: 'tp_hist_v1_old_p', entry: { time: time - 400 * 3600 * 1000, tiefstpreis: 7 } });
  assert.equal(memoryCache.has('tp_hist_v1_old_p'), false, 'expired entries are not adopted');
  applyCacheBroadcast({ type: 'clear' });
  assert.equal(memoryCache.size, 0);
  resetCacheHydrationForTesting();
});

// ── Perf: hydrated cache must not probe localStorage per card ───────────────
import { getCachedPriceStats } from '../../src/scanner/cache.js';

test('cache: hydrated IDB skips localStorage probes but still finds new localStorage entries', async () => {
  const h = makeIdbHarness();
  h.install();
  resetCacheHydrationForTesting();
  memoryCache.clear();
  const store = new Map();
  let gets = 0;
  const ls = { getItem: k => { gets++; return store.get(k) ?? null; }, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const prevWin = globalThis.window;
  const prevBC = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.window = { localStorage: ls };
  try {
    await ensurePriceCacheHydrated();
    assert.equal(isPriceCacheHydrated(), true);
    gets = 0;
    for (let i = 0; i < 10; i++) assert.equal(getCachedPriceStats('nope' + i, false, null, false), null);
    assert.equal(gets, 0, 'no localStorage reads on misses');
    const time = Date.now();
    store.set(statsKey('late', false), JSON.stringify({ time, tiefstpreis: 5, medianPrice: 6 }));
    assert.equal(getCachedPriceStats('late', false, null, false)?.tiefstpreis, 5);
  } finally {
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    globalThis.BroadcastChannel = prevBC;
    memoryCache.clear(); resetCacheHydrationForTesting(); h.restore();
  }
});

import { runProductScanner } from '../../src/scanner/scanner.js';

test('scanner: worker recovers a RAM-evicted IDB entry without fetch', async () => {
  const h = makeIdbHarness();
  h.install();
  resetCacheHydrationForTesting();
  memoryCache.clear();
  const prevDoc = globalThis.document;
  const prevFetch = globalThis.fetch;
  const prevShip = CONFIG.USE_SHIPPING_PRICE;
  CONFIG.USE_SHIPPING_PRICE = false;
  let fetches = 0;
  globalThis.fetch = async () => { fetches++; return { ok: false, status: 404, headers: { get: () => null } }; };
  const priceEl = { textContent: 'CHF 99.00' };
  const card = {
    isConnected: true,
    dataset: { entityId: 'rec1' },
    classList: { contains: () => false, add() {}, remove() {} },
    closest: () => null,
    querySelector: sel => (sel.includes('productPrice') ? priceEl : null),
    querySelectorAll: () => [],
    textContent: '-40%'
  };
  globalThis.document = {
    body: { getAttribute: () => null, appendChild() {}, classList: { contains: () => false } },
    head: { appendChild() {} },
    visibilityState: 'visible',
    getElementById: () => null,
    createElement: () => ({ id: '', style: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {} }),
    querySelectorAll: sel => (sel.includes('Plugin_Product') ? [card] : []),
    querySelector: () => null
  };
  try {
    await idbPut('history', freshRow(statsKey('rec1', false)));
    await ensurePriceCacheHydrated();
    memoryCache.delete(statsKey('rec1', false));
    const t0 = Date.now();
    const res = await runProductScanner({ isFeed: false });
    assert.equal(fetches, 0);
    assert.equal(res.newlyVerified.length, 0);
    assert.ok(Date.now() - t0 < 200, 'no pacing sleep');
    assert.equal(memoryCache.has(statsKey('rec1', false)), true);
  } finally {
    if (prevDoc === undefined) delete globalThis.document; else globalThis.document = prevDoc;
    globalThis.fetch = prevFetch;
    CONFIG.USE_SHIPPING_PRICE = prevShip;
    memoryCache.clear(); resetCacheHydrationForTesting(); h.restore();
  }
});

// ── Phase 3: prune cleans knownIdbKeys, sightings IDB error recovery ────────
import { hasKnownIdbKey } from '../../src/scanner/cache.js';
import { hydrateSightings, isSightingsHydrated, recordPriceVerification, clearSightings, SIGHTINGS_LS_KEY } from '../../src/state/sightings.js';

test('cache: pruneIdbHistory removes pruned keys from knownIdbKeys', async () => {
  const h = makeIdbHarness();
  h.install();
  resetCacheHydrationForTesting();
  memoryCache.clear();
  try {
    const oldNeg = Date.now() - 5 * 3600 * 1000;
    await idbPut('history', { k: 'tp_hist_v1_stale_p', t: oldNeg, v: { time: oldNeg, unavailable: true } });
    await idbPut('history', freshRow('tp_hist_v1_keep_p'));
    await ensurePriceCacheHydrated();
    // Expired row was skipped on hydrate, but insert a known key that will be evicted
    const prevDisk = CONFIG.CACHE_DISK_LIMIT;
    CONFIG.CACHE_DISK_LIMIT = 55;
    try {
      const rows = [];
      for (let i = 0; i < 60; i++) rows.push(freshRow(`tp_hist_v1_ev${i}_p`, {}, 2000 + i * 100));
      await idbPutBatch('history', rows);
      resetCacheHydrationForTesting();
      memoryCache.clear();
      await ensurePriceCacheHydrated();
      await pruneIdbHistory();
      assert.equal(hasKnownIdbKey('tp_hist_v1_ev59_p'), false, 'oldest evicted key removed from knownIdbKeys');
      assert.equal(hasKnownIdbKey('tp_hist_v1_ev0_p'), true, 'newest key retained in knownIdbKeys');
    } finally {
      CONFIG.CACHE_DISK_LIMIT = prevDisk;
    }
  } finally { memoryCache.clear(); resetCacheHydrationForTesting(); h.restore(); }
});

test('sightings: blocked IDB open stays un-hydrated and write failure falls back to localStorage', async () => {
  const h = makeIdbHarness({ failOpen: true });
  h.install();
  clearSightings();
  const store = new Map();
  const ls = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), key: i => [...store.keys()][i] ?? null, get length() { return store.size; } };
  const prevWin = globalThis.window;
  const prevBC = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class { postMessage() {} close() {} };
  globalThis.window = { localStorage: ls };
  try {
    await hydrateSightings();
    assert.equal(isSightingsHydrated(), false);
    recordPriceVerification('s-fb-1', 49.9, 'p');
    await tick();
    assert.ok(store.has(SIGHTINGS_LS_KEY), 'failed IDB write falls back to localStorage');
  } finally {
    clearSightings();
    if (prevWin === undefined) delete globalThis.window; else globalThis.window = prevWin;
    globalThis.BroadcastChannel = prevBC;
    h.restore();
  }
});
