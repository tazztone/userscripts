import test from 'node:test';
import assert from 'node:assert/strict';

import { isIdbAvailable, idbGet, idbPut, idbPutBatch, idbGetAll, idbClear, resetIdbForTesting } from '../../src/state/idb.js';
import { hydratePriceCacheFromIdb, memoryCache, MAX_MEMORY_CACHE_ITEMS } from '../../src/scanner/cache.js';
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
