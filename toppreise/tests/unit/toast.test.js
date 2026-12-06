import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { showToast, getLastToastMessage } from '../../src/ui/toast.js';

describe('Toast message recorder', () => {
  it('records last shown toast message', () => {
    showToast('Erster Toast');
    assert.equal(getLastToastMessage(), 'Erster Toast');

    showToast('Zweiter Toast mit Spezialzeichen: 120T & Ø');
    assert.equal(getLastToastMessage(), 'Zweiter Toast mit Spezialzeichen: 120T & Ø');

    showToast('🔔 Preisalarm gesetzt');
    assert.equal(getLastToastMessage(), '🔔 Preisalarm gesetzt');

    showToast('⚠️ Übermittlung nicht bestätigt — bitte prüfen');
    assert.equal(getLastToastMessage(), '⚠️ Übermittlung nicht bestätigt — bitte prüfen');
  });

  it('accepts optional interactive action config without throwing in non-DOM environments', () => {
    let clicked = false;
    showToast('➕ +12 weitere Deals geladen', {
      actionLabel: '↩ Rückgängig',
      onAction: () => { clicked = true; },
      durationMs: 5000
    });
    assert.equal(getLastToastMessage(), '➕ +12 weitere Deals geladen');
    assert.equal(clicked, false);
  });
});

