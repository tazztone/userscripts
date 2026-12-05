import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sightingsMap,
  recordFeedSightings,
  recordPriceVerification,
  flushSightingsWrites,
  classifySighting,
  clearSightings,
  getSighting,
  setSessionStartedAt,
  formatRelativeAge
} from '../../src/state/sightings.js';

test('sightings: session-scoped new/dropped badges and persistent verifiedAt logging', () => {
  clearSightings();
  const t0 = 1_700_000_000_000;
  setSessionStartedAt(t0);

  const r1 = recordFeedSightings([
    { pid: '1001', price: 129.0, sources: ['2'] },
    { pid: '1002', price: 59.9, sources: ['4'] }
  ], t0);
  assert.deepEqual(r1, { freshCount: 2, droppedCount: 0 });
  assert.equal(classifySighting('1001', 129.0), 'new');
  assert.equal(classifySighting('9999', 10), 'untracked');

  // Price verification logs verifiedAt + verifiedPrice
  const vRec = recordPriceVerification('1001', 129.0, 's', t0 + 1000);
  assert.equal(vRec.verifiedAt, t0 + 1000);
  assert.equal(vRec.verifiedPrice, 129.0);
  // Still 'new' during the same session (until reload)
  assert.equal(classifySighting('1001', 129.0), 'new');

  // Simulate page reload (new session)
  setSessionStartedAt(t0 + 5000);
  assert.equal(classifySighting('1001', 129.0), 'known');
  assert.equal(classifySighting('1002', 59.9), 'known');

  // Same price stays known and merges sources
  const r2 = recordFeedSightings([{ pid: '1001', price: 129.0, sources: ['4'] }], t0 + 6000, 's');
  assert.equal(r2.freshCount, 0);
  assert.equal(r2.droppedCount, 0);
  assert.equal(classifySighting('1001', 129.0), 'known');
  assert.deepEqual(getSighting('1001').sources.sort(), ['2', '4']);

  // Further price drop below verifiedPrice resurfaces as dropped for this session
  const r3 = recordFeedSightings([{ pid: '1001', price: 109.0, sources: ['2'] }], t0 + 7000, 's');
  assert.equal(r3.droppedCount, 1);
  assert.equal(classifySighting('1001', 109.0), 'dropped');
  const rec = getSighting('1001');
  assert.equal(rec.prevPrice, 129.0);
  assert.equal(rec.lastPrice, 109.0);
  assert.equal(rec.minPrice, 109.0);

  // Next reload clears session dropped badge -> known
  setSessionStartedAt(t0 + 10_000);
  assert.equal(classifySighting('1001', 109.0), 'known');
  assert.equal(sightingsMap.size, 2);
  setSessionStartedAt(Date.now());
  clearSightings();
});

test('sightings: ignores price flicker and shipping-basis mismatch, drops on true new low', () => {
  clearSightings();
  const t0 = 1_700_000_000_000;
  setSessionStartedAt(t0);

  recordFeedSightings([{ pid: '2001', price: 100.0, sources: ['2'] }], t0, 's');
  recordPriceVerification('2001', 100.0, 's', t0 + 1000);
  setSessionStartedAt(t0 + 1500);
  assert.equal(classifySighting('2001', 100.0), 'known');

  // Price bounces up to 105 then back to 100 -> must stay known (not dropped)
  recordFeedSightings([{ pid: '2001', price: 105.0, sources: ['2'] }], t0 + 2000, 's');
  const bounce = recordFeedSightings([{ pid: '2001', price: 100.0, sources: ['2'] }], t0 + 3000, 's');
  assert.equal(bounce.droppedCount, 0);
  assert.equal(classifySighting('2001', 100.0), 'known');

  // Toggling shipping off ('p') reports CHF 92 -> must NOT falsely drop an 's' sighting
  const mismatch = recordFeedSightings([{ pid: '2001', price: 92.0, sources: ['2'] }], t0 + 4000, 'p');
  assert.equal(mismatch.droppedCount, 0);
  assert.equal(classifySighting('2001', 100.0), 'known');

  // True drop below verifiedPrice on matching basis ('s') -> resurfaces as dropped
  const realDrop = recordFeedSightings([{ pid: '2001', price: 89.0, sources: ['2'] }], t0 + 5000, 's');
  assert.equal(realDrop.droppedCount, 1);
  assert.equal(classifySighting('2001', 89.0), 'dropped');
  assert.equal(getSighting('2001').prevPrice, 100.0);
  setSessionStartedAt(Date.now());
  clearSightings();
});

test('sightings: formatRelativeAge renders compact German labels', () => {
  const now = 1_700_000_000_000;
  assert.equal(formatRelativeAge(now - 30_000, now), 'gerade eben');
  assert.equal(formatRelativeAge(now - 15 * 60_000, now), 'vor 15 Min.');
  assert.equal(formatRelativeAge(now - 3 * 3600_000, now), 'vor 3 Std.');
  assert.equal(formatRelativeAge(now - 2 * 86400_000, now), 'vor 2 T.');
  assert.equal(formatRelativeAge(0, now), '');
});

test('sightings: deferPersist batches verification writes until flushSightingsWrites', () => {
  clearSightings();
  const now = 1_700_000_000_000;
  recordPriceVerification('d1', 100, 's', now, { deferPersist: true });
  recordPriceVerification('d2', 200, 's', now + 10, { deferPersist: true });
  assert.equal(getSighting('d1')?.verifiedPrice, 100);
  assert.equal(getSighting('d2')?.verifiedPrice, 200);
  const flushed = flushSightingsWrites();
  assert.equal(flushed, 2);
  assert.equal(flushSightingsWrites(), 0);
  clearSightings();
});
