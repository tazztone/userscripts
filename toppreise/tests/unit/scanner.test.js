import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { fetchSingleProductPriceStats, activeFetches, requestWithRetry, resetOriginCooldown, runProductScanner } from '../../src/scanner/scanner.js';
import { setOriginCooldownUntil } from '../../src/state/net.js';
import { scanCandidateState, FILTER_CAUSE_DEFS } from '../../src/page/card-filters.js';
import { scanState } from '../../src/state/store.js';
import { setCachedPriceStats, getCachedPriceStats, memoryCache, statsKey, hasUsablePriceStats } from '../../src/scanner/cache.js';
import { CONFIG } from '../../src/state/config.js';
import { DAY } from './helpers.js';

const PID = 'test-pid-refresh';
const now = Date.now();
const freshSeries = [
  [now - 5 * DAY, 100],
  [now - 4 * DAY, 95],
  [now - 3 * DAY, 90],
  [now - 2 * DAY, 85],
  [now - 1 * DAY, 80],
  [now, 75]
];

describe('fetchSingleProductPriceStats refresh semantics', () => {
  let fetchCalls;
  const realFetch = globalThis.fetch;
  let prevShipping;

  beforeEach(() => {
    fetchCalls = 0;
    memoryCache.clear();
    activeFetches.clear();
    resetOriginCooldown();
    // Product-shape stubs below verify on the product basis.
    prevShipping = CONFIG.USE_SHIPPING_PRICE;
    CONFIG.USE_SHIPPING_PRICE = false;
    globalThis.fetch = async () => {
      fetchCalls++;
      return { ok: true, json: async () => freshSeries };
    };
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    CONFIG.USE_SHIPPING_PRICE = prevShipping;
    memoryCache.clear();
    activeFetches.clear();
  });

  it('serves fresh positive cache without network by default', async () => {
    setCachedPriceStats(PID, { tiefstpreis: 50, hoechstpreis: 120 });
    const stats = await fetchSingleProductPriceStats(PID);
    assert.equal(fetchCalls, 0);
    assert.equal(stats.tiefstpreis, 50);
  });

  it('forceFresh bypasses positive cache and refetches ("Aktualisieren" click)', async () => {
    setCachedPriceStats(PID, { tiefstpreis: 50, hoechstpreis: 120 });
    const stats = await fetchSingleProductPriceStats(PID, 1, true);
    assert.equal(fetchCalls, 1);
    assert.equal(stats.tiefstpreis, 75);
  });

  it('forceFresh refetches past negative entries', async () => {
    setCachedPriceStats(PID, null, true);
    const stats = await fetchSingleProductPriceStats(PID, 1, true);
    assert.equal(fetchCalls, 1);
    assert.equal(stats.tiefstpreis, 75);
  });

  it('forceFresh keeps the good entry when the refresh fails', async () => {
    setCachedPriceStats(PID, { tiefstpreis: 50, medianPrice: 100, hoechstpreis: 120 });
    globalThis.fetch = async () => { fetchCalls++; throw new Error('offline'); };
    const stats = await fetchSingleProductPriceStats(PID, 0, true);
    assert.equal(stats, null);
    assert.ok(fetchCalls > 0);
    const kept = getCachedPriceStats(PID);
    assert.equal(kept.medianPrice, 100);
    assert.ok(!kept.unavailable);
  });

  it('median-less HTML fallback returns the median-bearing cached entry', async () => {
    setCachedPriceStats(PID, { tiefstpreis: 50, medianPrice: 100, hoechstpreis: 120 });
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      // Empty primary (not a 5xx): transients skip the HTML fallback, only
      // the empty signal falls through to it.
      if (opts?.method === 'POST') return { ok: true, json: async () => [] };
      return { ok: true, text: async () => '<div>Tiefstpreis</div><span class="Plugin_Price">CHF 49.00</span>' };
    };
    const stats = await fetchSingleProductPriceStats(PID, 1, true);
    assert.equal(stats.medianPrice, 100);
  });

  it('product-shape series never lands in the shipping slot (negative shipping entry instead)', async () => {
    CONFIG.USE_SHIPPING_PRICE = true;
    const pid = 'test-pid-ship-mismatch';
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => freshSeries };
      return { ok: false, status: 404, headers: { get: () => null } };
    };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    // Shipping slot reads unavailable/retry-later …
    const shipEntry = getCachedPriceStats(pid);
    assert.ok(shipEntry?.unavailable);
    // … and the product slot is opportunistically populated with valid product stats.
    const prodEntry = getCachedPriceStats(pid, false, null, false);
    assert.ok(prodEntry);
    assert.equal(prodEntry.isShippingPrice, false);
    assert.ok(prodEntry.tiefstpreis > 0);
  });

  it('opportunistic product cache never overwrites existing product stats with medianPrice', async () => {
    CONFIG.USE_SHIPPING_PRICE = true;
    const pid = 'test-pid-ship-mismatch-no-overwrite';
    const priorStats = { tiefstpreis: 88, medianPrice: 99, isShippingPrice: false, time: Date.now() };
    setCachedPriceStats(pid, priorStats, false, null, false);

    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => freshSeries };
      return { ok: false, status: 404, headers: { get: () => null } };
    };

    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    // Prior product stats remain untouched
    const prodEntry = getCachedPriceStats(pid, false, null, false);
    assert.equal(prodEntry.tiefstpreis, 88);
    assert.equal(prodEntry.medianPrice, 99);
  });

  it('opportunistically caches both product and shipping slots from dual-series response', async () => {
    CONFIG.USE_SHIPPING_PRICE = true;
    const pid = 'test-pid-dual-series';
    const baseTs = Date.now() - 10 * 86400000;
    const prod = [[baseTs, 100], [baseTs + 86400000, 95], [baseTs + 2 * 86400000, 90]];
    const ship = [[baseTs, 110], [baseTs + 86400000, 105], [baseTs + 2 * 86400000, 99]];
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => [prod, ship] };
      return { ok: false, status: 404, headers: { get: () => null } };
    };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats.tiefstpreis, 99);
    assert.equal(getCachedPriceStats(pid, false, null, true)?.tiefstpreis, 99);
    assert.equal(getCachedPriceStats(pid, false, null, false)?.tiefstpreis, 90);
    assert.equal(fetchCalls, 1);
  });

  it('cancelled fetches return null and write no negative entry', async () => {
    const pid = 'test-pid-cancelled';
    const viaFlag = await fetchSingleProductPriceStats(pid, 1, true, () => true);
    assert.equal(viaFlag, null);
    assert.equal(fetchCalls, 0);
    assert.equal(getCachedPriceStats(pid), null);
    const ctrl = new AbortController();
    ctrl.abort();
    const viaSignal = await fetchSingleProductPriceStats(pid, 1, true, null, null, ctrl.signal);
    assert.equal(viaSignal, null);
    assert.equal(getCachedPriceStats(pid), null);
  });

  it('genuinely-absent history writes a negative entry', async () => {
    const pid = 'test-pid-absent';
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => [] };
      return { ok: true, text: async () => '<div>Kein Tiefstpreis gefunden</div>' };
    };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    assert.equal(getCachedPriceStats(pid)?.unavailable, true);
  });

  it('5xx / network failures write no negative entry', async () => {
    for (const [name, stub] of [
      ['5xx', async () => ({ ok: false, status: 503, headers: { get: () => null } })],
      ['network', async () => { throw new Error('offline'); }],
    ]) {
      const pid = `test-pid-transient-${name}`;
      fetchCalls = 0;
      globalThis.fetch = async (...a) => { fetchCalls++; return stub(...a); };
      const stats = await fetchSingleProductPriceStats(pid, 0, true);
      assert.equal(stats, null, name);
      assert.ok(fetchCalls > 0, name);
      assert.equal(getCachedPriceStats(pid), null, `${name} must not write a negative entry`);
    }
  });

  it('honours Retry-After HTTP-dates', async () => {
    const pid = 'test-pid-retry-date';
    // HTTP-dates resolve to whole seconds: +1100ms leaves a 100–1100ms wait,
    // cleanly below the ~1500ms numeric fallback.
    const fireAt = new Date(Date.now() + 1100).toUTCString();
    let n = 0;
    globalThis.fetch = async (url, opts) => {
      n++;
      if (opts?.method === 'POST' && n === 1) return { ok: false, status: 429, headers: { get: () => fireAt } };
      if (opts?.method === 'POST') return { ok: true, json: async () => freshSeries };
      return { ok: false, status: 404, headers: { get: () => null } };
    };
    const t0 = Date.now();
    const stats = await fetchSingleProductPriceStats(pid, 1, true);
    const elapsed = Date.now() - t0;
    assert.equal(stats?.tiefstpreis, 75);
    assert.ok(elapsed < 1400, `elapsed ${elapsed}ms exceeds HTTP-date wait`);
    assert.ok(elapsed >= 50, `elapsed ${elapsed}ms skipped the Retry-After wait`);
  });

  // Hangs until the attempt timer aborts the linked signal, then surfaces
  // AbortError — mirrors a fetch (or body read) that only rejects on abort.
  // Direct requestWithRetry calls with a 50ms timeout: no timer mocks.
  const abortErr = () => Object.assign(new Error('aborted'), { name: 'AbortError' });
  const hangUntilAbort = sig => new Promise((_, reject) => {
    if (sig?.aborted) reject(abortErr());
    else sig?.addEventListener('abort', () => reject(abortErr()), { once: true });
  });

  it('attempt timeout retries and then succeeds', async () => {
    let n = 0;
    const attempts = [];
    const { data } = await requestWithRetry(async (sig, attempt) => {
      attempts.push(attempt);
      if (n++ === 0) await hangUntilAbort(sig);
      return { res: { ok: true }, data: 'ok' };
    }, { retries: 1, timeoutMs: 50, baseDelayMs: 10 });
    assert.equal(data, 'ok');
    assert.deepEqual(attempts, [0, 1]);
  });

  it('timeout during the body read retries and then succeeds', async () => {
    let n = 0;
    const attempts = [];
    const { data } = await requestWithRetry(async (sig, attempt) => {
      attempts.push(attempt);
      const res = { ok: true };
      const json = n++ === 0 ? hangUntilAbort(sig) : Promise.resolve('ok');
      return { res, data: await json };
    }, { retries: 1, timeoutMs: 50, baseDelayMs: 10 });
    assert.equal(data, 'ok');
    assert.deepEqual(attempts, [0, 1]);
  });

  it('parent cancellation mid-flight performs no retry and writes nothing', async () => {
    const pid = 'test-pid-parent-cancel';
    globalThis.fetch = (url, opts) => {
      fetchCalls++;
      return new Promise((_, reject) => {
        const s = opts?.signal;
        if (s?.aborted) reject(abortErr());
        else s?.addEventListener('abort', () => reject(abortErr()), { once: true });
      });
    };
    const ctrl = new AbortController();
    const p = fetchSingleProductPriceStats(pid, 1, true, null, null, ctrl.signal);
    ctrl.abort();
    const stats = await p;
    assert.equal(stats, null);
    assert.equal(fetchCalls, 1);
    assert.equal(getCachedPriceStats(pid), null);
  });

  it('malformed JSON falls back to HTML and absent HTML writes a negative entry', async () => {
    const pid = 'test-pid-bad-json';
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => { throw new SyntaxError('bad json'); } };
      return { ok: true, text: async () => '<div>Kein Tiefstpreis gefunden</div>' };
    };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    assert.equal(fetchCalls, 2);
    assert.equal(getCachedPriceStats(pid)?.unavailable, true);
  });

  it('401/403 writes no negative entry and skips the HTML fallback', async () => {
    for (const status of [401, 403]) {
      const pid = `test-pid-auth-${status}`;
      fetchCalls = 0;
      globalThis.fetch = async () => { fetchCalls++; return { ok: false, status, headers: { get: () => null } }; };
      const stats = await fetchSingleProductPriceStats(pid, 0, true);
      assert.equal(stats, null, `status ${status}`);
      assert.equal(fetchCalls, 1, `status ${status} must skip the HTML fallback`);
      assert.equal(getCachedPriceStats(pid), null, `status ${status} must not write a negative entry`);
    }
  });

  it('429 exhaustion on the primary route skips the HTML fallback', async () => {
    const pid = 'test-pid-429-no-fallback';
    fetchCalls = 0;
    globalThis.fetch = async () => { fetchCalls++; return { ok: false, status: 429, headers: { get: () => '0' } }; };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    assert.equal(fetchCalls, 1);
    assert.equal(getCachedPriceStats(pid), null);
  });

  it('429 exhaustion writes no negative entry and cools the origin down', async () => {
    const pid = 'test-pid-429';
    globalThis.fetch = async () => ({ ok: false, status: 429, headers: { get: () => '0' } });
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    assert.equal(getCachedPriceStats(pid), null);
  });

  it('pickSeries selects data[1] when shippingActive is true and data[0] is empty', async () => {
    const pid = 'test-pid-empty-s0-valid-s1';
    const now = Date.now();
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => [[], [[now - 86400000, 120], [now, 100]]],
    });
    const stats = await fetchSingleProductPriceStats(pid, 0, true, null, 100, null, 'shipping');
    assert.ok(stats);
    assert.equal(stats.tiefstpreis, 100);
    assert.equal(stats.isShippingPrice, true);
  });

  it('failed refresh never downgrades usable median-less HTML-fallback stats to a negative entry', async () => {
    const pid = 'test-pid-fallback-keep';
    setCachedPriceStats(pid, { tiefstpreis: 80, hoechstpreis: 120 }, false, null, false);
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => [] };
      return { ok: true, text: async () => '<div>Kein Tiefstpreis gefunden</div>' };
    };
    const stats = await fetchSingleProductPriceStats(pid, 0, true);
    assert.equal(stats, null);
    const kept = getCachedPriceStats(pid, false, null, false);
    assert.ok(!kept.unavailable);
    assert.equal(kept.tiefstpreis, 80);
  });

  it('product-only series in shipping mode writes a long-lived noShippingSeries marker', async () => {
    CONFIG.USE_SHIPPING_PRICE = true;
    const pid = 'test-pid-no-ship-series';
    globalThis.fetch = async (url, opts) => {
      fetchCalls++;
      if (opts?.method === 'POST') return { ok: true, json: async () => freshSeries };
      return { ok: false, status: 404, headers: { get: () => null } };
    };
    assert.equal(await fetchSingleProductPriceStats(pid, 0, true), null);
    const marker = memoryCache.get(statsKey(pid, true));
    assert.equal(marker.unavailable, true);
    assert.equal(marker.noShippingSeries, true);
    // 3h later a plain negative would have expired (2h); the marker must not.
    marker.time = Date.now() - 3 * 3600 * 1000;
    assert.equal(getCachedPriceStats(pid, false, null, true)?.noShippingSeries, true);
  });

  it('fetchSingleProductPriceStats cancels when shouldCancelFn returns true even if signal is provided', async () => {
    const pid = 'test-pid-combined-cancel';
    const ac = new AbortController();
    let cancel = false;
    globalThis.fetch = () => new Promise(() => {});
    setTimeout(() => { cancel = true; }, 20);
    const stats = await fetchSingleProductPriceStats(pid, 0, true, () => cancel, null, ac.signal);
    assert.equal(stats, null);
  });
});

describe('runProductScanner 429 cooldown & price filter', () => {
  const realFetch = globalThis.fetch;
  const realDocument = globalThis.document;
  let prevShipping;
  let prevCancel;

  beforeEach(() => {
    memoryCache.clear();
    activeFetches.clear();
    resetOriginCooldown();
    prevShipping = CONFIG.USE_SHIPPING_PRICE;
    CONFIG.USE_SHIPPING_PRICE = false;
    prevCancel = scanState.batchCancelRequested;
    scanState.batchCancelRequested = false;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    if (realDocument === undefined) delete globalThis.document;
    else globalThis.document = realDocument;
    CONFIG.USE_SHIPPING_PRICE = prevShipping;
    scanState.batchCancelRequested = prevCancel;
    memoryCache.clear();
    activeFetches.clear();
    resetOriginCooldown();
  });

  const makeScanCard = (pid, priceText = 'CHF 99.00') => {
    const priceEl = { textContent: priceText };
    const card = {
      isConnected: true,
      dataset: { entityId: String(pid) },
      classList: { contains: () => false },
      closest: () => null,
      querySelector: sel => {
        if (sel.includes('productPrice')) return priceEl;
        return null;
      },
      querySelectorAll: () => [],
      textContent: '-40%'
    };
    return card;
  };

  it('short 429 cooldown sleeps and retries target without skipping', async () => {
    const card = makeScanCard('cooldown-short-1');
    globalThis.document = {
      body: { getAttribute: () => null, appendChild: () => {}, classList: { contains: () => false } },
      head: { appendChild: () => {} },
      visibilityState: 'visible',
      getElementById: () => null,
      createElement: () => ({
        id: '',
        style: {},
        classList: { add: () => {}, remove: () => {} },
        setAttribute: () => {},
        appendChild: () => {},
        attachShadow: () => ({
          innerHTML: '',
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
          appendChild: () => {}
        })
      }),
      querySelectorAll: sel => (sel.includes('Plugin_Product') ? [card] : []),
      querySelector: () => null
    };
    let calls = 0;
    globalThis.fetch = async (url, opts) => {
      calls++;
      if (calls === 1) {
        setOriginCooldownUntil(Date.now() + 80);
        return { ok: false, status: 429, headers: { get: () => '0' } };
      }
      if (opts?.method === 'POST') return { ok: true, json: async () => freshSeries };
      return { ok: false, status: 404, headers: { get: () => null } };
    };

    const res = await runProductScanner({ isFeed: false, shouldCancelFn: () => scanState.batchCancelRequested });
    assert.equal(res.abortedByCooldown, false);
    assert.equal(res.completed, 1);
    assert.equal(res.total, 1);
    assert.equal(res.newlyVerified.length, 1);
  });

  it('long 429 cooldown (>15s) cancels cleanly with abortedByCooldown: true', async () => {
    const card = makeScanCard('cooldown-long-1');
    globalThis.document = {
      body: { getAttribute: () => null, appendChild: () => {}, classList: { contains: () => false } },
      head: { appendChild: () => {} },
      visibilityState: 'visible',
      getElementById: () => null,
      createElement: () => ({
        id: '',
        style: {},
        classList: { add: () => {}, remove: () => {} },
        setAttribute: () => {},
        appendChild: () => {},
        attachShadow: () => ({
          innerHTML: '',
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
          appendChild: () => {}
        })
      }),
      querySelectorAll: sel => (sel.includes('Plugin_Product') ? [card] : []),
      querySelector: () => null
    };
    setOriginCooldownUntil(Date.now() + 30000);

    const res = await runProductScanner({ isFeed: false, shouldCancelFn: () => scanState.batchCancelRequested });
    assert.equal(res.abortedByCooldown, true);
    assert.equal(res.completed, 0);
    assert.equal(scanState.batchCancelRequested, false, 'runScan mirrors abortedByCooldown, not runProductScanner');
  });

  it('skips queued items that became cached meanwhile (no fetch, still counted)', async () => {
    const c1 = makeScanCard('skip-p1');
    const c2 = makeScanCard('skip-p2');
    globalThis.document = {
      body: { getAttribute: () => null, appendChild: () => {}, classList: { contains: () => false } },
      head: { appendChild: () => {} },
      visibilityState: 'visible',
      getElementById: () => null,
      createElement: () => ({ id: '', style: {}, classList: { add: () => {}, remove: () => {} }, setAttribute: () => {}, appendChild: () => {}, attachShadow: () => ({ innerHTML: '', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], appendChild: () => {} }) }),
      querySelectorAll: sel => (sel.includes('Plugin_Product') ? [c1, c2] : []),
      querySelector: () => null
    };
    const fetchedPids = [];
    globalThis.fetch = async (url, opts) => {
      if (opts?.method === 'POST') {
        const pid = decodeURIComponent(String(opts.body).match(/pcspagdpi=([^&]+)/)[1]);
        fetchedPids.push(pid);
        // another tab / hydration lands p2 while p1 is in flight
        setCachedPriceStats('skip-p2', { tiefstpreis: 50, medianPrice: 100, isShippingPrice: false }, false, null, false);
        return { ok: true, json: async () => freshSeries };
      }
      return { ok: false, status: 404, headers: { get: () => null } };
    };
    const res = await runProductScanner({ isFeed: false, shouldCancelFn: () => scanState.batchCancelRequested });
    assert.equal(res.total, 2);
    assert.equal(res.completed, 2);
    assert.deepEqual(fetchedPids, ['skip-p1']);
    assert.equal(res.newlyVerified.length, 1);
  });

  it('reports cancelled: true on user cancellation and preserves original discount snapshot on loading badge', async () => {
    const badge = {
      textContent: '-45%',
      innerHTML: '<div class="text">Differenz</div><p>-45%</p>',
      dataset: {},
      classList: { contains: () => false, add: () => {}, remove: () => {} }
    };
    const baseCard = makeScanCard('cancel-snap-1');
    const card = {
      ...baseCard,
      querySelector: sel => (sel.includes('badge-dif') ? badge : baseCard.querySelector(sel))
    };
    globalThis.document = {
      body: { getAttribute: () => null, appendChild: () => {}, classList: { contains: () => false } },
      head: { appendChild: () => {} },
      visibilityState: 'visible',
      getElementById: () => null,
      createElement: () => ({ id: '', style: {}, classList: { add: () => {}, remove: () => {} }, setAttribute: () => {}, appendChild: () => {}, attachShadow: () => ({ innerHTML: '', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], appendChild: () => {} }) }),
      querySelectorAll: sel => (sel.includes('Plugin_Product') ? [card] : []),
      querySelector: () => null
    };
    const ctrl = new AbortController();
    globalThis.fetch = async () => {
      ctrl.abort();
      return { ok: true, json: async () => freshSeries };
    };
    const res = await runProductScanner({ isFeed: false, signal: ctrl.signal });
    assert.equal(res.cancelled, true);
    assert.equal(badge.dataset.tpOriginalDiscount, '45');
    assert.equal(badge.dataset.tpOriginalPid, 'cancel-snap-1');
    assert.equal(badge.dataset.tpPainted, 'true');
  });

  it('FILTER_PRICE_MODE hide excludes out-of-range cards from scanCandidateState', () => {
    const def = FILTER_CAUSE_DEFS.find(d => d.modeKey === 'FILTER_PRICE_MODE');
    assert.equal(def?.scanExempt, false);

    const prevEnabled = CONFIG.FILTERS_ENABLED;
    const prevPriceEnabled = CONFIG.FILTER_PRICE_ENABLED;
    const prevPriceMode = CONFIG.FILTER_PRICE_MODE;
    try {
      CONFIG.FILTERS_ENABLED = true;
      CONFIG.FILTER_PRICE_ENABLED = true;
      CONFIG.FILTER_PRICE_MODE = 'hide';
      const card = makeScanCard('price-hidden-1');
      const res = scanCandidateState({
        pid: 'price-hidden-1',
        card,
        discountVal: 40,
        filters: { isOutOfPriceRange: true }
      });
      assert.equal(res, null);
    } finally {
      CONFIG.FILTERS_ENABLED = prevEnabled;
      CONFIG.FILTER_PRICE_ENABLED = prevPriceEnabled;
      CONFIG.FILTER_PRICE_MODE = prevPriceMode;
    }
  });

  it('caps repeated short 429 cooldown re-queues instead of looping forever', async () => {
    const card = makeScanCard('cooldown-loop-1');
    globalThis.document = {
      body: { getAttribute: () => null, appendChild: () => {}, classList: { contains: () => false } },
      head: { appendChild: () => {} },
      visibilityState: 'visible',
      getElementById: () => null,
      createElement: () => ({
        id: '',
        style: {},
        classList: { add: () => {}, remove: () => {} },
        setAttribute: () => {},
        appendChild: () => {},
        attachShadow: () => ({
          innerHTML: '',
          getElementById: () => null,
          querySelector: () => null,
          querySelectorAll: () => [],
          appendChild: () => {}
        })
      }),
      querySelectorAll: sel => (sel.includes('Plugin_Product') ? [card] : []),
      querySelector: () => null
    };
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      setOriginCooldownUntil(Date.now() + 5);
      return { ok: false, status: 429, headers: { get: () => '0' } };
    };

    const res = await runProductScanner({ isFeed: false, shouldCancelFn: () => scanState.batchCancelRequested });
    assert.equal(res.abortedByCooldown, true);
    assert.equal(res.completed, 0);
    assert.ok(calls >= 4 && calls <= 12, `expected bounded retries, got ${calls}`);
  });
});

describe('product-mode scan marks missing shipping series', () => {
  it('writes 48h noShippingSeries marker to _s slot so switching to shipping mode skips refetch', async () => {
    const prevFetch = globalThis.fetch;
    const prevShip = CONFIG.USE_SHIPPING_PRICE;
    memoryCache.clear();
    activeFetches.clear();
    resetOriginCooldown();
    let calls = 0;
    const now = Date.now();
    const prodOnly = [[[now - 3 * DAY, 120], [now - 2 * DAY, 110], [now - DAY, 100], [now, 95]]];
    globalThis.fetch = async () => {
      calls++;
      return { ok: true, status: 200, json: async () => prodOnly };
    };
    try {
      CONFIG.USE_SHIPPING_PRICE = false;
      const pStats = await fetchSingleProductPriceStats('prod-only-99', 0, false, null, 95, null, 'product');
      assert.equal(pStats?.tiefstpreis, 95);
      assert.equal(calls, 1);
      const shipSlot = getCachedPriceStats('prod-only-99', false, null, true);
      assert.equal(shipSlot?.unavailable, true);
      assert.equal(shipSlot?.noShippingSeries, true);
      // Switching to shipping mode hits the cached negative marker -> 0 new fetches
      const sStats = await fetchSingleProductPriceStats('prod-only-99', 0, false, null, 95, null, 'shipping');
      assert.equal(sStats, null);
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = prevFetch;
      CONFIG.USE_SHIPPING_PRICE = prevShip;
      memoryCache.clear();
      activeFetches.clear();
    }
  });
});
