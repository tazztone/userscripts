import test from 'node:test';
import assert from 'node:assert/strict';

import { isCustomFeedPage, getPageProfileType, getPageProfileLabel } from '../../src/page/adapter.js';
import { getFeedProfiles, getActiveFeedProfile } from '../../src/ui/custom-feed-view.js';

test('adapter: detects /produktsuche#tp-feed as custom-feed profile', () => {
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche#tp-feed'), true);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche?sfh=pr~2#tp-feed'), true);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/produktsuche'), false);
  assert.equal(isCustomFeedPage('https://www.toppreise.ch/neue-toppreise#tp-feed'), false);

  assert.equal(getPageProfileType('https://www.toppreise.ch/produktsuche#tp-feed'), 'custom-feed');
  assert.equal(getPageProfileType('https://www.toppreise.ch/produktsuche'), 'search');
  assert.equal(getPageProfileType('https://www.toppreise.ch/neue-toppreise'), 'neue');
  assert.equal(getPageProfileLabel('custom-feed'), '✨ Mein Feed');
});

test('custom-feed-view: returns normalized default profile when none saved', () => {
  const profiles = getFeedProfiles();
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].id, 'default');
  assert.deepEqual(profiles[0].ratings, ['2', '4']);
  assert.equal(getActiveFeedProfile().id, 'default');
});
