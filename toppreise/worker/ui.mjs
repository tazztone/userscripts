#!/usr/bin/env node
/**
 * Tiny zero-dependency localhost Web UI for the Toppreise worker.
 * Edits/validates config.json, inspects state.json runs & deals, clears priceCache,
 * and triggers manual dry-runs. Never exposes .env secrets.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  loadState,
  saveStateAtomic,
  isProcessAlive
} from './lib/state.mjs';
import {
  PRICE_RATING_SOURCES,
  PRICE_RATING_ORDER,
  AVAILABILITY_OPTIONS,
  SOURCE_SORT_OPTIONS,
  STATIC_ROOT_CATEGORIES
} from '../src/domain/custom-feed.js';
import { validateToppreiseUrl, resolveFeedPlan } from './lib/toppreise.mjs';
import { DEFAULT_WORKER_LAYOUT, formatDealPayload } from './lib/discord.mjs';
import {
  DEFAULT_LAYOUT,
  LAYOUT_TOKENS,
  validateLayoutRecipe
} from '../src/features/discord-recipe.js';
import { runWorker, loadDotEnv } from './cli.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_BODY_BYTES = 256 * 1024;
const CSP = "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'";

export function isLoopbackHost(host) {
  const h = String(host || '').trim().toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]';
}

export function parseUiArgs(argv, env = process.env) {
  const opts = {
    host: env.WORKER_UI_HOST || '127.0.0.1',
    port: Number.isFinite(Number(env.WORKER_UI_PORT)) ? Number(env.WORKER_UI_PORT) : 8787,
    configPath: path.join(__dirname, 'config.json'),
    statePath: path.join(__dirname, 'data', 'state.json'),
    envPath: path.join(__dirname, '.env')
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--host' && argv[i + 1]) opts.host = argv[++i];
    else if (a === '--port' && argv[i + 1]) {
      const p = parseInt(argv[++i], 10);
      if (Number.isInteger(p) && p >= 0 && p <= 65535) opts.port = p;
    } else if (a === '--config' && argv[i + 1]) opts.configPath = path.resolve(argv[++i]);
    else if (a === '--state' && argv[i + 1]) opts.statePath = path.resolve(argv[++i]);
    else if (a === '--env' && argv[i + 1]) opts.envPath = path.resolve(argv[++i]);
  }
  return opts;
}

function buildWorkerEnv(envPath) {
  const merged = { ...process.env };
  loadDotEnv(envPath, merged);
  return merged;
}

function readWebhookStatus(envPath) {
  const env = buildWorkerEnv(envPath);
  return {
    webhookConfigured: Boolean(String(env.DISCORD_WEBHOOK_URL || '').trim()),
    adminWebhookConfigured: Boolean(String(env.DISCORD_ADMIN_WEBHOOK_URL || '').trim())
  };
}

function isLockActive(lockPath) {
  try {
    const pid = parseInt(String(fs.readFileSync(lockPath, 'utf-8') || '').trim(), 10);
    return isProcessAlive(pid);
  } catch {
    return false;
  }
}

function saveConfigAtomic(configPath, config) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tmpPath = `${configPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmpPath, configPath);
  } catch (err) {
    try { fs.unlinkSync(tmpPath); } catch {}
    throw err;
  }
}

function loadLastDryRun(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function saveLastDryRunAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2) + '\n', 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch {
    try { fs.unlinkSync(tmpPath); } catch {}
  }
}

function hasSearchQueryParam(urlStr) {
  try {
    return new URL(urlStr).searchParams.has('q');
  } catch {
    return /[?&]q=/.test(String(urlStr || ''));
  }
}

export function collectConfigWarnings(config) {
  const warnings = [];
  if (String(config?.feed?.q || '').trim()) {
    warnings.push('feed.q triggers Toppreise "Kurze Prüfung" challenge page on direct HTTP requests.');
  }
  const urls = Array.isArray(config?.feed?.urls) ? config.feed.urls : [];
  if (urls.some(u => hasSearchQueryParam(u))) {
    warnings.push('One or more feed.urls entries contain q=, which triggers the anti-bot challenge page.');
  }
  return warnings;
}

function normalizeStringArray(val) {
  if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean);
  if (typeof val === 'string') return val.split(/[\n,]/).map(v => v.trim()).filter(Boolean);
  return [];
}

function checkNum(raw, { label, min, max, integer = false, errors, fallback }) {
  const val = raw === '' || raw === null || raw === undefined ? fallback : Number(raw);
  if (!Number.isFinite(val)) {
    errors.push(`${label} must be a number`);
    return fallback;
  }
  if (integer && !Number.isInteger(val)) {
    errors.push(`${label} must be an integer`);
    return fallback;
  }
  if (val < min || val > max) {
    errors.push(`${label} must be between ${min} and ${max}`);
    return fallback;
  }
  return val;
}

export function validateConfig(input) {
  const errors = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { config: null, errors: ['Config must be a JSON object'], warnings: [] };
  }
  const f = input.feed && typeof input.feed === 'object' ? input.feed : {};
  const fl = input.filters && typeof input.filters === 'object' ? input.filters : {};
  const sc = input.scoring && typeof input.scoring === 'object' ? input.scoring : {};
  const po = input.posting && typeof input.posting === 'object' ? input.posting : {};
  const ht = input.http && typeof input.http === 'object' ? input.http : {};

  const urls = normalizeStringArray(f.urls);
  for (const u of urls) {
    try { validateToppreiseUrl(u); } catch (err) {
      errors.push(err.message);
    }
  }

  const ratings = normalizeStringArray(f.ratings);
  const allowedRatings = new Set(['0', '1', '2', '3', '4']);
  for (const r of ratings) {
    if (!allowedRatings.has(r)) errors.push(`Invalid feed.ratings value: ${r}`);
  }

  const categoryMode = String(f.categoryMode || 'custom');
  if (!['all', 'custom'].includes(categoryMode)) {
    errors.push('feed.categoryMode must be "all" or "custom"');
  }

  const shippingBasis = String(fl.shippingBasis || 'product');
  if (!['product', 'shipping'].includes(shippingBasis)) {
    errors.push('filters.shippingBasis must be "product" or "shipping"');
  }

  const forumMode = String(po.forumMode || 'auto');
  if (!['auto', 'on', 'off'].includes(forumMode)) {
    errors.push('posting.forumMode must be "auto", "on", or "off"');
  }

  const recipe = String(po.recipe || '').trim();
  if (recipe) {
    const recipeErr = validateLayoutRecipe(recipe);
    if (recipeErr) errors.push(`posting.recipe invalid: ${recipeErr}`);
  }

  const minPriceChf = checkNum(f.minPriceChf, { label: 'feed.minPriceChf', min: 0, max: 1000000, errors, fallback: 0 });
  const maxPriceChf = checkNum(f.maxPriceChf, { label: 'feed.maxPriceChf', min: 0, max: 1000000, errors, fallback: 0 });
  if (maxPriceChf > 0 && minPriceChf > maxPriceChf) {
    errors.push('feed.minPriceChf cannot exceed feed.maxPriceChf');
  }

  const config = {
    feed: {
      id: String(f.id || 'main').trim() || 'main',
      name: String(f.name || 'Mein Tiefstpreis-Feed').trim() || 'Mein Tiefstpreis-Feed',
      q: String(f.q || '').trim(),
      urls,
      ratings,
      categoryMode,
      includeCatIds: normalizeStringArray(f.includeCatIds),
      minPriceChf,
      maxPriceChf,
      availability: String(f.availability ?? '').trim(),
      minYear: checkNum(f.minYear, { label: 'feed.minYear', min: 0, max: 2100, integer: true, errors, fallback: 0 }),
      dealerId: String(f.dealerId || '').trim(),
      sourceSort: String(f.sourceSort || 'rd').trim() || 'rd',
      pagesPerSource: checkNum(f.pagesPerSource, { label: 'feed.pagesPerSource', min: 1, max: 20, integer: true, errors, fallback: 2 })
    },
    filters: {
      negativeTerms: normalizeStringArray(fl.negativeTerms),
      minOffers: checkNum(fl.minOffers, { label: 'filters.minOffers', min: 0, max: 500, integer: true, errors, fallback: 0 }),
      shippingBasis
    },
    scoring: {
      horizonDays: checkNum(sc.horizonDays, { label: 'scoring.horizonDays', min: 1, max: 3650, integer: true, errors, fallback: 365 }),
      minPoints: checkNum(sc.minPoints, { label: 'scoring.minPoints', min: 2, max: 100, integer: true, errors, fallback: 5 }),
      weightRecord: checkNum(sc.weightRecord, { label: 'scoring.weightRecord', min: 0, max: 1, errors, fallback: 0.75 }),
      minScorePct: checkNum(sc.minScorePct, { label: 'scoring.minScorePct', min: 0, max: 100, errors, fallback: 5 }),
      minSavingsChf: checkNum(sc.minSavingsChf, { label: 'scoring.minSavingsChf', min: 0, max: 100000, errors, fallback: 5 }),
      requireQualified: sc.requireQualified !== false
    },
    posting: {
      maxPostsPerRun: checkNum(po.maxPostsPerRun, { label: 'posting.maxPostsPerRun', min: 1, max: 50, integer: true, errors, fallback: 5 }),
      cooldownHours: checkNum(po.cooldownHours, { label: 'posting.cooldownHours', min: 0, max: 8760, errors, fallback: 72 }),
      realertDropPct: checkNum(po.realertDropPct, { label: 'posting.realertDropPct', min: 0, max: 100, errors, fallback: 5 }),
      forumMode,
      suppressProductEmbed: po.suppressProductEmbed === true,
      recipe
    },
    http: {
      feedPacingMs: checkNum(ht.feedPacingMs, { label: 'http.feedPacingMs', min: 0, max: 30000, integer: true, errors, fallback: 500 }),
      chartPacingMs: checkNum(ht.chartPacingMs, { label: 'http.chartPacingMs', min: 0, max: 30000, integer: true, errors, fallback: 700 }),
      rejectCacheHours: checkNum(ht.rejectCacheHours, { label: 'http.rejectCacheHours', min: 0, max: 720, errors, fallback: 24 }),
      timeoutMs: checkNum(ht.timeoutMs, { label: 'http.timeoutMs', min: 1000, max: 120000, integer: true, errors, fallback: 15000 }),
      maxConsecutiveErrors: checkNum(ht.maxConsecutiveErrors, { label: 'http.maxConsecutiveErrors', min: 1, max: 50, integer: true, errors, fallback: 3 })
    }
  };

  return {
    config: errors.length ? null : config,
    errors,
    warnings: collectConfigWarnings(config)
  };
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(JSON.stringify(data));
}

function checkSameOrigin(req) {
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  const hostName = hostHeader.replace(/:\d+$/, '');
  const origin = req.headers.origin;
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.hostname.toLowerCase() !== hostName && !(isLoopbackHost(o.hostname) && isLoopbackHost(hostName))) {
        return false;
      }
    } catch {
      return false;
    }
  } else if (req.headers.referer) {
    try {
      const r = new URL(req.headers.referer);
      if (r.hostname.toLowerCase() !== hostName && !(isLoopbackHost(r.hostname) && isLoopbackHost(hostName))) {
        return false;
      }
    } catch {
      return false;
    }
  }
  return true;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const ctype = String(req.headers['content-type'] || '').toLowerCase();
    if (!ctype.includes('application/json')) {
      const err = new Error('Content-Type must be application/json');
      err.status = 415;
      reject(err);
      return;
    }
    const chunks = [];
    let total = 0;
    req.on('data', chunk => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.status = 413;
        req.destroy(err);
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf-8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        const err = new Error('Invalid JSON body');
        err.status = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

const SAMPLE_PREVIEW_DEAL = {
  pid: '1015767',
  title: 'Crucial T700 2TB NVMe SSD',
  url: 'https://www.toppreise.ch/preisvergleich/SSD/Crucial-T700-2TB-p1015767',
  price: 199.9,
  dealer: '',
  offerCount: 8,
  imageUrl: 'https://imgsrv.toppreise.ch/img/1015767/sample.jpg'
};
const SAMPLE_PREVIEW_STATS = {
  tiefstpreis: 199.9,
  previousLow: 289.0,
  medianPrice: 319.0,
  horizonDays: 365,
  isNewAllTimeLow: true
};

function buildUiMeta() {
  return {
    categories: STATIC_ROOT_CATEGORIES,
    ratings: PRICE_RATING_ORDER.map(code => PRICE_RATING_SOURCES[code]).filter(Boolean),
    availability: AVAILABILITY_OPTIONS,
    sorts: SOURCE_SORT_OPTIONS,
    defaultRecipe: DEFAULT_WORKER_LAYOUT,
    defaultDealerRecipe: DEFAULT_LAYOUT,
    layoutTokens: [...LAYOUT_TOKENS]
  };
}

function buildConfigPreview(config) {
  let urls = [];
  let planError = '';
  try {
    const built = resolveFeedPlan(config.feed);
    urls = (built.plan || []).map(step => ({
      rating: step.rating || '',
      page: step.page ?? 0,
      url: step.url
    }));
  } catch (err) {
    planError = String(err?.message || err);
  }
  const payload = formatDealPayload(SAMPLE_PREVIEW_DEAL, SAMPLE_PREVIEW_STATS, config.posting || {});
  return {
    urls,
    planError,
    sampleDiscord: {
      forum: config.posting?.forumMode !== 'off',
      threadName: payload.threadName,
      content: config.posting?.forumMode === 'off' ? payload.content : payload.forumContent
    }
  };
}

function serializeDealResult(item) {
  const card = item?.card || {};
  const verdict = item?.verdict || {};
  return {
    pid: card.pid || '',
    title: card.title || '',
    url: card.url || '',
    price: Number(card.price || 0),
    offerCount: Number(card.offerCount || 0),
    scorePct: Number(verdict.scorePct || 0),
    savingsChf: Number(verdict.savingsChf || 0),
    reason: verdict.reason || ''
  };
}

export function createUiServer(opts = {}, deps = {}) {
  const configPath = opts.configPath || path.join(__dirname, 'config.json');
  const statePath = opts.statePath || path.join(__dirname, 'data', 'state.json');
  const envPath = opts.envPath || path.join(__dirname, '.env');
  const lastDryRunPath = path.join(path.dirname(statePath), 'last-dry-run.json');
  const runWorkerFn = deps.runWorkerFn || runWorker;
  let activeRun = null;

  const server = http.createServer(async (req, res) => {
    const urlPath = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    const method = req.method || 'GET';

    try {
      if (method === 'GET' && urlPath === '/') {
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy': CSP,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-store'
        });
        res.end(UI_HTML);
        return;
      }

      if (method === 'GET' && urlPath === '/api/status') {
        const state = loadState(statePath);
        const webhooks = readWebhookStatus(envPath);
        const postedDeals = Object.values(state.postedDeals || {})
          .sort((a, b) => Number(b.lastPostedAt || 0) - Number(a.lastPostedAt || 0))
          .slice(0, 50);
        const runs = [...(state.runs || [])].reverse();
        sendJson(res, 200, {
          ...webhooks,
          lockActive: isLockActive(`${statePath}.lock`),
          running: Boolean(activeRun),
          activeRun: activeRun ? {
            mode: activeRun.mode,
            startedAt: activeRun.startedAt,
            progress: activeRun.progress || null,
            logs: (activeRun.logs || []).slice(-80)
          } : null,
          stats: {
            postedCount: Object.keys(state.postedDeals || {}).length,
            cacheCount: Object.keys(state.priceCache || {}).length,
            runCount: (state.runs || []).length
          },
          runs,
          postedDeals,
          lastDryRun: loadLastDryRun(lastDryRunPath)
        });
        return;
      }

      if (method === 'GET' && urlPath === '/api/meta') {
        sendJson(res, 200, buildUiMeta());
        return;
      }

      if (method === 'GET' && urlPath === '/api/config') {
        const raw = fs.readFileSync(configPath, 'utf-8');
        const config = JSON.parse(raw);
        sendJson(res, 200, { config, warnings: collectConfigWarnings(config) });
        return;
      }

      if (method === 'PUT' || method === 'POST') {
        if (!checkSameOrigin(req)) {
          sendJson(res, 403, { error: 'Forbidden origin' });
          return;
        }
      }

      if (method === 'POST' && urlPath === '/api/preview') {
        const body = await readJsonBody(req);
        const candidate = body && body.config && typeof body.config === 'object' ? body.config : body;
        const { config, errors, warnings } = validateConfig(candidate);
        if (errors.length > 0) {
          sendJson(res, 400, { error: 'Validation failed', errors, warnings });
          return;
        }
        sendJson(res, 200, { ok: true, warnings, ...buildConfigPreview(config) });
        return;
      }

      if (method === 'PUT' && urlPath === '/api/config') {
        const body = await readJsonBody(req);
        const candidate = body && body.config && typeof body.config === 'object' ? body.config : body;
        const { config, errors, warnings } = validateConfig(candidate);
        if (errors.length > 0) {
          sendJson(res, 400, { error: 'Validation failed', errors });
          return;
        }
        saveConfigAtomic(configPath, config);
        sendJson(res, 200, { ok: true, config, warnings });
        return;
      }

      if (method === 'POST' && urlPath === '/api/cache/clear') {
        await readJsonBody(req);
        if (activeRun || isLockActive(`${statePath}.lock`)) {
          sendJson(res, 409, { error: 'Worker run is currently active' });
          return;
        }
        const state = loadState(statePath);
        const cleared = Object.keys(state.priceCache || {}).length;
        state.priceCache = {};
        state.priceCacheSig = '';
        saveStateAtomic(statePath, state, Date.now());
        sendJson(res, 200, { ok: true, cleared });
        return;
      }

      if (method === 'POST' && urlPath === '/api/seed') {
        await readJsonBody(req);
        if (activeRun || isLockActive(`${statePath}.lock`)) {
          sendJson(res, 409, { error: 'Worker run is currently active' });
          return;
        }
        const startedAt = Date.now();
        const logs = [];
        activeRun = { mode: 'seed', startedAt, progress: { stage: 'starting', current: 0, total: 0 }, logs };
        try {
          const result = await runWorkerFn(
            { configPath, statePath, envPath, dryRun: false, seedOnly: true, limit: null },
            {
              log: line => logs.push(String(line)),
              env: buildWorkerEnv(envPath),
              onProgress: p => { if (activeRun) activeRun.progress = p; }
            }
          );
          sendJson(res, 200, {
            ok: true,
            mode: 'seed',
            finishedAt: Date.now(),
            summary: result?.summary || {},
            logs
          });
        } finally {
          activeRun = null;
        }
        return;
      }

      if (method === 'POST' && urlPath === '/api/run') {
        await readJsonBody(req);
        if (!readWebhookStatus(envPath).webhookConfigured) {
          sendJson(res, 400, { error: 'DISCORD_WEBHOOK_URL is not configured in .env' });
          return;
        }
        if (activeRun || isLockActive(`${statePath}.lock`)) {
          sendJson(res, 409, { error: 'Worker run is currently active' });
          return;
        }
        const startedAt = Date.now();
        const logs = [];
        activeRun = { mode: 'live', startedAt, progress: { stage: 'starting', current: 0, total: 0 }, logs };
        try {
          const result = await runWorkerFn(
            { configPath, statePath, envPath, dryRun: false, seedOnly: false, limit: null },
            {
              log: line => logs.push(String(line)),
              env: buildWorkerEnv(envPath),
              onProgress: p => { if (activeRun) activeRun.progress = p; }
            }
          );
          sendJson(res, 200, {
            ok: true,
            mode: 'live',
            finishedAt: Date.now(),
            summary: result?.summary || {},
            winners: (result?.winners || []).map(serializeDealResult),
            nearMisses: (result?.nearMisses || []).map(serializeDealResult),
            logs
          });
        } finally {
          activeRun = null;
        }
        return;
      }

      if (method === 'POST' && urlPath === '/api/dry-run') {
        await readJsonBody(req);
        if (activeRun) {
          sendJson(res, 409, { error: 'Dry-run already in progress' });
          return;
        }
        const startedAt = Date.now();
        const logs = [];
        activeRun = { mode: 'dry-run', startedAt, progress: { stage: 'starting', current: 0, total: 0 }, logs };
        try {
          const result = await runWorkerFn(
            { configPath, statePath, envPath, dryRun: true, seedOnly: false, limit: null },
            {
              log: line => logs.push(String(line)),
              onProgress: p => { if (activeRun) activeRun.progress = p; }
            }
          );
          const payload = {
            ok: true,
            finishedAt: Date.now(),
            summary: result?.summary || {},
            winners: (result?.winners || []).map(serializeDealResult),
            nearMisses: (result?.nearMisses || []).map(serializeDealResult),
            logs
          };
          saveLastDryRunAtomic(lastDryRunPath, payload);
          sendJson(res, 200, payload);
        } catch (err) {
          const failure = {
            ok: false,
            finishedAt: Date.now(),
            error: String(err?.message || err),
            summary: { status: 'error' },
            winners: [],
            nearMisses: [],
            logs
          };
          saveLastDryRunAtomic(lastDryRunPath, failure);
          throw err;
        } finally {
          activeRun = null;
        }
        return;
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      sendJson(res, status, { error: String(err?.message || err) });
    }
  });

  return server;
}

const UI_HTML = fs.readFileSync(path.join(__dirname, 'ui.html'), 'utf-8');

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseUiArgs(process.argv.slice(2));
  if (!isLoopbackHost(opts.host)) {
    console.warn(`[worker:ui] WARNING: binding non-loopback host ${opts.host} without auth. Prefer SSH port-forwarding to 127.0.0.1.`);
  }
  const server = createUiServer(opts);
  server.listen(opts.port, opts.host, () => {
    console.log(`[worker:ui] listening on http://${opts.host}:${opts.port}`);
  });
}
