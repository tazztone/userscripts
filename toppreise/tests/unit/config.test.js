import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { _getValue, _setValue, weightText, horizonUiToStored, horizonStoredToUi, DEFAULTS, CONFIG, SECRET_KEYS, RESET_GROUPS, effectiveAiProvider, migrateLegacyDebug, migrateHideToDimDefaults, migrateDiscordChannels, migrateLegacyCacheLimits, getDiscordChannels, sanitizeChannels, realDealMinDiscount, sanitizeConfigValue, sanitizeReviewKeyword, FILTER_CYCLE, cycleStateOf, syncUiControl, initPageProfiles, saveConfigKey, updateConfig, resetConfigToDefaults } from '../../src/state/config.js';
import { SETTING_SCHEMA } from '../../src/state/config-store.js';

describe('Config dual-layer storage', () => {
  let realGMGet, realGMSet, realLS;
  let gmStore, lsStore;

  beforeEach(() => {
    realGMGet = globalThis.GM_getValue;
    realGMSet = globalThis.GM_setValue;
    realLS = globalThis.localStorage;
    gmStore = {};
    lsStore = {};
    globalThis.GM_getValue = k => gmStore[k];
    globalThis.GM_setValue = (k, v) => { gmStore[k] = v; };
    globalThis.localStorage = {
      getItem: k => (k in lsStore ? lsStore[k] : null),
      setItem: (k, v) => { lsStore[k] = String(v); },
      removeItem: k => { delete lsStore[k]; }
    };
  });

  afterEach(() => {
    if (realGMGet === undefined) delete globalThis.GM_getValue; else globalThis.GM_getValue = realGMGet;
    if (realGMSet === undefined) delete globalThis.GM_setValue; else globalThis.GM_setValue = realGMSet;
    if (realLS === undefined) delete globalThis.localStorage; else globalThis.localStorage = realLS;
  });

  it('corrupt domain backup returns default instead of throwing', () => {
    lsStore['tp_suite_v2_NEGATIVE_TERMS'] = '{broken json';
    assert.equal(_getValue('NEGATIVE_TERMS', 'fallback'), 'fallback');
  });

  it('writes mirror to both layers', () => {
    _setValue('MIN_OFFERS', 5);
    assert.equal(gmStore['MIN_OFFERS'], 5);
    assert.equal(lsStore['tp_suite_v2_MIN_OFFERS'], '5');
  });

  it('recovers domain backup when GM is empty (reinstall)', () => {
    lsStore['tp_suite_v2_NEGATIVE_TERMS'] = JSON.stringify('lego,playmobil');
    assert.equal(_getValue('NEGATIVE_TERMS', ''), 'lego,playmobil');
  });

  it('hide-unchecked defaults to false and round-trips through both layers', () => {
    assert.equal(DEFAULTS.BESTPREISE_HIDE_UNCHECKED, false);
    assert.equal(_getValue('BESTPREISE_HIDE_UNCHECKED', DEFAULTS.BESTPREISE_HIDE_UNCHECKED), false);
    _setValue('BESTPREISE_HIDE_UNCHECKED', true);
    assert.equal(_getValue('BESTPREISE_HIDE_UNCHECKED', false), true);
  });

  it('tavily-enabled defaults to false and round-trips through both layers', () => {
    assert.equal(DEFAULTS.TAVILY_ENABLED, false);
    assert.equal(_getValue('TAVILY_ENABLED', DEFAULTS.TAVILY_ENABLED), false);
    _setValue('TAVILY_ENABLED', true);
    assert.equal(_getValue('TAVILY_ENABLED', false), true);
  });

  it('has no display-mode key (filter-split removed MODE)', () => {
    assert.ok(!('MODE' in DEFAULTS));
    assert.ok(!('MODE' in CONFIG));
  });

  it('one-time migration silences stored DEBUG=true without clobbering re-enable', () => {
    gmStore['DEBUG'] = true;
    assert.equal(migrateLegacyDebug(), true);
    assert.equal(gmStore['DEBUG'], false);
    assert.equal(gmStore['MIGRATED_DEBUG_OFF'], true);
    gmStore['DEBUG'] = true;
    assert.equal(migrateLegacyDebug(), false);
    assert.equal(gmStore['DEBUG'], true);
  });
  it('one-time migration moves stored hide modes to dim once', () => {
    gmStore['FILTER_NEG_MODE'] = 'hide';
    gmStore['VORTIEF_MODE'] = 'hide';
    assert.equal(migrateHideToDimDefaults(), true);
    assert.equal(gmStore['FILTER_NEG_MODE'], 'dim');
    assert.equal(gmStore['VORTIEF_MODE'], 'dim');
    assert.equal(gmStore['MIGRATED_DIM_DEFAULT'], true);
    gmStore['FILTER_NEG_MODE'] = 'hide';
    assert.equal(migrateHideToDimDefaults(), false);
    assert.equal(gmStore['FILTER_NEG_MODE'], 'hide');
  });

  it('migrates legacy DISCORD_WEBHOOK_URL to DISCORD_CHANNELS', () => {
    gmStore['MIGRATED_DISCORD_CHANNELS'] = false;
    gmStore['DISCORD_WEBHOOK_URL'] = 'https://discord.com/api/webhooks/999/xyz';
    delete gmStore['DISCORD_CHANNELS'];

    assert.equal(migrateDiscordChannels(), true);
    assert.deepEqual(gmStore['DISCORD_CHANNELS'], [{
      id: 'default',
      name: 'Standard',
      url: 'https://discord.com/api/webhooks/999/xyz'
    }]);
    assert.equal(gmStore['MIGRATED_DISCORD_CHANNELS'], true);
  });

  it('migrateLegacyCacheLimits bumps pinned 300/500 caps once and keeps custom values', () => {
    gmStore['CACHE_DISK_LIMIT'] = 300;
    gmStore['CACHE_MEMORY_LIMIT'] = 500;
    assert.equal(migrateLegacyCacheLimits(), true);
    assert.equal(gmStore['CACHE_DISK_LIMIT'], DEFAULTS.CACHE_DISK_LIMIT);
    assert.equal(gmStore['CACHE_MEMORY_LIMIT'], DEFAULTS.CACHE_MEMORY_LIMIT);
    assert.equal(gmStore['MIGRATED_CACHE_LIMITS_V2'], true);
    gmStore['CACHE_DISK_LIMIT'] = 300;
    assert.equal(migrateLegacyCacheLimits(), false);
    assert.equal(gmStore['CACHE_DISK_LIMIT'], 300);
    delete gmStore['MIGRATED_CACHE_LIMITS_V2'];
    gmStore['CACHE_DISK_LIMIT'] = 1500;
    gmStore['CACHE_MEMORY_LIMIT'] = 800;
    migrateLegacyCacheLimits();
    assert.equal(gmStore['CACHE_DISK_LIMIT'], 1500);
    assert.equal(gmStore['CACHE_MEMORY_LIMIT'], 800);
  });

  it('filter modes default to dim fresh', () => {
    for (const k of ['FILTER_NEG_MODE', 'FILTER_MIN_MODE', 'HIDE_UNCHECKED_MODE', 'VORTIEF_MODE', 'DEALER_MODE']) {
      assert.equal(DEFAULTS[k], 'dim');
    }
  });

  it('accepts highlight mode in schema sanitization', () => {
    assert.equal(sanitizeConfigValue('VORTIEF_MODE', 'highlight'), 'highlight');
    assert.equal(sanitizeConfigValue('FILTER_NEG_MODE', 'highlight'), 'highlight');
    assert.equal(sanitizeConfigValue('VORTIEF_MODE', 'dim'), 'dim');
    assert.equal(sanitizeConfigValue('VORTIEF_MODE', 'hide'), 'hide');
    assert.equal(sanitizeConfigValue('VORTIEF_MODE', 'invalid'), 'dim');
    assert.equal(sanitizeConfigValue('TAVILY_ENABLED', true), true);
    assert.equal(sanitizeConfigValue('TAVILY_ENABLED', false), false);
    assert.equal(sanitizeConfigValue('TAVILY_ENABLED', 'invalid'), false);
  });

  it('swaps PAGE_SCOPED_KEYS when initPageProfiles is called for different profile types', () => {
    CONFIG.FILTER_REMEMBER_PER_PAGE_TYPE = true;
    initPageProfiles('neue');
    saveConfigKey('MIN_DEAL_DISCOUNT', 40);
    assert.equal(CONFIG.MIN_DEAL_DISCOUNT, 40);

    initPageProfiles('search');
    saveConfigKey('MIN_DEAL_DISCOUNT', 15);
    assert.equal(CONFIG.MIN_DEAL_DISCOUNT, 15);

    initPageProfiles('neue');
    assert.equal(CONFIG.MIN_DEAL_DISCOUNT, 40);

    initPageProfiles('search');
    assert.equal(CONFIG.MIN_DEAL_DISCOUNT, 15);
  });

  it('resetConfigToDefaults resets both neue and search profiles cleanly when FILTER_REMEMBER_PER_PAGE_TYPE is true', () => {
    CONFIG.FILTER_REMEMBER_PER_PAGE_TYPE = true;
    initPageProfiles('neue');
    saveConfigKey('MIN_DEAL_DISCOUNT', 40);
    initPageProfiles('search');
    saveConfigKey('MIN_DEAL_DISCOUNT', 25);
    CONFIG.DISCORD_WEBHOOK_URL = 'https://discord.com/api/webhooks/123/abc';

    resetConfigToDefaults({ includeSecrets: false, skipRender: true });

    assert.equal(CONFIG.MIN_DEAL_DISCOUNT, DEFAULTS.MIN_DEAL_DISCOUNT);
    assert.equal(CONFIG.DISCORD_WEBHOOK_URL, 'https://discord.com/api/webhooks/123/abc');
    const profiles = _getValue('PAGE_PROFILES', null);
    assert.ok(profiles && typeof profiles === 'object');
    assert.equal(profiles.neue.MIN_DEAL_DISCOUNT, DEFAULTS.MIN_DEAL_DISCOUNT);
    assert.equal(profiles.search.MIN_DEAL_DISCOUNT, DEFAULTS.MIN_DEAL_DISCOUNT);

    resetConfigToDefaults({ includeSecrets: true, skipRender: true });
    assert.equal(CONFIG.DISCORD_WEBHOOK_URL, DEFAULTS.DISCORD_WEBHOOK_URL);
  });

  it('updateConfig sanitizes SECRET_KEYS against non-string/invalid values', () => {
    const prevHook = CONFIG.DISCORD_WEBHOOK_URL;
    const prevTav = CONFIG.TAVILY_API_KEY;
    const prevCh = CONFIG.DISCORD_CHANNELS;
    try {
      updateConfig('DISCORD_WEBHOOK_URL', null, { skipUiSync: true, skipRender: true });
      updateConfig('TAVILY_API_KEY', 12345, { skipUiSync: true, skipRender: true });
      updateConfig('DISCORD_CHANNELS', 'not-an-array', { skipUiSync: true, skipRender: true });
      assert.equal(CONFIG.DISCORD_WEBHOOK_URL, '');
      assert.equal(CONFIG.TAVILY_API_KEY, '');
      assert.deepEqual(CONFIG.DISCORD_CHANNELS, []);
      assert.doesNotThrow(() => getDiscordChannels());
    } finally {
      CONFIG.DISCORD_WEBHOOK_URL = prevHook;
      CONFIG.TAVILY_API_KEY = prevTav;
      CONFIG.DISCORD_CHANNELS = prevCh;
    }
  });
});

describe('weightText desc (worked example moves with the slider)', () => {
  it('shows Gewichtete Differenz 18 at 50/50 for the demo Rek -10% + O -25%', () => {
    const text = weightText(0.50, 'desc');
    assert.ok(text.includes('Gewichtete Differenz 18'));
    assert.ok(text.includes('Farb-Emphase'));
  });

  it('moves the demo blend with the weight (pure Rekord / pure O)', () => {
    assert.ok(weightText(1.00, 'desc').includes('Gewichtete Differenz 10'));
    assert.ok(weightText(0.00, 'desc').includes('Gewichtete Differenz 25'));
  });
});

describe('weightText short (endpoint and detent labels)', () => {
  it('names the endpoints and detents exactly', () => {
    assert.equal(weightText(1, 'short'), '100% Rek');
    assert.equal(weightText(0.7, 'short'), '70/30');
    assert.equal(weightText(0.5, 'short'), '50/50');
    assert.equal(weightText(0.3, 'short'), '30/70');
    assert.equal(weightText(0, 'short'), '100% Med');
  });

  it('falls back to N% Rek off-detent and tolerates float noise', () => {
    assert.equal(weightText(0.95, 'short'), '95% Rek');
    assert.equal(weightText(0.69999999, 'short'), '70/30');
  });
});

describe('realDealMinDiscount (explicit 0% survives)', () => {
  const prev = CONFIG.REAL_DEAL_MIN_DISCOUNT;
  const restore = () => { CONFIG.REAL_DEAL_MIN_DISCOUNT = prev; };

  it('preserves an explicit 0 instead of falling back to 30', () => {
    CONFIG.REAL_DEAL_MIN_DISCOUNT = 0;
    try {
      assert.equal(realDealMinDiscount(), 0);
    } finally { restore(); }
  });

  it('passes ordinary values through, falls back on garbage', () => {
    try {
      CONFIG.REAL_DEAL_MIN_DISCOUNT = 25;
      assert.equal(realDealMinDiscount(), 25);
      CONFIG.REAL_DEAL_MIN_DISCOUNT = NaN;
      assert.equal(realDealMinDiscount(), 30);
      CONFIG.REAL_DEAL_MIN_DISCOUNT = undefined;
      assert.equal(realDealMinDiscount(), 30);
    } finally { restore(); }
  });
});

describe('horizon UI mapping (range sentinel + typed values)', () => {
  it('maps range values above 730 days to Lifetime (0)', () => {
    assert.equal(horizonUiToStored(760), 0);
    assert.equal(horizonUiToStored(731), 0);
    assert.equal(horizonUiToStored(730), 730);
    assert.equal(horizonUiToStored(365), 365);
    assert.equal(horizonUiToStored(NaN), 365);
  });

  it('round-trips the Lifetime sentinel to the range top', () => {
    assert.equal(horizonStoredToUi(0), 760);
    assert.equal(horizonStoredToUi(365), 365);
  });
});

describe('FILTER_CYCLE deal discount mapping', () => {
  it('registers FILTER_DEAL_DISCOUNT_MODE in FILTER_CYCLE', () => {
    assert.deepEqual(FILTER_CYCLE.FILTER_DEAL_DISCOUNT_MODE, { enable: 'FILTER_DEAL_DISCOUNT_ENABLED', on: true });
  });

  it('cycleStateOf derives off when disabled, mode when enabled', () => {
    const prevEn = CONFIG.FILTER_DEAL_DISCOUNT_ENABLED;
    const prevMode = CONFIG.FILTER_DEAL_DISCOUNT_MODE;
    try {
      CONFIG.FILTER_DEAL_DISCOUNT_ENABLED = false;
      CONFIG.FILTER_DEAL_DISCOUNT_MODE = 'dim';
      assert.equal(cycleStateOf('FILTER_DEAL_DISCOUNT_MODE'), 'off');

      CONFIG.FILTER_DEAL_DISCOUNT_ENABLED = true;
      CONFIG.FILTER_DEAL_DISCOUNT_MODE = 'hide';
      assert.equal(cycleStateOf('FILTER_DEAL_DISCOUNT_MODE'), 'hide');
    } finally {
      CONFIG.FILTER_DEAL_DISCOUNT_ENABLED = prevEn;
      CONFIG.FILTER_DEAL_DISCOUNT_MODE = prevMode;
    }
  });

  it('sanitizes MIN_DEAL_DISCOUNT bounds (0..50)', () => {
    assert.equal(sanitizeConfigValue('MIN_DEAL_DISCOUNT', -10), 0);
    assert.equal(sanitizeConfigValue('MIN_DEAL_DISCOUNT', 25), 25);
    assert.equal(sanitizeConfigValue('MIN_DEAL_DISCOUNT', 75), 50);
    assert.equal(sanitizeConfigValue('MIN_DEAL_DISCOUNT', 'garbage'), 0);
  });

  it('HIDE_ADS defaults to true and validates via schema', () => {
    assert.equal(DEFAULTS.HIDE_ADS, true);
    assert.equal(sanitizeConfigValue('HIDE_ADS', true), true);
    assert.equal(sanitizeConfigValue('HIDE_ADS', false), false);
    assert.equal(sanitizeConfigValue('HIDE_ADS', 'foo'), false);
  });

  it('HIDE_PRICE_BADGES defaults to true, validates via schema, and syncs modal toggle', () => {
    assert.equal(DEFAULTS.HIDE_PRICE_BADGES, true);
    assert.equal(sanitizeConfigValue('HIDE_PRICE_BADGES', true), true);
    assert.equal(sanitizeConfigValue('HIDE_PRICE_BADGES', false), false);
    assert.equal(sanitizeConfigValue('HIDE_PRICE_BADGES', 'foo'), false);
    const shadow = {
      getElementById(id) {
        if (id === 'tp-hide-price-badges-toggle') return this._toggle;
        return null;
      },
      _toggle: { checked: false }
    };
    syncUiControl('HIDE_PRICE_BADGES', true, {}, shadow);
    assert.equal(shadow._toggle.checked, true);
    syncUiControl('HIDE_PRICE_BADGES', false, {}, shadow);
    assert.equal(shadow._toggle.checked, false);
  });

  it('syncUiControl synchronizes DISCORD_FORUM_TITLE checkbox', () => {
    const shadow = {
      getElementById(id) {
        if (id === 'tp-discord-forum-title-toggle') return this._toggle;
        return null;
      },
      _toggle: { checked: false }
    };
    syncUiControl('DISCORD_FORUM_TITLE', true, {}, shadow);
    assert.equal(shadow._toggle.checked, true);
    syncUiControl('DISCORD_FORUM_TITLE', false, {}, shadow);
    assert.equal(shadow._toggle.checked, false);
  });

  it('sanitizes CACHE_MEMORY_LIMIT (100..5000, default 2000)', () => {
    assert.equal(DEFAULTS.CACHE_MEMORY_LIMIT, 2000);
    assert.equal(sanitizeConfigValue('CACHE_MEMORY_LIMIT', 50), 100);
    assert.equal(sanitizeConfigValue('CACHE_MEMORY_LIMIT', 750), 750);
    assert.equal(sanitizeConfigValue('CACHE_MEMORY_LIMIT', 9000), 5000);
    assert.equal(sanitizeConfigValue('CACHE_MEMORY_LIMIT', 'invalid'), 2000);
  });

  it('sanitizes CACHE_DISK_LIMIT (100..5000, default 2000)', () => {
    assert.equal(DEFAULTS.CACHE_DISK_LIMIT, 2000);
    assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 20), 100);
    assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 450), 450);
    assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 9000), 5000);
    assert.equal(sanitizeConfigValue('CACHE_DISK_LIMIT', 'invalid'), 2000);
  });

  it('syncUiControl synchronizes CACHE_MEMORY_LIMIT and CACHE_DISK_LIMIT inputs', () => {
    const elements = {};
    const shadow = {
      getElementById(id) {
        if (!elements[id]) elements[id] = { value: null };
        return elements[id];
      }
    };
    syncUiControl('CACHE_MEMORY_LIMIT', 750, {}, shadow);
    assert.equal(elements['tp-cache-memory-range'].value, 750);
    assert.equal(elements['tp-cache-memory-val'].value, 750);

    syncUiControl('CACHE_DISK_LIMIT', 450, {}, shadow);
    assert.equal(elements['tp-cache-disk-range'].value, 450);
    assert.equal(elements['tp-cache-disk-val'].value, 450);
  });

  it('sanitizes TAVILY_SEARCH_DEPTH and TAVILY_MAX_RESULTS', () => {
    assert.equal(DEFAULTS.TAVILY_SEARCH_DEPTH, 'basic');
    assert.equal(DEFAULTS.TAVILY_MAX_RESULTS, 5);
    assert.equal(sanitizeConfigValue('TAVILY_SEARCH_DEPTH', 'advanced'), 'advanced');
    assert.equal(sanitizeConfigValue('TAVILY_SEARCH_DEPTH', 'invalid'), 'basic');
    assert.equal(sanitizeConfigValue('TAVILY_MAX_RESULTS', 8), 8);
    assert.equal(sanitizeConfigValue('TAVILY_MAX_RESULTS', 0), 1);
    assert.equal(sanitizeConfigValue('TAVILY_MAX_RESULTS', 50), 10);
    assert.equal(sanitizeConfigValue('TAVILY_MAX_RESULTS', 'not-a-num'), 5);
  });

  it('syncUiControl synchronizes Tavily parameters in shadow DOM', () => {
    const elements = {};
    const shadow = {
      getElementById(id) {
        if (!elements[id]) elements[id] = { value: null };
        return elements[id];
      }
    };
    syncUiControl('TAVILY_SEARCH_DEPTH', 'advanced', {}, shadow);
    assert.equal(elements['tp-tavily-search-depth'].value, 'advanced');

    syncUiControl('TAVILY_MAX_RESULTS', 8, {}, shadow);
    assert.equal(elements['tp-tavily-max-results'].value, '8');
  });

  it('sanitizes HEATMAP_ENABLED and syncs toolbar button across 3 states', () => {
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', true), true);
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', 'verified'), 'verified');
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', false), false);
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', 'false'), false);
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', 'off'), false);
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', 'all'), true);
    assert.equal(sanitizeConfigValue('HEATMAP_ENABLED', 'unknown'), true);

    const heatBtn = {
      className: '',
      classList: {
        toggle(cls, force) {
          const classes = new Set(heatBtn.className.split(' ').filter(Boolean));
          if (force) classes.add(cls); else classes.delete(cls);
          heatBtn.className = Array.from(classes).join(' ');
        },
        contains(cls) {
          return heatBtn.className.split(' ').includes(cls);
        }
      },
      attributes: {},
      setAttribute(k, v) { heatBtn.attributes[k] = String(v); },
      getAttribute(k) { return heatBtn.attributes[k]; },
      textContent: '',
      title: ''
    };
    const bar = {
      querySelector(sel) {
        if (sel === '#tp-bar-heat-btn') return heatBtn;
        return null;
      }
    };

    // 1. All
    syncUiControl('HEATMAP_ENABLED', true, { bar });
    assert.equal(heatBtn.classList.contains('tp-active'), true);
    assert.equal(heatBtn.classList.contains('tp-heat-verified'), false);
    assert.equal(heatBtn.getAttribute('data-heatmap-state'), 'all');
    assert.equal(heatBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(heatBtn.textContent, '🔥 Heatmap');

    // 2. Verified only
    syncUiControl('HEATMAP_ENABLED', 'verified', { bar });
    assert.equal(heatBtn.classList.contains('tp-active'), true);
    assert.equal(heatBtn.classList.contains('tp-heat-verified'), true);
    assert.equal(heatBtn.getAttribute('data-heatmap-state'), 'verified');
    assert.equal(heatBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(heatBtn.textContent, '🔥 Heatmap (Geprüft)');

    // 3. Off
    syncUiControl('HEATMAP_ENABLED', false, { bar });
    assert.equal(heatBtn.classList.contains('tp-active'), false);
    assert.equal(heatBtn.classList.contains('tp-heat-verified'), false);
    assert.equal(heatBtn.getAttribute('data-heatmap-state'), 'off');
    assert.equal(heatBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(heatBtn.textContent, '🔥 Heatmap');
  });

  it('sanitizes FILTER_PRICE_* and FILTER_SAVINGS_* settings and registers them in FILTER_CYCLE', () => {
    assert.equal(DEFAULTS.FILTER_PRICE_ENABLED, false);
    assert.equal(DEFAULTS.FILTER_PRICE_MIN, 0);
    assert.equal(DEFAULTS.FILTER_PRICE_MAX, 0);
    assert.equal(DEFAULTS.FILTER_PRICE_MODE, 'dim');
    assert.equal(DEFAULTS.FILTER_SAVINGS_ENABLED, false);
    assert.equal(DEFAULTS.FILTER_SAVINGS_MIN, 0);
    assert.equal(DEFAULTS.FILTER_SAVINGS_MODE, 'dim');

    assert.equal(sanitizeConfigValue('FILTER_PRICE_MIN', 49.90), 49.90);
    assert.equal(sanitizeConfigValue('FILTER_PRICE_MIN', -10), 0);
    assert.equal(sanitizeConfigValue('FILTER_PRICE_MAX', '500'), 500);
    assert.equal(sanitizeConfigValue('FILTER_SAVINGS_MIN', 20), 20);
    assert.equal(sanitizeConfigValue('FILTER_SAVINGS_MODE', 'hide'), 'hide');
    assert.equal(sanitizeConfigValue('FILTER_SAVINGS_MODE', 'invalid'), 'dim');

    assert.ok('FILTER_PRICE_MODE' in FILTER_CYCLE);
    assert.ok('FILTER_SAVINGS_MODE' in FILTER_CYCLE);
  });

  it('keeps DISCORD_CHANNELS secret and sanitizes channel items', () => {
    assert.ok(SECRET_KEYS.has('DISCORD_CHANNELS'));
    assert.ok(SECRET_KEYS.has('DISCORD_WEBHOOK_URL'));

    assert.deepEqual(sanitizeChannels(null), []);
    assert.deepEqual(sanitizeChannels('not-array'), []);

    const raw = [
      { id: 'c1', name: '  Deals  ', url: 'https://discord.com/api/webhooks/1/abc  ' },
      { id: '', name: '', url: 'https://discord.com/api/webhooks/2/def' },
      null,
      'invalid'
    ];
    const cleaned = sanitizeChannels(raw);
    assert.equal(cleaned.length, 2);
    assert.deepEqual(cleaned[0], { id: 'c1', name: 'Deals', url: 'https://discord.com/api/webhooks/1/abc' });
    assert.equal(cleaned[1].name, 'Kanal 2');
    assert.equal(cleaned[1].url, 'https://discord.com/api/webhooks/2/def');
    assert.ok(cleaned[1].id.startsWith('ch_'));
  });

  it('aligns SETTING_SCHEMA defaults with DEFAULTS for all schema keys', () => {
    for (const [key, schema] of Object.entries(SETTING_SCHEMA)) {
      if (schema && 'default' in schema && key in DEFAULTS) {
        assert.deepEqual(schema.default, DEFAULTS[key], `mismatched default for ${key}`);
      }
    }
  });

  describe('RESET_GROUPS schema & invariants', () => {
    it('defines exactly the 9 expected functional groups', () => {
      const expected = ['display', 'review', 'batch', 'deals', 'filter', 'alarm', 'discord', 'weights', 'cache'];
      assert.deepEqual(Object.keys(RESET_GROUPS), expected);
    });

    it('ensures every group has a non-empty label and non-empty keys array', () => {
      for (const [groupId, group] of Object.entries(RESET_GROUPS)) {
        assert.ok(typeof group.label === 'string' && group.label.trim().length > 0, `${groupId} missing label`);
        assert.ok(Array.isArray(group.keys) && group.keys.length > 0, `${groupId} missing keys array`);
      }
    });

    it('ensures every key in every group belongs to DEFAULTS', () => {
      for (const [groupId, group] of Object.entries(RESET_GROUPS)) {
        for (const key of group.keys) {
          assert.ok(key in DEFAULTS, `Key ${key} in group ${groupId} is not present in DEFAULTS`);
        }
      }
    });

    it('ensures no secret key is ever included in any reset group', () => {
      for (const [groupId, group] of Object.entries(RESET_GROUPS)) {
        for (const key of group.keys) {
          assert.ok(!SECRET_KEYS.has(key), `Secret key ${key} must not be present in reset group ${groupId}`);
        }
      }
    });
  });

  describe('clampIntensity01 & syncUiControl without shadow', () => {
    it('clampIntensity01 returns 1.0 for NaN/non-finite inputs', async () => {
      const { clampIntensity01 } = await import('../../src/state/config.js');
      assert.equal(clampIntensity01(NaN), 1.0);
      assert.equal(clampIntensity01('abc'), 1.0);
      assert.equal(clampIntensity01(Infinity), 1.0);
      assert.equal(clampIntensity01(0.1), 0.2);
      assert.equal(clampIntensity01(2.5), 1.0);
      assert.equal(clampIntensity01('0.6'), 0.6);
    });

    it('syncUiControl updates toolbar horizon label even when shadow is null and barRange is focused', () => {
      const barRange = { value: '0' };
      const barLabel = { textContent: '', title: '' };
      const prevDoc = globalThis.document;
      globalThis.document = {
        activeElement: barRange,
        getElementById: (id) => (id === 'tp-bar-horizon-range' ? barRange : id === 'tp-bar-horizon-label' ? barLabel : null),
      };
      try {
        syncUiControl('BESTPREISE_MEDIAN_HORIZON_DAYS', 90, {}, null);
        assert.equal(barRange.value, '0'); // skipped while focused
        assert.notEqual(barLabel.textContent, ''); // label still updates while dragging
      } finally {
        globalThis.document = prevDoc;
      }
    });
  });

  describe('OpenRouter & Batch config keys', () => {
    it('keeps OPENROUTER_API_KEY in SECRET_KEYS and out of localStorage', () => {
      const gmStore = {};
      const lsStore = {};
      const prevGet = globalThis.GM_getValue;
      const prevSet = globalThis.GM_setValue;
      const prevLS = globalThis.localStorage;
      globalThis.GM_getValue = k => gmStore[k];
      globalThis.GM_setValue = (k, v) => { gmStore[k] = v; };
      globalThis.localStorage = { getItem: k => lsStore[k] ?? null, setItem: (k, v) => { lsStore[k] = String(v); }, removeItem: k => { delete lsStore[k]; } };
      try {
        assert.ok(SECRET_KEYS.has('OPENROUTER_API_KEY'));
        _setValue('OPENROUTER_API_KEY', 'sk-or-secret');
        assert.equal(gmStore['OPENROUTER_API_KEY'], 'sk-or-secret');
        assert.equal(lsStore['tp_suite_v2_OPENROUTER_API_KEY'], undefined);
      } finally {
        if (prevGet === undefined) delete globalThis.GM_getValue; else globalThis.GM_getValue = prevGet;
        if (prevSet === undefined) delete globalThis.GM_setValue; else globalThis.GM_setValue = prevSet;
        if (prevLS === undefined) delete globalThis.localStorage; else globalThis.localStorage = prevLS;
      }
    });

    it('sanitizes batch & OpenRouter settings within schema bounds', () => {
      assert.equal(sanitizeConfigValue('BATCH_CONFIRM_THRESHOLD', 0), 1);
      assert.equal(sanitizeConfigValue('BATCH_CONFIRM_THRESHOLD', 150), 100);
      assert.equal(sanitizeConfigValue('BATCH_CONFIRM_THRESHOLD', 25), 25);
      assert.equal(sanitizeConfigValue('BATCH_SCOPE_DEFAULT', 'deals'), 'deals');
      assert.equal(sanitizeConfigValue('BATCH_SCOPE_DEFAULT', 'bogus'), 'non-dimmed');
      assert.equal(sanitizeConfigValue('OPENROUTER_SEARCH_ENGINE', 'exa'), 'exa');
      assert.equal(sanitizeConfigValue('OPENROUTER_SEARCH_ENGINE', 'nope'), 'auto');
      assert.equal(sanitizeConfigValue('BATCH_COMPARE_PROMPT', 'Custom {anzahl} Deals:'), 'Custom {anzahl} Deals:');
      assert.equal(sanitizeConfigValue('BATCH_COMPARE_ITEM_TEMPLATE', '{nr}. {titel} | {preis}'), '{nr}. {titel} | {preis}');
      assert.ok(RESET_GROUPS.review.keys.includes('BATCH_COMPARE_PROMPT'));
      assert.ok(RESET_GROUPS.review.keys.includes('BATCH_COMPARE_ITEM_TEMPLATE'));
      assert.equal(sanitizeReviewKeyword('x'.repeat(300)).length, 300);
      assert.equal(sanitizeReviewKeyword('x'.repeat(600)).length, 500);
    });

    it('sanitizes and normalizes HEATMAP_SCALE_MIN and HEATMAP_SCALE_MAX within bounds and span', async () => {
      const { normalizeHeatmapScale, heatmapTooltipText, PAGE_SCOPED_KEYS } = await import('../../src/state/config.js');
      assert.equal(DEFAULTS.HEATMAP_SCALE_MIN, 0);
      assert.equal(DEFAULTS.HEATMAP_SCALE_MAX, 50);
      assert.equal(sanitizeConfigValue('HEATMAP_SCALE_MIN', -10), 0);
      assert.equal(sanitizeConfigValue('HEATMAP_SCALE_MIN', 99), 95);
      assert.equal(sanitizeConfigValue('HEATMAP_SCALE_MAX', 1), 5);
      assert.equal(sanitizeConfigValue('HEATMAP_SCALE_MAX', 140), 100);
      assert.deepEqual(normalizeHeatmapScale(10, 50), { min: 10, max: 50 });
      assert.deepEqual(normalizeHeatmapScale(40, 40), { min: 40, max: 45 });
      assert.deepEqual(normalizeHeatmapScale(98, 99), { min: 95, max: 100 });
      assert.deepEqual(normalizeHeatmapScale(NaN, NaN), { min: 0, max: 50 });
      assert.ok(heatmapTooltipText(10, 60).includes('10%–60%'));
      assert.ok(PAGE_SCOPED_KEYS.has('HEATMAP_SCALE_MIN'));
      assert.ok(PAGE_SCOPED_KEYS.has('HEATMAP_SCALE_MAX'));
      assert.ok(RESET_GROUPS.display.keys.includes('HEATMAP_SCALE_MIN'));
      assert.ok(RESET_GROUPS.display.keys.includes('HEATMAP_SCALE_MAX'));
    });

    it('resolves effectiveAiProvider with Tavily backward compatibility', () => {
      assert.equal(effectiveAiProvider({ AI_SEARCH_PROVIDER: 'google', TAVILY_ENABLED: false }), 'google');
      assert.equal(effectiveAiProvider({ AI_SEARCH_PROVIDER: 'google', TAVILY_ENABLED: true }), 'tavily');
      assert.equal(effectiveAiProvider({ AI_SEARCH_PROVIDER: 'openrouter', TAVILY_ENABLED: true }), 'openrouter');
    });

    it('syncUiControl skips preview recompute when opts.silent is true', async () => {
      const { syncUiControl } = await import('../../src/state/config-sync.js');
      const previewEl = { innerHTML: 'keep', textContent: 'keep' };
      const kwInput = { value: '' };
      const shadow = {
        getElementById: id => {
          if (id === 'tp-review-keyword-input') return kwInput;
          if (id === 'tp-review-keyword-preview') return previewEl;
          return null;
        }
      };
      syncUiControl('REVIEW_SEARCH_KEYWORD', 'Test', { silent: true }, shadow);
      assert.equal(kwInput.value, 'Test');
      assert.equal(previewEl.innerHTML, 'keep');
    });

    it('applyConfigBroadcast applies global keys, ignores secrets, and isolates page-scoped keys per profile', async () => {
      const { applyConfigBroadcast, getActiveProfileType } = await import('../../src/state/config.js');
      const prevMinDisc = CONFIG.REAL_DEAL_MIN_DISCOUNT;
      const prevOrKey = CONFIG.OPENROUTER_API_KEY;
      const prevWebhook = CONFIG.DISCORD_WEBHOOK_URL;
      const prevNegEn = CONFIG.FILTER_NEG_ENABLED;
      const prevNegTerms = CONFIG.NEGATIVE_TERMS;
      const prevRemember = CONFIG.FILTER_REMEMBER_PER_PAGE_TYPE;
      const localProfile = getActiveProfileType();
      const otherProfile = localProfile === 'neue' ? 'search' : 'neue';

      try {
        CONFIG.FILTER_REMEMBER_PER_PAGE_TYPE = true;
        CONFIG.FILTER_NEG_ENABLED = false;
        CONFIG.NEGATIVE_TERMS = '';

        // Global key applies; secrets ignored; foreign profile page-scoped keys ignored
        applyConfigBroadcast({
          type: 'config-patch',
          profileType: otherProfile,
          entries: {
            REAL_DEAL_MIN_DISCOUNT: 15,
            OPENROUTER_API_KEY: 'sk-injected',
            DISCORD_WEBHOOK_URL: 'https://discord.com/api/webhooks/evil/1',
            FILTER_NEG_ENABLED: true,
            NEGATIVE_TERMS: 'foreign'
          }
        });

        assert.equal(CONFIG.REAL_DEAL_MIN_DISCOUNT, 15);
        assert.equal(CONFIG.OPENROUTER_API_KEY, prevOrKey);
        assert.equal(CONFIG.DISCORD_WEBHOOK_URL, prevWebhook);
        assert.equal(CONFIG.FILTER_NEG_ENABLED, false);
        assert.equal(CONFIG.NEGATIVE_TERMS, '');

        // Matching profile applies page-scoped keys
        applyConfigBroadcast({
          type: 'config-patch',
          profileType: localProfile,
          entries: {
            FILTER_NEG_ENABLED: true,
            NEGATIVE_TERMS: 'localTerm'
          }
        });

        assert.equal(CONFIG.FILTER_NEG_ENABLED, true);
        assert.equal(CONFIG.NEGATIVE_TERMS, 'localTerm');
      } finally {
        CONFIG.REAL_DEAL_MIN_DISCOUNT = prevMinDisc;
        CONFIG.OPENROUTER_API_KEY = prevOrKey;
        CONFIG.DISCORD_WEBHOOK_URL = prevWebhook;
        CONFIG.FILTER_NEG_ENABLED = prevNegEn;
        CONFIG.NEGATIVE_TERMS = prevNegTerms;
        CONFIG.FILTER_REMEMBER_PER_PAGE_TYPE = prevRemember;
      }
    });

    it('updateConfig/updateConfigs broadcast once without echoing back from applyConfigBroadcast', async () => {
      const posted = [];
      const origWindow = globalThis.window;
      const origBC = globalThis.BroadcastChannel;
      globalThis.window = globalThis.window || {};
      globalThis.BroadcastChannel = class StubBroadcastChannel {
        constructor(name) { this.name = name; }
        postMessage(msg) { posted.push(msg); }
        unref() {}
      };

      const { updateConfig, updateConfigs, applyConfigBroadcast } = await import('../../src/state/config.js');
      const prevMinDisc = CONFIG.REAL_DEAL_MIN_DISCOUNT;
      const prevOpacity = CONFIG.DIM_OPACITY;
      const prevNeg = CONFIG.NEGATIVE_TERMS;
      try {
        updateConfig('REAL_DEAL_MIN_DISCOUNT', 10, { skipRender: true, skipUiSync: true });
        assert.equal(posted.length, 1);
        assert.deepEqual(posted[0].entries, { REAL_DEAL_MIN_DISCOUNT: 10 });

        updateConfigs({ DIM_OPACITY: 0.4, NEGATIVE_TERMS: 'batchSync', OPENROUTER_API_KEY: 'sk-secret' }, { skipRender: true, skipUiSync: true });
        assert.equal(posted.length, 2);
        assert.deepEqual(posted[1].entries, { DIM_OPACITY: 0.4, NEGATIVE_TERMS: 'batchSync' });
        assert.equal('OPENROUTER_API_KEY' in posted[1].entries, false);

        const countBeforeApply = posted.length;
        applyConfigBroadcast({ type: 'config-patch', entries: { REAL_DEAL_MIN_DISCOUNT: 5 } });
        assert.equal(CONFIG.REAL_DEAL_MIN_DISCOUNT, 5);
        assert.equal(posted.length, countBeforeApply);
      } finally {
        CONFIG.REAL_DEAL_MIN_DISCOUNT = prevMinDisc;
        CONFIG.DIM_OPACITY = prevOpacity;
        CONFIG.NEGATIVE_TERMS = prevNeg;
        if (origWindow === undefined) delete globalThis.window; else globalThis.window = origWindow;
        if (origBC === undefined) delete globalThis.BroadcastChannel; else globalThis.BroadcastChannel = origBC;
      }
    });
  });
});

