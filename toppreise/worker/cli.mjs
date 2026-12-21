#!/usr/bin/env node
/**
 * One-shot Toppreise deal scanner CLI.
 * Invoked manually or via systemd Type=oneshot timer.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadState,
  saveStateAtomic,
  dealKey,
  shouldCheckPriceChart,
  scoringSignature,
  shouldUsePriceCache,
  acquireLock,
  releaseLock
} from './lib/state.mjs';
import {
  fetchFeedCards,
  fetchPriceSeries,
  filterCandidates,
  evaluateCandidate,
  defaultSleep
} from './lib/toppreise.mjs';
import {
  formatDealPayload,
  sendDeal,
  sendAdminAlert
} from './lib/discord.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function loadDotEnv(envPath, targetEnv = process.env) {
  let raw = '';
  try { raw = fs.readFileSync(envPath, 'utf-8'); } catch (err) {
    if (err?.code === 'ENOENT') return;
    throw err;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (targetEnv[key] === undefined) targetEnv[key] = val;
  }
}

export function parseArgs(argv) {
  const opts = {
    configPath: path.join(__dirname, 'config.json'),
    statePath: path.join(__dirname, 'data', 'state.json'),
    envPath: path.join(__dirname, '.env'),
    dryRun: false,
    seedOnly: false,
    limit: null
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--seed-only') opts.seedOnly = true;
    else if (a === '--config' && argv[i + 1]) opts.configPath = path.resolve(argv[++i]);
    else if (a === '--state' && argv[i + 1]) opts.statePath = path.resolve(argv[++i]);
    else if (a === '--env' && argv[i + 1]) opts.envPath = path.resolve(argv[++i]);
    else if (a === '--limit' && argv[i + 1]) {
      const n = parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    }
  }
  return opts;
}

export async function runWorker(opts, deps = {}) {
  const fetchFn = deps.fetchFn || globalThis.fetch;
  const sleepFn = deps.sleepFn || defaultSleep;
  const nowFn = deps.nowFn || Date.now;
  const log = deps.log || console.log;
  const env = deps.env || process.env;
  const onProgress = typeof deps.onProgress === 'function' ? deps.onProgress : null;
  const startedAt = nowFn();

  const config = JSON.parse(fs.readFileSync(opts.configPath, 'utf-8'));
  const basis = config.filters?.shippingBasis === 'shipping' ? 'shipping' : 'product';
  const lockPath = `${opts.statePath}.lock`;

  if (!opts.dryRun && !acquireLock(lockPath)) {
    throw new Error(`Another worker instance holds lock ${lockPath}`);
  }

  const summary = {
    startedAt,
    finishedAt: startedAt,
    status: 'ok',
    mode: opts.seedOnly ? 'seed' : (opts.dryRun ? 'dry-run' : 'live'),
    seen: 0,
    filtered: 0,
    cacheHits: 0,
    checked: 0,
    qualified: 0,
    posted: 0,
    errors: 0,
    reasons: {},
    error: ''
  };

  const webhookUrl = String(env.DISCORD_WEBHOOK_URL || '').trim();
  const adminWebhookUrl = String(env.DISCORD_ADMIN_WEBHOOK_URL || '').trim();
  let state = null;

  try {
    if (!opts.dryRun && !opts.seedOnly && !webhookUrl) {
      throw new Error('DISCORD_WEBHOOK_URL is required for live runs (use --dry-run or --seed-only)');
    }

    state = loadState(opts.statePath);
    const { cards, session, emptyConfirmed } = await fetchFeedCards(config, { fetchFn, sleepFn, onProgress });
    summary.seen = cards.length;

    if (cards.length === 0) {
      if (!emptyConfirmed) {
        throw new Error('0 cards parsed from Toppreise feed (selector drift or unexpected HTML)');
      }
      summary.reasons['empty-feed'] = 1;
      summary.finishedAt = nowFn();
      if (!opts.dryRun) {
        state.runs.push(summary);
        saveStateAtomic(opts.statePath, state, summary.finishedAt);
      }
      log(`[worker:${summary.mode}] seen=0 (confirmed empty feed) durationMs=${summary.finishedAt - startedAt}`);
      return { summary, winners: [], nearMisses: [] };
    }

    const filtered = filterCandidates(cards, config.filters, config.feed);
    summary.filtered = filtered.length;

    const posting = config.posting || {};
    const rejectCacheHours = config.http?.rejectCacheHours ?? 24;
    const sig = scoringSignature(config.scoring);
    const cacheValid = state.priceCacheSig === sig;
    if (!cacheValid) {
      state.priceCache = {};
      state.priceCacheSig = sig;
    }

    const nowMs = nowFn();
    const pending = [];
    for (const card of filtered) {
      const key = dealKey(card.pid, basis);
      const entry = state.postedDeals[key];
      if (!shouldCheckPriceChart(entry, card.priceCents, nowMs, posting)) continue;
      if (cacheValid && shouldUsePriceCache(state.priceCache[key], card.priceCents, nowMs, { rejectCacheHours })) {
        summary.cacheHits++;
        const cachedReason = state.priceCache[key]?.reason || 'cached';
        summary.reasons[cachedReason] = (summary.reasons[cachedReason] || 0) + 1;
        continue;
      }
      pending.push(card);
    }

    if (opts.seedOnly) {
      onProgress?.({ stage: 'seed', current: filtered.length, total: filtered.length, seen: summary.seen, filtered: filtered.length });
      for (const card of filtered) {
        const key = dealKey(card.pid, basis);
        const existing = state.postedDeals[key];
        state.postedDeals[key] = {
          pid: card.pid,
          basis,
          title: card.title,
          lastPostedPriceCents: existing?.lastPostedPriceCents ?? card.priceCents,
          lastPostedAt: existing?.lastPostedAt ?? nowMs,
          lastSeenAt: nowMs,
          scorePct: existing?.scorePct ?? 0,
          seeded: true
        };
      }
      summary.finishedAt = nowFn();
      state.runs.push(summary);
      saveStateAtomic(opts.statePath, state, nowMs);
      log(`[worker:seed] seen=${summary.seen} filtered=${summary.filtered} seeded=${filtered.length} durationMs=${summary.finishedAt - startedAt}`);
      return { summary, winners: [], nearMisses: [] };
    }

    const chartPacingMs = Math.max(0, Number(config.http?.chartPacingMs ?? 700));
    const maxErrors = Math.max(1, Number(config.http?.maxConsecutiveErrors ?? 3));
    let consecutiveErrors = 0;
    const winners = [];
    const nearMisses = [];
    const bumpReason = reason => {
      const k = reason || 'unknown';
      summary.reasons[k] = (summary.reasons[k] || 0) + 1;
    };

    onProgress?.({
      stage: 'charts',
      current: 0,
      total: pending.length,
      seen: summary.seen,
      filtered: summary.filtered,
      cacheHits: summary.cacheHits,
      qualified: 0,
      errors: 0
    });

    for (let i = 0; i < pending.length; i++) {
      const card = pending[i];
      const key = dealKey(card.pid, basis);
      try {
        const { series, actualBasis } = await fetchPriceSeries(card.pid, { basis, session, config, fetchFn, sleepFn });
        consecutiveErrors = 0;
        summary.checked++;
        if (actualBasis !== basis || !series) {
          bumpReason('no-series');
          state.priceCache[key] = { checkedPriceCents: card.priceCents, checkedAt: nowMs, reason: 'no-series' };
          continue;
        }
        const verdict = evaluateCandidate(card, series, config.scoring, nowMs);
        if (verdict?.qualified) {
          delete state.priceCache[key];
          winners.push({ card, verdict });
        } else {
          const reason = verdict?.reason || 'no-stats';
          bumpReason(reason);
          state.priceCache[key] = { checkedPriceCents: card.priceCents, checkedAt: nowMs, reason };
          if (reason === 'min-score' || reason === 'min-savings') {
            nearMisses.push({ card, verdict });
          }
        }
      } catch (err) {
        summary.errors++;
        bumpReason('error');
        consecutiveErrors++;
        if (err?.wafBlocked) throw err;
        if (consecutiveErrors >= maxErrors) {
          throw new Error(`Aborting after ${consecutiveErrors} consecutive pricechart errors: ${err?.message || err}`);
        }
      } finally {
        onProgress?.({
          stage: 'charts',
          current: i + 1,
          total: pending.length,
          seen: summary.seen,
          filtered: summary.filtered,
          cacheHits: summary.cacheHits,
          qualified: winners.length,
          errors: summary.errors,
          title: card.title
        });
      }
      if (i < pending.length - 1 && chartPacingMs > 0) await sleepFn(chartPacingMs);
    }

    winners.sort((a, b) => (b.verdict.scorePct - a.verdict.scorePct) || (b.verdict.savingsChf - a.verdict.savingsChf));
    nearMisses.sort((a, b) => (b.verdict.scorePct - a.verdict.scorePct) || (b.verdict.savingsChf - a.verdict.savingsChf));
    const topNearMisses = nearMisses.slice(0, 5);
    summary.qualified = winners.length;

    const maxPosts = opts.limit ?? Math.max(1, Number(posting.maxPostsPerRun ?? 5));
    const toPost = winners.slice(0, maxPosts);
    const reasonSummary = Object.entries(summary.reasons).map(([k, v]) => `${k}=${v}`).join(' ');

    if (opts.dryRun) {
      for (const { card, verdict } of toPost) {
        log(`[dry-run] -${verdict.scorePct}% (CHF ${verdict.savingsChf.toFixed(2)}) CHF ${card.price.toFixed(2)} | ${card.title} | ${card.url}`);
      }
      for (const { card, verdict } of topNearMisses.slice(0, 3)) {
        log(`[near-miss] -${verdict.scorePct}% (CHF ${verdict.savingsChf.toFixed(2)}) CHF ${card.price.toFixed(2)} | ${verdict.reason} | ${card.title}`);
      }
      summary.finishedAt = nowFn();
      log(`[worker:dry-run] seen=${summary.seen} filtered=${summary.filtered} cacheHits=${summary.cacheHits} pending=${pending.length} checked=${summary.checked} qualified=${summary.qualified} wouldPost=${toPost.length} errors=${summary.errors}${reasonSummary ? ` reasons(${reasonSummary})` : ''} durationMs=${summary.finishedAt - startedAt}`);
      return { summary, winners: toPost, nearMisses: topNearMisses };
    }

    for (let idx = 0; idx < toPost.length; idx++) {
      const { card, verdict } = toPost[idx];
      onProgress?.({ stage: 'posting', current: idx + 1, total: toPost.length, title: card.title });
      const payload = formatDealPayload(card, verdict.stats, posting);
      await sendDeal(webhookUrl, payload, state, posting, { sleepFn });
      const key = dealKey(card.pid, basis);
      const postedAt = nowFn();
      state.postedDeals[key] = {
        pid: card.pid,
        basis,
        title: card.title,
        lastPostedPriceCents: card.priceCents,
        lastPostedAt: postedAt,
        lastSeenAt: postedAt,
        scorePct: verdict.scorePct
      };
      // Persist immediately after each webhook success so a mid-run failure never double-posts.
      saveStateAtomic(opts.statePath, state, postedAt);
      summary.posted++;
      log(`[posted] -${verdict.scorePct}% (CHF ${verdict.savingsChf.toFixed(2)}) CHF ${card.price.toFixed(2)} | ${card.title} | ${card.url}`);
      await sleepFn(400);
    }

    // Refresh lastSeenAt for already-tracked cards still present in feed.
    for (const card of filtered) {
      const key = dealKey(card.pid, basis);
      if (state.postedDeals[key]) state.postedDeals[key].lastSeenAt = nowFn();
    }

    summary.finishedAt = nowFn();
    state.runs.push(summary);
    saveStateAtomic(opts.statePath, state, summary.finishedAt);
    log(`[worker:live] seen=${summary.seen} filtered=${summary.filtered} cacheHits=${summary.cacheHits} checked=${summary.checked} qualified=${summary.qualified} posted=${summary.posted} errors=${summary.errors}${reasonSummary ? ` reasons(${reasonSummary})` : ''} durationMs=${summary.finishedAt - startedAt}`);
    return { summary, winners: toPost, nearMisses: topNearMisses };
  } catch (err) {
    summary.status = 'error';
    summary.error = String(err?.message || err);
    summary.finishedAt = nowFn();
    if (!opts.dryRun) {
      try {
        const target = state || loadState(opts.statePath);
        target.runs.push(summary);
        saveStateAtomic(opts.statePath, target, nowFn());
      } catch {}
      await sendAdminAlert(adminWebhookUrl, `⚠️ toppreise-worker failed: ${summary.error}`, { fetchFn });
    }
    throw err;
  } finally {
    if (!opts.dryRun) releaseLock(lockPath);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  loadDotEnv(opts.envPath);
  runWorker(opts).catch(err => {
    console.error(`[worker] fatal: ${err?.message || err}`);
    process.exit(1);
  });
}
