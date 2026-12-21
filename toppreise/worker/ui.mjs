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

function readWebhookStatus(envPath) {
  const target = {
    DISCORD_WEBHOOK_URL: process.env.DISCORD_WEBHOOK_URL,
    DISCORD_ADMIN_WEBHOOK_URL: process.env.DISCORD_ADMIN_WEBHOOK_URL
  };
  loadDotEnv(envPath, target);
  return {
    webhookConfigured: Boolean(String(target.DISCORD_WEBHOOK_URL || '').trim()),
    adminWebhookConfigured: Boolean(String(target.DISCORD_ADMIN_WEBHOOK_URL || '').trim())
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
          activeRun,
          stats: {
            postedCount: Object.keys(state.postedDeals || {}).length,
            cacheCount: Object.keys(state.priceCache || {}).length,
            runCount: (state.runs || []).length
          },
          runs,
          postedDeals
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

      if (method === 'POST' && urlPath === '/api/dry-run') {
        await readJsonBody(req);
        if (activeRun) {
          sendJson(res, 409, { error: 'Dry-run already in progress' });
          return;
        }
        const startedAt = Date.now();
        const logs = [];
        activeRun = { mode: 'dry-run', startedAt };
        try {
          const result = await runWorkerFn(
            { configPath, statePath, envPath, dryRun: true, seedOnly: false, limit: null },
            { log: line => logs.push(String(line)) }
          );
          sendJson(res, 200, {
            ok: true,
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

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      const status = Number.isInteger(err?.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
      sendJson(res, status, { error: String(err?.message || err) });
    }
  });

  return server;
}

const UI_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Toppreise Worker UI</title>
<style>
  :root {
    --bg: #0f1115; --card: #171a21; --line: #272c38;
    --fg: #e7eaf0; --muted: #98a2b3; --accent: #5b8cff;
    --ok: #2ecc71; --warn: #f5a623; --bad: #ff5d5d;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.45 system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--fg); }
  main { max-width: 1120px; margin: 0 auto; padding: 20px; display: grid; gap: 16px; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
  h1 { font-size: 18px; margin: 0; }
  h2 { font-size: 15px; margin: 0 0 12px; }
  .pills, .actions { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .pill { font-size: 12px; padding: 3px 9px; border-radius: 999px; background: var(--card); border: 1px solid var(--line); color: var(--muted); }
  .pill.ok { color: var(--ok); border-color: #214e35; }
  .pill.warn { color: var(--warn); border-color: #5c4215; }
  .pill.bad { color: var(--bad); border-color: #5e2222; }
  button { font: inherit; padding: 7px 13px; border-radius: 7px; border: 1px solid var(--line); background: #222733; color: var(--fg); cursor: pointer; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  button:disabled { opacity: .55; cursor: not-allowed; }
  .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
  .banner { padding: 9px 12px; border-radius: 7px; font-size: 13px; margin-bottom: 12px; }
  .banner.warn { background: rgba(245,166,35,.12); border: 1px solid #5c4215; color: #ffd48a; }
  .banner.err { background: rgba(255,93,93,.12); border: 1px solid #5e2222; color: #ffb3b3; }
  .banner.ok { background: rgba(46,204,113,.12); border: 1px solid #214e35; color: #9ff0c1; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; }
  label { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
  label.row { flex-direction: row; align-items: center; gap: 8px; padding-top: 18px; color: var(--fg); }
  input, select, textarea {
    font: inherit; color: var(--fg); background: #101319; border: 1px solid var(--line);
    border-radius: 6px; padding: 6px 8px;
  }
  textarea { min-height: 70px; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
  .span-2 { grid-column: span 2; }
  @media (max-width: 640px) { .span-2 { grid-column: span 1; } }
  fieldset { border: 1px solid var(--line); border-radius: 8px; padding: 12px; margin: 0 0 12px; }
  legend { font-size: 12px; color: var(--muted); padding: 0 6px; }
  .tabs { display: flex; gap: 8px; margin-bottom: 12px; }
  .tab.active { border-color: var(--accent); color: #fff; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; }
  a { color: #8ab4ff; text-decoration: none; }
  a:hover { text-decoration: underline; }
  pre { background: #101319; border: 1px solid var(--line); border-radius: 7px; padding: 10px; overflow: auto; max-height: 220px; font-size: 12px; margin: 10px 0 0; }
  .muted { color: var(--muted); }
  .mono { font-family: ui-monospace, SFMono-Regular, monospace; }
  .hidden { display: none !important; }
  .table-wrap { overflow-x: auto; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>Toppreise Worker UI</h1>
      <div class="pills" id="status-pills"></div>
    </div>
    <div class="actions">
      <button id="btn-refresh">Refresh</button>
      <button id="btn-clear-cache">Clear Cache</button>
      <button id="btn-dry-run" class="primary">Run Dry-Run</button>
    </div>
  </header>

  <section id="dry-results" class="card hidden">
    <h2>Dry-Run Result</h2>
    <div id="dry-summary" class="muted"></div>
    <div id="dry-tables"></div>
    <pre id="dry-logs"></pre>
  </section>

  <section class="card">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:10px;">
      <h2 style="margin:0;">Configuration</h2>
      <div class="tabs" style="margin:0;">
        <button id="tab-form" class="tab active">Form</button>
        <button id="tab-json" class="tab">Raw JSON</button>
      </div>
    </div>
    <div id="cfg-warnings"></div>
    <div id="cfg-msg"></div>

    <form id="cfg-form">
      <fieldset>
        <legend>Feed</legend>
        <div class="grid">
          <label>Name <input name="feed.name"></label>
          <label>Category Mode
            <select name="feed.categoryMode">
              <option value="custom">custom</option>
              <option value="all">all</option>
            </select>
          </label>
          <label>Include Category IDs (comma) <input name="feed.includeCatIds" placeholder="c200"></label>
          <label>Ratings (comma: 2,4) <input name="feed.ratings" placeholder="2,4"></label>
          <label>Availability <input name="feed.availability" placeholder="1"></label>
          <label>Min Year <input name="feed.minYear" type="number" min="0" max="2100"></label>
          <label>Min Price CHF <input name="feed.minPriceChf" type="number" min="0" step="0.01"></label>
          <label>Max Price CHF <input name="feed.maxPriceChf" type="number" min="0" step="0.01"></label>
          <label>Pages / Source <input name="feed.pagesPerSource" type="number" min="1" max="20"></label>
          <label>Sort <input name="feed.sourceSort" placeholder="rd"></label>
          <label class="span-2">Search query q (note: Toppreise challenge gate!) <input name="feed.q"></label>
          <label class="span-2">Raw URLs override (one per line) <textarea name="feed.urls" placeholder="https://www.toppreise.ch/produktsuche?cpsids=c200&sfh=pr%7E2"></textarea></label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Filters</legend>
        <div class="grid">
          <label class="span-2">Negative terms (comma) <input name="filters.negativeTerms"></label>
          <label>Min Offers <input name="filters.minOffers" type="number" min="0"></label>
          <label>Shipping Basis
            <select name="filters.shippingBasis">
              <option value="product">product</option>
              <option value="shipping">shipping</option>
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Scoring</legend>
        <div class="grid">
          <label>Horizon Days <input name="scoring.horizonDays" type="number" min="1" max="3650"></label>
          <label>Min Points <input name="scoring.minPoints" type="number" min="2" max="100"></label>
          <label><span id="weight-label">Weight Record: 75% Rek / 25% Med</span>
            <input name="scoring.weightRecord" type="range" min="0" max="1" step="0.05">
          </label>
          <label>Min Score % <input name="scoring.minScorePct" type="number" min="0" max="100" step="0.5"></label>
          <label>Min Savings CHF <input name="scoring.minSavingsChf" type="number" min="0" step="0.5"></label>
          <label class="row"><input name="scoring.requireQualified" type="checkbox"> Require qualified history</label>
        </div>
      </fieldset>

      <fieldset>
        <legend>Posting &amp; HTTP</legend>
        <div class="grid">
          <label>Max Posts / Run <input name="posting.maxPostsPerRun" type="number" min="1" max="50"></label>
          <label>Cooldown Hours <input name="posting.cooldownHours" type="number" min="0"></label>
          <label>Re-alert Drop % <input name="posting.realertDropPct" type="number" min="0" max="100" step="0.5"></label>
          <label>Forum Mode
            <select name="posting.forumMode">
              <option value="auto">auto</option>
              <option value="on">on</option>
              <option value="off">off</option>
            </select>
          </label>
          <label>Feed Pacing (ms) <input name="http.feedPacingMs" type="number" min="0"></label>
          <label>Chart Pacing (ms) <input name="http.chartPacingMs" type="number" min="0"></label>
          <label>Reject Cache TTL (h) <input name="http.rejectCacheHours" type="number" min="0" max="720"></label>
          <label>Timeout (ms) <input name="http.timeoutMs" type="number" min="1000"></label>
          <label>Max Consecutive Errors <input name="http.maxConsecutiveErrors" type="number" min="1"></label>
          <label class="row"><input name="posting.suppressProductEmbed" type="checkbox"> Suppress product embed</label>
          <label class="span-2">Custom Discord recipe (blank = worker default) <textarea name="posting.recipe"></textarea></label>
        </div>
      </fieldset>
    </form>

    <textarea id="cfg-raw" class="hidden" style="width:100%;min-height:320px;"></textarea>
    <div style="margin-top:12px;display:flex;gap:8px;align-items:center;">
      <button id="btn-save" class="primary">Save Config</button>
    </div>
  </section>

  <section class="card">
    <div class="tabs">
      <button id="tab-runs" class="tab active">Recent Runs</button>
      <button id="tab-deals" class="tab">Posted Deals</button>
    </div>
    <div id="runs-panel" class="table-wrap"></div>
    <div id="deals-panel" class="table-wrap hidden"></div>
  </section>
</main>
<script>
const $ = s => document.querySelector(s);
let currentConfig = null;
let configMode = 'form';

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'text') node.textContent = v;
    else if (k === 'className') node.className = v;
    else node.setAttribute(k, v);
  }
  for (const c of children) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  return node;
}

function fmtTime(ms) {
  if (!ms) return '-';
  return new Date(ms).toLocaleString();
}

function fmtReasons(reasons) {
  if (!reasons || typeof reasons !== 'object') return '-';
  const parts = Object.entries(reasons).map(([k, v]) => k + ':' + v);
  return parts.length ? parts.join(', ') : '-';
}

function showMsg(container, cls, text) {
  container.replaceChildren();
  if (!text) return;
  container.appendChild(el('div', { className: 'banner ' + cls, text }));
}

function updateWeightLabel(v) {
  const rec = Math.round(Number(v) * 100);
  $('#weight-label').textContent = 'Weight Record: ' + rec + '% Rek / ' + (100 - rec) + '% Med';
}

function getField(name) { return $('#cfg-form').elements.namedItem(name); }

function fillForm(cfg) {
  currentConfig = cfg;
  getField('feed.name').value = cfg.feed?.name ?? '';
  getField('feed.categoryMode').value = cfg.feed?.categoryMode ?? 'custom';
  getField('feed.includeCatIds').value = (cfg.feed?.includeCatIds || []).join(', ');
  getField('feed.ratings').value = (cfg.feed?.ratings || []).join(', ');
  getField('feed.availability').value = cfg.feed?.availability ?? '';
  getField('feed.minYear').value = cfg.feed?.minYear ?? 0;
  getField('feed.minPriceChf').value = cfg.feed?.minPriceChf ?? 0;
  getField('feed.maxPriceChf').value = cfg.feed?.maxPriceChf ?? 0;
  getField('feed.pagesPerSource').value = cfg.feed?.pagesPerSource ?? 2;
  getField('feed.sourceSort').value = cfg.feed?.sourceSort ?? 'rd';
  getField('feed.q').value = cfg.feed?.q ?? '';
  getField('feed.urls').value = (cfg.feed?.urls || []).join('\\n');

  getField('filters.negativeTerms').value = (cfg.filters?.negativeTerms || []).join(', ');
  getField('filters.minOffers').value = cfg.filters?.minOffers ?? 0;
  getField('filters.shippingBasis').value = cfg.filters?.shippingBasis ?? 'product';

  getField('scoring.horizonDays').value = cfg.scoring?.horizonDays ?? 365;
  getField('scoring.minPoints').value = cfg.scoring?.minPoints ?? 5;
  const wr = cfg.scoring?.weightRecord ?? 0.75;
  getField('scoring.weightRecord').value = wr;
  updateWeightLabel(wr);
  getField('scoring.minScorePct').value = cfg.scoring?.minScorePct ?? 5;
  getField('scoring.minSavingsChf').value = cfg.scoring?.minSavingsChf ?? 5;
  getField('scoring.requireQualified').checked = cfg.scoring?.requireQualified !== false;

  getField('posting.maxPostsPerRun').value = cfg.posting?.maxPostsPerRun ?? 5;
  getField('posting.cooldownHours').value = cfg.posting?.cooldownHours ?? 72;
  getField('posting.realertDropPct').value = cfg.posting?.realertDropPct ?? 5;
  getField('posting.forumMode').value = cfg.posting?.forumMode ?? 'auto';
  getField('posting.suppressProductEmbed').checked = cfg.posting?.suppressProductEmbed === true;
  getField('posting.recipe').value = cfg.posting?.recipe ?? '';

  getField('http.feedPacingMs').value = cfg.http?.feedPacingMs ?? 500;
  getField('http.chartPacingMs').value = cfg.http?.chartPacingMs ?? 700;
  getField('http.rejectCacheHours').value = cfg.http?.rejectCacheHours ?? 24;
  getField('http.timeoutMs').value = cfg.http?.timeoutMs ?? 15000;
  getField('http.maxConsecutiveErrors').value = cfg.http?.maxConsecutiveErrors ?? 3;

  $('#cfg-raw').value = JSON.stringify(cfg, null, 2);
}

function readFormConfig() {
  const splitList = s => s.split(/[\\n,]/).map(x => x.trim()).filter(Boolean);
  return {
    feed: {
      id: currentConfig?.feed?.id || 'main',
      name: getField('feed.name').value.trim(),
      q: getField('feed.q').value.trim(),
      urls: getField('feed.urls').value.split(/\\r?\\n/).map(x => x.trim()).filter(Boolean),
      ratings: splitList(getField('feed.ratings').value),
      categoryMode: getField('feed.categoryMode').value,
      includeCatIds: splitList(getField('feed.includeCatIds').value),
      minPriceChf: Number(getField('feed.minPriceChf').value || 0),
      maxPriceChf: Number(getField('feed.maxPriceChf').value || 0),
      availability: getField('feed.availability').value.trim(),
      minYear: Number(getField('feed.minYear').value || 0),
      dealerId: currentConfig?.feed?.dealerId || '',
      sourceSort: getField('feed.sourceSort').value.trim() || 'rd',
      pagesPerSource: Number(getField('feed.pagesPerSource').value || 2)
    },
    filters: {
      negativeTerms: splitList(getField('filters.negativeTerms').value),
      minOffers: Number(getField('filters.minOffers').value || 0),
      shippingBasis: getField('filters.shippingBasis').value
    },
    scoring: {
      horizonDays: Number(getField('scoring.horizonDays').value || 365),
      minPoints: Number(getField('scoring.minPoints').value || 5),
      weightRecord: Number(getField('scoring.weightRecord').value),
      minScorePct: Number(getField('scoring.minScorePct').value || 0),
      minSavingsChf: Number(getField('scoring.minSavingsChf').value || 0),
      requireQualified: getField('scoring.requireQualified').checked
    },
    posting: {
      maxPostsPerRun: Number(getField('posting.maxPostsPerRun').value || 5),
      cooldownHours: Number(getField('posting.cooldownHours').value || 72),
      realertDropPct: Number(getField('posting.realertDropPct').value || 5),
      forumMode: getField('posting.forumMode').value,
      suppressProductEmbed: getField('posting.suppressProductEmbed').checked,
      recipe: getField('posting.recipe').value.trim()
    },
    http: {
      feedPacingMs: Number(getField('http.feedPacingMs').value || 0),
      chartPacingMs: Number(getField('http.chartPacingMs').value || 0),
      rejectCacheHours: Number(getField('http.rejectCacheHours').value || 0),
      timeoutMs: Number(getField('http.timeoutMs').value || 15000),
      maxConsecutiveErrors: Number(getField('http.maxConsecutiveErrors').value || 3)
    }
  };
}

function renderWarnings(warnings) {
  const box = $('#cfg-warnings');
  box.replaceChildren();
  for (const w of warnings || []) box.appendChild(el('div', { className: 'banner warn', text: w }));
}

function renderDealTable(title, items, showReason) {
  const wrap = el('div', { style: 'margin-top:12px;' });
  wrap.appendChild(el('h2', { text: title + ' (' + items.length + ')' }));
  if (!items.length) {
    wrap.appendChild(el('div', { className: 'muted', text: 'None' }));
    return wrap;
  }
  const table = el('table');
  const headers = ['Score', 'Savings', 'Price', 'Offers', 'Title'];
  if (showReason) headers.push('Reason');
  table.appendChild(el('thead', {}, [el('tr', {}, headers.map(h => el('th', { text: h })))]));
  const tbody = el('tbody');
  for (const d of items) {
    const titleCell = d.url
      ? el('td', {}, [el('a', { href: d.url, target: '_blank', rel: 'noreferrer', text: d.title || d.pid })])
      : el('td', { text: d.title || d.pid });
    const cells = [
      el('td', { className: 'mono', text: '-' + d.scorePct + '%' }),
      el('td', { className: 'mono', text: 'CHF ' + Number(d.savingsChf).toFixed(2) }),
      el('td', { className: 'mono', text: 'CHF ' + Number(d.price).toFixed(2) }),
      el('td', { text: String(d.offerCount || 0) }),
      titleCell
    ];
    if (showReason) cells.push(el('td', { text: d.reason || '-' }));
    tbody.appendChild(el('tr', {}, cells));
  }
  table.appendChild(tbody);
  wrap.appendChild(el('div', { className: 'table-wrap' }, [table]));
  return wrap;
}

async function api(url, method = 'GET', body = undefined) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || ('HTTP ' + res.status)), { data });
  return data;
}

async function loadStatus() {
  const data = await api('/api/status');
  const pills = $('#status-pills');
  pills.replaceChildren(
    el('span', { className: 'pill ' + (data.running || data.lockActive ? 'warn' : 'ok'), text: data.running ? 'Running dry-run' : (data.lockActive ? 'Lock active' : 'Idle') }),
    el('span', { className: 'pill ' + (data.webhookConfigured ? 'ok' : 'bad'), text: 'Webhook: ' + (data.webhookConfigured ? 'set' : 'missing') }),
    el('span', { className: 'pill ' + (data.adminWebhookConfigured ? 'ok' : 'warn'), text: 'Admin: ' + (data.adminWebhookConfigured ? 'set' : 'unset') }),
    el('span', { className: 'pill', text: 'Tracked: ' + data.stats.postedCount }),
    el('span', { className: 'pill', text: 'Cached rejects: ' + data.stats.cacheCount })
  );

  const runsPanel = $('#runs-panel');
  if (!data.runs.length) {
    runsPanel.replaceChildren(el('div', { className: 'muted', text: 'No recorded runs yet.' }));
  } else {
    const t = el('table');
    t.appendChild(el('thead', {}, [el('tr', {}, ['Time', 'Mode', 'Status', 'Dur', 'Seen', 'Filt', 'Cache', 'Chk', 'Qual', 'Post', 'Err', 'Reasons'].map(h => el('th', { text: h })))]));
    const tb = el('tbody');
    for (const r of data.runs) {
      const dur = r.finishedAt && r.startedAt ? ((r.finishedAt - r.startedAt) / 1000).toFixed(1) + 's' : '-';
      tb.appendChild(el('tr', {}, [
        el('td', { text: fmtTime(r.startedAt) }),
        el('td', { text: r.mode || '-' }),
        el('td', { text: r.status || '-' }),
        el('td', { className: 'mono', text: dur }),
        el('td', { text: String(r.seen ?? 0) }),
        el('td', { text: String(r.filtered ?? 0) }),
        el('td', { text: String(r.cacheHits ?? 0) }),
        el('td', { text: String(r.checked ?? 0) }),
        el('td', { text: String(r.qualified ?? 0) }),
        el('td', { text: String(r.posted ?? 0) }),
        el('td', { text: String(r.errors ?? 0) }),
        el('td', { className: 'muted', text: r.error || fmtReasons(r.reasons) })
      ]));
    }
    t.appendChild(tb);
    runsPanel.replaceChildren(t);
  }

  const dealsPanel = $('#deals-panel');
  if (!data.postedDeals.length) {
    dealsPanel.replaceChildren(el('div', { className: 'muted', text: 'No posted or seeded deals.' }));
  } else {
    const t = el('table');
    t.appendChild(el('thead', {}, [el('tr', {}, ['Posted', 'Title', 'Basis', 'Price', 'Score', 'Type'].map(h => el('th', { text: h })))]));
    const tb = el('tbody');
    for (const d of data.postedDeals) {
      tb.appendChild(el('tr', {}, [
        el('td', { text: fmtTime(d.lastPostedAt) }),
        el('td', { text: d.title || d.pid }),
        el('td', { text: d.basis || 'product' }),
        el('td', { className: 'mono', text: 'CHF ' + (Number(d.lastPostedPriceCents || 0) / 100).toFixed(2) }),
        el('td', { className: 'mono', text: d.scorePct ? '-' + d.scorePct + '%' : '-' }),
        el('td', { text: d.seeded ? 'seeded' : 'posted' })
      ]));
    }
    t.appendChild(tb);
    dealsPanel.replaceChildren(t);
  }
}

async function loadConfig() {
  const data = await api('/api/config');
  fillForm(data.config);
  renderWarnings(data.warnings);
}

getField('scoring.weightRecord').addEventListener('input', e => updateWeightLabel(e.target.value));

$('#tab-form').addEventListener('click', () => {
  configMode = 'form';
  $('#tab-form').classList.add('active'); $('#tab-json').classList.remove('active');
  $('#cfg-form').classList.remove('hidden'); $('#cfg-raw').classList.add('hidden');
});
$('#tab-json').addEventListener('click', () => {
  configMode = 'json';
  $('#cfg-raw').value = JSON.stringify(readFormConfig(), null, 2);
  $('#tab-json').classList.add('active'); $('#tab-form').classList.remove('active');
  $('#cfg-raw').classList.remove('hidden'); $('#cfg-form').classList.add('hidden');
});

$('#tab-runs').addEventListener('click', () => {
  $('#tab-runs').classList.add('active'); $('#tab-deals').classList.remove('active');
  $('#runs-panel').classList.remove('hidden'); $('#deals-panel').classList.add('hidden');
});
$('#tab-deals').addEventListener('click', () => {
  $('#tab-deals').classList.add('active'); $('#tab-runs').classList.remove('active');
  $('#deals-panel').classList.remove('hidden'); $('#runs-panel').classList.add('hidden');
});

$('#btn-refresh').addEventListener('click', async () => {
  await Promise.all([loadStatus(), loadConfig()]);
});

$('#btn-save').addEventListener('click', async () => {
  try {
    const payload = configMode === 'json' ? JSON.parse($('#cfg-raw').value) : readFormConfig();
    const res = await api('/api/config', 'PUT', { config: payload });
    fillForm(res.config);
    renderWarnings(res.warnings);
    showMsg($('#cfg-msg'), 'ok', 'Config saved.');
  } catch (err) {
    const details = err.data?.errors?.length ? ': ' + err.data.errors.join(' | ') : '';
    showMsg($('#cfg-msg'), 'err', err.message + details);
  }
});

$('#btn-clear-cache').addEventListener('click', async () => {
  try {
    const res = await api('/api/cache/clear', 'POST', {});
    showMsg($('#cfg-msg'), 'ok', 'Cleared ' + res.cleared + ' cached rejection(s).');
    await loadStatus();
  } catch (err) {
    showMsg($('#cfg-msg'), 'err', err.message);
  }
});

$('#btn-dry-run').addEventListener('click', async () => {
  const btn = $('#btn-dry-run');
  btn.disabled = true;
  btn.textContent = 'Running...';
  try {
    const res = await api('/api/dry-run', 'POST', {});
    const s = res.summary || {};
    $('#dry-results').classList.remove('hidden');
    $('#dry-summary').textContent =
      'seen=' + (s.seen ?? 0) + ' filtered=' + (s.filtered ?? 0) + ' cacheHits=' + (s.cacheHits ?? 0) +
      ' checked=' + (s.checked ?? 0) + ' qualified=' + (s.qualified ?? 0) + ' errors=' + (s.errors ?? 0) +
      ' | reasons: ' + fmtReasons(s.reasons);
    $('#dry-tables').replaceChildren(
      renderDealTable('Would Post', res.winners || [], false),
      renderDealTable('Near Misses', res.nearMisses || [], true)
    );
    $('#dry-logs').textContent = (res.logs || []).join('\\n');
  } catch (err) {
    $('#dry-results').classList.remove('hidden');
    $('#dry-summary').textContent = 'Error: ' + err.message;
    $('#dry-tables').replaceChildren();
    $('#dry-logs').textContent = '';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Run Dry-Run';
    await loadStatus();
  }
});

Promise.all([loadStatus(), loadConfig()]).catch(err => showMsg($('#cfg-msg'), 'err', err.message));
</script>
</body>
</html>
`;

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
