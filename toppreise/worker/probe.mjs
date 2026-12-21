#!/usr/bin/env node
/**
 * Zero-dependency reachability & runtime-compatibility probe for Toppreise.ch.
 * Verifies:
 *  1) GET /produktsuche without X-Requested-With (literal %2b in sfh=)
 *  2) POST /plugins/product/pricechart (bare vs cookie + Referer + User-Agent)
 *  3) Runtime call to analyzePriceTimeSeries() & computeDealScore() in plain Node
 *  4) Sample product image HEAD/GET status
 */
import { buildProduktsucheUrl } from '../src/domain/custom-feed.js';
import { analyzePriceTimeSeries } from '../src/domain/price.js';
import { computeDealScore } from '../src/domain/deal-score.js';

const ORIGIN = 'https://www.toppreise.ch';
const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 15000;

const parseSetCookies = headers => {
  const raw = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : (headers.get('set-cookie') ? [headers.get('set-cookie')] : []);
  return raw
    .map(c => String(c).split(';')[0].trim())
    .filter(Boolean);
};

async function fetchTimed(url, opts = {}) {
  const start = Date.now();
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(TIMEOUT_MS) });
  return { res, ms: Date.now() - start };
}

function pickSeries(data) {
  if (Array.isArray(data)) {
    const hasProd = Array.isArray(data[0]) && data[0].length > 0 && Array.isArray(data[0][0]);
    const hasShip = data.length > 1 && Array.isArray(data[1]) && data[1].length > 0 && Array.isArray(data[1][0]);
    if (hasProd) return { series: data[0], basis: 'product', hasShip };
    if (hasShip) return { series: data[1], basis: 'shipping', hasShip };
    if (Array.isArray(data[0]) && typeof data[0][0] === 'number') return { series: data, basis: 'raw', hasShip: false };
  }
  return { series: null, basis: 'unknown', hasShip: false };
}

async function probePriceChart(label, pid, headers) {
  const body = `pcspagdpi=${encodeURIComponent(pid)}&pcspagdfdt=0000-00-00&pcspagdtd=&p_pc_ch=&lang=de`;
  try {
    const { res, ms } = await fetchTimed(`${ORIGIN}/plugins/product/pricechart`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Requested-With': 'XMLHttpRequest',
        Accept: 'application/json, text/javascript, */*; q=0.01',
        ...headers
      },
      body
    });
    const ct = res.headers.get('content-type') || '';
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    const picked = json ? pickSeries(json) : { series: null, basis: 'non-json', hasShip: false };
    console.log(
      `[pricechart:${label}] status=${res.status} ms=${ms} ct="${ct}" bytes=${text.length} ` +
      `basis=${picked.basis} points=${picked.series?.length ?? 0} hasShip=${picked.hasShip}`
    );
    return { ok: res.ok && !!picked.series?.length, status: res.status, series: picked.series };
  } catch (err) {
    console.log(`[pricechart:${label}] ERROR ${err?.message || err}`);
    return { ok: false, status: 0, series: null };
  }
}

async function main() {
  const argCat = process.argv.find(a => /^c\d+$/.test(a));
  const feedUrl = buildProduktsucheUrl({
    cpsids: argCat ? [argCat] : ['c200'],
    rating: '4',
    availability: '1',
    minYear: 2024,
    origin: ORIGIN
  });
  console.log(`[feed] GET ${feedUrl}`);

  const { res: feedRes, ms: feedMs } = await fetchTimed(feedUrl, {
    headers: {
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'de-CH,de;q=0.9,en;q=0.8',
      'User-Agent': DEFAULT_UA
    }
  });
  const html = await feedRes.text();
  const cookies = parseSetCookies(feedRes.headers);
  const cardMatches = html.match(/class="[^"]*(?:Plugin_Product|mixedBrowsingListProduct)\b/g) || [];
  const hitsMatch = html.match(/class="f_hits"[^>]*>([^<]+)/);
  const pidMatch = html.match(/\/preisvergleich\/[^"']*?-p(\d+)(?:[/?#"']|$)/i);
  const imgMatch = html.match(/https?:\/\/(?:www\.)?toppreise\.ch\/pic_[^"'\s)]+/i)
    || html.match(/(?:data-src|src)="(\/pic_[^"]+)"/i);

  console.log(
    `[feed] status=${feedRes.status} ms=${feedMs} bytes=${html.length} ` +
    `cookies=${cookies.length} cardMarkers=${cardMatches.length} hits=${hitsMatch ? hitsMatch[1].trim() : 'n/a'} ` +
    `firstPid=${pidMatch ? pidMatch[1] : 'none'}`
  );

  if (!feedRes.ok || cardMatches.length === 0 || !pidMatch) {
    console.error('[result] FAIL: feed blocked or returned 0 cards');
    process.exit(1);
  }

  const pid = pidMatch[1];
  const bare = await probePriceChart('bare', pid, {});
  const full = await probePriceChart('full', pid, {
    'User-Agent': DEFAULT_UA,
    Referer: feedUrl,
    ...(cookies.length ? { Cookie: cookies.join('; ') } : {})
  });

  const winningSeries = full.series || bare.series;
  if (!winningSeries) {
    console.error('[result] FAIL: both pricechart probes failed');
    process.exit(1);
  }

  const lastPoint = winningSeries[winningSeries.length - 1];
  const samplePrice = Array.isArray(lastPoint) ? Number(lastPoint[1]) : null;
  const stats = analyzePriceTimeSeries(winningSeries, samplePrice, 365, Date.now());
  const score = stats ? computeDealScore(stats, samplePrice, { minPoints: 5, weightRecord: 0.75 }) : null;
  console.log(
    `[domain] analyzePriceTimeSeries ok=${!!stats} points=${stats?.dataPointCount ?? 0} ` +
    `low=${stats?.tiefstpreis ?? 'n/a'} median=${stats?.medianPrice ?? 'n/a'} ` +
    `score=${score ? score.weightedDiff : 'null'}`
  );

  if (imgMatch) {
    const rawImg = imgMatch[1] ? `${ORIGIN}${imgMatch[1]}` : imgMatch[0];
    try {
      const { res: imgRes, ms: imgMs } = await fetchTimed(rawImg, {
        method: 'GET',
        headers: { Referer: `${ORIGIN}/`, 'User-Agent': DEFAULT_UA }
      });
      console.log(`[image] status=${imgRes.status} ms=${imgMs} ct="${imgRes.headers.get('content-type') || ''}" url=${rawImg}`);
      await imgRes.body?.cancel();
    } catch (err) {
      console.log(`[image] ERROR ${err?.message || err}`);
    }
  } else {
    console.log('[image] none found in feed HTML');
  }

  console.log(`[result] OK (bare=${bare.ok}, full=${full.ok}, cookiesNeeded=${!bare.ok && full.ok})`);
}

main().catch(err => {
  console.error('[probe] fatal:', err?.message || err);
  process.exit(1);
});
