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
  if (!hasAction) {
    container.querySelectorAll('.tp-toast:not(.tp-toast-interactive)').forEach(el => el.remove());
  }
  const durationMs = Number.isFinite(Number(opts?.durationMs)) && Number(opts.durationMs) > 0
    ? Number(opts.durationMs)
    : (hasAction ? 6500 : 2500);

  let dismissed = false;
  let fadeTimer = null;
  let remainingMs = durationMs;
  let timerStartedAt = Date.now();
  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    if (fadeTimer) clearTimeout(fadeTimer);
    toast.classList.add('fade-out');
    setTimeout(() => toast.remove(), 400);
  };
  const startTimer = ms => {
    if (dismissed) return;
    if (fadeTimer) clearTimeout(fadeTimer);
    timerStartedAt = Date.now();
    remainingMs = Math.max(1500, ms);
    fadeTimer = setTimeout(dismiss, remainingMs);
  };
  const pauseTimer = () => {
    if (dismissed || !fadeTimer) return;
    clearTimeout(fadeTimer);
    fadeTimer = null;
    remainingMs = Math.max(1500, remainingMs - (Date.now() - timerStartedAt));
  };
  const resumeTimer = () => {
    if (dismissed || fadeTimer) return;
    startTimer(remainingMs);
  };

  if (hasAction) {
    toast.classList.add('tp-toast-interactive');
    toast.addEventListener('mouseenter', pauseTimer);
    toast.addEventListener('mouseleave', resumeTimer);
    toast.addEventListener('focusin', pauseTimer);
    toast.addEventListener('focusout', resumeTimer);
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
  startTimer(durationMs);
}
