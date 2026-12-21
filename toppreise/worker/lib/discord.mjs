/**
 * Discord message formatting and webhook delivery for the Toppreise worker.
 * Reuses discord-recipe.js and share-discord.js directly.
 */
import {
  DEFAULT_LAYOUT,
  forumRecipeFor,
  formatDealMessage,
  resolveShareFields
} from '../../src/features/discord-recipe.js';
import {
  isDiscordWebhookUrl,
  buildThreadName,
  isForumThreadError,
  discordForumFlagKey,
  postDealToDiscord
} from '../../src/features/share-discord.js';

const defaultSleep = ms => (ms > 0 ? new Promise(r => setTimeout(r, ms)) : Promise.resolve());

// /produktsuche cards omit dealer names; merge offers onto price line to avoid orphan "+N".
export const DEFAULT_WORKER_LAYOUT = '## {title}\n# {price} +{offers}\n{prevlow}\n{median}\n{link}';

export function formatDealPayload(deal, stats, postingConfig = {}) {
  const configured = String(postingConfig.recipe || '').trim();
  const recipe = configured || (deal.dealer ? DEFAULT_LAYOUT : DEFAULT_WORKER_LAYOUT);
  const refs = resolveShareFields(deal.price, stats);
  const fields = {
    title: deal.title || `Produkt ${deal.pid}`,
    url: deal.url || '',
    priceText: `CHF ${deal.price.toFixed(2)}`,
    dealer: deal.dealer || '',
    dealerUrl: deal.dealerUrl || '',
    offerCount: deal.offerCount || 0,
    prevLowText: refs.prevLowText,
    prevLowPct: refs.prevLowPct,
    medianText: refs.medianText,
    medianPct: refs.medianPct,
    suppressProductEmbed: postingConfig.suppressProductEmbed === true,
    suppressDealerEmbed: true
  };
  return {
    content: formatDealMessage(fields, recipe),
    forumContent: formatDealMessage(fields, forumRecipeFor(recipe)),
    threadName: buildThreadName(deal.title || `Toppreise-Deal ${deal.pid}`),
    productImageUrl: deal.imageUrl || ''
  };
}

async function postWith429Retry(fn, sleepFn) {
  try {
    return await fn();
  } catch (err) {
    if (err?.status === 429) {
      const waitMs = Math.min(15000, Math.max(1000, Number(err.retryAfterMs) || 2000));
      await sleepFn(waitMs);
      return await fn();
    }
    throw err;
  }
}

export async function sendDeal(webhookUrl, payload, state, postingConfig = {}, { sleepFn = defaultSleep } = {}) {
  if (!isDiscordWebhookUrl(webhookUrl)) {
    throw new Error('Invalid DISCORD_WEBHOOK_URL');
  }
  const flagKey = discordForumFlagKey(webhookUrl);
  const mode = postingConfig.forumMode || 'auto';
  const startAsForum = mode === 'on' ? true : (mode === 'off' ? false : state?.forumDetected?.[flagKey] === true);
  const order = mode === 'auto' ? (startAsForum ? [true, false] : [false, true]) : [startAsForum];

  for (let i = 0; i < order.length; i++) {
    const withThread = order[i];
    const opts = {
      ...(payload.productImageUrl ? { productImageUrl: payload.productImageUrl } : {}),
      ...(withThread ? { threadName: payload.threadName } : {})
    };
    const text = withThread ? payload.forumContent : payload.content;
    try {
      const result = await postWith429Retry(() => postDealToDiscord(webhookUrl, text, opts), sleepFn);
      if (state?.forumDetected && mode === 'auto') {
        state.forumDetected[flagKey] = withThread;
      }
      return { ok: true, forum: withThread, messageId: result?.id || null };
    } catch (err) {
      if (isForumThreadError(err) && i < order.length - 1) continue;
      throw err;
    }
  }
  return { ok: false, forum: startAsForum, messageId: null };
}

export async function sendAdminAlert(adminWebhookUrl, text, { fetchFn = globalThis.fetch } = {}) {
  const url = String(adminWebhookUrl || '').trim();
  if (!url || !isDiscordWebhookUrl(url)) return false;
  const content = String(text).slice(0, 1900);
  const post = extra => fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      content,
      allowed_mentions: { parse: [] },
      ...extra
    }),
    signal: AbortSignal.timeout(10000)
  });
  try {
    const res = await post({});
    if (res.ok) return true;
    if (res.status === 400 || res.status === 405) {
      const body = await res.text().catch(() => '');
      if (isForumThreadError({ status: res.status, body })) {
        const retry = await post({ thread_name: 'toppreise-worker alert' });
        return retry.ok;
      }
    }
    return false;
  } catch {
    return false;
  }
}
