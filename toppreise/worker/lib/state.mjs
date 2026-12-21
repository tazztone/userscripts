/**
 * Atomic JSON state ledger and stale-PID-safe lockfile for the Toppreise worker.
 */
import fs from 'node:fs';
import path from 'node:path';

const STATE_VERSION = 1;
const MAX_RUNS = 50;
const MAX_AGE_MS = 120 * 86400 * 1000;
const MAX_CACHE_AGE_MS = 30 * 86400 * 1000;

export const emptyState = () => ({
  version: STATE_VERSION,
  forumDetected: {},
  postedDeals: {},
  priceCache: {},
  priceCacheSig: '',
  runs: []
});

export function dealKey(pid, basis = 'product') {
  return `${String(pid)}:${basis === 'shipping' ? 'shipping' : 'product'}`;
}

export function loadState(filePath) {
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return emptyState();
    return {
      version: STATE_VERSION,
      forumDetected: parsed.forumDetected && typeof parsed.forumDetected === 'object' ? parsed.forumDetected : {},
      postedDeals: parsed.postedDeals && typeof parsed.postedDeals === 'object' ? parsed.postedDeals : {},
      priceCache: parsed.priceCache && typeof parsed.priceCache === 'object' ? parsed.priceCache : {},
      priceCacheSig: typeof parsed.priceCacheSig === 'string' ? parsed.priceCacheSig : '',
      runs: Array.isArray(parsed.runs) ? parsed.runs : []
    };
  } catch (err) {
    if (err?.code === 'ENOENT') return emptyState();
    throw new Error(`Invalid state file ${filePath}: ${err?.message || err}`);
  }
}

export function saveStateAtomic(filePath, state, nowMs = Date.now()) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });

  const prunedDeals = {};
  for (const [k, v] of Object.entries(state.postedDeals || {})) {
    const ts = Number(v?.lastSeenAt || v?.lastPostedAt || 0);
    if (ts > 0 && nowMs - ts > MAX_AGE_MS) continue;
    prunedDeals[k] = v;
  }

  const prunedCache = {};
  for (const [k, v] of Object.entries(state.priceCache || {})) {
    const ts = Number(v?.checkedAt || 0);
    if (ts > 0 && nowMs - ts > MAX_CACHE_AGE_MS) continue;
    prunedCache[k] = v;
  }

  const next = {
    version: STATE_VERSION,
    forumDetected: state.forumDetected || {},
    postedDeals: prunedDeals,
    priceCache: prunedCache,
    priceCacheSig: typeof state.priceCacheSig === 'string' ? state.priceCacheSig : '',
    runs: Array.isArray(state.runs) ? state.runs.slice(-MAX_RUNS) : []
  };

  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(next, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
  return next;
}

/**
 * Cooldown gate evaluated BEFORE calling /plugins/product/pricechart.
 * Avoids re-fetching history for deals already posted at the same or higher price
 * unless the card price dropped by >= realertDropPct, or cooldown expired with a lower price.
 */
export function shouldCheckPriceChart(entry, cardPriceCents, nowMs, { cooldownHours = 72, realertDropPct = 5 } = {}) {
  if (!entry || !Number.isFinite(entry.lastPostedPriceCents) || entry.lastPostedPriceCents <= 0) {
    return true;
  }
  if (!Number.isFinite(cardPriceCents) || cardPriceCents <= 0) return false;

  const dropFactor = 1 - Math.max(0, Number(realertDropPct) || 0) / 100;
  const dropThresholdCents = Math.floor(entry.lastPostedPriceCents * dropFactor);
  if (cardPriceCents <= dropThresholdCents) return true;

  const cooldownMs = Math.max(0, Number(cooldownHours) || 0) * 3600 * 1000;
  const elapsed = nowMs - Number(entry.lastPostedAt || 0);
  if (elapsed < cooldownMs) return false;

  return cardPriceCents < entry.lastPostedPriceCents;
}

export function scoringSignature(scoring = {}) {
  const num = (v, def) => (Number.isFinite(Number(v)) ? Number(v) : def);
  return [
    num(scoring.horizonDays, 365),
    num(scoring.minPoints, 5),
    num(scoring.weightRecord, 0.75),
    Math.max(0, num(scoring.minScorePct, 0)),
    Math.max(0, num(scoring.minSavingsChf, 0)),
    scoring.requireQualified !== false ? 1 : 0
  ].join(':');
}

/**
 * Skips redundant pricechart calls for cards recently evaluated as non-qualified
 * when card price and scoring signature have not changed.
 */
export function shouldUsePriceCache(cacheEntry, cardPriceCents, nowMs, { rejectCacheHours = 24 } = {}) {
  const ttlHours = Number(rejectCacheHours);
  if (!Number.isFinite(ttlHours) || ttlHours <= 0) return false;
  if (!cacheEntry || !Number.isFinite(cacheEntry.checkedPriceCents) || !Number.isFinite(cacheEntry.checkedAt)) {
    return false;
  }
  if (!Number.isFinite(cardPriceCents) || cardPriceCents <= 0) return false;
  if (cacheEntry.checkedPriceCents !== cardPriceCents) return false;
  const elapsed = nowMs - cacheEntry.checkedAt;
  return elapsed >= 0 && elapsed < ttlHours * 3600 * 1000;
}

export function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

export function acquireLock(lockPath) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = fs.openSync(lockPath, 'wx');
      fs.writeFileSync(fd, `${process.pid}\n`);
      fs.closeSync(fd);
      return true;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      const existingPid = parseInt(String(fs.readFileSync(lockPath, 'utf-8') || '').trim(), 10);
      if (attempt === 0 && !isProcessAlive(existingPid)) {
        try { fs.unlinkSync(lockPath); } catch {}
        continue;
      }
      return false;
    }
  }
  return false;
}

export function releaseLock(lockPath) {
  try {
    const existingPid = parseInt(String(fs.readFileSync(lockPath, 'utf-8') || '').trim(), 10);
    if (existingPid === process.pid) fs.unlinkSync(lockPath);
  } catch {}
}
