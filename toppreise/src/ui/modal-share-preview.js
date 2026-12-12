/**
 * Discord Share Preview Modal
 * Displays deal preview (rendered markdown + chart/product images)
 * and channel action buttons for 1-click sharing.
 */

import { ensureSkeleton, uiShadowRoot } from './shell.js';
import { renderDiscordMarkdownPreview } from '../features/discord-recipe.js';
import { escapeHtml } from '../utils/common.js';

let activeSharePreviewCancel = null;

export function closeSharePreviewModal({ force = true } = {}) {
  if (activeSharePreviewCancel) {
    const fn = activeSharePreviewCancel;
    activeSharePreviewCancel = null;
    fn(force);
  } else {
    uiShadowRoot?.getElementById('tp-modal-share-preview')?.remove();
  }
}

export function openSharePreviewModal({ channels = [], onSend, onCancel, onCommentChange, initialContent = '' }) {
  ensureSkeleton();
  const shadow = uiShadowRoot;
  if (!shadow) return null;

  // Clean up any stale preview dialog
  closeSharePreviewModal({ force: true });

  const dialog = document.createElement('dialog');
  dialog.id = 'tp-modal-share-preview';
  dialog.className = 'tp-share-preview-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'tp-share-preview-title');

  const channelButtonsHtml = channels.map(ch => `
    <button type="button" class="tp-btn tp-share-channel-btn" data-channel-id="${escapeHtml(ch.id)}" disabled>
      📤 ${escapeHtml(ch.name)}
    </button>
  `).join('');

  dialog.innerHTML = `
    <div class="tp-share-preview-header">
      <h3 id="tp-share-preview-title" class="tp-share-preview-title">Discord Deal-Share</h3>
      <button type="button" class="tp-share-preview-close" aria-label="Schliessen">&times;</button>
    </div>

    <div class="tp-share-preview-body">
      <div class="tp-share-preview-loading" id="tp-share-preview-loading"${initialContent ? ' style="display: none;"' : ''}>
        <span class="tp-share-preview-spinner">⏳</span>
        <span>Vorschau wird vorbereitet…</span>
      </div>
      <div class="tp-share-preview-error" id="tp-share-preview-error" style="display: none;"></div>

      <div class="tp-share-preview-content-wrap" id="tp-share-preview-content-wrap"${initialContent ? '' : ' style="display: none;"'}>
        <div class="tp-share-preview-label">Discord-Vorschau:</div>
        <div class="tp-share-preview-message" id="tp-share-preview-message">${initialContent ? renderDiscordMarkdownPreview(initialContent) : ''}</div>
        <div class="tp-share-comment-wrap">
          <div class="tp-share-comment-header">
            <label for="tp-share-comment-input" class="tp-share-preview-label">Kommentar (optional):</label>
            <span id="tp-share-comment-count" class="tp-share-comment-count">0 / 2000</span>
          </div>
          <textarea id="tp-share-comment-input" class="tp-share-comment-input" rows="2" placeholder="Kommentar schreiben oder einfügen… (z.B. Gutscheincode, Details)"></textarea>
          <div id="tp-share-comment-overflow" class="tp-share-comment-overflow" style="display: none;">
            ⤵️ Wird als Antwort im Thread gesendet
          </div>
          <div id="tp-share-reply-preview-wrap" class="tp-share-reply-preview-wrap" style="display: none;">
            <div class="tp-share-preview-label">Antwort-Vorschau:</div>
            <div id="tp-share-reply-preview" class="tp-share-preview-message"></div>
          </div>
        </div>
        <div class="tp-share-preview-images" id="tp-share-preview-images"></div>
      </div>
    </div>

    <div class="tp-share-preview-footer">
      <div class="tp-share-preview-channels" id="tp-share-preview-channels">
        ${channelButtonsHtml}
      </div>
      <button type="button" class="tp-btn tp-btn-secondary tp-share-cancel-btn">Abbrechen</button>
    </div>
  `;

  shadow.appendChild(dialog);

  const loadingEl = dialog.querySelector('#tp-share-preview-loading');
  const errorEl = dialog.querySelector('#tp-share-preview-error');
  const contentWrap = dialog.querySelector('#tp-share-preview-content-wrap');
  const messageEl = dialog.querySelector('#tp-share-preview-message');
  const imagesEl = dialog.querySelector('#tp-share-preview-images');
  const channelBtns = dialog.querySelectorAll('.tp-share-channel-btn');
  const closeBtn = dialog.querySelector('.tp-share-preview-close');
  const cancelBtn = dialog.querySelector('.tp-share-cancel-btn');
  const commentInput = dialog.querySelector('#tp-share-comment-input');
  const commentCount = dialog.querySelector('#tp-share-comment-count');
  const commentOverflow = dialog.querySelector('#tp-share-comment-overflow');
  const replyPreviewWrap = dialog.querySelector('#tp-share-reply-preview-wrap');
  const replyPreviewEl = dialog.querySelector('#tp-share-reply-preview');

  const createdUrls = [];
  let isSending = false;
  let isReady = false;
  let lastReplyCount = 1;
  let lastOverflow = false;

  const cleanup = () => {
    while (createdUrls.length > 0) {
      const u = createdUrls.pop();
      try { URL.revokeObjectURL(u); } catch {}
    }
  };

  const close = () => {
    isSending = false;
    cleanup();
    if (typeof dialog.close === 'function') {
      try { dialog.close(); } catch {}
    }
    if (activeSharePreviewCancel === handleCancel) activeSharePreviewCancel = null;
    dialog.remove();
  };

  let cancelledOrClosed = false;
  const handleCancel = (force = false) => {
    if ((isSending && !force) || cancelledOrClosed) return;
    cancelledOrClosed = true;
    close();
    onCancel?.();
  };
  activeSharePreviewCancel = handleCancel;

  closeBtn?.addEventListener('click', () => handleCancel(false));
  cancelBtn?.addEventListener('click', () => handleCancel(false));

  const updateCount = () => {
    if (commentCount && commentInput) {
      const len = commentInput.value.length;
      if (len > 2000 || (lastOverflow && lastReplyCount > 1)) {
        const label = lastReplyCount === 1 ? 'Antwort' : 'Antworten';
        commentCount.textContent = `${len} Zeichen · ${lastReplyCount} ${label}`;
      } else {
        commentCount.textContent = `${len} / 2000`;
      }
    }
  };

  commentInput?.addEventListener('input', () => {
    const currentVal = commentInput.value;
    if (onCommentChange && messageEl) {
      const updated = onCommentChange(currentVal);
      if (typeof updated === 'string') {
        messageEl.innerHTML = renderDiscordMarkdownPreview(updated);
      }
    }
    updateCount();
  });

  commentInput?.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      const firstActiveBtn = [...channelBtns].find(b => !b.disabled);
      firstActiveBtn?.click();
    }
  });

  dialog.addEventListener('click', e => {
    if (e.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const isBackdrop = (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
    if (isBackdrop) handleCancel(false);
  });

  dialog.addEventListener('cancel', e => {
    e.preventDefault();
    handleCancel(false);
  });

  const controller = {
    dialog,
    getComment() {
      return commentInput ? commentInput.value.trim() : '';
    },
    updateContent(opts = {}) {
      const {
        formattedContent,
        chartBlob,
        productBlob,
        keepaBlob,
        keepaIsReference = false,
        keepaReferenceLabel = '',
        productImageFailed = false,
        onRetryProductImage = null,
        onProductImageDecodeError = null
      } = opts;
      if (loadingEl) loadingEl.style.display = 'none';
      if (errorEl) errorEl.style.display = 'none';

      const currentComment = commentInput ? commentInput.value : '';
      let displayMsg = formattedContent || '';
      if (currentComment && onCommentChange) {
        const recomputed = onCommentChange(currentComment);
        if (typeof recomputed === 'string') displayMsg = recomputed;
      }

      if (messageEl) {
        messageEl.innerHTML = renderDiscordMarkdownPreview(displayMsg);
      }

      if (imagesEl) {
        imagesEl.innerHTML = '';

        const buildRetryChip = (labelText = '⚠️ Produktbild fehlgeschlagen') => {
          const chip = document.createElement('div');
          chip.id = 'tp-share-prod-retry-chip';
          chip.className = 'tp-share-img-retry-chip';

          const label = document.createElement('span');
          label.className = 'tp-share-img-retry-label';
          label.textContent = labelText;
          chip.appendChild(label);

          if (typeof onRetryProductImage === 'function') {
            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.id = 'tp-share-prod-retry-btn';
            retryBtn.className = 'tp-btn tp-btn-secondary tp-share-img-retry-btn';
            retryBtn.textContent = '🔄 Erneut laden';
            let retrying = false;
            retryBtn.addEventListener('click', async () => {
              if (retrying || cancelledOrClosed || isSending) return;
              retrying = true;
              retryBtn.disabled = true;
              retryBtn.textContent = '⏳ Laden…';
              try {
                const retryBlob = await onRetryProductImage();
                if (cancelledOrClosed) return;
                if (retryBlob instanceof Blob) {
                  const loadedEl = buildProductImgEl(retryBlob);
                  if (loadedEl && (chip.parentNode || chip.parentElement)) {
                    chip.replaceWith(loadedEl);
                    return;
                  }
                }
                label.textContent = '⚠️ Produktbild erneut fehlgeschlagen';
              } catch {
                if (!cancelledOrClosed) label.textContent = '⚠️ Produktbild erneut fehlgeschlagen';
              } finally {
                retrying = false;
                if (!cancelledOrClosed && retryBtn.isConnected) {
                  retryBtn.disabled = false;
                  retryBtn.textContent = '🔄 Erneut laden';
                }
              }
            });
            chip.appendChild(retryBtn);
          }

          return chip;
        };

        const buildProductImgEl = blob => {
          try {
            const prodUrl = URL.createObjectURL(blob);
            createdUrls.push(prodUrl);
            const prodImg = document.createElement('img');
            prodImg.className = 'tp-share-preview-img tp-share-preview-prod-img';
            prodImg.src = prodUrl;
            prodImg.alt = 'Produktbild';
            prodImg.title = 'Produktbild (wird als Bildanhang gesendet)';
            prodImg.addEventListener('error', () => {
              if (cancelledOrClosed) return;
              try { URL.revokeObjectURL(prodUrl); } catch {}
              onProductImageDecodeError?.();
              if (prodImg.parentNode || prodImg.parentElement) {
                prodImg.replaceWith(buildRetryChip('⚠️ Produktbild unlesbar'));
              }
            }, { once: true });
            return prodImg;
          } catch {
            return null;
          }
        };

        if (productBlob instanceof Blob) {
          const prodImg = buildProductImgEl(productBlob);
          if (prodImg) imagesEl.appendChild(prodImg);
          else if (productImageFailed) imagesEl.appendChild(buildRetryChip());
        } else if (productImageFailed) {
          imagesEl.appendChild(buildRetryChip());
        }
        if (chartBlob instanceof Blob) {
          try {
            const chartUrl = URL.createObjectURL(chartBlob);
            createdUrls.push(chartUrl);
            const chartImg = document.createElement('img');
            chartImg.className = 'tp-share-preview-img tp-share-preview-chart-img';
            chartImg.src = chartUrl;
            chartImg.alt = 'Preisverlauf';
            chartImg.title = 'Preisverlauf (wird als Bildanhang gesendet)';
            imagesEl.appendChild(chartImg);
          } catch {}
        }
        if (keepaBlob instanceof Blob) {
          try {
            const keepaUrl = URL.createObjectURL(keepaBlob);
            createdUrls.push(keepaUrl);
            const keepaImg = document.createElement('img');
            keepaImg.className = 'tp-share-preview-img tp-share-preview-keepa-img';
            keepaImg.src = keepaUrl;
            keepaImg.alt = keepaIsReference
              ? 'Amazon Keepa-Preisverlauf (nur zur Referenz)'
              : 'Amazon Keepa-Preisverlauf';
            keepaImg.title = keepaIsReference
              ? 'Amazon Keepa-Preisverlauf — nur zur Referenz (Amazon nicht günstigstes Angebot)'
              : 'Amazon Keepa-Preisverlauf (wird als Bildanhang gesendet)';
            if (keepaIsReference) {
              const wrap = document.createElement('div');
              wrap.className = 'tp-share-preview-keepa-wrap tp-share-preview-keepa-ref';
              const cap = document.createElement('span');
              cap.className = 'tp-share-preview-ref-caption';
              cap.textContent = keepaReferenceLabel || 'Nur zur Referenz · Amazon nicht günstigstes Angebot';
              wrap.appendChild(cap);
              wrap.appendChild(keepaImg);
              imagesEl.appendChild(wrap);
            } else {
              imagesEl.appendChild(keepaImg);
            }
          } catch {}
        }
      }

      if (contentWrap) contentWrap.style.display = '';

      isReady = true;
      channelBtns.forEach(btn => {
        btn.disabled = false;
      });
    },

    setError(errorMessage) {
      isSending = false;
      if (loadingEl) loadingEl.style.display = 'none';
      if (errorEl) {
        errorEl.textContent = errorMessage || 'Fehler beim Senden';
        errorEl.style.display = '';
      }
      channelBtns.forEach(btn => {
        btn.disabled = !isReady;
        const ch = channels.find(c => c.id === btn.dataset.channelId);
        btn.textContent = `📤 ${ch?.name || 'Kanal'}`;
      });
    },

    setSending(channelId) {
      isSending = true;
      if (errorEl) errorEl.style.display = 'none';
      channelBtns.forEach(btn => {
        btn.disabled = true;
        if (btn.dataset.channelId === channelId) {
          btn.textContent = '⏳ Senden…';
        }
      });
    },

    setCommentOverflow(isOverflow, { replyPreview = '', replyCount = 1 } = {}) {
      lastOverflow = Boolean(isOverflow);
      lastReplyCount = Math.max(1, Number(replyCount) || 1);
      if (commentOverflow) {
        commentOverflow.style.display = isOverflow ? 'block' : 'none';
        commentOverflow.textContent = lastReplyCount > 1
          ? `⤵️ Wird in ${lastReplyCount} Antworten im Thread gesendet`
          : '⤵️ Wird als Antwort im Thread gesendet';
      }
      if (replyPreviewWrap && replyPreviewEl) {
        const showReply = Boolean(isOverflow && replyPreview);
        replyPreviewWrap.style.display = showReply ? 'block' : 'none';
        replyPreviewEl.innerHTML = showReply ? renderDiscordMarkdownPreview(replyPreview) : '';
      }
      updateCount();
    },

    close
  };

  channelBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      if (isSending) return;
      const channelId = btn.dataset.channelId;
      const targetChannel = channels.find(c => c.id === channelId);
      if (!targetChannel) return;
      controller.setSending(channelId);
      const comment = commentInput ? commentInput.value.trim() : '';
      onSend?.(targetChannel, controller, { comment });
    });
  });

  if (typeof dialog.showModal === 'function') {
    dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }

  setTimeout(() => commentInput?.focus(), 50);

  return controller;
}
