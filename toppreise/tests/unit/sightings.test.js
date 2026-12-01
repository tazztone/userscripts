import test from 'node:test';
import assert from 'node:assert/strict';

import {
  sightingsMap,
  recordFeedSightings,
  classifySighting,
  markSightingsSeen,
  clearSightings,
  getSighting,
  formatRelativeAge
} from '../../src/state/sightings.js';

test('sightings: records new deals, marks seen, and resurfaces on price drop', () => {
  clearSightings();
  const t0 = 1_700_000_000_000;

  const r1 = recordFeedSightings([
    { pid: '1001', price: 129.0, sources: ['2'] },
    { pid: '1002', price: 59.9, sources: ['4'] }
  ], t0);
  assert.deepEqual(r1, { freshCount: 2, droppedCount: 0, seenCount: 0 });
  assert.equal(classifySighting('1001', 129.0), 'new');
  assert.equal(classifySighting('9999', 10), 'untracked');

  // Mark seen
  const marked = markSightingsSeen(['1001', '1002'], t0 + 1000);
  assert.equal(marked, 2);
  assert.equal(classifySighting('1001', 129.0), 'seen');
  assert.equal(classifySighting('1002', 59.9), 'seen');

  // Same price stays seen
  const r2 = recordFeedSightings([{ pid: '1001', price: 129.0, sources: ['4'] }], t0 + 2000);
  assert.equal(r2.seenCount, 1);
  assert.equal(classifySighting('1001', 129.0), 'seen');
  assert.deepEqual(getSighting('1001').sources.sort(), ['2', '4']);

  // Further price drop resurfaces as dropped and clears seenAt
  const r3 = recordFeedSightings([{ pid: '1001', price: 109.0, sources: ['2'] }], t0 + 3000);
  assert.equal(r3.droppedCount, 1);
  assert.equal(classifySighting('1001', 109.0), 'dropped');
  const rec = getSighting('1001');
  assert.equal(rec.prevPrice, 129.0);
  assert.equal(rec.lastPrice, 109.0);
  assert.equal(rec.minPrice, 109.0);

  // Marking all seen again settles dropped -> seen
  markSightingsSeen(null, t0 + 4000);
  assert.equal(classifySighting('1001', 109.0), 'seen');
  assert.equal(sightingsMap.size, 2);
  clearSightings();
});

test('sightings: ignores price flicker and shipping-basis mismatch, drops on true new low', () => {
  clearSightings();
  const t0 = 1_700_000_000_000;

  recordFeedSightings([{ pid: '2001', price: 100.0, sources: ['2'] }], t0, 's');
  markSightingsSeen(['2001'], t0 + 1000);
  assert.equal(classifySighting('2001', 100.0), 'seen');

  // Price bounces up to 105 then back to 100 -> must stay seen (not dropped)
  recordFeedSightings([{ pid: '2001', price: 105.0, sources: ['2'] }], t0 + 2000, 's');
  const bounce = recordFeedSightings([{ pid: '2001', price: 100.0, sources: ['2'] }], t0 + 3000, 's');
  assert.equal(bounce.droppedCount, 0);
  assert.equal(bounce.seenCount, 1);
  assert.equal(classifySighting('2001', 100.0), 'seen');

  // Toggling shipping off ('p') reports CHF 92 -> must NOT falsely drop an 's' sighting
  const mismatch = recordFeedSightings([{ pid: '2001', price: 92.0, sources: ['2'] }], t0 + 4000, 'p');
  assert.equal(mismatch.droppedCount, 0);
  assert.equal(mismatch.seenCount, 1);
  assert.equal(classifySighting('2001', 100.0), 'seen');

  // True drop below seenPrice on matching basis ('s') -> resurfaces as dropped
  const realDrop = recordFeedSightings([{ pid: '2001', price: 89.0, sources: ['2'] }], t0 + 5000, 's');
  assert.equal(realDrop.droppedCount, 1);
  assert.equal(classifySighting('2001', 89.0), 'dropped');
  assert.equal(getSighting('2001').prevPrice, 100.0);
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
