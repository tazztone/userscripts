/**
 * Discord Deal-Sharing
 * 1-Klick-Share verifizierter Tiefstpreise in einen Discord-Channel via
 * user-eigenem Webhook (GM-privat gespeichert, nie im Repo/Export/localStorage).
 */

import { renderDiscordChart, rasterizeSvgToPngBlob } from '../ui/sparkline.js';
import { priceToCents } from '../domain/price.js';
import { fetchWithTimeout, gmRequestWithTimeout, parseRetryHeaderMs, backoffMs } from '../state/net.js';
import { lruSet } from '../scanner/cache.js';
import { isPlaceholderImageUrl } from '../page/product-offers.js';

export const isDiscordWebhookUrl = url =>
  typeof url === 'string' &&
  /^https:\/\/(ptb\.|canary\.)?discord\.com\/api\/webhooks\/\d+\/[\w-]+(?:\?[^\s#]*)?$/.test(url.trim());

// Forum-/Media-Channel brauchen thread_name (sonst 405/400, nichts erstellt).
// Thread-/Channel-Namen: 1-100 Zeichen (Discord Channel-Doku).
export const buildThreadName = title => ((title || '').replace(/\s+/g, ' ').trim() || 'Toppreise-Deal').slice(0, 100);
export function isForumThreadError(err) {
  if (!err) return false;
  const msg = err.message || '';
  if (err.status === 405 || msg === 'Discord 405') return true;
  if (err.status === 400 || msg === 'Discord 400') {
    const body = typeof err.body === 'string' ? err.body.trim() : '';
    return !body || /"code"\s*:\s*22000[13]\b|thread_name|forum/i.test(body);
  }
  return false;
}

// Definite attachment rejections: the file itself was refused — text fallback
// is safe. Anything else (429/timeout/network) must never auto-post text.
export const isAttachmentRejection = err => err?.status === 400 || err?.status === 413 || err?.status === 415;

export function discordForumFlagKey(webhookUrl) {
  let h = 5381;
  const s = String(webhookUrl || '').trim();
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `DISCORD_FORUM:${h.toString(16).padStart(8, '0')}`;
}

// Historie endet am letzten Sample, nicht am Live-Kartenpreis (kann seitdem
// gefallen sein). Für den PNG-Chart den Livepreis anhängen, damit Linie und
// Endpunkt-Markierung am aktuellen Preis enden. Reine Funktion, nie mutierend.
export function withLivePrice(timeSeries, price) {
  if (!Array.isArray(timeSeries) || timeSeries.length === 0) return timeSeries;
  if (!(price > 0)) return timeSeries;
  const last = timeSeries[timeSeries.length - 1];
  if (Array.isArray(last) && priceToCents(last[1]) === priceToCents(price)) return timeSeries;
  return [...timeSeries, [Date.now(), price]];
}

// Preischart als PNG für Discord: vorhandenes SVG gross rendern, rastern, als
// Webhook-Attachment hochladen. Reine Browser-APIs — ohne DOM kein Bild (null).
export function renderSparklinePng(timeSeries, width = 360, height = 100, title = '') {
  if (typeof document === 'undefined' || !Number.isFinite(width) || !(width > 0) || !Number.isFinite(height) || !(height > 0)) {
    return Promise.resolve(null);
  }
  try {
    const svg = renderDiscordChart(timeSeries, width, height, title);
    if (!svg) return Promise.resolve(null);
    return rasterizeSvgToPngBlob(svg, width, height);
  } catch {
    return Promise.resolve(null);
  }
}

const IMAGE_ACCEPT_HEADER = 'image/png,image/jpeg,image/webp,image/gif,*/*;q=0.5';
const IMAGE_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/png': 'png',
};

export function productImageFilename(blob) {
  const mime = String(blob?.type || '').toLowerCase().split(';')[0].trim();
  return `produkt.${IMAGE_MIME_EXT[mime] || 'png'}`;
}

const validateImageBlob = blob => {
  if (!blob?.size) throw new Error('Leeres Bild');
  if (blob.size > 8 * 1024 * 1024) throw new Error('Bild zu gross');
  if (blob.type && (!blob.type.startsWith('image/') || /^image\/svg/i.test(blob.type))) {
    throw new Error('Ungültiges Bild');
  }
  return blob;
};

const isRetryableImageStatus = status => status === 429 || (status >= 500 && status < 600);

// PNG als Attachment (multipart mit payload_json). Scheitert der Upload,
// postet der Caller ohne Bild nach (Text-Sparkline trägt den Trend).
//
// Produkt-Bytes für den Upload holen (same-origin via GM-Transport, kein CORS-
// Problem). URL-Embeds verlieren gegen Inline-Attachments in der Thread-
// Vorschau — darum wird das Produkt als erste Attachment-Datei mitgeschickt.
export async function fetchImageBlob(imageUrl, timeoutMs = 10000, { maxRetries = 1, retryDelayMs = 300 } = {}) {
  if (typeof imageUrl !== 'string' || !/^https?:\/\//i.test(imageUrl.trim())) {
    throw new Error('Ungültige Bild-URL');
  }
  const url = imageUrl.trim();
  if (isPlaceholderImageUrl(url)) {
    throw new Error('Ungültige Bild-URL');
  }
  let isToppreiseHost = false;
  try {
    const h = new URL(url).hostname.toLowerCase();
    const own = (typeof location !== 'undefined' && location.hostname ? location.hostname : 'www.toppreise.ch').toLowerCase();
    isToppreiseHost = h === own || h === 'toppreise.ch' || h.endsWith('.toppreise.ch');
    const isAllowedHost = isToppreiseHost || h === 'graph.keepa.com' || h.endsWith('.keepa.com');
    if (!isAllowedHost) throw new Error('Ungültige Bild-URL');
  } catch {
    throw new Error('Ungültige Bild-URL');
  }

  const hasGm = typeof GM_xmlhttpRequest !== 'undefined';
  const hasFetch = typeof fetch !== 'undefined';
  if (!hasGm && !hasFetch) {
    throw new Error('Kein HTTP-Transport verfügbar');
  }

  const startedAt = Date.now();
  const attempts = Math.max(0, Number(maxRetries) || 0);
  const gmHeaders = {
    Accept: IMAGE_ACCEPT_HEADER,
    ...(isToppreiseHost ? { Referer: 'https://www.toppreise.ch/' } : null),
  };

  for (let attempt = 0; attempt <= attempts; attempt++) {
    const elapsed = Date.now() - startedAt;
    const remainingMs = Math.max(1000, timeoutMs - elapsed);
    const canRetry = attempt < attempts && elapsed < timeoutMs * 0.7;

    try {
      if (hasGm) {
        const res = await gmRequestWithTimeout(
          { method: 'GET', url, responseType: 'blob', headers: gmHeaders },
          { timeoutMs: remainingMs, source: 'discord', label: 'image' }
        );
        if (res.status >= 200 && res.status < 300 && res?.response) {
          const blob = res.response instanceof Blob ? res.response : new Blob([res.response]);
          return validateImageBlob(blob);
        }
        if (canRetry && isRetryableImageStatus(res.status)) {
          const retryHdr = discordHeaderVal(res?.responseHeaders, 'Retry-After');
          const wait = Math.min(2500, parseRetryHeaderMs(retryHdr) ?? backoffMs(attempt, retryDelayMs));
          await new Promise(r => setTimeout(r, wait));
          continue;
        }
        throw new Error(`Bild-Download ${res.status}`);
      }
      const { res, body: blob } = await fetchWithTimeout(
        url,
        { headers: { Accept: IMAGE_ACCEPT_HEADER } },
        { timeoutMs: remainingMs, source: 'discord', label: 'image', readAs: 'blob' }
      );
      if (res.status >= 200 && res.status < 300) {
        return validateImageBlob(blob);
      }
      if (canRetry && isRetryableImageStatus(res.status)) {
        const retryHdr = discordHeaderVal(res?.headers, 'Retry-After');
        const wait = Math.min(2500, parseRetryHeaderMs(retryHdr) ?? backoffMs(attempt, retryDelayMs));
        await new Promise(r => setTimeout(r, wait));
        continue;
      }
      throw new Error(`Bild-Download ${res.status}`);
    } catch (err) {
      if (err?.message?.includes('Bild')) throw err;
      if (canRetry && !err?.cancelled) {
        await new Promise(r => setTimeout(r, Math.min(2500, backoffMs(attempt, retryDelayMs))));
        continue;
      }
      throw new Error(err?.timeout ? 'Timeout' : 'Netzwerkfehler');
    }
  }
  throw new Error('Netzwerkfehler');
}

const IMAGE_BLOB_CACHE_MAX = 40;
const imageBlobCache = new Map();
const imageBlobInFlight = new Map();

export function clearImageBlobCache() {
  imageBlobCache.clear();
  imageBlobInFlight.clear();
}

export function evictCachedImageBlob(imageUrl) {
  const url = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  if (url) imageBlobCache.delete(url);
}

export function fetchCachedImageBlob(imageUrl, { timeoutMs = 10000, forceRefresh = false } = {}) {
  const url = typeof imageUrl === 'string' ? imageUrl.trim() : '';
  if (!url) return Promise.reject(new Error('Ungültige Bild-URL'));

  if (forceRefresh) {
    imageBlobCache.delete(url);
  } else if (imageBlobCache.has(url)) {
    const cached = imageBlobCache.get(url);
    imageBlobCache.delete(url);
    imageBlobCache.set(url, cached);
    return Promise.resolve(cached);
  }

  if (!forceRefresh && imageBlobInFlight.has(url)) {
    return imageBlobInFlight.get(url);
  }

  const req = fetchImageBlob(url, timeoutMs).then(blob => {
    lruSet(imageBlobCache, url, blob, IMAGE_BLOB_CACHE_MAX);
    return blob;
  });
  const tracked = req.finally(() => {
    if (imageBlobInFlight.get(url) === tracked) {
      imageBlobInFlight.delete(url);
    }
  });
  imageBlobInFlight.set(url, tracked);
  return tracked;
}

// Enriched rejection: {status, body, retryAfterMs} let the caller tell a
// definite attachment refusal (safe text fallback) from an ambiguous
// transport failure (429/timeout/network — never auto-repost, could duplicate).
const discordBodyExcerpt = body => (typeof body === 'string' ? body : '')?.slice(0, 500) || '';
const discordHeaderVal = (headers, name) => {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const m = String(headers).match(new RegExp(`^${name}:\\s*(.+)$`, 'im'));
  return m ? m[1].trim() : null;
};
const discordRetryAfterMs = headers => {
  const ra = parseRetryHeaderMs(discordHeaderVal(headers, 'Retry-After'));
  if (ra != null) return ra;
  const resetAfter = Number(discordHeaderVal(headers, 'X-RateLimit-Reset-After'));
  if (Number.isFinite(resetAfter)) return Math.max(0, Math.min(60000, resetAfter * 1000));
  return 0;
};
const discordError = (status, body, headers) =>
  Object.assign(new Error(status ? `Discord ${status}` : 'Netzwerkfehler'), {
    status: status ?? 0,
    body: discordBodyExcerpt(body),
    retryAfterMs: (status === 429 || status === 503) ? discordRetryAfterMs(headers) : 0
  });

const withWaitQuery = url => {
  try {
    const u = new URL(url.trim());
    u.searchParams.set('wait', 'true');
    return u.toString();
  } catch {
    return `${url.trim()}${url.includes('?') ? '&' : '?'}wait=true`;
  }
};
const parseDiscordJson = res => {
  try { return JSON.parse(res?.responseText || '{}'); } catch { return {}; }
};

function discordPost({ url, data, headers, timeoutMs, label = 'post', parseJson = true }) {
  if (typeof GM_xmlhttpRequest !== 'undefined') {
    return gmRequestWithTimeout({
      method: 'POST',
      url,
      ...(headers ? { headers } : {}),
      data,
    }, { timeoutMs, source: 'discord', label }).then(
      res => {
        if (res.status >= 200 && res.status < 300) return parseJson ? parseDiscordJson(res) : undefined;
        throw discordError(res.status, res?.responseText, res?.responseHeaders);
      },
      err => {
        throw Object.assign(new Error(err?.timeout ? 'Timeout' : 'Netzwerkfehler'), { status: 0, retryAfterMs: 0 });
      }
    );
  }
  if (typeof fetch !== 'undefined') {
    return fetchWithTimeout(
      url,
      { method: 'POST', ...(headers ? { headers } : {}), body: data },
      { timeoutMs, source: 'discord', label }
    ).then(
      async res => {
        if (res.ok) {
          if (!parseJson) return undefined;
          return typeof res.json === 'function' ? await res.json().catch(() => ({})) : {};
        }
        throw discordError(res.status, await res.text().catch(() => ''), res.headers);
      },
      err => {
        throw Object.assign(new Error(err?.timeout ? 'Timeout' : 'Netzwerkfehler'), { status: 0, retryAfterMs: 0 });
      }
    );
  }
  return Promise.reject(new Error('Kein HTTP-Transport verfügbar'));
}

export function postDealImageToDiscord(webhookUrl, content, pngBlob, options = {}) {
  return new Promise((resolve, reject) => {
    try {
      if (!isDiscordWebhookUrl(webhookUrl)) return reject(new Error('Ungültige Webhook-URL'));
      if (typeof FormData === 'undefined') return reject(new Error('Kein Multipart-Transport'));
      const productBlob = options.productImageBlob instanceof Blob ? options.productImageBlob : null;
      const chartBlob = pngBlob instanceof Blob ? pngBlob : null;
      const keepaBlob = options.keepaImageBlob instanceof Blob ? options.keepaImageBlob : null;

      const files = [];
      if (productBlob) files.push({ name: productImageFilename(productBlob), blob: productBlob });
      if (chartBlob) files.push({ name: 'preisverlauf.png', blob: chartBlob });
      if (keepaBlob) files.push({ name: 'keepa.png', blob: keepaBlob });
      if (files.length === 0) return reject(new Error('Ungültige Bilddaten'));

      const form = new FormData();
      const body = { content, allowed_mentions: { parse: [] } };
      const keepaRefFooter = options.keepaIsReference
        ? (typeof options.keepaFooterText === 'string' && options.keepaFooterText
            ? options.keepaFooterText
            : 'Nur zur Referenz · Amazon nicht günstigstes Angebot')
        : '';

      if (files.length > 1) {
        body.embeds = files.map(f => (
          f.name === 'keepa.png' && keepaRefFooter
            ? { image: { url: `attachment://${f.name}` }, footer: { text: keepaRefFooter } }
            : { image: { url: `attachment://${f.name}` } }
        ));
      } else if (keepaBlob && keepaRefFooter) {
        body.embeds = [{ image: { url: 'attachment://keepa.png' }, footer: { text: keepaRefFooter } }];
      } else if (chartBlob && typeof options.productImageUrl === 'string' && options.productImageUrl && !isPlaceholderImageUrl(options.productImageUrl)) {
        body.embeds = [{ image: { url: options.productImageUrl } }];
      }
      if (typeof options.threadName === 'string' && options.threadName) body.thread_name = options.threadName;
      form.append('payload_json', JSON.stringify(body));
      if (files.length > 1) {
        files.forEach((f, idx) => form.append(`files[${idx}]`, f.blob, f.name));
      } else {
        form.append('file', files[0].blob, files[0].name);
      }
      discordPost({ url: withWaitQuery(webhookUrl), data: form, timeoutMs: 20000, label: 'multipart' })
        .then(resolve, err => reject(err?.message === 'Kein HTTP-Transport verfügbar' ? new Error('Kein Multipart-Transport') : err));
    } catch { reject(new Error('Upload fehlgeschlagen')); }
  });
}

export function postDealToDiscord(webhookUrl, content, options = {}) {
  if (!isDiscordWebhookUrl(webhookUrl)) return Promise.reject(new Error('Ungültige Webhook-URL'));
  const body = { content, allowed_mentions: { parse: [] } };
  if (typeof options.productImageUrl === 'string' && options.productImageUrl && !isPlaceholderImageUrl(options.productImageUrl)) {
    body.embeds = [{ image: { url: options.productImageUrl } }];
  }
  if (typeof options.threadName === 'string' && options.threadName) body.thread_name = options.threadName;
  return discordPost({
    url: withWaitQuery(webhookUrl),
    data: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: 15000
  });
}

export function postFollowUp(webhookUrl, threadId, text) {
  if (!isDiscordWebhookUrl(webhookUrl)) return Promise.reject(new Error('Ungültige Webhook-URL'));
  const base = webhookUrl.trim();
  let url = base;
  if (threadId) {
    try {
      const u = new URL(base);
      u.searchParams.set('thread_id', String(threadId));
      url = u.toString();
    } catch {
      url = `${base}${base.includes('?') ? '&' : '?'}thread_id=${encodeURIComponent(threadId)}`;
    }
  }
  return discordPost({
    url,
    data: JSON.stringify({ content: text, allowed_mentions: { parse: [] } }),
    headers: { 'Content-Type': 'application/json' },
    timeoutMs: 15000,
    parseJson: false
  });
}
