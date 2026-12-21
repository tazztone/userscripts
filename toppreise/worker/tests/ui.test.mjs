import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createUiServer, validateConfig } from '../ui.mjs';

const SECRET_HOOK = 'https://discord.com/api/webhooks/999888777/SUPER_SECRET_TOKEN_XYZ';

const cleanups = [];
function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-worker-ui-test-'));
  cleanups.push(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });
  return dir;
}

async function startServer(opts = {}, deps = {}) {
  const dir = makeTmpDir();
  const configPath = path.join(dir, 'config.json');
  const statePath = path.join(dir, 'state.json');
  const envPath = path.join(dir, '.env');

  fs.writeFileSync(configPath, JSON.stringify({
    feed: { id: 'main', name: 'Test', q: '', urls: [], ratings: ['2', '4'], categoryMode: 'custom', includeCatIds: ['c200'], minPriceChf: 0, maxPriceChf: 0, availability: '1', minYear: 2024, dealerId: '', sourceSort: 'rd', pagesPerSource: 2 },
    filters: { negativeTerms: [], minOffers: 0, shippingBasis: 'product' },
    scoring: { horizonDays: 365, minPoints: 5, weightRecord: 0.75, minScorePct: 30, minSavingsChf: 5, requireQualified: true },
    posting: { maxPostsPerRun: 5, cooldownHours: 72, realertDropPct: 5, forumMode: 'auto', suppressProductEmbed: false, recipe: '' },
    http: { feedPacingMs: 500, chartPacingMs: 700, rejectCacheHours: 24, timeoutMs: 15000, maxConsecutiveErrors: 3 }
  }));
  const now = Date.now();
  fs.writeFileSync(statePath, JSON.stringify({
    version: 1,
    forumDetected: { k: true },
    postedDeals: { '100:product': { pid: '100', basis: 'product', title: 'Kept Deal', lastPostedPriceCents: 9900, lastPostedAt: now - 1000, scorePct: 40 } },
    priceCache: { '200:product': { checkedPriceCents: 5000, checkedAt: now - 500, reason: 'min-score' } },
    priceCacheSig: '365:5:0.75:30:5:1',
    runs: [{ startedAt: now - 2000, finishedAt: now - 1000, status: 'ok', mode: 'live', seen: 10, filtered: 8, cacheHits: 2, checked: 6, qualified: 1, posted: 1, errors: 0, reasons: { 'min-score': 5 } }]
  }));
  fs.writeFileSync(envPath, `DISCORD_WEBHOOK_URL=${SECRET_HOOK}\n`);

  const server = createUiServer({ configPath, statePath, envPath, ...opts }, deps);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  cleanups.push(() => new Promise(resolve => server.close(resolve)));
  return { base: `http://127.0.0.1:${port}`, configPath, statePath, envPath };
}

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()();
  }
});

describe('worker localhost Web UI', () => {
  it('serves HTML with CSP and never leaks webhook secrets in /api/status', async () => {
    const { base } = await startServer();
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(htmlRes.headers.get('content-type') || '', /text\/html/);
    assert.ok(htmlRes.headers.get('content-security-policy'));
    const html = await htmlRes.text();
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(scriptMatch, 'inline script present');
    assert.doesNotThrow(() => new Function(scriptMatch[1]));

    const statusRes = await fetch(`${base}/api/status`);
    assert.equal(statusRes.status, 200);
    const text = await statusRes.text();
    assert.equal(text.includes('SUPER_SECRET_TOKEN_XYZ'), false);
    const data = JSON.parse(text);
    assert.equal(data.webhookConfigured, true);
    assert.equal(data.adminWebhookConfigured, false);
    assert.equal(data.stats.postedCount, 1);
    assert.equal(data.stats.cacheCount, 1);
    assert.equal(data.runs.length, 1);
  });

  it('validates config strictly and persists valid updates atomically', async () => {
    const { base, configPath } = await startServer();

    const badUrl = validateConfig({ feed: { urls: ['https://evil.example/x'] } });
    assert.ok(badUrl.errors.some(e => /Disallowed URL/.test(e)));

    const badRecipe = validateConfig({ posting: { recipe: '{bogus}' } });
    assert.ok(badRecipe.errors.some(e => /posting\.recipe/.test(e)));

    const badWeight = validateConfig({ scoring: { weightRecord: 1.5 } });
    assert.ok(badWeight.errors.some(e => /weightRecord/.test(e)));

    const getRes = await fetch(`${base}/api/config`);
    const { config } = await getRes.json();

    const rejectRes = await fetch(`${base}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { ...config, posting: { ...config.posting, recipe: '{nope}' } } })
    });
    assert.equal(rejectRes.status, 400);

    const updated = {
      ...config,
      feed: { ...config.feed, q: 'zigbee' },
      scoring: { ...config.scoring, minScorePct: 25 }
    };
    const okRes = await fetch(`${base}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: updated })
    });
    assert.equal(okRes.status, 200);
    const okData = await okRes.json();
    assert.equal(okData.config.scoring.minScorePct, 25);
    assert.ok(okData.warnings.some(w => /Kurze Prüfung/.test(w)));

    const disk = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
    assert.equal(disk.scoring.minScorePct, 25);
  });

  it('blocks non-JSON content-type and foreign Origin on mutating endpoints', async () => {
    const { base } = await startServer();
    const noJson = await fetch(`${base}/api/cache/clear`, { method: 'POST', body: '{}' });
    assert.equal(noJson.status, 415);

    const badOrigin = await fetch(`${base}/api/cache/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{}'
    });
    assert.equal(badOrigin.status, 403);
  });

  it('clears priceCache without touching postedDeals or forumDetected', async () => {
    const { base, statePath } = await startServer();
    const res = await fetch(`${base}/api/cache/clear`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).cleared, 1);

    const saved = JSON.parse(fs.readFileSync(statePath, 'utf-8'));
    assert.deepEqual(saved.priceCache, {});
    assert.equal(saved.priceCacheSig, '');
    assert.ok(saved.postedDeals['100:product']);
    assert.equal(saved.forumDetected.k, true);
  });

  it('runs manual dry-run and returns 409 on concurrent request', async () => {
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const { base } = await startServer({}, {
      runWorkerFn: async (_opts, deps) => {
        deps.log('[worker:dry-run] mock');
        await gate;
        return {
          summary: { seen: 5, filtered: 4, cacheHits: 1, checked: 3, qualified: 1, errors: 0, reasons: { 'min-score': 2 } },
          winners: [{ card: { pid: '1', title: 'SSD', url: 'https://www.toppreise.ch/p1', price: 99, offerCount: 4 }, verdict: { scorePct: 35, savingsChf: 50, reason: 'blend' } }],
          nearMisses: [{ card: { pid: '2', title: 'RAM', url: 'https://www.toppreise.ch/p2', price: 50, offerCount: 2 }, verdict: { scorePct: 22, savingsChf: 15, reason: 'min-score' } }]
        };
      }
    });

    const p1 = fetch(`${base}/api/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    await new Promise(r => setTimeout(r, 20));
    const p2 = await fetch(`${base}/api/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(p2.status, 409);

    release();
    const res1 = await p1;
    assert.equal(res1.status, 200);
    const body = await res1.json();
    assert.equal(body.winners[0].title, 'SSD');
    assert.equal(body.nearMisses[0].reason, 'min-score');
    assert.deepEqual(body.logs, ['[worker:dry-run] mock']);

    const statusAfter = await (await fetch(`${base}/api/status`)).json();
    assert.ok(statusAfter.lastDryRun);
    assert.equal(statusAfter.lastDryRun.winners[0].title, 'SSD');
    assert.deepEqual(statusAfter.lastDryRun.logs, ['[worker:dry-run] mock']);
    assert.ok(statusAfter.lastDryRun.finishedAt > 0);
  });

  it('serves /api/meta constants and /api/preview URLs + Discord sample safely', async () => {
    const { base } = await startServer();
    const metaRes = await fetch(`${base}/api/meta`);
    assert.equal(metaRes.status, 200);
    const meta = await metaRes.json();
    assert.ok(meta.categories.some(c => c.id === 'c200' && /Computer/.test(c.title)));
    assert.ok(meta.ratings.some(r => r.code === '4' && /Bisher tiefster/i.test(r.badge)));
    assert.ok(meta.availability.some(a => a.value === '1'));
    assert.ok(meta.sorts.some(s => s.value === 'rd'));
    assert.ok(meta.layoutTokens.includes('price'));
    assert.ok(meta.defaultRecipe.includes('{price} +{offers}'));

    const cfg = await (await fetch(`${base}/api/config`)).json();
    const prevRes = await fetch(`${base}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: cfg.config })
    });
    assert.equal(prevRes.status, 200);
    const prev = await prevRes.json();
    assert.equal(prev.urls.length, 4); // 2 ratings * 2 pages
    assert.ok(prev.urls.every(u => u.url.startsWith('https://www.toppreise.ch/produktsuche')));
    assert.match(prev.sampleDiscord.content, /CHF 199\.90 \+8/);
    assert.doesNotMatch(prev.sampleDiscord.content, /^# \+8$/m);

    const badPrev = await fetch(`${base}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ config: { ...cfg.config, posting: { ...cfg.config.posting, recipe: '{invalid}' } } })
    });
    assert.equal(badPrev.status, 400);

    const noJson = await fetch(`${base}/api/preview`, { method: 'POST', body: '{}' });
    assert.equal(noJson.status, 415);

    const badOrigin = await fetch(`${base}/api/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{}'
    });
    assert.equal(badOrigin.status, 403);
  });

  it('handles /api/seed and /api/run with .env injection, webhook guard, and 409 overlap protection', async () => {
    const calls = [];
    let release;
    const gate = new Promise(r => { release = r; });

    const { base, envPath } = await startServer({}, {
      runWorkerFn: async (opts, deps) => {
        calls.push({ opts, webhook: deps.env?.DISCORD_WEBHOOK_URL || '' });
        deps.log(`[mock:${opts.seedOnly ? 'seed' : 'live'}]`);
        deps.onProgress?.({ stage: opts.seedOnly ? 'seed' : 'charts', current: 1, total: 3, filtered: 3 });
        if (opts.seedOnly) await gate;
        return {
          summary: { status: 'ok', mode: opts.seedOnly ? 'seed' : 'live', seen: 4, filtered: 3, checked: 2, qualified: 1, posted: opts.seedOnly ? 0 : 1, errors: 0 },
          winners: opts.seedOnly ? [] : [{ card: { pid: '1', title: 'GPU', url: 'https://www.toppreise.ch/p1', price: 499, offerCount: 4 }, verdict: { scorePct: 35, savingsChf: 150 } }],
          nearMisses: []
        };
      }
    });

    // Clear webhook in .env -> /api/run must return 400
    fs.writeFileSync(envPath, '');
    const noHookRes = await fetch(`${base}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(noHookRes.status, 400);

    // Restore webhook in .env -> takes effect without restarting UI server
    fs.writeFileSync(envPath, 'DISCORD_WEBHOOK_URL=https://discord.com/api/webhooks/111/live-token\n');

    // Cross-origin blocked on both endpoints
    const badSeedOrigin = await fetch(`${base}/api/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' },
      body: '{}'
    });
    assert.equal(badSeedOrigin.status, 403);

    // Start seed run; concurrent /api/run must return 409
    const seedPromise = fetch(`${base}/api/seed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    await new Promise(r => setTimeout(r, 20));
    const statusDuring = await (await fetch(`${base}/api/status`)).json();
    assert.equal(statusDuring.running, true);
    assert.equal(statusDuring.activeRun.progress.stage, 'seed');
    assert.deepEqual(statusDuring.activeRun.logs, ['[mock:seed]']);

    const overlapRun = await fetch(`${base}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(overlapRun.status, 409);

    release();
    const seedRes = await seedPromise;
    assert.equal(seedRes.status, 200);
    const seedBody = await seedRes.json();
    assert.equal(seedBody.mode, 'seed');
    assert.equal(seedBody.summary.filtered, 3);
    assert.deepEqual(seedBody.logs, ['[mock:seed]']);
    assert.equal(calls[0].opts.seedOnly, true);
    assert.equal(calls[0].opts.dryRun, false);

    // Live run now succeeds and receives .env webhook in deps.env
    const liveRes = await fetch(`${base}/api/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(liveRes.status, 200);
    const liveBody = await liveRes.json();
    assert.equal(liveBody.mode, 'live');
    assert.equal(liveBody.summary.posted, 1);
    assert.equal(liveBody.winners[0].title, 'GPU');
    assert.equal(calls[1].opts.seedOnly, false);
    assert.equal(calls[1].opts.dryRun, false);
    assert.equal(calls[1].webhook, 'https://discord.com/api/webhooks/111/live-token');
  });
});
