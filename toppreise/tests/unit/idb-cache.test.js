import test from 'node:test';
import assert from 'node:assert/strict';

import { isIdbAvailable, idbGet, idbPut, idbGetAll, idbClear, resetIdbForTesting } from '../../src/state/idb.js';
import { hydratePriceCacheFromIdb, MAX_MEMORY_CACHE_ITEMS } from '../../src/scanner/cache.js';
import { SETTING_SCHEMA, sanitizeConfigValue } from '../../src/state/config-store.js';

test('idb: degrades cleanly to no-op when indexedDB is unavailable in Node', async () => {
  resetIdbForTesting();
  assert.equal(isIdbAvailable(), false);
  assert.equal(await idbGet('history', 'k1'), null);
  assert.equal(await idbPut('history', { k: 'k1', v: {} }), null);
  assert.deepEqual(await idbGetAll('history'), []);
  assert.equal(await idbClear('history'), false);
  assert.equal(await hydratePriceCacheFromIdb(), 0);
});

test('cache & config bounds: expanded defaults and ceilings', () => {
  assert.equal(MAX_MEMORY_CACHE_ITEMS, 1500);
  assert.equal(SETTING_SCHEMA.CACHE_MEMORY_LIMIT.default, 1500);
  assert.equal(SETTING_SCHEMA.CACHE_MEMORY_LIMIT.max, 5000);
  assert.equal(SETTING_SCHEMA.CACHE_DISK_LIMIT.default, 2000);
  assert.equal(SETTING_SCHEMA.CACHE_DISK_LIMIT.max, 5000);
  assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 3500), 3500);
  assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 99999), 5000);
  assert.equal(sanitizeConfigValue('SORT_BY_OFFERS', 'discovered-desc'), 'discovered-desc');
  assert.deepEqual(sanitizeConfigValue('CUSTOM_FEED_PROFILES', [{ id: 'a' }, null, 'bad']), [{ id: 'a' }]);
});
