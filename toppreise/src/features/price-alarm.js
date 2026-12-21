/**
 * Price Alarm Automation Feature
 * Automates the Toppreise price alarm popup dialog:
 * calculates discount target, configures alert duration, accepts terms,
 * and submits automatically when configured.
 * Also paints the native bell trigger with the 3-state auto-fill mode
 * (off / fill-only / auto-submit) plus a cog jumping to its settings.
 */

import { CONFIG, setAlarmConfigListener } from '../state/config.js';
import { openSettingsAt } from '../ui/modal.js';
import { parsePrice, priceToCents } from '../domain/price.js';
import { isShippingPriceActive, getPageLang, isCustomFeedPage, getDetailProductId } from '../page/adapter.js';
import { getCardProductId } from '../page/cards.js';
import { SELECTORS } from '../page/selectors.js';
import { showToast } from '../ui/toast.js';
import { createPopoutDialog } from '../ui/popout-dialog.js';
import { fetchWithTimeout } from '../state/net.js';
import { logActivity } from '../state/activity-log.js';
import { sanitizeImportedNode } from '../page/sanitize.js';
import { getAlarmRecord, setAlarmRecord, setAlarmCacheSyncListener } from '../scanner/cache.js';

const ALARM_DURATIONS = ['90', '180', '365', '730'];
const DURATION_LABELS = { 90: '3 Monate', 180: '6 Monate', 365: '1 Jahr', 730: '2 Jahre' };
export const ALARM_PCT_PRESETS = Object.freeze([50, 60, 70, 80, 90]);
export const clampAlarmTarget = v =>
  (Number.isFinite(v) ? Math.min(0.99, Math.max(0.05, v)) : 0.60);
export const normalizeAlarmDuration = v => {
  const s = String(v);
  return ALARM_DURATIONS.includes(s) ? s : '730';
};

export function formatAlarmRecordTooltip(record) {
  if (!record || typeof record !== 'object') return '';
  const priceCents = Number(record.targetPriceCents) || 0;
  const pct = Number(record.targetPct) || 0;
  const dur = record.durationDays ? normalizeAlarmDuration(record.durationDays) : null;
  const durLabel = dur ? (DURATION_LABELS[dur] || `${dur} Tage`) : '';
  const pricePart = priceCents > 0 ? `CHF ${(priceCents / 100).toFixed(2)}` : '';
  const metaParts = [];
  if (pct > 0) metaParts.push(`${pct}%`);
  if (durLabel) metaParts.push(durLabel);
  const meta = metaParts.length ? ` (${metaParts.join(' · ')})` : '';
  return pricePart ? `✓ Alarm gesetzt: ${pricePart}${meta}` : `✓ Alarm gesetzt${meta}`;
}

export function formatAlarmToast(targetPrice, durationDays) {
  const dur = durationDays ? normalizeAlarmDuration(durationDays) : null;
  const durLabel = dur ? (DURATION_LABELS[dur] || `${dur} Tage`) : '';
  const cleanPrice = typeof targetPrice === 'number'
    ? targetPrice.toFixed(2)
    : (targetPrice != null && String(targetPrice).trim() !== '')
      ? String(targetPrice).replace(/^CHF\s*/i, '').trim()
      : '';
  const pricePart = cleanPrice ? `CHF ${cleanPrice}` : '';
  if (pricePart && durLabel) {
    return `🔔 Preisalarm gesetzt: ${pricePart} (${durLabel})`;
  }
  if (pricePart) {
    return `🔔 Preisalarm gesetzt: ${pricePart}`;
  }
  if (durLabel) {
    return `🔔 Preisalarm gesetzt (${durLabel})`;
  }
  return '🔔 Preisalarm gesetzt';
}
const ALARM_FORM_PATH = '/plugins/infomails/NewInfoMailForm';

// Fetched markup is same-origin site HTML, but only the expected form URL is
// accepted and only inert node content is imported into the live page.
export function resolveAlarmFormUrl(raw, baseHref, { contextHash, lang } = {}) {
  if (!raw) return null;
  let url;
  let base;
  try {
    base = new URL(baseHref);
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.origin !== base.origin) return null;
  if (url.pathname !== ALARM_FORM_PATH) return null;
  // file: is the Playwright fixture origin; production is https.
  if (!/^(?:https?|file):$/.test(url.protocol)) return null;
  if (contextHash != null && contextHash !== '') {
    url.searchParams.set('im_nimf_ch', String(contextHash));
  }
  if (lang) url.searchParams.set('lang', String(lang));
  return url;
}

const findAlarmFormTrigger = root => {
  for (const sel of SELECTORS.alarm.triggers) {
    const el = root?.querySelector?.(sel);
    if (el) return el;
  }
  return null;
};

// Live bell trigger (confirmed 2026-10-11 on search + product pages):
// `.Plugin_NewInfoMailButton` container, clickable bell is
// `a.f_showNewInfoMailFormDialog` with a `TPIcons-alarm` icon. Every match
// is painted: product pages render hidden per-offer bells alongside the
// visible header bell, and first-match-only left the visible ones unpainted.
// Silent no-op when absent.
const ALARM_BELL_SELECTORS = [
  '#mock-alarm-bell',
  '.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog',
  '.Plugin_NewInfoMailButton a[href*="infomail"]:not(.tp-review-search-btn):not(.tp-alarm-cog)',
  '.Plugin_NewInfoMailButton a:not(.tp-review-search-btn):not(.tp-alarm-cog)',
  'a[href*="NewInfoMail"]:not(.tp-review-search-btn):not(.tp-alarm-cog)',
  '.tp-card-alarm-btn',
];

const ALARM_BELL_SELECTOR_COMBINED = ALARM_BELL_SELECTORS.join(',');

const alarmBellState = () => {
  if (CONFIG.ALARM_ENABLED === false) return 'off';
  return CONFIG.ALARM_AUTO_SUBMIT === false ? 'fill' : 'auto';
};

const findAlarmBells = (root = document) => {
  if (!root || typeof root.querySelectorAll !== 'function') return [];
  return Array.from(root.querySelectorAll(ALARM_BELL_SELECTOR_COMBINED));
};

function ensureAlarmCog(bell) {
  const nextSib = bell.nextElementSibling;
  if (
    nextSib?.classList?.contains('tp-alarm-cog') &&
    !nextSib.nextElementSibling?.classList?.contains('tp-alarm-cog')
  ) {
    return nextSib;
  }
  // One cog per bell: the site may insert nodes between bell and cog on
  // re-render, so a next-sibling check alone stacks duplicates flanking
  // the newcomer. Scan to the next bell, keep the first cog, drop extras.
  let first = null;
  let sib = nextSib;
  while (sib && !sib.matches?.(ALARM_BELL_SELECTOR_COMBINED)) {
    const nxt = sib.nextElementSibling;
    if (sib.classList?.contains('tp-alarm-cog')) {
      if (!first) first = sib;
      else sib.remove();
    }
    sib = nxt;
  }
  if (first) {
    if (first !== bell.nextElementSibling) bell.after(first);
    return first;
  }
  const cog = document.createElement('button');
  cog.type = 'button';
  cog.className = 'tp-alarm-cog';
  cog.textContent = '⚙';
  cog.title = 'Preisalarm-Einstellungen';
  cog.setAttribute('aria-label', 'Preisalarm-Einstellungen');
  cog.addEventListener('click', e => {
    e.preventDefault();
    e.stopPropagation();
    openSettingsAt('tp-section-alarm');
  });
  bell.after(cog);
  return cog;
}

const isAlarmSuccessNode = modal => Boolean(
  modal?.querySelector?.('.success:not(button),.confirmation:not(button),[class*="success" i]:not(button),[class*="confirm" i]:not(button)')
);

function resolveFormProductId(formEl, explicitPid = null) {
  if (explicitPid != null && String(explicitPid).trim() !== '') return String(explicitPid).trim();
  const inputPid = formEl?.querySelector?.('input[name="im_nimf_pid"]')?.value;
  if (inputPid && String(inputPid).trim() !== '') return String(inputPid).trim();
  const card = formEl?.closest?.('.Plugin_Product, .mixedBrowsingListProduct');
  const cardPid = card ? getCardProductId(card) : null;
  if (cardPid) return String(cardPid);
  try {
    const detailPid = getDetailProductId();
    if (detailPid) return String(detailPid);
  } catch {}
  return '';
}

function resolveBellProductId(bell) {
  const dsPid = bell?.dataset?.tpPid;
  if (dsPid) return String(dsPid);
  const wrapperPid = bell?.closest?.('.Plugin_NewInfoMailButton')?.getAttribute?.('data-prod-id');
  if (wrapperPid) return String(wrapperPid);
  const card = bell?.closest?.('.Plugin_Product, .mixedBrowsingListProduct');
  const cardPid = card ? getCardProductId(card) : null;
  if (cardPid) return String(cardPid);
  if (bell?.id === 'mock-alarm-bell' || bell?.closest?.('.f_priceContainer, .f_priceContainerFixIE, .Page_DetailProduct')) {
    try {
      const detailPid = getDetailProductId();
      if (detailPid) return String(detailPid);
    } catch {}
  }
  return '';
}

let pendingNativeOverride = null;
const setPendingNativeOverride = (pid, targetPct) => {
  if (!pid || !Number.isFinite(targetPct)) return;
  pendingNativeOverride = { pid: String(pid), targetPct, expiresAt: Date.now() + 10000 };
};
const consumePendingNativeOverride = pid => {
  if (!pendingNativeOverride) return null;
  if (Date.now() > pendingNativeOverride.expiresAt) {
    pendingNativeOverride = null;
    return null;
  }
  if (pid && pendingNativeOverride.pid === String(pid)) {
    const pct = pendingNativeOverride.targetPct;
    pendingNativeOverride = null;
    return pct;
  }
  return null;
};

let activePctPopout = null;

export function closeAlarmPercentPopout() {
  const cur = activePctPopout;
  if (!cur) {
    if (typeof document !== 'undefined') document.getElementById?.('tp-alarm-pct-popout')?.remove();
    return;
  }
  activePctPopout = null;
  cur.cancel();
}

export function openAlarmPercentPopout({
  autoSubmit = CONFIG.ALARM_AUTO_SUBMIT === true,
  defaultPct = Math.round(clampAlarmTarget(CONFIG.ALARM_TARGET_PERCENT) * 100),
  durationDays = CONFIG.ALARM_DURATION_DAYS
} = {}) {
  if (typeof document === 'undefined') return Promise.resolve(null);
  if (activePctPopout) return activePctPopout.promise;

  const initPct = Math.max(5, Math.min(99, Math.round(Number(defaultPct) || 60)));
  const dur = normalizeAlarmDuration(durationDays);
  const durLabel = DURATION_LABELS[dur] || `${dur} Tage`;

  let entry = null;
  const promise = new Promise(resolve => {
    let settled = false;
    let closeShell = null;
    const settle = value => {
      if (settled) return;
      settled = true;
      if (activePctPopout?.settle === settle) activePctPopout = null;
      resolve(value);
    };

    const { panel, mount, close } = createPopoutDialog({
      id: 'tp-alarm-pct-popout',
      label: 'Zielpreis wählen',
      title: '🔔 Zielpreis wählen',
      panelClass: 'tp-alarm-pct-panel',
      onClose: () => settle(null)
    });
    closeShell = close;

    const body = document.createElement('div');
    body.className = 'tp-alarm-pct-body';

    const hint = document.createElement('p');
    hint.className = 'tp-alarm-pct-hint';
    hint.textContent = `Zielpreis (% des aktuellen Preises) · Laufzeit: ${durLabel}`;
    body.appendChild(hint);

    const presetsWrap = document.createElement('div');
    presetsWrap.className = 'tp-alarm-pct-presets';
    const presetButtons = [];
    const syncPresetActive = val => {
      for (const btn of presetButtons) {
        btn.classList.toggle('tp-active', Number(btn.dataset.pct) === val);
      }
    };
    const choose = pctInt => {
      const clamped = clampAlarmTarget(pctInt / 100);
      settle(clamped);
      closeShell();
    };
    for (const p of ALARM_PCT_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tp-alarm-pct-btn' + (p === initPct ? ' tp-active' : '');
      btn.textContent = `${p}%`;
      btn.dataset.pct = String(p);
      btn.addEventListener('click', () => choose(p));
      presetButtons.push(btn);
      presetsWrap.appendChild(btn);
    }
    body.appendChild(presetsWrap);

    const customRow = document.createElement('div');
    customRow.className = 'tp-alarm-pct-custom';
    const customLabel = document.createElement('label');
    customLabel.htmlFor = 'tp-alarm-pct-input';
    customLabel.textContent = 'Eigener Wert (%):';

    const customControls = document.createElement('div');
    customControls.className = 'tp-alarm-pct-custom-controls';

    const customInput = document.createElement('input');
    customInput.type = 'number';
    customInput.id = 'tp-alarm-pct-input';
    customInput.min = '5';
    customInput.max = '99';
    customInput.step = '1';
    customInput.value = String(initPct);

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.id = 'tp-alarm-pct-confirm';
    confirmBtn.className = 'tp-popout-btn tp-alarm-btn-primary';
    confirmBtn.textContent = autoSubmit ? 'Senden' : 'Übernehmen';

    customControls.append(customInput, confirmBtn);
    customRow.append(customLabel, customControls);
    body.appendChild(customRow);

    const errorEl = document.createElement('div');
    errorEl.id = 'tp-alarm-pct-error';
    errorEl.className = 'tp-alarm-pct-error';
    errorEl.hidden = true;
    body.appendChild(errorEl);

    const submitCustom = () => {
      const raw = String(customInput.value ?? '').trim();
      const parsed = Number(raw);
      if (!raw || !Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 5 || parsed > 99) {
        errorEl.textContent = 'Bitte eine ganze Zahl zwischen 5 und 99 eingeben.';
        errorEl.hidden = false;
        customInput.focus?.();
        return;
      }
      errorEl.hidden = true;
      choose(parsed);
    };

    customInput.addEventListener('input', () => {
      errorEl.hidden = true;
      const v = parseInt(customInput.value, 10);
      syncPresetActive(Number.isFinite(v) ? v : -1);
    });
    customInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitCustom();
      }
    });
    confirmBtn.addEventListener('click', submitCustom);

    panel.appendChild(body);

    const footer = document.createElement('div');
    footer.className = 'tp-popout-footer';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'tp-popout-btn';
    cancelBtn.textContent = 'Abbrechen';
    cancelBtn.addEventListener('click', () => closeShell());
    footer.appendChild(cancelBtn);
    panel.appendChild(footer);

    entry = {
      promise: null,
      settle,
      cancel: () => {
        settle(null);
        closeShell();
      }
    };
    activePctPopout = entry;
    mount();
    const activeBtn = presetButtons.find(b => b.classList.contains('tp-active'));
    (activeBtn || customInput).focus?.();
  });
  if (entry) entry.promise = promise;
  return promise;
}

export function refreshAlarmBellDecor(root = null) {
  try {
    if (typeof document === 'undefined') return;
    const scopeRoot = root || (isCustomFeedPage() ? document.getElementById('tp-custom-feed-list') : null) || document;
    const bells = findAlarmBells(scopeRoot);
    if (!bells.length) return;
    const state = alarmBellState();
    const askMode = state !== 'off' && CONFIG.ALARM_ASK_PERCENT === true;
    const nextClass = `tp-alarm-${state}`;
    const pct = Math.round(clampAlarmTarget(CONFIG.ALARM_TARGET_PERCENT) * 100);
    const dur = normalizeAlarmDuration(CONFIG.ALARM_DURATION_DAYS);
    const durLabel = DURATION_LABELS[dur] || dur;
    const baseTitle = state === 'off'
      ? 'Preisalarm AUS — ⚙ für Einstellungen'
      : state === 'fill'
        ? (askMode
          ? `Preisalarm: fragt Ziel-% ab / ${durLabel} — klicken zum Prüfen`
          : `Preisalarm: trägt Ziel ${pct}% / ${durLabel} ein — klicken zum Prüfen`)
        : (askMode
          ? `Preisalarm AUTO: fragt Ziel-% ab / ${durLabel}, sendet selbst`
          : `Preisalarm AUTO: Ziel ${pct}% / ${durLabel}, sendet selbst`);
    for (const bell of bells) {
      // Idempotent paint: the observer ignores [data-tp-alarm-state] owners,
      // but conditional writes keep unrelated attribute loops quiet too.
      if (!bell.classList.contains(nextClass)) {
        bell.classList.remove('tp-alarm-off', 'tp-alarm-fill', 'tp-alarm-auto');
        bell.classList.add(nextClass);
      }
      if (bell.classList.contains('tp-alarm-ask') !== askMode) {
        bell.classList.toggle('tp-alarm-ask', askMode);
      }
      const pid = resolveBellProductId(bell);
      const record = pid ? getAlarmRecord(pid) : null;
      const isDone = Boolean(record);
      if (bell.classList.contains('tp-alarm-done') !== isDone) {
        bell.classList.toggle('tp-alarm-done', isDone);
      }
      const doneNote = isDone ? formatAlarmRecordTooltip(record) : '';
      const nextTitle = doneNote ? `${baseTitle}\n${doneNote}` : baseTitle;
      if (bell.getAttribute('data-tp-alarm-state') !== state) bell.setAttribute('data-tp-alarm-state', state);
      if (bell.title !== nextTitle) bell.title = nextTitle;
      ensureAlarmCog(bell);
    }
  } catch (err) {
    if (CONFIG.DEBUG) console.warn('[Toppreise-Suite] bell decor error', err);
  }
}

const clearAlarmTimers = modal => {
  const raw = modal.dataset.tpAlarmTimers;
  if (raw) raw.split(',').forEach(id => clearTimeout(Number(id)));
  delete modal.dataset.tpAlarmTimers;
  try { modal._tpAlarmObserver?.disconnect(); } catch {}
  modal._tpAlarmObserver = null;
};
let alarmAttemptSeq = 0;

const ensureAlarmStatus = modal => {
  let el = modal.querySelector('.tp-alarm-status');
  if (!el) {
    el = document.createElement('div');
    el.className = 'tp-alarm-status';
    modal.appendChild(el);
  }
  return el;
};

export function processPriceAlarmModal(targetForm = null, opts = null) {
  if (!opts?.skipBellDecor) refreshAlarmBellDecor();
  const modalContainer = targetForm || document.querySelector(SELECTORS.alarm.form);
  if (!modalContainer) return;
  const batchOpts = modalContainer._tpBatchAlarmOpts || null;
  if (!CONFIG.ALARM_ENABLED && !batchOpts) return;
  let batchSettled = false;
  const settleBatch = payload => {
    if (batchSettled || !batchOpts) return;
    batchSettled = true;
    delete modalContainer._tpBatchAlarmOpts;
    batchOpts.onResult?.(payload);
  };
  const failBatch = reason => settleBatch({ status: 'error', reason });
  // Attempt machine: a fresh fill only from idle-like states — in-flight
  // (awaiting-percent/filled/scheduled/submitted) or confirmed attempts never
  // refill, so a replaced modal can never paint another attempt's status.
  const alarmState = modalContainer.dataset.tpAlarmState;
  if (alarmState) return;
  clearAlarmTimers(modalContainer);

  const resolvedPid = resolveFormProductId(modalContainer, opts?.pid ?? batchOpts?.pid ?? null);
  const explicitOverride = opts?.targetPctOverride;
  const nativeOverride = (!batchOpts && explicitOverride == null)
    ? consumePendingNativeOverride(resolvedPid)
    : null;
  const hasOverride = batchOpts != null || explicitOverride != null || nativeOverride != null;
  const chosenPctRatio = batchOpts
    ? batchOpts.targetPct
    : (explicitOverride != null ? explicitOverride : (nativeOverride != null ? nativeOverride : CONFIG.ALARM_TARGET_PERCENT));

  if (!batchOpts && !hasOverride && CONFIG.ALARM_ASK_PERCENT === true) {
    modalContainer.dataset.tpAlarmState = 'awaiting-percent';
    const pickedPromise = openAlarmPercentPopout({
      autoSubmit: CONFIG.ALARM_AUTO_SUBMIT === true,
      defaultPct: Math.round(clampAlarmTarget(CONFIG.ALARM_TARGET_PERCENT) * 100),
      durationDays: CONFIG.ALARM_DURATION_DAYS
    });
    pickedPromise.then(pickedPct => {
      if (!modalContainer.isConnected || modalContainer.dataset.tpAlarmState !== 'awaiting-percent') return;
      if (pickedPct == null) {
        modalContainer.dataset.tpAlarmState = 'cancelled';
        const dismissFn = modalContainer._tpDismissDialog;
        if (typeof dismissFn === 'function') dismissFn();
        return;
      }
      delete modalContainer.dataset.tpAlarmState;
      processPriceAlarmModal(modalContainer, { ...(opts || {}), targetPctOverride: pickedPct, pid: resolvedPid || undefined });
    });
    return;
  }

  const shippingFirst = modalContainer.querySelector('.shippingPrice .Plugin_Price');
  const productFirst = modalContainer.querySelector('.productPrice .Plugin_Price');
  // Basis-strict: no opposite-basis fallback — a foreign price must never be
  // filled into this product's alarm (missing controls retry next pass).
  const priceEl = isShippingPriceActive() ? shippingFirst : productFirst;
  if (!priceEl) return failBatch('no-price');

  const presentValue = parsePrice(priceEl.textContent);
  if (!(presentValue > 0)) return failBatch('invalid-price');
  const effectivePctRatio = clampAlarmTarget(chosenPctRatio);
  // Full snapshot: the 300ms submit revalidates every field below — a basis
  // toggle, route change, or foreign fill mid-wait aborts silently.
  const snapshot = {
    url: location.href,
    basis: isShippingPriceActive(),
    priceText: priceEl.textContent,
    target: (presentValue * effectivePctRatio).toFixed(2),
    targetPct: Math.round(effectivePctRatio * 100),
    duration: normalizeAlarmDuration(batchOpts ? batchOpts.durationDays : CONFIG.ALARM_DURATION_DAYS),
    pid: resolvedPid
  };
  const targetPrice = snapshot.target;
  const duration = snapshot.duration;
  const priceInput = modalContainer.querySelector('input#f_NewInfoMailForm_priceFrom') || modalContainer.querySelector('input[name="im_nimf_pvf"]');
  const durationHidden = modalContainer.querySelector('input[name="im_nimf_du"]');
  const durationLi = modalContainer.querySelector(`li[data-value="${duration}"]`);
  // Missing-controls: no submission, no attempt stamp — next DOM pass retries.
  if (!priceInput || (!durationHidden && !durationLi)) return failBatch('missing-controls');
  // Refill must not clobber a focused manual edit (batch mode always overwrites).
  if (!batchOpts && document.activeElement === priceInput && priceInput.value !== snapshot.target) return;
  priceInput.value = targetPrice;
  priceInput.dispatchEvent(new Event('input', { bubbles: true }));
  priceInput.dispatchEvent(new Event('change', { bubbles: true }));
  if (durationHidden) {
    durationHidden.value = duration;
    durationHidden.dispatchEvent(new Event('change', { bubbles: true }));
  }
  durationLi?.click();
  // Read-back revalidation: partial fills retry on the next observer pass.
  if (priceInput.value !== targetPrice || (durationHidden && durationHidden.value !== duration)) return failBatch('fill-failed');
  modalContainer.dataset.tpAlarmProcessed = 'true';
  modalContainer.dataset.tpAlarmState = 'filled';
  modalContainer.dataset.tpAlarmAttempt = String(++alarmAttemptSeq);

  const recordConfirmed = (snap, livePriceVal) => {
    const pidToSave = snap.pid || resolveFormProductId(modalContainer);
    if (!pidToSave) return;
    const priceCents = priceToCents(livePriceVal ?? parsePrice(snap.target));
    setAlarmRecord(pidToSave, {
      targetPriceCents: priceCents,
      targetPct: snap.targetPct,
      durationDays: snap.duration
    });
    refreshAlarmBellDecor();
  };

  if (batchOpts ? batchOpts.autoSubmit === true : CONFIG.ALARM_AUTO_SUBMIT === true) {
    const reqModal = modalContainer;
    const reqSnap = snapshot;
    const reqAttempt = modalContainer.dataset.tpAlarmAttempt;
    const unconfirmedMsg = '⚠️ Übermittlung nicht bestätigt — bitte prüfen';
    let fallbackTimer = 0;
    let observer = null;
    // Any validation failure cancels this attempt: timers die, no submit,
    // no status paint — a newer attempt (if any) is untouched.
    const cancelAttempt = () => {
      clearTimeout(fallbackTimer);
      try { observer?.disconnect(); } catch {}
      reqModal._tpAlarmObserver = null;
      if (reqModal.dataset.tpAlarmAttempt === reqAttempt) reqModal.dataset.tpAlarmState = 'cancelled';
      delete reqModal._tpDismissDialog;
      delete reqModal._tpCancelBatchAlarm;
      settleBatch({ status: 'cancelled', targetPrice: reqSnap.target });
    };
    reqModal._tpCancelBatchAlarm = () => {
      clearAlarmTimers(reqModal);
      if (reqModal.dataset.tpAlarmState && reqModal.dataset.tpAlarmState !== 'confirmed') {
        reqModal.dataset.tpAlarmState = 'cancelled';
      }
      delete reqModal._tpDismissDialog;
      delete reqModal._tpCancelBatchAlarm;
      settleBatch({ status: 'cancelled', targetPrice: reqSnap.target });
    };
    const flagUnconfirmed = () => {
      // Attempt-scoped paint: a replaced modal never gets another
      // attempt's status — no document-wide query.
      if (!reqModal.isConnected || reqModal.dataset.tpAlarmAttempt !== reqAttempt) return;
      reqModal.dataset.tpAlarmState = 'unconfirmed';
      const el = ensureAlarmStatus(reqModal);
      // Guarded write: the observer watches this subtree, so an unguarded
      // textContent assignment would re-trigger it into a microtask loop.
      if (el.textContent !== unconfirmedMsg) el.textContent = unconfirmedMsg;
      showToast(unconfirmedMsg);
      delete reqModal._tpCancelBatchAlarm;
      settleBatch({ status: 'unconfirmed', targetPrice: reqSnap.target });
    };
    try {
      const dialogRoot = modalContainer.closest('.AbstractDialog, .AbstractDialog_NewInfoMailFormDialog') || document.querySelector('#tmpAbstractDialogContainer') || document.body;
      let submitTimer;
      // Observe BEFORE submit: close only on a success signal — button/form
      // detachment alone never closes.
      observer = new MutationObserver(() => {
        if (
          reqModal.dataset.tpAlarmState === 'submitted'
          && isAlarmSuccessNode(reqModal)
        ) {
          try { observer.disconnect(); } catch {}
          clearTimeout(submitTimer);
          clearTimeout(fallbackTimer);
          reqModal._tpAlarmObserver = null;
          if (reqModal.dataset.tpAlarmAttempt === reqAttempt) reqModal.dataset.tpAlarmState = 'confirmed';
          recordConfirmed(reqSnap);
          showToast(formatAlarmToast(reqSnap.target, reqSnap.duration));
          delete reqModal._tpCancelBatchAlarm;
          settleBatch({ status: 'confirmed', targetPrice: reqSnap.target });
          const closeBtn = reqModal.closest('.AbstractDialog, .AbstractDialog_NewInfoMailFormDialog')?.querySelector('.AbstractDialog_CloseButton') ||
                           reqModal.closest('.AbstractDialog, .AbstractDialog_NewInfoMailFormDialog, .modal')?.querySelector('.close, .btn-close, [data-dismiss="modal"], [data-bs-dismiss="modal"]') ||
                           document.querySelector('#tmpAbstractDialogContainer .AbstractDialog_CloseButton, .AbstractDialog.show .AbstractDialog_CloseButton, .AbstractDialog_NewInfoMailFormDialog.show .AbstractDialog_CloseButton');
          const dismissFn = reqModal._tpDismissDialog;
          delete reqModal._tpDismissDialog;
          if (closeBtn) closeBtn.click();
          else if (typeof dismissFn === 'function') dismissFn();
          else logActivity('warn', 'price-alarm', 'Preisalarm: kein Close-Button gefunden');
        } else if (!reqModal.isConnected || !document.querySelector(SELECTORS.alarm.form)) {
          try { observer.disconnect(); } catch {}
          clearTimeout(submitTimer);
          clearTimeout(fallbackTimer);
          reqModal._tpAlarmObserver = null;
          if (reqModal.dataset.tpAlarmAttempt === reqAttempt) reqModal.dataset.tpAlarmState = 'cancelled';
          delete reqModal._tpDismissDialog;
          delete reqModal._tpCancelBatchAlarm;
          settleBatch({ status: 'cancelled', targetPrice: reqSnap.target });
        }
      });
      observer.observe(dialogRoot, { childList: true, subtree: true });
      reqModal._tpAlarmObserver = observer;
      fallbackTimer = setTimeout(() => {
        try { observer.disconnect(); } catch {}
        reqModal._tpAlarmObserver = null;
        flagUnconfirmed();
      }, CONFIG.ALARM_FALLBACK_TIMEOUT_MS || 5000);
      submitTimer = setTimeout(() => {
        const state = reqModal.dataset.tpAlarmState;
        if (state === 'cancelled' || state === 'confirmed' || state === 'submitted') return;
        // Pre-submit revalidation: basis/route/config/price may have changed mid-wait.
        if (reqModal.dataset.tpAlarmAttempt !== reqAttempt) return cancelAttempt();
        if (!reqModal.isConnected || (!batchOpts && (!CONFIG.ALARM_ENABLED || CONFIG.ALARM_AUTO_SUBMIT !== true))) return cancelAttempt();
        if (location.href !== reqSnap.url || isShippingPriceActive() !== reqSnap.basis) return cancelAttempt();
        if (!priceEl.isConnected || priceEl.textContent !== reqSnap.priceText) return cancelAttempt();
        if (priceInput.value !== reqSnap.target) return cancelAttempt();
        const durHidden = reqModal.querySelector('input[name="im_nimf_du"]');
        if (durHidden && durHidden.value !== reqSnap.duration) return cancelAttempt();
        const submitBtn = reqModal.querySelector('input.f_submitbtn');
        if (!submitBtn) return cancelAttempt();
        const termsCheckbox = reqModal.querySelector('input#im_nimf_prtrm');
        if (termsCheckbox) {
          termsCheckbox.checked = true;
          termsCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
        }
        submitBtn.click();
        if (reqModal.dataset.tpAlarmAttempt === reqAttempt) reqModal.dataset.tpAlarmState = 'submitted';
      }, 300);
      modalContainer.dataset.tpAlarmTimers = `${submitTimer},${fallbackTimer}`;
      modalContainer.dataset.tpAlarmState = 'scheduled';
    } catch (err) {
      logActivity('warn', 'price-alarm', 'Preisalarm submit error', err?.message || String(err));
      showToast('⚠️ Preisalarm Übermittlungsfehler');
      failBatch('submit-error');
    }
  } else {
    // Passive confirmation observer for fill-only mode so manually submitted
    // alarms are recorded just like auto-submitted ones.
    const reqModal = modalContainer;
    const reqSnap = snapshot;
    const reqAttempt = modalContainer.dataset.tpAlarmAttempt;
    try {
      const dialogRoot = reqModal.closest?.('.AbstractDialog, .AbstractDialog_NewInfoMailFormDialog') || document.querySelector('#tmpAbstractDialogContainer') || document.body;
      const manualObserver = new MutationObserver(() => {
        if (!reqModal.isConnected || reqModal.dataset.tpAlarmAttempt !== reqAttempt) {
          try { manualObserver.disconnect(); } catch {}
          reqModal._tpAlarmObserver = null;
          return;
        }
        if (isAlarmSuccessNode(reqModal)) {
          try { manualObserver.disconnect(); } catch {}
          reqModal._tpAlarmObserver = null;
          reqModal.dataset.tpAlarmState = 'confirmed';
          const livePriceVal = parsePrice(priceInput.value);
          const livePct = (livePriceVal > 0 && presentValue > 0)
            ? Math.round(clampAlarmTarget(livePriceVal / presentValue) * 100)
            : reqSnap.targetPct;
          const liveDur = reqModal.querySelector('input[name="im_nimf_du"]')?.value || reqSnap.duration;
          recordConfirmed({ ...reqSnap, targetPct: livePct, duration: normalizeAlarmDuration(liveDur) }, livePriceVal > 0 ? livePriceVal : undefined);
        }
      });
      manualObserver.observe(dialogRoot, { childList: true, subtree: true });
      reqModal._tpAlarmObserver = manualObserver;
    } catch {}
  }
}

const activeAlarmDismissers = new Set();
const inFlightAlarmPids = new Set();

export function closeFetchedAlarmDialogs() {
  closeAlarmPercentPopout();
  pendingNativeOverride = null;
  for (const dismiss of Array.from(activeAlarmDismissers)) {
    try { dismiss(); } catch {}
  }
  activeAlarmDismissers.clear();
}

// Materializes a fetched NewInfoMailButton response: dialog shell + form body.
// Returns false without touching the page when the response is unusable, so
// the caller can fall back to direct navigation.
export async function openFetchedAlarmDialog(html, batchOpts = null, { targetPctOverride = null, pid = null } = {}) {
  if (typeof DOMParser !== 'function') return false;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const tpl = doc.querySelector(SELECTORS.alarm.lazyDialog);
  const node = tpl
    ? (tpl.content ? tpl.content.firstElementChild : tpl.firstElementChild)
    : doc.querySelector(SELECTORS.alarm.dialog);
  if (!node) return false;

  const formUrl = findAlarmFormTrigger(doc)?.getAttribute('data-ajax-form-url') || '';
  const dialogNode = document.importNode(node, true);
  const dialogId = dialogNode.id;
  // Preserved native behavior: the dialog's instance hash is sent as im_nimf_ch.
  const dialogHash = dialogNode.getAttribute('data-instance-hash') || '1';
  const requestUrl = resolveAlarmFormUrl(formUrl, location.href, {
    contextHash: dialogHash,
    lang: getPageLang()
  });
  if (!requestUrl) return false;

  if (!sanitizeImportedNode(dialogNode)) return false;

  let formEl = null;
  const skipHostDialogApi = isCustomFeedPage();
  const dismissDialog = () => {
    activeAlarmDismissers.delete(dismissDialog);
    if (dialogId && !skipHostDialogApi && typeof window !== 'undefined' && typeof window.AbstractDialog_hide === 'function') {
      try { window.AbstractDialog_hide(dialogId); } catch {}
    }
    dialogNode.style.display = 'none';
    dialogNode.classList.remove('show', 'in', 'dialog-open');
    const modal = dialogNode.querySelector(SELECTORS.alarm.modal);
    if (modal) {
      modal.classList.remove('show', 'in');
      modal.style.display = 'none';
    }
    dialogNode.remove();
    document.removeEventListener('keydown', handleKeydown);
    if (formEl) {
      if (typeof formEl._tpCancelBatchAlarm === 'function') {
        formEl._tpCancelBatchAlarm();
      } else if (formEl._tpBatchAlarmOpts) {
        clearAlarmTimers(formEl);
        const opts = formEl._tpBatchAlarmOpts;
        delete formEl._tpBatchAlarmOpts;
        if (formEl.dataset?.tpAlarmState !== 'confirmed') opts.onResult?.({ status: 'cancelled' });
      }
    }
  };
  const handleKeydown = e => {
    if (!dialogNode.isConnected) {
      document.removeEventListener('keydown', handleKeydown);
      activeAlarmDismissers.delete(dismissDialog);
      return;
    }
    if (e.key === 'Escape') dismissDialog();
  };
  // Escape must be live only once the dialog is visibly mounted: registering
  // it before the form fetch lets Escape dismiss a node that is still
  // detached, after which the resolved fetch would show it again unguarded.
  dialogNode.querySelector(SELECTORS.alarm.closeButton)?.addEventListener('click', e => {
    e.preventDefault();
    dismissDialog();
  });
  dialogNode.querySelector(SELECTORS.alarm.modal)?.addEventListener('click', e => {
    if (e.target === e.currentTarget) dismissDialog();
  });

  let formRes;
  let formHtml;
  try {
    ({ res: formRes, body: formHtml } = await fetchWithTimeout(
      requestUrl.toString(),
      { headers: { 'X-Requested-With': 'XMLHttpRequest' } },
      { timeoutMs: 8000, source: 'price-alarm', label: 'form', readAs: 'text', signal: batchOpts?.signal }
    ));
  } catch (err) {
    logActivity('warn', 'price-alarm', 'Preisalarm-Formular laden fehlgeschlagen', err?.message || String(err));
    return false;
  }
  if (!formRes.ok) {
    return false;
  }

  const formDoc = new DOMParser().parseFromString(formHtml, 'text/html');
  const nodes = Array.from(formDoc.body.childNodes)
    .map(n => document.importNode(n, true))
    .map(imported => (imported.nodeType === 1 ? sanitizeImportedNode(imported) : imported))
    .filter(Boolean);
  const content = dialogNode.querySelector(SELECTORS.alarm.content);
  if (content) content.replaceChildren(...nodes);
  formEl = dialogNode.querySelector(SELECTORS.alarm.form);
  if (batchOpts && !formEl) return false;
  if (formEl) {
    formEl._tpDismissDialog = dismissDialog;
    if (batchOpts) formEl._tpBatchAlarmOpts = batchOpts;
  }

  if (dialogId) {
    if (!skipHostDialogApi && typeof window !== 'undefined' && typeof window.AbstractDialog_hide === 'function') {
      try { window.AbstractDialog_hide(dialogId); } catch {}
    }
    document.getElementById(dialogId)?.remove();
  }
  document.body.appendChild(dialogNode);
  activeAlarmDismissers.add(dismissDialog);
  document.addEventListener('keydown', handleKeydown);
  const showManualFallback = () => {
    dialogNode.style.display = 'block';
    dialogNode.classList.add('dialog-open', 'in', 'show');
    // Toppreise uses Bootstrap 3 (.in for opacity:1); .show alone stays opacity:0.
    const modal = dialogNode.querySelector(SELECTORS.alarm.modal);
    if (modal) {
      modal.classList.add('in', 'show');
      modal.style.display = 'block';
      if (!modal.style.backgroundColor) modal.style.backgroundColor = 'rgba(0, 0, 0, 0.5)';
    }
  };
  if (dialogId && !skipHostDialogApi && typeof window !== 'undefined' && typeof window.AbstractDialog_show === 'function') {
    try {
      window.AbstractDialog_show(dialogId);
    } catch {
      showManualFallback();
    }
  } else {
    showManualFallback();
  }
  const passOpts = {};
  if (targetPctOverride != null) passOpts.targetPctOverride = targetPctOverride;
  if (pid != null) passOpts.pid = pid;
  processPriceAlarmModal(formEl, Object.keys(passOpts).length ? passOpts : null);
  return true;
}

export async function fetchAlarmButtonHtml(pid, { signal = null, label = 'open' } = {}) {
  const postBody = new URLSearchParams({
    im_nimb_ch: '1',
    im_nimb_pid: String(pid),
    im_nimb_tmpl: 'btn',
    lang: getPageLang()
  });
  return fetchWithTimeout('/plugins/infomails/NewInfoMailButton', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest'
    },
    body: postBody
  }, { timeoutMs: 8000, source: 'price-alarm', label, readAs: 'text', signal });
}

/**
 * Triggers or fetches the native Preisalarm dialog for a given product ID.
 * If a native dialog trigger is in the card or document, it clicks it.
 * Otherwise, fetches the button + form from Toppreise and opens it locally.
 */
export async function openPriceAlarmForProduct(pid, card = null) {
  if (!pid) return;
  const pidKey = String(pid);
  if (inFlightAlarmPids.has(pidKey)) return;
  inFlightAlarmPids.add(pidKey);
  try {
    let targetPctOverride = null;
    if (CONFIG.ALARM_ENABLED !== false && CONFIG.ALARM_ASK_PERCENT === true) {
      const picked = await openAlarmPercentPopout({
        autoSubmit: CONFIG.ALARM_AUTO_SUBMIT === true,
        defaultPct: Math.round(clampAlarmTarget(CONFIG.ALARM_TARGET_PERCENT) * 100),
        durationDays: CONFIG.ALARM_DURATION_DAYS
      });
      if (picked == null) return;
      targetPctOverride = picked;
    }

    // 1. Check if card or nearby DOM already has a native bell anchor.
    // On Custom Feed imported cards, skip native bell click: snapshot CSRF tokens
    // may be stale and host dialog JS can mutate location.hash / history.
    const inCustomFeed = isCustomFeedPage() || Boolean(card?.closest?.('#tp-custom-feed-list'));
    const localBell = !inCustomFeed
      ? card?.querySelector?.('.Plugin_NewInfoMailButton a.f_showNewInfoMailFormDialog, a[href*="NewInfoMail"]')
      : null;
    if (localBell) {
      if (targetPctOverride != null) setPendingNativeOverride(pidKey, targetPctOverride);
      localBell.click();
      return;
    }

    // 2. If test mock dialog exists, display it directly
    const mockDialog = document.querySelector('#mock-alarm-dialog');
    if (mockDialog) {
      mockDialog.style.display = 'block';
      const mockForm = mockDialog.querySelector?.(SELECTORS.alarm.form) || null;
      if (mockForm?.dataset) {
        delete mockForm.dataset.tpAlarmProcessed;
        delete mockForm.dataset.tpAlarmState;
      }
      processPriceAlarmModal(mockForm, { pid: pidKey, ...(targetPctOverride != null ? { targetPctOverride } : null) });
      return;
    }

    // 3. Fetch NewInfoMailButton + form and materialize them. The native
    // `openInfoMailForm` helper needs a dialog template inside the clicked
    // wrapper; a synthetic trigger has none, so it always throws on live.
    try {
      const { res, body: html } = await fetchAlarmButtonHtml(pidKey, { label: 'open' });
      if (res.ok && await openFetchedAlarmDialog(html, null, { targetPctOverride, pid: pidKey })) return;
    } catch (err) {
      logActivity('warn', 'price-alarm', 'Failed to open price alarm modal', err?.message || String(err));
    }

    // 4. Ultimate fallback if AJAX fails: direct URL navigation in new tab
    if (typeof window !== 'undefined') {
      showToast('⚠️ Preisalarm im neuen Tab geöffnet');
      window.open(`/neue-infomail?im_nimf_pid=${pid}`, '_blank', 'noopener');
    }
  } finally {
    inFlightAlarmPids.delete(pidKey);
  }
}

setAlarmConfigListener(() => {
  // A settings change invalidates pending auto-submits: cancel timers so a
  // stale snapshot can never submit under new settings. Both flags go so
  // the next pass refills under the new settings (never over a focused edit).
  const live = typeof document !== 'undefined' ? document.querySelector(SELECTORS.alarm.form) : null;
  if (live) {
    clearAlarmTimers(live);
    delete live.dataset.tpAlarmState;
    delete live.dataset.tpAlarmProcessed;
  }
  refreshAlarmBellDecor();
});

setAlarmCacheSyncListener(() => {
  refreshAlarmBellDecor();
});
