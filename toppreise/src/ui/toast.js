/**
 * Toast Notification Component
 * Renders glassmorphic notifications inside Shadow DOM.
 */

import { ensureSkeleton } from './shell.js';

let lastToastMessage = '';

export function getLastToastMessage() {
  return lastToastMessage;
}

export function showToast(message, opts = null) {
  lastToastMessage = message;
  if (typeof document === 'undefined') return;
  const { shadow } = ensureSkeleton();
  const container = shadow?.getElementById('tp-toast-container');
  if (!container) return;

  const toast = document.createElement('div');
  toast.className = 'tp-toast';
  const textSpan = document.createElement('span');
  textSpan.textContent = message;
  toast.appendChild(textSpan);

  const hasAction = Boolean(opts && typeof opts.actionLabel === 'string' && opts.actionLabel && typeof opts.onAction === 'function');
  const durationMs = Number.isFinite(Number(opts?.durationMs)) && Number(opts.durationMs) > 0
    ? Number(opts.durationMs)
    : (hasAction ? 5000 : 2500);

  let dismissed = false;
  let fadeTimer = null;
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (fadeTimer) clearTimeout(fadeTimer);
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 400);
  };

  if (hasAction) {
    toast.classList.add('tp-toast-interactive');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tp-toast-action';
    btn.textContent = opts.actionLabel;
    btn.addEventListener('click', () => {
      if (dismissed) return;
      dismiss();
      try { opts.onAction(); } catch {}
    });
    toast.appendChild(btn);
  }

  container.appendChild(toast);
  fadeTimer = setTimeout(dismiss, durationMs);
}
