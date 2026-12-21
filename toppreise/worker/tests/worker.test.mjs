import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  loadState,
  saveStateAtomic,
  dealKey,
  shouldCheckPriceChart,
  scoringSignature,
  shouldUsePriceCache,
  acquireLock,
  releaseLock
} from '../lib/state.mjs';
import {
  extractCardsFromHtml,
  filterCandidates,
  evaluateCandidate,
  pickPriceSeries,
  updateCookieJar,
  serializeCookieJar,
  validateToppreiseUrl,
  appendSearchQuery,
  resolveFeedPlan,
  fetchFeedCards,
  fetchPriceSeries
} from '../lib/toppreise.mjs';
import {
  DEFAULT_WORKER_LAYOUT,
  formatDealPayload,
  sendDeal,
  sendAdminAlert
} from '../lib/discord.mjs';
import { runWorker, loadDotEnv, parseArgs } from '../cli.mjs';

const DAY = 86400 * 1000;
const HOUR = 3600 * 1000;
const FAKE_HOOK = 'https://discord.com/api/webhooks/123456789/abcdef_token';

const tmpDirs = [];
function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-worker-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
});

const SAMPLE_CARD_HTML = `
<html><body>
  <div class="Plugin_Product" data-entity-id="853103">
    <div class="product-image">
      <img class="Plugin_Image" src="/img/p/853103.jpg" alt="Test SSD" />
    </div>
    <div class="productDetails">
      <a class="bold" href="/preisvergleich/SSD/Crucial-T700-2TB-p853103">Crucial T700 2TB NVMe SSD</a>
    </div>
    <div class="Plugin_PriceInformation">
      <div class="productPrice"><span class="Plugin_Price">CHF 199.90</span></div>
      <div class="shippingPrice"><span class="Plugin_Price">CHF 206.90</span></div>
    </div>
    <div class="Plugin_DealerRelProdPriceInfo">
      <span class="title">Digitec</span>
      <a href="/go/123">Offer</a>
      <div class="productPrice"><span class="Plugin_Price">CHF 199.90</span></div>
      <div class="shippingPrice"><span class="Plugin_Price">CHF 206.90</span></div>
    </div>
    <div class="offers">12 Angebote</div>
    <span class="badge-dif">-18%</span>
  </div>
  <div class="Plugin_Product" data-entity-id="999001">
    <div class="productDetails">
      <a class="bold" href="/preisvergleich/Kabel/USB-Kabel-2m-p999001">USB Kabel 2m</a>
    </div>
    <div class="Plugin_PriceInformation">
      <div class="productPrice"><span class="Plugin_Price">CHF 12.00</span></div>
    </div>
    <div class="offers">2 Angebote</div>
  </div>
</body></html>
`;

function makeSeries(prices, nowMs = Date.now()) {
  const start = nowMs - (prices.length - 1) * DAY;
  return prices.map((p, i) => [start + i * DAY, p]);
}

describe('state ledger & cooldown gating', () => {
  it('isolates product and shipping bases in dealKey', () => {
    assert.equal(dealKey('123', 'product'), '123:product');
    assert.equal(dealKey('123', 'shipping'), '123:shipping');
    assert.notEqual(dealKey('123', 'product'), dealKey('123', 'shipping'));
  });

  it('gates pricechart checks during cooldown unless price drops >= realertDropPct', () => {
    const now = 1_700_000_000_000;
    const opts = { cooldownHours: 72, realertDropPct: 5 };
    const posted = { lastPostedPriceCents: 10000, lastPostedAt: now - 12 * HOUR };

    assert.equal(shouldCheckPriceChart(undefined, 10000, now, opts), true);
    assert.equal(shouldCheckPriceChart(posted, 10000, now, opts), false);
    assert.equal(shouldCheckPriceChart(posted, 9600, now, opts), false);
    assert.equal(shouldCheckPriceChart(posted, 9500, now, opts), true);
    assert.equal(shouldCheckPriceChart(posted, 9900, now + 73 * HOUR, opts), true);
    assert.equal(shouldCheckPriceChart(posted, 10000, now + 73 * HOUR, opts), false);
  });

  it('saves atomically, caps runs at 50, and prunes stale postedDeals', () => {
    const dir = makeTmpDir();
    const statePath = path.join(dir, 'state.json');
    const now = 1_700_000_000_000;

    assert.deepEqual(loadState(statePath).postedDeals, {});
    const runs = Array.from({ length: 65 }, (_, i) => ({ status: 'ok', i }));
    saveStateAtomic(statePath, {
      forumDetected: { k: true },
      postedDeals: {
        'fresh:product': { pid: 'fresh', lastSeenAt: now - DAY, lastPostedPriceCents: 5000 },
        'stale:product': { pid: 'stale', lastSeenAt: now - 150 * DAY, lastPostedPriceCents: 5000 }
      },
      runs
    }, now);

    const loaded = loadState(statePath);
    assert.equal(loaded.runs.length, 50);
    assert.equal(loaded.runs[0].i, 15);
    assert.ok(loaded.postedDeals['fresh:product']);
    assert.equal(loaded.postedDeals['stale:product'], undefined);
    assert.equal(loaded.forumDetected.k, true);
  });

  it('recovers stale PID locks and prevents double locking', () => {
    const dir = makeTmpDir();
    const lockPath = path.join(dir, 'worker.lock');
    assert.equal(acquireLock(lockPath), true);
    assert.equal(acquireLock(lockPath), false);
    releaseLock(lockPath);

    fs.writeFileSync(lockPath, '999999\n');
    assert.equal(acquireLock(lockPath), true);
    releaseLock(lockPath);
  });

  it('gates rejected priceCache entries by price, TTL, and scoringSignature and prunes at 30d', () => {
    const now = 1_700_000_000_000;
    const entry = { checkedPriceCents: 19990, checkedAt: now - 6 * HOUR, reason: 'min-score' };
    assert.equal(shouldUsePriceCache(entry, 19990, now, { rejectCacheHours: 24 }), true);
    assert.equal(shouldUsePriceCache(entry, 19900, now, { rejectCacheHours: 24 }), false);
    assert.equal(shouldUsePriceCache(entry, 19990, now + 20 * HOUR, { rejectCacheHours: 24 }), false);
    assert.equal(shouldUsePriceCache(entry, 19990, now, { rejectCacheHours: 0 }), false);

    assert.notEqual(
      scoringSignature({ minScorePct: 30, weightRecord: 0.75 }),
      scoringSignature({ minScorePct: 20, weightRecord: 0.75 })
    );

    const dir = makeTmpDir();
    const statePath = path.join(dir, 'state.json');
    saveStateAtomic(statePath, {
      priceCacheSig: 'sig-a',
      priceCache: {
        'fresh:product': { checkedPriceCents: 1000, checkedAt: now - DAY, reason: 'markup' },
        'stale:product': { checkedPriceCents: 1000, checkedAt: now - 40 * DAY, reason: 'markup' }
      }
    }, now);
    const loaded = loadState(statePath);
    assert.equal(loaded.priceCacheSig, 'sig-a');
    assert.ok(loaded.priceCache['fresh:product']);
    assert.equal(loaded.priceCache['stale:product'], undefined);
  });
});

describe('toppreise extraction, filtering & scoring', () => {
  it('reuses page/cards.js + product-offers.js via linkedom for both bases', () => {
    const prod = extractCardsFromHtml(SAMPLE_CARD_HTML, { basis: 'product' });
    assert.equal(prod.length, 2);
    assert.equal(prod[0].pid, '853103');
    assert.equal(prod[0].price, 199.9);
    assert.equal(prod[0].priceShipping, 206.9);
    assert.equal(prod[0].offerCount, 12);
    assert.equal(prod[0].siteDiff, -18);
    assert.equal(prod[0].dealer, 'Digitec');
    assert.match(prod[0].url, /Crucial-T700-2TB-p853103$/);
    assert.match(prod[0].imageUrl, /\/img\/p\/853103\.jpg$/);

    const ship = extractCardsFromHtml(SAMPLE_CARD_HTML, { basis: 'shipping' });
    assert.equal(ship[0].price, 206.9);
    assert.equal(ship[0].basis, 'shipping');
  });

  it('applies negative terms (short word-boundary vs long substring), minOffers, and price bounds', () => {
    const cards = extractCardsFromHtml(SAMPLE_CARD_HTML, { basis: 'product' });
    assert.equal(filterCandidates(cards, { minOffers: 5 }).length, 1);
    assert.equal(filterCandidates(cards, { negativeTerms: ['kabel'] }).length, 1);
    // Short term "usb" must match word boundary, not inside unrelated tokens.
    assert.equal(filterCandidates(cards, { negativeTerms: ['usb'] }).length, 1);
    assert.equal(filterCandidates(cards, { negativeTerms: ['ssd'] }).length, 1);
    assert.equal(filterCandidates(cards, { negativeTerms: ['cruc'] }).length, 1);
    assert.equal(filterCandidates(cards, {}, { minPriceChf: 50, maxPriceChf: 250 }).length, 1);
  });

  it('evaluates verified lows, rejects markups, and gates unqualified fallback histories', () => {
    const now = Date.now();
    const card = { pid: '1', price: 80, priceCents: 8000, title: 'Deal' };
    const goodSeries = makeSeries([120, 120, 115, 110, 110, 105, 100, 100, 100, 80], now);
    const qualified = evaluateCandidate(card, goodSeries, { minPoints: 5, weightRecord: 0.5, minScorePct: 5, minSavingsChf: 5 }, now);
    assert.equal(qualified.qualified, true);
    assert.equal(qualified.reason, 'blend');
    assert.ok(qualified.scorePct >= 15);
    assert.ok(qualified.savingsChf > 10);

    const markupCard = { pid: '1', price: 130, priceCents: 13000, title: 'Expensive' };
    const markup = evaluateCandidate(markupCard, goodSeries, { minPoints: 5 }, now);
    assert.equal(markup.qualified, false);
    assert.equal(markup.reason, 'markup');

    const thinSeries = makeSeries([100, 90, 80], now);
    assert.equal(evaluateCandidate(card, thinSeries, { minPoints: 5, requireQualified: true }, now).qualified, false);
    assert.equal(evaluateCandidate(card, thinSeries, { minPoints: 5, requireQualified: false, minScorePct: 5, minSavingsChf: 1 }, now).qualified, true);
  });

  it('picks correct shipping/product series and serializes session cookies', () => {
    const prodSeries = [[1, 10]];
    const shipSeries = [[1, 15]];
    assert.equal(pickPriceSeries([prodSeries, shipSeries], 'product').series, prodSeries);
    assert.equal(pickPriceSeries([prodSeries, shipSeries], 'shipping').series, shipSeries);

    const jar = new Map();
    updateCookieJar(jar, { getSetCookie: () => ['PHPSESSID=abc; Path=/; HttpOnly', 'waf=123; Secure'] });
    assert.equal(serializeCookieJar(jar), 'PHPSESSID=abc; waf=123');
  });

  it('supports feed.q keyword query and raw feed.urls overrides safely', async () => {
    assert.equal(
      appendSearchQuery('https://www.toppreise.ch/produktsuche?sfh=pr~4%2ba~1', 'zigbee hub'),
      'https://www.toppreise.ch/produktsuche?sfh=pr~4%2ba~1&q=zigbee%20hub'
    );
    assert.equal(appendSearchQuery('https://www.toppreise.ch/produktsuche', 'zigbee'), 'https://www.toppreise.ch/produktsuche?q=zigbee');
    assert.equal(appendSearchQuery('https://www.toppreise.ch/produktsuche?sfh=pr~2', '   '), 'https://www.toppreise.ch/produktsuche?sfh=pr~2');

    const rawUrl = 'https://www.toppreise.ch/produktsuche?q=zigbee&sfh=pr%7E2';
    assert.equal(validateToppreiseUrl(rawUrl), rawUrl);
    assert.throws(() => validateToppreiseUrl('http://www.toppreise.ch/produktsuche?q=zigbee'));
    assert.throws(() => validateToppreiseUrl('https://evil.example/produktsuche?q=zigbee'));
    assert.throws(() => validateToppreiseUrl('not-a-url'));

    const qPlan = resolveFeedPlan({ q: 'zigbee', ratings: ['2', '4'], categoryMode: 'custom', includeCatIds: ['c200'], availability: '1', pagesPerSource: 1 });
    assert.equal(qPlan.plan.length, 2);
    assert.ok(qPlan.plan.every(s => s.url.includes('q=zigbee') && s.url.includes('%2b')));

    await assert.rejects(
      () => fetchFeedCards(
        { feed: { urls: [rawUrl] }, filters: { shippingBasis: 'product' }, http: { feedPacingMs: 0, timeoutMs: 5000 } },
        {
          fetchFn: async () => new Response('<html><head><title>Kurze Prüfung</title></head></html>', { status: 200 }),
          sleepFn: async () => {}
        }
      ),
      err => err.wafBlocked === true && /challenge page/i.test(err.message)
    );

    const urlPlan = resolveFeedPlan({ q: 'ignored', urls: [rawUrl, 'https://www.toppreise.ch/produktsuche?q=zigbee&sfh=pr%7E4'] });
    assert.equal(urlPlan.plan.length, 2);
    assert.equal(urlPlan.plan[0].url, rawUrl);

    const seenUrls = [];
    const res = await fetchFeedCards(
      { feed: { urls: urlPlan.plan.map(s => s.url) }, filters: { shippingBasis: 'product' }, http: { feedPacingMs: 0, timeoutMs: 5000 } },
      {
        fetchFn: async url => {
          seenUrls.push(String(url));
          return new Response(SAMPLE_CARD_HTML, { status: 200 });
        },
        sleepFn: async () => {}
      }
    );
    assert.deepEqual(seenUrls, urlPlan.plan.map(s => s.url));
    assert.equal(res.cards.length, 2);
  });

  it('retries once on transient 502/503 and feed 429, never retrying 403', async () => {
    let feedAttempts = 0;
    const feedRes = await fetchFeedCards(
      { feed: { urls: ['https://www.toppreise.ch/produktsuche?cpsids=c200'] }, http: { feedPacingMs: 0, timeoutMs: 5000 } },
      {
        fetchFn: async () => {
          feedAttempts++;
          if (feedAttempts === 1) return new Response('bad gw', { status: 502 });
          return new Response(SAMPLE_CARD_HTML, { status: 200 });
        },
        sleepFn: async () => {}
      }
    );
    assert.equal(feedAttempts, 2);
    assert.equal(feedRes.cards.length, 2);

    let feed429Attempts = 0;
    const feed429Res = await fetchFeedCards(
      { feed: { urls: ['https://www.toppreise.ch/produktsuche?cpsids=c200'] }, http: { feedPacingMs: 0, timeoutMs: 5000 } },
      {
        fetchFn: async () => {
          feed429Attempts++;
          if (feed429Attempts === 1) return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
          return new Response(SAMPLE_CARD_HTML, { status: 200 });
        },
        sleepFn: async () => {}
      }
    );
    assert.equal(feed429Attempts, 2);
    assert.equal(feed429Res.cards.length, 2);

    let feed403Attempts = 0;
    await assert.rejects(
      () => fetchFeedCards(
        { feed: { urls: ['https://www.toppreise.ch/produktsuche?cpsids=c200'] }, http: { feedPacingMs: 0, timeoutMs: 5000 } },
        {
          fetchFn: async () => {
            feed403Attempts++;
            return new Response('forbidden', { status: 403 });
          },
          sleepFn: async () => {}
        }
      ),
      err => err.wafBlocked === true
    );
    assert.equal(feed403Attempts, 1);

    let chartAttempts = 0;
    const series = makeSeries([100, 90, 80]);
    const chartRes = await fetchPriceSeries('853103', {
      basis: 'product',
      session: { cookies: new Map(), referer: 'https://www.toppreise.ch/produktsuche' },
      config: { http: { timeoutMs: 5000 } },
      fetchFn: async () => {
        chartAttempts++;
        if (chartAttempts === 1) return new Response('unavailable', { status: 503 });
        return new Response(JSON.stringify([series, []]), { status: 200 });
      },
      sleepFn: async () => {}
    });
    assert.equal(chartAttempts, 2);
    assert.equal(chartRes.series.length, 3);
  });
});

describe('discord delivery & end-to-end CLI', () => {
  it('formats payload and retries forum thread mode on 405', async () => {
    const deal = { pid: '853103', title: 'Crucial T700', url: 'https://www.toppreise.ch/p853103', price: 199.9, dealer: 'Digitec', offerCount: 12, imageUrl: 'https://www.toppreise.ch/img/p/853103.jpg' };
    const stats = { tiefstpreis: 199.9, previousLow: 230, medianPrice: 250, horizonDays: 365, isNewAllTimeLow: true };
    const payload = formatDealPayload(deal, stats, {});
    assert.match(payload.content, /Crucial T700/);
    assert.match(payload.content, /CHF 199\.90/);

    // No dealer on /produktsuche cards -> offers merge onto price line (no orphan "+5").
    const noDealerPayload = formatDealPayload({ ...deal, dealer: '' }, stats, {});
    assert.match(noDealerPayload.content, /^# 💰 CHF 199\.90 \+12$/m);
    assert.match(noDealerPayload.forumContent, /^# 💰 CHF 199\.90 \+12$/m);
    assert.doesNotMatch(noDealerPayload.content, /^# \+12$/m);
    assert.ok(DEFAULT_WORKER_LAYOUT.includes('{price} +{offers}'));

    const customPayload = formatDealPayload({ ...deal, dealer: '' }, stats, { recipe: '## {title}\n{price}' });
    assert.equal(customPayload.content.split('\n').length, 2);

    const origFetch = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      if (calls.length === 1) return new Response('{"code":220001}', { status: 400 });
      return new Response('{"id":"msg1","channel_id":"th1"}', { status: 200 });
    };
    try {
      const state = { forumDetected: {} };
      const res = await sendDeal(FAKE_HOOK, payload, state, { forumMode: 'auto' }, { sleepFn: async () => {} });
      assert.equal(res.ok, true);
      assert.equal(res.forum, true);
      assert.equal(calls.length, 2);
      assert.equal(calls[1].body.thread_name, 'Crucial T700');
      assert.equal(Object.values(state.forumDetected)[0], true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('skips admin alert when webhook unset and handles env parsing', async () => {
    assert.equal(await sendAdminAlert('', 'boom'), false);
    const dir = makeTmpDir();
    const envPath = path.join(dir, '.env');
    fs.writeFileSync(envPath, 'FOO="bar"\nEXISTING=override\n');
    const target = { EXISTING: 'keep' };
    loadDotEnv(envPath, target);
    assert.equal(target.FOO, 'bar');
    assert.equal(target.EXISTING, 'keep');
    assert.equal(parseArgs(['--dry-run', '--limit', '3']).limit, 3);
  });

  it('runs --seed-only and --dry-run end-to-end without posting to Discord', async () => {
    const dir = makeTmpDir();
    const cfgPath = path.join(dir, 'config.json');
    const statePath = path.join(dir, 'state.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      feed: { id: 't', ratings: ['4'], categoryMode: 'custom', includeCatIds: ['c200'], pagesPerSource: 1 },
      filters: { negativeTerms: [], minOffers: 5, shippingBasis: 'product' },
      scoring: { horizonDays: 365, minPoints: 5, weightRecord: 0.5, minScorePct: 5, minSavingsChf: 5, requireQualified: true },
      posting: { maxPostsPerRun: 5, cooldownHours: 72, realertDropPct: 5 },
      http: { feedPacingMs: 0, chartPacingMs: 0, timeoutMs: 5000 }
    }));

    const now = Date.now();
    const series = makeSeries([280, 270, 260, 250, 250, 240, 230, 225, 220, 199.9], now);
    const fetchCalls = [];
    const fetchFn = async url => {
      fetchCalls.push(String(url));
      if (String(url).includes('/produktsuche')) {
        return new Response(SAMPLE_CARD_HTML, { status: 200, headers: { 'set-cookie': 's=1; Path=/' } });
      }
      if (String(url).includes('/pricechart')) {
        return new Response(JSON.stringify([series, []]), { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const seed = await runWorker(
      { configPath: cfgPath, statePath, dryRun: false, seedOnly: true, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now, log: () => {}, env: {} }
    );
    assert.equal(seed.summary.filtered, 1);
    assert.equal(seed.summary.posted, 0);
    assert.equal(fetchCalls.filter(u => u.includes('/pricechart')).length, 0);

    // Immediate dry-run after seed must skip pricechart due to cooldown gate.
    const dryAfterSeed = await runWorker(
      { configPath: cfgPath, statePath, dryRun: true, seedOnly: false, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now + HOUR, log: () => {}, env: {} }
    );
    assert.equal(dryAfterSeed.summary.checked, 0);
    assert.equal(fetchCalls.filter(u => u.includes('/pricechart')).length, 0);

    // Dry-run against fresh state checks pricechart and qualifies the deal without writing state.
    const freshState = path.join(dir, 'fresh.json');
    const dryFresh = await runWorker(
      { configPath: cfgPath, statePath: freshState, dryRun: true, seedOnly: false, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now, log: () => {}, env: {} }
    );
    assert.equal(dryFresh.summary.checked, 1);
    assert.equal(dryFresh.summary.qualified, 1);
    assert.equal(fs.existsSync(freshState), false);
  });

  it('caches rejected cards, populates reasons/nearMisses, and invalidates on scoring change', async () => {
    const dir = makeTmpDir();
    const cfgPath = path.join(dir, 'config.json');
    const statePath = path.join(dir, 'state.json');
    const writeCfg = minScorePct => fs.writeFileSync(cfgPath, JSON.stringify({
      feed: { id: 't', ratings: ['4'], categoryMode: 'custom', includeCatIds: ['c200'], pagesPerSource: 1 },
      filters: { negativeTerms: [], minOffers: 5, shippingBasis: 'product' },
      scoring: { horizonDays: 365, minPoints: 5, weightRecord: 0.5, minScorePct, minSavingsChf: 5, requireQualified: true },
      posting: { maxPostsPerRun: 5, cooldownHours: 72, realertDropPct: 5 },
      http: { feedPacingMs: 0, chartPacingMs: 0, rejectCacheHours: 24, timeoutMs: 5000 }
    }));
    writeCfg(30);

    const now = Date.now();
    // ~17-20% discount -> below minScorePct 30, qualifies at minScorePct 10.
    const series = makeSeries([280, 270, 260, 250, 250, 240, 230, 225, 220, 199.9], now);
    let chartCalls = 0;
    const fetchFn = async url => {
      if (String(url).includes('/produktsuche')) {
        return new Response(SAMPLE_CARD_HTML, { status: 200, headers: { 'set-cookie': 's=1; Path=/' } });
      }
      if (String(url).includes('/pricechart')) {
        chartCalls++;
        return new Response(JSON.stringify([series, []]), { status: 200 });
      }
      throw new Error(`Unexpected fetch ${url}`);
    };

    const run1 = await runWorker(
      { configPath: cfgPath, statePath, dryRun: false, seedOnly: false, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now, log: () => {}, env: { DISCORD_WEBHOOK_URL: FAKE_HOOK } }
    );
    assert.equal(run1.summary.checked, 1);
    assert.equal(run1.summary.posted, 0);
    assert.equal(run1.summary.reasons['min-score'], 1);
    assert.equal(run1.nearMisses.length, 1);
    assert.equal(chartCalls, 1);

    // Second run within 24h at same price & config skips pricechart via priceCache.
    const run2 = await runWorker(
      { configPath: cfgPath, statePath, dryRun: true, seedOnly: false, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now + HOUR, log: () => {}, env: {} }
    );
    assert.equal(run2.summary.checked, 0);
    assert.equal(run2.summary.cacheHits, 1);
    assert.equal(run2.summary.reasons['min-score'], 1);
    assert.equal(chartCalls, 1);

    // Changing minScorePct invalidates priceCacheSig automatically.
    writeCfg(10);
    const run3 = await runWorker(
      { configPath: cfgPath, statePath, dryRun: true, seedOnly: false, limit: null },
      { fetchFn, sleepFn: async () => {}, nowFn: () => now + HOUR, log: () => {}, env: {} }
    );
    assert.equal(run3.summary.cacheHits, 0);
    assert.equal(run3.summary.checked, 1);
    assert.equal(run3.summary.qualified, 1);
    assert.equal(chartCalls, 2);
  });

  it('treats confirmed 0-hit Toppreise page as clean ok run while still failing on selector drift', async () => {
    const dir = makeTmpDir();
    const cfgPath = path.join(dir, 'config.json');
    const statePath = path.join(dir, 'state.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      feed: { id: 'empty', ratings: ['2'], categoryMode: 'custom', includeCatIds: ['c200'], pagesPerSource: 1 },
      filters: { negativeTerms: [], minOffers: 0, shippingBasis: 'product' },
      scoring: { horizonDays: 365, minPoints: 5, weightRecord: 0.75, minScorePct: 30, minSavingsChf: 5, requireQualified: true },
      posting: { maxPostsPerRun: 5, cooldownHours: 72, realertDropPct: 5 },
      http: { feedPacingMs: 0, chartPacingMs: 0, timeoutMs: 5000 }
    }));

    const EMPTY_CONFIRMED_HTML = `<!doctype html><html><body>
      <main id="tpMain"><div id="Page_Browsing">
        <div class="Plugin_MatchingsCountBrowsing" data-state-hits="0"><span class="f_hits">keine Treffer</span></div>
        <div class="Plugin_MixedBrowsingList"><div class="f_noHits_filtered">Keine Treffer</div></div>
      </div></main></body></html>`;
    const DRIFT_HTML = `<!doctype html><html><body>
      <main id="tpMain"><div id="Page_Browsing">
        <div class="Plugin_MatchingsCountBrowsing" data-state-hits="1&#39;240"><span class="f_hits">1'240 Treffer</span></div>
        <div class="Plugin_MixedBrowsingList"><div class="changed-card-markup">broken</div></div>
      </div></main></body></html>`;

    const adminAlerts = [];
    const emptyRes = await runWorker(
      { configPath: cfgPath, statePath, dryRun: false, seedOnly: false, limit: null },
      {
        fetchFn: async url => {
          if (String(url).includes('discord.com')) { adminAlerts.push(url); return new Response('{}', { status: 200 }); }
          return new Response(EMPTY_CONFIRMED_HTML, { status: 200 });
        },
        sleepFn: async () => {},
        log: () => {},
        env: { DISCORD_WEBHOOK_URL: FAKE_HOOK, DISCORD_ADMIN_WEBHOOK_URL: FAKE_HOOK }
      }
    );
    assert.equal(emptyRes.summary.status, 'ok');
    assert.equal(emptyRes.summary.seen, 0);
    assert.equal(emptyRes.summary.reasons['empty-feed'], 1);
    assert.equal(adminAlerts.length, 0);

    await assert.rejects(
      () => runWorker(
        { configPath: cfgPath, statePath, dryRun: false, seedOnly: false, limit: null },
        {
          fetchFn: async url => {
            if (String(url).includes('discord.com')) { adminAlerts.push(url); return new Response('{}', { status: 200 }); }
            return new Response(DRIFT_HTML, { status: 200 });
          },
          sleepFn: async () => {},
          log: () => {},
          env: { DISCORD_WEBHOOK_URL: FAKE_HOOK, DISCORD_ADMIN_WEBHOOK_URL: FAKE_HOOK }
        }
      ),
      /selector drift/i
    );
    assert.equal(adminAlerts.length, 1);
  });

  it('retries sendAdminAlert with thread_name on Discord forum channel 400 error', async () => {
    const bodies = [];
    const ok = await sendAdminAlert(FAKE_HOOK, 'worker alert', {
      fetchFn: async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        if (bodies.length === 1) return new Response('{"code":220001,"message":"Webhooks posted to forum channels must have a thread_name"}', { status: 400 });
        return new Response(null, { status: 204 });
      }
    });
    assert.equal(ok, true);
    assert.equal(bodies.length, 2);
    assert.equal(bodies[0].thread_name, undefined);
    assert.equal(bodies[1].thread_name, 'toppreise-worker alert');
  });

  it('emits onProgress stages and logs [posted] lines during live run', async () => {
    const dir = makeTmpDir();
    const cfgPath = path.join(dir, 'config.json');
    const statePath = path.join(dir, 'state.json');
    fs.writeFileSync(cfgPath, JSON.stringify({
      feed: { id: 'prog', ratings: ['4'], categoryMode: 'custom', includeCatIds: ['c200'], pagesPerSource: 1 },
      filters: { negativeTerms: [], minOffers: 5, shippingBasis: 'product' },
      scoring: { horizonDays: 365, minPoints: 5, weightRecord: 0.75, minScorePct: 5, minSavingsChf: 5, requireQualified: true },
      posting: { maxPostsPerRun: 5, cooldownHours: 72, realertDropPct: 5, forumMode: 'off' },
      http: { feedPacingMs: 0, chartPacingMs: 0, timeoutMs: 5000 }
    }));

    const now = Date.now();
    const series = makeSeries([280, 270, 260, 250, 250, 240, 230, 225, 220, 199.9], now);
    const stages = [];
    const logs = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response('{"id":"m1"}', { status: 200 });
    try {
      const res = await runWorker(
        { configPath: cfgPath, statePath, dryRun: false, seedOnly: false, limit: null },
        {
          fetchFn: async url => {
            if (String(url).includes('/produktsuche')) return new Response(SAMPLE_CARD_HTML, { status: 200 });
            if (String(url).includes('/pricechart')) return new Response(JSON.stringify([series, []]), { status: 200 });
            throw new Error(`Unexpected ${url}`);
          },
          sleepFn: async () => {},
          nowFn: () => now,
          log: line => logs.push(line),
          onProgress: ev => stages.push(ev.stage),
          env: { DISCORD_WEBHOOK_URL: FAKE_HOOK }
        }
      );
      assert.equal(res.summary.posted, 1);
      assert.ok(stages.includes('feed'));
      assert.ok(stages.includes('charts'));
      assert.ok(stages.includes('posting'));
      assert.ok(logs.some(l => l.startsWith('[posted] ') && l.includes('Crucial T700')));
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
