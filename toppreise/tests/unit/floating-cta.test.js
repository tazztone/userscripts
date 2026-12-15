import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ctaStateFor,
  batchCompletionToast,
  FLOATING_CTA_ID
} from '../../src/ui/floating-cta.js';

describe('Floating CTA label state machine (pure, no DOM)', () => {
  it('idle state counts unchecked deals with 💰 verifizieren label', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 11 }), {
      mode: 'idle',
      mainLabel: '💰 11 verifizieren',
      subLabel: 'Preishistorie abgleichen'
    });
    assert.equal(ctaStateFor({ unchecked: 1 }).mainLabel, '💰 1 verifizieren');
  });

  it('scanning state shows live progress and cancel hint', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 8, isScanning: true, completed: 3, total: 11 }), {
      mode: 'scanning',
      mainLabel: '⏳ Verifiziere (3/11)',
      subLabel: 'Klicken = Abbrechen'
    });
  });

  it('scanning without totals omits the counter', () => {
    assert.equal(ctaStateFor({ isScanning: true }).mainLabel, '⏳ Verifiziere');
  });

  it('done state keeps the CTA visible with a dimmed 0 count', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 0 }), {
      mode: 'done',
      mainLabel: '💰 0 verifizieren',
      subLabel: 'Alle verifiziert'
    });
    assert.deepEqual(ctaStateFor({ unchecked: 0, belowThreshold: 5, minDisc: 20 }), {
      mode: 'done',
      mainLabel: '💰 0 verifizieren',
      subLabel: '5 unter ≥20%'
    });
    assert.deepEqual(ctaStateFor({ unchecked: 0, unavailable: 2 }), {
      mode: 'done',
      mainLabel: '💰 0 verifizieren',
      subLabel: 'Alle geprüft · 2 n/v'
    });
  });

  it('scanning takes precedence over the unchecked count', () => {
    assert.equal(ctaStateFor({ unchecked: 5, isScanning: true, completed: 1, total: 5 }).mode, 'scanning');
  });

  it('refreshing state shows feed refresh label', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 0, isRefreshing: true }), {
      mode: 'refreshing',
      mainLabel: '⏳ Suche neue Deals...',
      subLabel: 'Feed wird aktualisiert'
    });
  });

  it('scanning takes precedence over refreshing', () => {
    assert.equal(ctaStateFor({ isScanning: true, isRefreshing: true }).mode, 'scanning');
  });

  it('exposes a stable DOM id', () => {
    assert.equal(FLOATING_CTA_ID, 'tp-floating-check-cta');
  });
});

describe('Batch completion toast message (pure, no DOM)', () => {
  it('formats verified and rejected counts when some are rejected', () => {
    assert.equal(
      batchCompletionToast({ completed: 12, total: 12, fresh: 9, checked: 12 }),
      '9 verifiziert · 3 verworfen'
    );
    assert.equal(
      batchCompletionToast({ completed: 3, total: 3, fresh: 1, checked: 3 }),
      '1 verifiziert · 2 verworfen'
    );
  });

  it('formats plural and singular when all scanned products are verified', () => {
    assert.equal(
      batchCompletionToast({ completed: 12, total: 12, fresh: 12, checked: 12 }),
      '12 Tiefstpreise verifiziert'
    );
    assert.equal(
      batchCompletionToast({ completed: 1, total: 1, fresh: 1, checked: 1 }),
      '1 Tiefstpreis verifiziert'
    );
  });

  it('formats rejected count when none are verified', () => {
    assert.equal(
      batchCompletionToast({ completed: 4, total: 4, fresh: 0, checked: 4 }),
      'Keine Tiefstpreise dabei · 4 verworfen'
    );
    assert.equal(
      batchCompletionToast({ completed: 4, total: 4, fresh: 0, checked: 0 }),
      'Keine Verifizierung möglich'
    );
  });

  it('uses completed count on early scan termination', () => {
    assert.equal(
      batchCompletionToast({ completed: 5, total: 12, fresh: 3, checked: 5 }),
      '3 verifiziert · 2 verworfen'
    );
  });

  it('formats empty states when total is zero', () => {
    assert.equal(
      batchCompletionToast({ total: 0, unchecked: 5, minDisc: 30 }),
      'Keine Deals ab ≥30% zum Verifizieren'
    );
    assert.equal(
      batchCompletionToast({ total: 0, unchecked: 0 }),
      'Keine ungeprüften Deals vorhanden'
    );
  });
});

describe('setHtmlIfChanged / setTextIfChanged round-trip', () => {
  it('clears _tpLastHtml on setTextIfChanged so identical HTML re-renders after text state', async () => {
    const { setHtmlIfChanged, setTextIfChanged } = await import('../../src/ui/badges/dom-helpers.js');
    const el = { innerHTML: '', textContent: '' };
    const idleHtml = '🔍 0 Tiefstpreise <span class="tp-check-cta-sub-inline">prüfen</span>';

    setHtmlIfChanged(el, idleHtml);
    assert.equal(el.innerHTML, idleHtml);
    assert.equal(el._tpLastHtml, idleHtml);

    setTextIfChanged(el, '⏳ Suche neue Deals...');
    assert.equal(el.textContent, '⏳ Suche neue Deals...');
    assert.equal(el._tpLastHtml, undefined);

    setHtmlIfChanged(el, idleHtml);
    assert.equal(el.innerHTML, idleHtml);
    assert.equal(el._tpLastHtml, idleHtml);
  });

  it('formats elapsed seconds and cancel hint in ctaStateFor when refreshElapsedSec >= 1', () => {
    const s = ctaStateFor({ unchecked: 5, isRefreshing: true, refreshStage: 'fetching', refreshElapsedSec: 3 });
    assert.equal(s.mode, 'refreshing');
    assert.equal(s.mainLabel, '⏳ Suche… (3s)');
    assert.equal(s.subLabel, 'Feed wird aktualisiert · Klicken = Abbrechen');
  });

  it('formats step progress and initial loading state for custom feed refresh', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 0, isRefreshing: true, refreshStage: 'custom' }), {
      mode: 'refreshing',
      mainLabel: '⏳ Lade Feed...',
      subLabel: 'Klicken = Abbrechen'
    });
    assert.deepEqual(ctaStateFor({ unchecked: 0, isRefreshing: true, refreshStage: 'custom', refreshStep: 2, refreshTotalSteps: 4 }), {
      mode: 'refreshing',
      mainLabel: '⏳ Lade Feed (2/4)',
      subLabel: 'Klicken = Abbrechen'
    });
  });
});

describe('Floating CTA hydrating state', () => {
  it('shows cache-loading label and sits below scanning/refreshing in precedence', () => {
    assert.deepEqual(ctaStateFor({ unchecked: 9, isHydrating: true }), {
      mode: 'hydrating',
      mainLabel: '⏳ Lade Cache...',
      subLabel: 'Preishistorie wird geladen'
    });
    assert.equal(ctaStateFor({ isHydrating: true, isScanning: true }).mode, 'scanning');
    assert.equal(ctaStateFor({ isHydrating: true, isRefreshing: true }).mode, 'refreshing');
    assert.equal(ctaStateFor({ unchecked: 0, isHydrating: false }).mode, 'done');
  });
});
