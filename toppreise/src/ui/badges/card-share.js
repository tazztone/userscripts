/**
 * Card Share Button
 * Discord 1-Click share button, click-time freshness validation, payload construction,
 * image/forum transport orchestration, and feedback toasts.
 */

import { CONFIG, _getValue, _setValue, getDiscordChannels } from '../../state/config.js';
import { getDisplayDelta } from '../../domain/deal-score.js';
import { basisMatchesFor, extractCardData } from '../../page/cards.js';
import { getCachedDealer, setCachedDealer, setCachedAmazonOffer, lruSet, getSharedDeal, setSharedDeal, fullSeries } from '../../scanner/cache.js';
import { dealerCache } from './deal-badge.js';
import { buildKeepaUrl } from '../sparkline.js';
import { priceToCents } from '../../domain/price.js';
import { openSharePreviewModal } from '../modal-share-preview.js';
import {
  isDiscordWebhookUrl,
  withLivePrice,
  renderSparklinePng,
  postDealImageToDiscord,
  postDealToDiscord,
  postFollowUp,
  buildThreadName,
  isForumThreadError,
  isAttachmentRejection,
  discordForumFlagKey,
  fetchCachedImageBlob,
  evictCachedImageBlob
} from '../../features/share-discord.js';
import {
  commentOverflows,
  formatCommentPrefix,
  formatDealMessage,
  forumRecipeFor,
  resolveShareFields,
  splitDiscordChunks
} from '../../features/discord-recipe.js';

function buildCommentOverflowState(fields, commentText, recipe) {
  const overflow = commentOverflows(fields, recipe);
  if (!overflow) return { overflow: false, replyPreview: '', replyCount: 1 };
  const replyPreview = formatCommentPrefix(commentText);
  const replyCount = Math.max(1, splitDiscordChunks(replyPreview, 2000).length);
  return { overflow, replyPreview, replyCount };
}
import {
  extractShareData,
  extractDetailImageUrl,
  isPlaceholderImageUrl,
  extractDealer,
  extractDealerUrl,
  fetchProductInfoDetailed,
  resolveProductAmazonAsin,
  parseProductOffers,
  pickCheapestOffer,
  jsonLdOfferTotal
} from '../../page/product-offers.js';
import { showToast } from '../toast.js';
import { isShippingPriceActive, scheduleProcessListings, getDetailProductId } from '../../page/adapter.js';
import { buildTavilyQuery } from '../../features/tavily-search.js';
import { isConfiguredAiActive, getCachedConfiguredAiSummary, fetchConfiguredAiSummary } from '../../features/openrouter-search.js';

export async function sendDealToChannel(channel, payload, stillFresh) {
  const hook = channel.url.trim();
  const flagKey = discordForumFlagKey(hook);
  const forum = _getValue(flagKey, false) === true;
  const { content, forumContent, threadName, png, productOpt } = payload;

  const postText = withThread => postDealToDiscord(hook, withThread ? forumContent : content, { ...(withThread ? { threadName } : null), ...(productOpt || {}) });
  const postImage = withThread => postDealImageToDiscord(hook, withThread ? forumContent : content, png, { ...(withThread ? { threadName } : null), ...(productOpt || {}) });

  const hasAttachment = Boolean(
    png instanceof Blob
    || productOpt?.productImageBlob instanceof Blob
    || productOpt?.keepaImageBlob instanceof Blob
  );

  const tryRound = async withThread => {
    if (!stillFresh()) throw Object.assign(new Error('stale-before-post'), { stale: true });
    if (hasAttachment) {
      try {
        return await postImage(withThread);
      } catch (imgErr) {
        if (isForumThreadError(imgErr)) {
          if (withThread === forum) throw imgErr;
        } else if (!isAttachmentRejection(imgErr)) {
          throw imgErr;
        }
      }
    }
    if (!stillFresh()) throw Object.assign(new Error('stale-before-post'), { stale: true });
    return await postText(withThread);
  };

  for (const withThread of (forum ? [true, false] : [false, true])) {
    try {
      const result = await tryRound(withThread);
      if (withThread !== forum) _setValue(flagKey, withThread);
      return { threadId: withThread ? (result?.channel_id || result?.id || null) : null };
    } catch (err) {
      if (!isForumThreadError(err) || withThread !== forum) throw err;
    }
  }
  return { threadId: null };
}

// Share dedupe surviving button re-renders: duplicate clicks for the same
// pid:basis:price post once (button disabled alone is not enough).
const shareInFlight = new Set();

/**
 * Shared Discord Deal Share Orchestrator
 * Works for both feed/search product cards and product detail pages.
 */
export async function triggerDiscordShare({
  card = null,
  pid: inputPid = null,
  cardPrice: inputPrice = 0,
  priceBasis: inputBasis = null,
  stats: inputStats = null,
  title: overrideTitle = '',
  url: overrideUrl = '',
  imageUrl: overrideImageUrl = '',
  dealer: overrideDealer = '',
  dealerUrl: overrideDealerUrl = '',
  offerCount: overrideOfferCount = 0,
  nativeRating = null,
  onDone = null,
  isDetailPage = false
} = {}) {
  const channels = getDiscordChannels().filter(c => isDiscordWebhookUrl(c.url));
  if (channels.length === 0) {
    showToast('Discord-Webhook fehlt – in den Einstellungen (⚙️) eintragen');
    onDone?.(false);
    return false;
  }

  let fresh = null;
  if (!isDetailPage && card) {
    fresh = extractCardData(card);
    const freshKind = fresh.displayDelta?.kind;
    if (!(fresh.dealScore || freshKind === 'new-low' || freshKind === 'at-low')) {
      showToast('Kein verifizierter Tiefstpreis mehr – Karte wird neu geprüft');
      scheduleProcessListings();
      onDone?.(false);
      return false;
    }
  }

  const pid = inputPid || fresh?.pid || (isDetailPage ? getDetailProductId() : null);
  const cardPrice = inputPrice || fresh?.cardPrice || 0;
  const cardPriceBasis = inputBasis || fresh?.cardPriceBasis || (isShippingPriceActive(card) ? 'shipping' : 'product');
  const stats = inputStats || fresh?.verifiedStats || null;
  const priceCents = priceToCents(cardPrice);

  const snap = { pid, priceCents, basis: cardPriceBasis };
  const stillFresh = () => {
    if (isDetailPage) {
      return !!(typeof document !== 'undefined' && getDetailProductId() === snap.pid);
    }
    if (!card || !card.isConnected) return false;
    const cur = extractCardData(card);
    if (cur.pid !== snap.pid || cur.cardPriceBasis !== snap.basis
      || priceToCents(cur.cardPrice) !== snap.priceCents) return false;
    const curKind = cur.displayDelta?.kind;
    return !!(cur.dealScore || curKind === 'new-low' || curKind === 'at-low');
  };

  const abortStale = () => {
    showToast(isDetailPage ? 'Produkt hat sich geändert – Seite wird aktualisiert' : 'Karte hat sich geändert – erneut prüfen');
    if (!isDetailPage) scheduleProcessListings();
  };

  const shareKey = `${snap.pid}:${snap.basis}:${snap.priceCents}`;
  if (shareInFlight.has(shareKey)) {
    showToast('Teilen läuft bereits');
    onDone?.(false);
    return false;
  }
  shareInFlight.add(shareKey);

  let preview = null;
  let readyPayload = null;
  let userComment = '';

  const shareScope = card
    || (isDetailPage ? document.querySelector?.('.Plugin_ProductDetailsInfo') : null)
    || document.body;
  const shareData = extractShareData(shareScope, { freshImage: true });
  const title = overrideTitle || shareData.title || '';
  const url = overrideUrl || shareData.url || (typeof location !== 'undefined' ? location.href : '');
  const cleanOverrideImg = (overrideImageUrl && !isPlaceholderImageUrl(overrideImageUrl)) ? overrideImageUrl : '';
  const imageUrl = cleanOverrideImg
    || (isDetailPage ? extractDetailImageUrl(document) : shareData.imageUrl)
    || '';
  const priceText = cardPrice > 0 ? `CHF ${cardPrice.toFixed(2)}` : '';
  const useShipping = snap.basis ? snap.basis === 'shipping' : isShippingPriceActive(card);
  let dealer = overrideDealer || extractDealer(card || document.body, useShipping);
  let dealerUrl = overrideDealerUrl || extractDealerUrl(card || document.body, useShipping);
  const cachedDealer = getCachedDealer(snap.pid, useShipping);
  let loadedOffers = overrideOfferCount || fresh?.offerCount || cachedDealer?.offers || 0;
  let totalOffers = cachedDealer?.totalOffers || 0;
  if (isDetailPage && typeof document !== 'undefined') {
    const liveOffers = parseProductOffers(document);
    if (liveOffers.length > 0) {
      const best = pickCheapestOffer(liveOffers, useShipping);
      if (best) {
        dealer = dealer || best.dealer || '';
        if (!dealerUrl && best.url) {
          try {
            dealerUrl = url ? new URL(best.url, url).href : best.url;
          } catch {
            dealerUrl = best.url;
          }
        }
      }
      loadedOffers = loadedOffers || liveOffers.length;
    }
    totalOffers = totalOffers || jsonLdOfferTotal(document) || 0;
  }
  let offers = totalOffers || loadedOffers;

  let currentFields = {
    title, url, priceText,
    dealer, dealerUrl, offerCount: offers,
    aiText: '',
    ratingText: nativeRating?.label || '',
    ratingLevel: nativeRating?.level ?? null,
    ...resolveShareFields(cardPrice, stats),
    suppressDealerEmbed: CONFIG.DISCORD_SUPPRESS_DEALER_EMBED !== false,
    suppressProductEmbed: CONFIG.DISCORD_SUPPRESS_PRODUCT_EMBED !== false
  };

  const onCommentChange = commentText => {
    userComment = commentText;
    const fields = { ...currentFields, commentText };
    const { overflow, replyPreview, replyCount } = buildCommentOverflowState(fields, commentText, CONFIG.DISCORD_LAYOUT);
    preview?.setCommentOverflow?.(overflow, { replyPreview, replyCount });
    return overflow
      ? formatDealMessage({ ...currentFields, commentText: '' }, CONFIG.DISCORD_LAYOUT)
      : formatDealMessage(fields, CONFIG.DISCORD_LAYOUT);
  };

  const initialContent = formatDealMessage(currentFields, CONFIG.DISCORD_LAYOUT);

  let cancelled = false;
  const onCancel = () => {
    cancelled = true;
    shareInFlight.delete(shareKey);
    onDone?.(false);
  };

  const onSend = async (targetChannel, controller, { comment } = {}) => {
    if (!readyPayload) {
      controller.setError('Vorschau noch nicht bereit');
      return;
    }
    const finalComment = comment ?? userComment;
    const finalFields = { ...currentFields, commentText: finalComment };
    const overflow = commentOverflows(finalFields, CONFIG.DISCORD_LAYOUT);
    const contentFields = overflow ? { ...finalFields, commentText: '' } : finalFields;
    const content = formatDealMessage(contentFields, CONFIG.DISCORD_LAYOUT);
    const forumContent = CONFIG.DISCORD_FORUM_TITLE ? content : formatDealMessage({ ...contentFields, forceLink: true }, forumRecipeFor(CONFIG.DISCORD_LAYOUT));
    const payloadToSend = {
      ...readyPayload,
      content,
      forumContent,
      overflowComment: overflow ? finalComment : ''
    };
    try {
      const sendRes = await sendDealToChannel(targetChannel, payloadToSend, stillFresh);
      let followUpFailed = false;
      if (payloadToSend.overflowComment) {
        // Deal already posted: never surface as send error (retry would duplicate the deal).
        const replyChunks = splitDiscordChunks(formatCommentPrefix(payloadToSend.overflowComment), 2000);
        try {
          for (const chunk of replyChunks) {
            await postFollowUp(targetChannel.url.trim(), sendRes?.threadId || null, chunk);
          }
        } catch {
          followUpFailed = true;
        }
      }
      controller.close();
      shareInFlight.delete(shareKey);
      if (snap.pid && snap.priceCents > 0) setSharedDeal(snap.pid, snap.priceCents);
      showToast(followUpFailed ? `⚠️ Deal in #${targetChannel.name} geteilt, Kommentar-Antwort fehlgeschlagen` : `📤 Deal in #${targetChannel.name} geteilt`);
      onDone?.(stillFresh());
    } catch (err) {
      if (err?.stale) {
        controller.close();
        shareInFlight.delete(shareKey);
        onDone?.(false);
        abortStale();
      } else if (err?.status === 429) {
        const secs = Math.ceil((err?.retryAfterMs || 5000) / 1000);
        controller.setError(`⏳ Discord-Limit – bitte ${secs}s warten`);
      } else if (!err?.status) {
        controller.setError('⚠️ Übermittlung nicht bestätigt — bitte Verbindung prüfen');
      } else {
        controller.setError(err?.message ? `Fehler: ${err.message}` : 'Teilen fehlgeschlagen');
      }
    }
  };

  preview = openSharePreviewModal({
    channels,
    onSend,
    onCancel,
    onCommentChange,
    initialContent
  });
  if (!preview) {
    onCancel();
    return false;
  }

  // Background asset preparation runs in parallel with preview display
  (async () => {
    try {
      const productDl = imageUrl ? fetchCachedImageBlob(imageUrl).catch(() => null) : Promise.resolve(null);

      const series = fullSeries(stats) || stats?.timeSeries || [];
      const pngPromise = renderSparklinePng(withLivePrice(series, cardPrice), 360, 100, title).catch(() => null);

      let aiPromise = Promise.resolve('');
      if (isConfiguredAiActive(CONFIG) && String(CONFIG.DISCORD_LAYOUT || '').includes('{ai}')) {
        const cached = getCachedConfiguredAiSummary(title, CONFIG.REVIEW_SEARCH_KEYWORD, priceText);
        if (cached?.answer) {
          aiPromise = Promise.resolve(cached.answer);
        } else {
          aiPromise = fetchConfiguredAiSummary(title, CONFIG.REVIEW_SEARCH_KEYWORD, priceText, { timeoutMs: 4000 })
            .then(r => r?.answer || '')
            .catch(() => '');
        }
      }

      const needsProductFetch = Boolean((!dealer || !dealerUrl || !offers) && url);
      const dealerPromise = needsProductFetch
        ? fetchProductInfoDetailed(url, undefined, useShipping).catch(() => null)
        : Promise.resolve(null);

      const keepaPromise = dealerPromise.then(async res => {
        if (cancelled) return { blob: null, isReference: false, footerText: '' };
        const info = res?.info;
        const altInfo = res?.altInfo;
        if (res?.amazonChecked && snap.pid) {
          setCachedAmazonOffer(snap.pid, {
            checked: true,
            dealer: res.amazonOffer?.dealer || '',
            url: res.amazonOffer?.url || '',
            product: res.amazonOffer?.product || 0,
            shipping: res.amazonOffer?.shipping || 0
          });
        }
        if (altInfo?.dealer) {
          const altShipping = !useShipping;
          const altKey = `${snap.pid}:${altShipping ? 's' : 'p'}`;
          lruSet(dealerCache, altKey, { dealer: altInfo.dealer, url: altInfo.dealerUrl || '', offers: altInfo.offers || 0, totalOffers: altInfo.totalOffers || 0 });
          setCachedDealer(snap.pid, altShipping, altInfo.dealer, altInfo.dealerUrl || '', undefined, altInfo.offers || 0, altInfo.totalOffers || 0);
        }
        if (info) {
          dealer = dealer || info.dealer;
          dealerUrl = dealerUrl || info.dealerUrl;
          loadedOffers = loadedOffers || info.offers || 0;
          totalOffers = totalOffers || info.totalOffers || 0;
          offers = totalOffers || loadedOffers;
          if (info.dealer) {
            const dKey = `${snap.pid}:${useShipping ? 's' : 'p'}`;
            lruSet(dealerCache, dKey, { dealer: info.dealer, url: info.dealerUrl || '', offers: loadedOffers, totalOffers });
            setCachedDealer(snap.pid, useShipping, info.dealer, info.dealerUrl || '', undefined, loadedOffers, totalOffers);
          }
        }
        if (CONFIG.KEEPA_CHART_ENABLED === false) return { blob: null, isReference: false, footerText: '' };
        const amzRes = await resolveProductAmazonAsin({
          pid: snap.pid,
          productUrl: url,
          directUrl: dealerUrl,
          dealer,
          amazonUrl: res?.amazonOffer?.url || '',
          amazonDealer: res?.amazonOffer?.dealer || '',
          amazonPrice: res?.amazonOffer?.price || 0,
          card: isDetailPage ? null : card,
          doc: isDetailPage && typeof document !== 'undefined' ? document : null,
          useShipping,
          productInfoPromise: needsProductFetch ? dealerPromise : null
        }).catch(() => null);
        if (!amzRes?.asin || cancelled) return { blob: null, isReference: false, footerText: '' };
        const keepaUrl = buildKeepaUrl(amzRes.asin, 365, 560, 220, amzRes.domain || 'de');
        const blob = keepaUrl ? await fetchCachedImageBlob(keepaUrl).catch(() => null) : null;
        const isReference = Boolean(amzRes.isReference);
        const footerText = isReference
          ? (amzRes.amazonPrice > 0
              ? `Nur zur Referenz · ${amzRes.amazonDealer || 'Amazon'}: CHF ${Number(amzRes.amazonPrice).toFixed(2)} (nicht günstigstes Angebot)`
              : 'Nur zur Referenz · Amazon nicht günstigstes Angebot')
          : '';
        return { blob, isReference, footerText };
      });

      const [png, productBlob, keepaRes, aiText] = await Promise.all([
        pngPromise,
        productDl,
        keepaPromise,
        aiPromise
      ]);
      const keepaBlob = keepaRes?.blob || null;
      const keepaIsReference = Boolean(keepaBlob && keepaRes?.isReference);
      const keepaFooterText = keepaIsReference ? (keepaRes?.footerText || '') : '';
      if (cancelled) return;
      if (!stillFresh()) { abortStale(); preview?.close(); onCancel(); return; }

      currentFields = {
        ...currentFields,
        dealer, dealerUrl, offerCount: offers,
        aiText
      };
      const activeComment = preview?.getComment?.() ?? userComment;
      const activeFields = { ...currentFields, commentText: activeComment };
      const { overflow, replyPreview, replyCount } = buildCommentOverflowState(activeFields, activeComment, CONFIG.DISCORD_LAYOUT);
      preview?.setCommentOverflow?.(overflow, { replyPreview, replyCount });
      const previewFields = overflow ? { ...activeFields, commentText: '' } : activeFields;
      const content = formatDealMessage(previewFields, CONFIG.DISCORD_LAYOUT);
      const forumContent = CONFIG.DISCORD_FORUM_TITLE ? content : formatDealMessage({ ...previewFields, forceLink: true }, forumRecipeFor(CONFIG.DISCORD_LAYOUT));
      const threadName = buildThreadName(title);

      const productOpt = {
        ...(productBlob ? { productImageBlob: productBlob } : null),
        ...(imageUrl ? { productImageUrl: imageUrl } : null),
        ...(keepaBlob ? { keepaImageBlob: keepaBlob } : null),
        ...(keepaIsReference ? { keepaIsReference: true, keepaFooterText } : null)
      };
      readyPayload = {
        content,
        forumContent,
        threadName,
        png,
        productBlob,
        keepaBlob,
        productOpt
      };

      const onRetryProductImage = imageUrl
        ? async () => {
            if (cancelled) return null;
            const retryBlob = await fetchCachedImageBlob(imageUrl, { forceRefresh: true }).catch(() => null);
            if (cancelled || !(retryBlob instanceof Blob)) return null;
            if (readyPayload) {
              readyPayload.productBlob = retryBlob;
              readyPayload.productOpt = {
                ...readyPayload.productOpt,
                productImageBlob: retryBlob
              };
            }
            return retryBlob;
          }
        : null;

      const onProductImageDecodeError = () => {
        if (imageUrl) evictCachedImageBlob(imageUrl);
        if (!readyPayload) return;
        readyPayload.productBlob = null;
        if (readyPayload.productOpt) {
          const { productImageBlob: _drop, ...rest } = readyPayload.productOpt;
          readyPayload.productOpt = rest;
        }
      };

      preview?.updateContent({
        formattedContent: content,
        chartBlob: png,
        productBlob,
        keepaBlob,
        keepaIsReference,
        keepaReferenceLabel: keepaFooterText,
        productImageFailed: Boolean(imageUrl && !productBlob),
        onRetryProductImage,
        onProductImageDecodeError
      });
    } catch (err) {
      if (!cancelled) preview?.setError('Vorbereitung fehlgeschlagen');
    }
  })();

  return true;
}

// Discord 1-click share (step 7): verified lows only on cards.
export function renderShareButton(ctx, cd) {
  const { card } = ctx;
  const basisOk = cd?.basisMatches ?? basisMatchesFor(ctx.stats, cd?.cardPriceBasis);
  const kindNow = ctx.displayDelta?.kind ?? (basisOk ? getDisplayDelta(ctx.cardPrice, ctx.stats).kind : 'unknown');
  const isShareable = !!(ctx.dealData || kindNow === 'new-low' || kindNow === 'at-low');
  let shareBtn = card.querySelector(':scope > .tp-share-btn');
  if (isShareable) {
    if (!shareBtn) {
      shareBtn = document.createElement('button');
      shareBtn.type = 'button';
      shareBtn.className = 'tp-share-btn';
      shareBtn.textContent = '📤';
      shareBtn.title = 'Tiefstpreis in Discord teilen';
      shareBtn.addEventListener('click', async e => {
        e.preventDefault();
        e.stopPropagation();
        if (shareBtn.disabled) return;
        shareBtn.disabled = true;
        shareBtn.classList.add('tp-share-loading');
        await triggerDiscordShare({
          card,
          onDone: stillFresh => {
            shareBtn.disabled = false;
            shareBtn.classList.remove('tp-share-loading');
            if (stillFresh) shareBtn.classList.add('tp-share-done');
          }
        });
      });
      card.appendChild(shareBtn);
    }
    shareBtn.style.display = '';
    shareBtn.classList.toggle('tp-share-done', !!(ctx.pid && ctx.cardPrice > 0 && getSharedDeal(ctx.pid, priceToCents(ctx.cardPrice))));
  } else {
    shareBtn?.remove();
  }
}
