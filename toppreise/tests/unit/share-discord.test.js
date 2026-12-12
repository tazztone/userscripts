import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  isDiscordWebhookUrl,
  withLivePrice,
  renderSparklinePng,
  postDealToDiscord,
  postDealImageToDiscord,
  buildThreadName,
  isForumThreadError,
  discordForumFlagKey,
  fetchImageBlob,
  fetchCachedImageBlob,
  clearImageBlobCache,
  evictCachedImageBlob,
  productImageFilename,
} from '../../src/features/share-discord.js';
import {
  commentOverflows,
  formatDealMessage,
  forumRecipeFor,
  renderLayout,
  validateLayoutRecipe,
  getLayoutRecipeNotice,
  renderDiscordMarkdownPreview,
  layoutOverLimitSuffix,
  DEFAULT_LAYOUT,
  resolveShareFields,
  escapeDiscordMarkdown,
  cleanCommentUrl,
  formatCommentLinks,
  formatCommentPrefix,
  splitDiscordChunks,
} from '../../src/features/discord-recipe.js';
import {
  extractShareData,
  extractDealer,
  extractDealerUrl,
  parseJsonLdOffer,
  jsonLdOfferTotal,
  parseDealerRows,
  parseProductOffers,
  pickCheapestOffer,
  fetchProductInfo,
} from '../../src/page/product-offers.js';
import { buildKeepaUrl } from '../../src/ui/sparkline.js';

const HOOK = 'https://discord.com/api/webhooks/123456789012345678/abcDEF123_token-xyz';
const PRODUCT_URL = 'https://www.toppreise.ch/preisvergleich/Maeuse/x-p830749';
const DEALER_URL = 'https://www.toppreise.ch/ext_d-aUS0';

describe('isDiscordWebhookUrl', () => {
  it('accepts standard + ptb/canary webhook URLs', () => {
    assert.equal(isDiscordWebhookUrl(HOOK), true);
    assert.equal(isDiscordWebhookUrl('https://ptb.discord.com/api/webhooks/1/tok'), true);
    assert.equal(isDiscordWebhookUrl('https://canary.discord.com/api/webhooks/1/tok'), true);
    assert.equal(isDiscordWebhookUrl(`${HOOK}?wait=true`), true);
  });

  it('rejects garbage, wrong hosts and non-strings', () => {
    assert.equal(isDiscordWebhookUrl(''), false);
    assert.equal(isDiscordWebhookUrl('https://discord.com/channels/1/2'), false);
    assert.equal(isDiscordWebhookUrl('http://discord.com/api/webhooks/1/tok'), false);
    assert.equal(isDiscordWebhookUrl('https://evil.com/api/webhooks/1/tok'), false);
    assert.equal(isDiscordWebhookUrl(`${HOOK} with spaces`), false);
    assert.equal(isDiscordWebhookUrl(`${HOOK}<script>`), false);
    assert.equal(isDiscordWebhookUrl(null), false);
    assert.equal(isDiscordWebhookUrl(undefined), false);
  });
});


describe('withLivePrice', () => {
  it('appends the live card price as the final point', () => {
    const ts = [[1700000000, 25.90], [1700100000, 40.00]];
    const out = withLivePrice(ts, 18.59);
    assert.equal(out.length, 3);
    assert.equal(out[2][1], 18.59);
    assert.equal(ts.length, 2); // never mutates
  });

  it('passes through invalid, empty, or unchanged series', () => {
    assert.equal(withLivePrice(null, 18.59), null);
    assert.deepEqual(withLivePrice([], 18.59), []);
    const ts0 = [[1, 10]];
    assert.equal(withLivePrice(ts0, 0), ts0);
    assert.equal(withLivePrice(ts0, -5), ts0);
    const ts = [[1700000000, 18.59]];
    assert.equal(withLivePrice(ts, 18.59), ts); // already current, no duplicate
  });

  it('prevents duplicate tail points caused by float precision quirks', () => {
    const tsFloat = [[1700000000, 19.90]];
    // 19.900000000002 or arithmetic float rounding to same cents
    assert.equal(withLivePrice(tsFloat, 19.900000000002), tsFloat);
    const tsMath = [[1700000000, 0.3]];
    assert.equal(withLivePrice(tsMath, 0.1 + 0.2), tsMath);
    // Malformed point in series does not throw
    const tsMalformed = [[1700000000, null]];
    const out = withLivePrice(tsMalformed, 25.00);
    assert.equal(out.length, 2);
  });
});


describe('formatDealMessage', () => {
  it('sizes hierarchy: ## title link, # price, -# dealer, fused history, bare link last', () => {
    const msg = formatDealMessage({
      title: 'HyperX Pulsefire Fuse',
      url: PRODUCT_URL,
      priceText: 'CHF 31.90',
      dealer: 'Digitec',
      dealerUrl: 'https://www.toppreise.ch/ext_d-aUS0',
      offerCount: 3,
      prevLowText: 'CHF 44.95',
      prevLowPct: 29,
      medianText: 'Ø-Preis (1J): CHF 54.05',
      medianPct: 41
    });
    assert.deepEqual(msg.split('\n'), [
      `## [HyperX Pulsefire Fuse](${PRODUCT_URL})`,
      '# 💰 CHF 31.90',
      '# 🏬 [Digitec](https://www.toppreise.ch/ext_d-aUS0) +3',
      '📉 **CHF 44.95** **-29%**',
      '📈 Ø-Preis (1J): **CHF 54.05** **-41%**',
      PRODUCT_URL
    ]);
  });

  it('falls back to plain dealer name without dealerUrl', () => {
    const msg = formatDealMessage({ title: 'Belkin Test', url: PRODUCT_URL, priceText: 'CHF 16.95', dealer: 'Digitec', offerCount: 0, spark: '', prevLowText: '', medianText: '' });
    assert.ok(msg.includes('# 🏬 Digitec'));
    assert.ok(!msg.includes('[Digitec]('));
  });

  it('omits percentages at/above reference and empty rows, never truncates the link', () => {
    const msg = formatDealMessage({ title: 'Belkin Test', url: PRODUCT_URL, priceText: 'CHF 16.95', dealer: '', offerCount: 0, spark: '', prevLowText: 'CHF 10.00', prevLowPct: 0, medianText: '', medianPct: 0 });
    assert.ok(msg.includes('# 💰 CHF 16.95'));
    assert.ok(msg.includes('📉 **CHF 10.00**'));
    assert.ok(!msg.includes('%'));
  });

  it('omits empty rows and never truncates the link', () => {
    const msg = formatDealMessage({ title: 'x'.repeat(500), url: PRODUCT_URL, priceText: '', dealer: '', offerCount: 0, spark: '', prevLowText: '', medianText: '', suppressProductEmbed: true });
    assert.ok(!msg.includes('🔥'));
    assert.ok(msg.includes(`](${`<${PRODUCT_URL}>`})`));
    assert.ok(msg.length <= 2000);
    assert.equal(msg.split('\n').length, 1);
  });

  it('suppresses each link preview independently via angle brackets', () => {
    const base = { title: 'Belkin Test', url: PRODUCT_URL, priceText: 'CHF 16.95', dealer: 'Digitec', dealerUrl: DEALER_URL, offerCount: 0, spark: '', prevLowText: '', medianText: '' };
    const neither = formatDealMessage(base);
    assert.ok(neither.endsWith(PRODUCT_URL));
    assert.ok(neither.includes(`# 🏬 [Digitec](${DEALER_URL})`));
    assert.ok(!neither.includes('<'));
    const dealerOnly = formatDealMessage({ ...base, suppressDealerEmbed: true });
    assert.ok(dealerOnly.includes(`](<${DEALER_URL}>)`));
    assert.ok(dealerOnly.endsWith(PRODUCT_URL));
    const productOnly = formatDealMessage({ ...base, suppressProductEmbed: true });
    assert.ok(productOnly.includes(`## [Belkin Test](<${PRODUCT_URL}>)`));
    assert.ok(!productOnly.split('\n').some(l => l === PRODUCT_URL || l === `<${PRODUCT_URL}>`));
    assert.ok(productOnly.endsWith(`# 🏬 [Digitec](${DEALER_URL})`));
    const both = formatDealMessage({ ...base, suppressDealerEmbed: true, suppressProductEmbed: true });
    assert.ok(both.includes(`](<${DEALER_URL}>)`));
    assert.ok(both.includes(`## [Belkin Test](<${PRODUCT_URL}>)`));
    assert.ok(!both.split('\n').some(l => l === PRODUCT_URL || l === `<${PRODUCT_URL}>`));
    const long = formatDealMessage({ ...base, title: 'x'.repeat(500), suppressDealerEmbed: true, suppressProductEmbed: true });
    assert.ok(!long.split('\n').some(l => l === PRODUCT_URL || l === `<${PRODUCT_URL}>`));
    assert.ok(long.length <= 2000);
  });
});


describe('resolveShareFields', () => {
  // PHILIPS case from the deals channel: 271.38 vs Bisher 387.00 / Ø 403.00.
  const stats = { tiefstpreis: 271.38, previousLow: 387.00, isNewAllTimeLow: true, medianPrice: 403.00, horizonDays: 365 };

  it('maps record discount to Bisher and median discount to Ø-Preis (never swapped)', () => {
    assert.deepEqual(resolveShareFields(271.38, stats), {
      prevLowText: 'CHF 387.00',
      prevLowPct: 30,
      medianText: 'Ø-Preis (1J): CHF 403.00',
      medianPct: 33
    });
  });

  it('renders end to end with one percentage per reference line', () => {
    const msg = formatDealMessage({
      title: 'PHILIPS 5000 Series 34E1C5600AM',
      url: PRODUCT_URL,
      priceText: 'CHF 271.38',
      dealer: '',
      offerCount: 4,
      spark: '',
      ...resolveShareFields(271.38, stats)
    });
    assert.deepEqual(msg.split('\n'), [
      `## [PHILIPS 5000 Series 34E1C5600AM](${PRODUCT_URL})`,
      '# 💰 CHF 271.38',
      '# +4',
      '📉 **CHF 387.00** **-30%**',
      '📈 Ø-Preis (1J): **CHF 403.00** **-33%**',
      PRODUCT_URL
    ]);
  });

  it('posts five lines on the default caller path (both previews suppressed)', () => {
    const msg = formatDealMessage({
      title: 'Belkin Test',
      url: PRODUCT_URL,
      priceText: 'CHF 16.95',
      dealer: 'Digitec',
      dealerUrl: DEALER_URL,
      offerCount: 2,
      spark: '',
      prevLowText: 'CHF 10.00',
      prevLowPct: 5,
      medianText: 'Ø-Preis (1J): CHF 20.00',
      medianPct: 10,
      suppressDealerEmbed: true,
      suppressProductEmbed: true
    });
    assert.deepEqual(msg.split('\n'), [
      `## [Belkin Test](<${PRODUCT_URL}>)`,
      '# 💰 CHF 16.95',
      `# 🏬 [Digitec](<${DEALER_URL}>) +2`,
      '📉 **CHF 10.00** **-5%**',
      '📈 Ø-Preis (1J): **CHF 20.00** **-10%**'
    ]);
  });

  it('hides reference lines at/above the card price', () => {
    assert.deepEqual(resolveShareFields(500, stats), {
      prevLowText: '',
      prevLowPct: 0,
      medianText: '',
      medianPct: 0
    });
  });
});


describe('extractShareData / extractDealer', () => {
  const stubCard = () => {
    const els = {};
    const lists = {};
    return {
      tagName: 'DIV',
      querySelector: sel => els[sel] || null,
      querySelectorAll: sel => lists[sel] || [],
      __set: (sel, el) => { els[sel] = el; },
      __setAll: (sel, arr) => { lists[sel] = arr; }
    };
  };

  it('reads title, absolutizes relative links, tolerates missing nodes', () => {
    const card = stubCard();
    card.__set('.product-name a:not([class*="tp-"])', { textContent: '  Beamer  ' });
    card.__set('a[href*="/preisvergleich/"]', { getAttribute: () => '/preisvergleich/Beamer/x-p9' });
    globalThis.location = { href: 'https://www.toppreise.ch/neue-toppreise' };
    const { title, url } = extractShareData(card);
    assert.equal(title, 'Beamer');
    assert.equal(url, 'https://www.toppreise.ch/preisvergleich/Beamer/x-p9');
    delete globalThis.location;
    assert.deepEqual(extractShareData(null), { title: '', url: '', imageUrl: '' });
  });

  it('prioritizes H1 headings over generic links and ignores PriceSwitch links', () => {
    const card = stubCard();
    card.__set('.Plugin_ProductHeading h1', { textContent: '  CHERRY Stream Ultimate  ' });
    card.__set('.product-name a[href*="/preisvergleich/"]:not([title="Preisalarm"]):not([href*="infomail"])', {
      getAttribute: () => '/preisvergleich/Tastaturen/CHERRY-Stream-Ultimate-p1183561'
    });
    const { title, url } = extractShareData(card);
    assert.equal(title, 'CHERRY Stream Ultimate');
    assert.equal(url, 'https://www.toppreise.ch/preisvergleich/Tastaturen/CHERRY-Stream-Ultimate-p1183561');
  });

  it('picks the card product image, empty when absent', () => {
    const card = stubCard();
    card.__set('.product-image img', { src: 'https://img/u.jpg' });
    assert.equal(extractShareData(card).imageUrl, 'https://img/u.jpg');
    assert.equal(extractShareData(stubCard()).imageUrl, '');
  });

  it('prefers data-src, absolutizes relative src, skips data: URLs', () => {
    globalThis.location = { href: 'https://www.toppreise.ch/neue-toppreise' };
    try {
      const lazy = stubCard();
      lazy.__set('.product-image img', { src: '', getAttribute: n => n === 'data-src' ? 'https://img/lazy.jpg' : null });
      assert.equal(extractShareData(lazy).imageUrl, 'https://img/lazy.jpg');
      const rel = stubCard();
      rel.__set('.product-image img', { src: '/images/u.jpg' });
      assert.equal(extractShareData(rel).imageUrl, 'https://www.toppreise.ch/images/u.jpg');
      const inline = stubCard();
      inline.__set('.product-image img', { src: 'data:image/gif;base64,R0lGOD' });
      assert.equal(extractShareData(inline).imageUrl, '');
    } finally {
      delete globalThis.location;
    }
  });

  it('ignores .image "Top Deal" link before .product-name a in mixedBrowsingList cards', () => {
    const card = {
      tagName: 'DIV',
      querySelector: sel => {
        if (sel === '.product-name a:not([class*="tp-"])') return { textContent: '  Sony WH-1000XM5  ' };
        if (sel === '.product-name a[href*="/preisvergleich/"]:not([title="Preisalarm"]):not([href*="infomail"])') {
          return { getAttribute: () => '/preisvergleich/Kopfhoerer/Sony-WH-1000XM5-p700001' };
        }
        if (sel === '.image img') return { src: 'https://www.toppreise.ch/img/sony.jpg' };
        if (sel.includes('a[href*="/preisvergleich/"]')) {
          return { textContent: 'Top Deal', getAttribute: () => '/preisvergleich/Kopfhoerer/Sony-WH-1000XM5-p700001' };
        }
        return null;
      },
    };
    const res = extractShareData(card);
    assert.equal(res.title, 'Sony WH-1000XM5');
    assert.equal(res.url, 'https://www.toppreise.ch/preisvergleich/Kopfhoerer/Sony-WH-1000XM5-p700001');
    assert.equal(res.imageUrl, 'https://www.toppreise.ch/img/sony.jpg');
  });

  it('reads the cheapest dealer row title, empty when absent', () => {
    const row = (title, productPrice) => ({
      querySelector: sel => sel === '.title' ? { textContent: title }
        : sel === '.productPrice .Plugin_Price' ? { textContent: productPrice } : null
    });
    const card = stubCard();
    card.__setAll('.Plugin_DealerRelProdPriceInfo', [row('\n Teuer \n', 'CHF 99.00'), row('\n Digitec \n', 'CHF 31.90')]);
    assert.equal(extractDealer(card), 'Digitec');
    assert.equal(extractDealer(stubCard()), '');
    const noPrice = stubCard();
    noPrice.__setAll('.Plugin_DealerRelProdPriceInfo', [row('\n Erster \n', '')]);
    assert.equal(extractDealer(noPrice), 'Erster');
  });

  it('reads name and link from the same cheapest row', () => {
    const row = (title, productPrice, href) => ({
      querySelector: sel => sel === '.title' ? { textContent: title }
        : sel === '.productPrice .Plugin_Price' ? { textContent: productPrice }
        : sel === 'a[href]' ? { getAttribute: () => href } : null
    });
    const card = stubCard();
    card.__setAll('.Plugin_DealerRelProdPriceInfo', [
      row('Teuer', 'CHF 99.00', '/ext_de?pid=9&did=1&oid=11'),
      row('Digitec', 'CHF 31.90', '/ext_de?pid=9&did=2&oid=22')
    ]);
    globalThis.location = { href: 'https://www.toppreise.ch/katalog/Maeuse' };
    assert.equal(extractDealer(card), 'Digitec');
    assert.equal(extractDealerUrl(card), 'https://www.toppreise.ch/ext_de?pid=9&did=2&oid=22');
    delete globalThis.location;
    assert.equal(extractDealerUrl(stubCard()), '');
  });
  it('drops foreign product URLs and non-https dealer links', () => {
    const card = stubCard();
    card.__set('a[href*="/preisvergleich/"]', { getAttribute: () => 'https://evil.example/preisvergleich/x-p9' });
    assert.equal(extractShareData(card).url, '');
    const card2 = stubCard();
    card2.__set('a[href*="/preisvergleich/"]', { getAttribute: () => 'https://www.toppreise.ch/katalog/Maeuse' });
    assert.equal(extractShareData(card2).url, '');
    const d = stubCard();
    d.__setAll('.Plugin_DealerRelProdPriceInfo', [{
      querySelector: sel => sel === 'a[href]' ? { getAttribute: () => 'http://dealer.example/buy' } : null
    }]);
    assert.equal(extractDealerUrl(d), '');
  });
});


describe('fetchProductInfo', () => {
  afterEach(() => {
    delete globalThis.fetch;
    delete globalThis.DOMParser;
  });

  it('returns empty info without fetch/DOM or for bad URLs', async () => {
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL), { dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
    assert.deepEqual(await fetchProductInfo('not-a-url'), { dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
  });

  it('reads cheapest dealer + loaded-row count from offer blocks', async () => {
    const blk = ({ dealer, product, href }) => ({
      querySelector: sel => {
        if (sel.startsWith('.Plugin_ShopLogo')) return dealer ? { getAttribute: () => dealer } : null;
        if (sel.includes('ext_de')) return href ? { getAttribute: () => href } : null;
        if (sel.includes('productPrice')) return product ? { textContent: ` CHF ${product} ` } : null;
        return null;
      }
    });
    const blocks = [
      blk({ dealer: 'Brack', product: '44.95', href: '/ext_de?pid=9&did=3&oid=33' }),
      blk({ dealer: 'Digitec', product: '31.90', href: '/ext_de?pid=9&did=4&oid=44' }),
    ];
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_Offer' ? blocks : []) };
      }
    };
    // offers = loaded page-1 rows (2); JSON-LD count is absent (totalOffers 0).
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: 'Digitec', offers: 2, dealerUrl: 'https://www.toppreise.ch/ext_de?pid=9&did=4&oid=44', totalOffers: 0 });
  });
  it('returns empty info on HTTP errors', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 404 });
    globalThis.DOMParser = class { parseFromString() { throw new Error('unreachable'); } };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
  });

  it('reads dealer rows (.Plugin_DealerRelProdPriceInfo) with strict cheapest', async () => {
    const row = ({ dealer, product, shipping }) => ({
      querySelector: sel => {
        if (sel === '.title') return dealer ? { textContent: ` ${dealer} ` } : null;
        if (sel.includes('ext_de')) return null;
        if (sel.includes('productPrice')) return product ? { textContent: ` CHF ${product} ` } : null;
        if (sel.includes('shippingPrice')) return shipping ? { textContent: ` CHF ${shipping} ` } : null;
        return null;
      }
    });
    const rows = [
      row({ dealer: 'Brack', product: '44.95' }),
      row({ dealer: 'Digitec', product: '31.90' }),
    ];
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_DealerRelProdPriceInfo' ? rows : []) };
      }
    };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: 'Digitec', offers: 2, dealerUrl: '', totalOffers: 0 });
  });

  it('leaves dealer unknown for title-only rows with no basis price', async () => {
    const rows = [{ querySelector: sel => (sel === '.title' ? { textContent: ' Galaxus ' } : null) }];
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_DealerRelProdPriceInfo' ? rows : []) };
      }
    };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: '', offers: 1, dealerUrl: '', totalOffers: 0 });
  });

  it('never uses the other basis for name/link when the card basis has no price', async () => {
    const row = (dealer, product, href) => ({
      querySelector: sel => {
        if (sel === '.title') return { textContent: ` ${dealer} ` };
        if (sel.includes('ext_de')) return href ? { getAttribute: () => href } : null;
        if (sel.includes('productPrice')) return product ? { textContent: ` CHF ${product} ` } : null;
        return null;
      }
    });
    const rows = [
      row('Brack', '44.95', '/ext_de?pid=9&did=3&oid=33'),
      row('Digitec', '31.90', '/ext_de?pid=9&did=4&oid=44'),
    ];
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_DealerRelProdPriceInfo' ? rows : []) };
      }
    };
    // Shipping basis, product-only rows: dealer stays unknown (never the opposite basis).
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50, true), { dealer: '', offers: 2, dealerUrl: '', totalOffers: 0 });
  });
});

describe('parseProductOffers / pickCheapestOffer', () => {
  const block = ({ dealer, product, shipping, href }) => ({
    querySelector: sel => {
      if (sel.startsWith('.Plugin_ShopLogo')) {
        return dealer ? { getAttribute: k => (k === 'alt' || k === 'title' ? dealer : null) } : null;
      }
      if (sel.includes('ext_de')) return href ? { getAttribute: () => href } : null;
      if (sel.includes('productPrice')) return product ? { textContent: ` CHF ${product} ` } : null;
      if (sel.includes('shippingPrice')) return shipping ? { textContent: ` CHF ${shipping} ` } : null;
      return null;
    }
  });
  const doc = blocks => ({ querySelectorAll: sel => (sel === '.Plugin_Offer' ? blocks : []) });

  it('reads dealer + both prices per block, drops empty rows', () => {
    const offers = parseProductOffers(doc([
      block({ dealer: 'Amazon.de', product: '15.23', shipping: '20.48', href: '/ext_de?pid=9&did=1&oid=11' }),
      block({ dealer: '', product: '', shipping: '' }),
    ]));
    assert.deepEqual(offers, [
      { dealer: 'Amazon.de', product: 15.23, shipping: 20.48, url: '/ext_de?pid=9&did=1&oid=11' },
    ]);
    assert.deepEqual(parseProductOffers(doc([])), []);
    assert.deepEqual(parseProductOffers(null), []);
  });

  it('picks the cheapest on the card price basis, order-independent', () => {
    const offers = [
      { dealer: 'Amazon.de', product: 15.23, shipping: 20.48, url: '/ext_de?pid=9&did=1&oid=11' },
      { dealer: 'Galaxus', product: 18.00, shipping: 19.00, url: '/ext_de?pid=9&did=2&oid=22' },
    ];
    assert.deepEqual(pickCheapestOffer(offers, false), { price: 15.23, dealer: 'Amazon.de', url: '/ext_de?pid=9&did=1&oid=11' });
    assert.deepEqual(pickCheapestOffer([...offers].reverse(), true), { price: 19.00, dealer: 'Galaxus', url: '/ext_de?pid=9&did=2&oid=22' });
    assert.equal(pickCheapestOffer([], true), null);
  });

  it('never mixes bases: product-only prices lose on shipping basis', () => {
    const solo = [{ dealer: 'Solo', product: 9.99, shipping: 0, url: '/ext_de?x=1' }];
    assert.deepEqual(pickCheapestOffer(solo, false), { price: 9.99, dealer: 'Solo', url: '/ext_de?x=1' });
    assert.equal(pickCheapestOffer(solo, true), null);
    assert.equal(pickCheapestOffer([{ dealer: 'Zero', product: 0, shipping: 0, url: '' }], false), null);
  });

  it('fetchProductInfo prefers offer blocks over JSON-LD, on card basis', async () => {
    const blocks = [
      block({ dealer: 'Amazon.de', product: '15.23', shipping: '20.48', href: '/ext_de?pid=9&did=1&oid=11' }),
      block({ dealer: 'Galaxus', product: '18.00', shipping: '19.00', href: '/ext_de?pid=9&did=2&oid=22' }),
    ];
    const ld = { textContent: JSON.stringify({ '@type': 'Product', offers: { '@type': 'AggregateOffer', offerCount: 9 } }) };
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() {
        return { querySelectorAll: sel => (sel === '.Plugin_Offer' ? blocks : sel.startsWith('script') ? [ld] : []) };
      }
    };
    try {
      assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50, false), { dealer: 'Amazon.de', offers: 2, dealerUrl: 'https://www.toppreise.ch/ext_de?pid=9&did=1&oid=11', totalOffers: 9 });
      assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50, true), { dealer: 'Galaxus', offers: 2, dealerUrl: 'https://www.toppreise.ch/ext_de?pid=9&did=2&oid=22', totalOffers: 9 });
    } finally {
      delete globalThis.fetch;
      delete globalThis.DOMParser;
    }
  });

  it('fetchProductInfo leaves dealer unknown when the card basis has no price', async () => {
    const blocks = [block({ dealer: 'Solo', product: '9.99', shipping: '', href: '/ext_de?x=1' })];
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html></html>' });
    globalThis.DOMParser = class {
      parseFromString() { return { querySelectorAll: sel => (sel === '.Plugin_Offer' ? blocks : []) }; }
    };
    try {
      assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50, true), { dealer: '', offers: 1, dealerUrl: '', totalOffers: 0 });
    } finally {
      delete globalThis.fetch;
      delete globalThis.DOMParser;
    }
  });
});


describe('parseJsonLdOffer', () => {
  const product = offers => ({ '@context': 'https://schema.org', '@type': 'Product', name: 'x', offers });

  it('picks the cheapest offer seller + count', () => {
    assert.deepEqual(parseJsonLdOffer(product([
      { '@type': 'Offer', price: 44.95, seller: { name: 'Brack' } },
      { '@type': 'Offer', price: 31.90, seller: { name: 'Digitec' } }
    ])), { dealer: 'Digitec', offers: 2, totalOffers: 0 });
  });

  it('finds products inside @graph and wraps single offers', () => {
    assert.deepEqual(
      parseJsonLdOffer({ '@graph': [{ '@type': 'WebSite' }, product({ '@type': 'Offer', price: 10, seller: 'Galaxus' })] }),
      { dealer: 'Galaxus', offers: 1, totalOffers: 0 });
  });

  it('takes the count from AggregateOffer (no sellers), ignores garbage', () => {
    assert.deepEqual(parseJsonLdOffer(product({ '@type': 'AggregateOffer', lowPrice: 5, offerCount: 6 })), { dealer: '', offers: 0, totalOffers: 6 });
    assert.deepEqual(parseJsonLdOffer({ '@type': 'Product' }), { dealer: '', offers: 0, totalOffers: 0 });
    assert.deepEqual(parseJsonLdOffer(null), { dealer: '', offers: 0, totalOffers: 0 });
    assert.deepEqual(parseJsonLdOffer([{ '@type': 'Offer', seller: { name: 'x' } }]), { dealer: '', offers: 0, totalOffers: 0 });
  });

  it('rejects zero/missing/empty prices so +null/+"" never win cheapest', () => {
    assert.deepEqual(parseJsonLdOffer(product([
      { '@type': 'Offer', price: 0, seller: { name: 'Gratis' } },
      { '@type': 'Offer', price: null, seller: { name: 'Nix' } },
      { '@type': 'Offer', price: '', seller: { name: 'Leer' } },
      { '@type': 'Offer', seller: { name: 'Ohne' } },
      { '@type': 'Offer', price: 31.90, seller: { name: 'Digitec' } }
    ])), { dealer: 'Digitec', offers: 5, totalOffers: 0 });
  });
  it('recurses into nested AggregateOffer.offers for the dealer', () => {
    assert.deepEqual(parseJsonLdOffer(product({ '@type': 'AggregateOffer', offerCount: 3, offers: [
      { '@type': 'Offer', price: 44.95, seller: { name: 'Brack' } },
      { '@type': 'Offer', price: 31.90, seller: { name: 'Digitec' } }
    ] })), { dealer: 'Digitec', offers: 2, totalOffers: 3 });
  });

  it('rejects non-finite prices so Infinity never wins cheapest', () => {
    assert.deepEqual(parseJsonLdOffer(product([
      { '@type': 'Offer', price: Infinity, seller: { name: 'Unendlich' } },
      { '@type': 'Offer', price: 31.90, seller: { name: 'Digitec' } }
    ])), { dealer: 'Digitec', offers: 2, totalOffers: 0 });
    assert.deepEqual(parseJsonLdOffer(product([
      { '@type': 'Offer', price: Infinity, seller: { name: 'Unendlich' } }
    ])), { dealer: '', offers: 0, totalOffers: 0 });
  });
});


describe('fetchProductInfo JSON-LD fallback', () => {
  afterEach(() => {
    delete globalThis.fetch;
    delete globalThis.DOMParser;
  });

  const docStub = ({ rows = [], scripts = [] }) => ({
    querySelectorAll: sel => (sel.startsWith('script') ? scripts : sel === '.Plugin_Offer' ? rows : [])
  });
  it('uses JSON-LD when dealer rows are absent (AJAX-rendered)', async () => {
    const ld = { '@type': 'Product', offers: [
      { price: 44.95, seller: { name: 'Brack' } },
      { price: 31.90, seller: { name: 'Digitec' } }
    ] };
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html/>-x' });
    globalThis.DOMParser = class { parseFromString() { return docStub({ scripts: [{ textContent: JSON.stringify(ld) }] }); } };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: 'Digitec', offers: 2, dealerUrl: '', totalOffers: 0 });
  });

  it('keeps JSON-LD count-only under shipping basis (never crowns a winner)', async () => {
    const ld = { '@type': 'Product', offers: [
      { price: 44.95, seller: { name: 'Brack' } },
      { price: 31.90, seller: { name: 'Digitec' } }
    ] };
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html/>-x' });
    globalThis.DOMParser = class { parseFromString() { return docStub({ scripts: [{ textContent: JSON.stringify(ld) }] }); } };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50, true), { dealer: '', offers: 2, dealerUrl: '', totalOffers: 0 });
  });

  it('prefers DOM rows over JSON-LD', async () => {
    const row = {
      querySelector: sel => {
        if (sel.startsWith('.Plugin_ShopLogo')) return { getAttribute: () => 'STEG' };
        if (sel.includes('productPrice')) return { textContent: ' CHF 99.00 ' };
        return null;
      }
    };
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html/>' });
    globalThis.DOMParser = class {
      parseFromString() { return docStub({ rows: [row], scripts: [{ textContent: '{"@type":"Product","offers":[]}' }] }); }
    };
    assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: 'STEG', offers: 1, dealerUrl: '', totalOffers: 0 });
  });

  it('survives corrupt JSON-LD without throwing', async () => {
    globalThis.fetch = async () => ({ ok: true, text: async () => '<html/>' });
    globalThis.DOMParser = class { parseFromString() { return docStub({ scripts: [{ textContent: 'kein json{{' }] }); } };
    const debug = console.debug;
    console.debug = () => {};
    try {
      assert.deepEqual(await fetchProductInfo(PRODUCT_URL, 50), { dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
    } finally { console.debug = debug; }
  });
});


describe('renderSparklinePng', () => {
  it('returns null without DOM', async () => {
    assert.equal(await renderSparklinePng([[1, 100], [2, 50]]), null);
    assert.equal(await renderSparklinePng(null), null);
  });
});


describe('postDealToDiscord', () => {
  afterEach(() => {
    delete globalThis.GM_xmlhttpRequest;
    delete globalThis.fetch;
  });

  it('rejects invalid webhook URLs without any network call', async () => {
    let called = false;
    globalThis.fetch = async () => { called = true; throw new Error('must not be called'); };
    await assert.rejects(postDealToDiscord('not-a-webhook', 'hi'), /Ungültige Webhook-URL/);
    assert.equal(called, false);
  });

  it('POSTs JSON via fetch fallback and resolves on 2xx', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return { ok: true, status: 204 };
    };
    await postDealToDiscord(HOOK, '🔥 deal');
    assert.equal(seen.url, `${HOOK}?wait=true`);
    assert.equal(seen.opts.method, 'POST');
    assert.deepEqual(JSON.parse(seen.opts.body), { content: '🔥 deal', allowed_mentions: { parse: [] } });
  });

  it('rejects on Discord error status', async () => {
    globalThis.fetch = async () => ({ ok: false, status: 429, text: async () => '', headers: undefined });
    await assert.rejects(postDealToDiscord(HOOK, 'hi'), /Discord 429/);
  });

  it('enriches HTTP rejections with status/body/retryAfterMs', async () => {
    globalThis.fetch = async () => ({
      ok: false, status: 429, text: async () => '{"message":"rate limited"}',
      headers: { get: name => (name === 'Retry-After' ? '2' : null) }
    });
    const err = await postDealToDiscord(HOOK, 'hi').then(() => null, e => e);
    assert.match(err.message, /Discord 429/);
    assert.equal(err.status, 429);
    assert.equal(err.body, '{"message":"rate limited"}');
    assert.equal(err.retryAfterMs, 2000);
  });

  it('sets retryAfterMs to 0 on non-429/503 errors even with X-RateLimit-Reset-After', async () => {
    globalThis.fetch = async () => ({
      ok: false, status: 400, text: async () => '{"message":"bad"}',
      headers: { get: name => (name === 'X-RateLimit-Reset-After' ? '12.5' : null) }
    });
    const err = await postDealToDiscord(HOOK, 'hi').then(() => null, e => e);
    assert.equal(err.status, 400);
    assert.equal(err.retryAfterMs, 0);
  });

  it('marks transport failures status 0 without body (ambiguous: never auto-repost)', async () => {
    globalThis.fetch = async () => { throw new Error('offline'); };
    const net = await postDealToDiscord(HOOK, 'hi').then(() => null, e => e);
    assert.match(net.message, /Netzwerkfehler/);
    assert.equal(net.status, 0);
    globalThis.GM_xmlhttpRequest = ({ ontimeout }) => ontimeout();
    const tout = await postDealToDiscord(HOOK, 'hi').then(() => null, e => e);
    assert.match(tout.message, /Timeout/);
    assert.equal(tout.status, 0);
    delete globalThis.GM_xmlhttpRequest;
  });

  it('prefers GM_xmlhttpRequest (CORS-Bypass) when available', async () => {
    let fetchCalled = false;
    globalThis.fetch = async () => { fetchCalled = true; return { ok: true }; };
    globalThis.GM_xmlhttpRequest = ({ onload }) => onload({ status: 200 });
    await postDealToDiscord(HOOK, 'hi');
    assert.equal(fetchCalled, false);
  });

  it('surfaces GM network errors and timeouts', async () => {
    globalThis.GM_xmlhttpRequest = ({ onerror }) => onerror();
    await assert.rejects(postDealToDiscord(HOOK, 'hi'), /Netzwerkfehler/);
    globalThis.GM_xmlhttpRequest = ({ ontimeout }) => ontimeout();
    await assert.rejects(postDealToDiscord(HOOK, 'hi'), /Timeout/);
  });

  it('rejects without any transport', async () => {
    delete globalThis.GM_xmlhttpRequest;
    const realFetch = globalThis.fetch;
    delete globalThis.fetch;
    try {
      await assert.rejects(postDealToDiscord(HOOK, 'hi'), /Kein HTTP-Transport/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('sends content with mention-suppression flags', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return { ok: true, status: 204 };
    };
    await postDealToDiscord(HOOK, '🔥 deal');
    assert.deepEqual(JSON.parse(seen.opts.body), { content: '🔥 deal', allowed_mentions: { parse: [] } });
  });

  it('sends the product image as embed image when passed', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return { ok: true, status: 200 };
    };
    await postDealToDiscord(HOOK, 'hi', { productImageUrl: 'https://img/u.jpg' });
    assert.deepEqual(JSON.parse(seen.opts.body), { content: 'hi', allowed_mentions: { parse: [] }, embeds: [{ image: { url: 'https://img/u.jpg' } }] });
  });

  it('embeds and thread_name coexist', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return { ok: true, status: 200 };
    };
    await postDealToDiscord(HOOK, 'hi', { threadName: 'Deal X', productImageUrl: 'https://img/u.jpg' });
    assert.deepEqual(JSON.parse(seen.opts.body), { content: 'hi', allowed_mentions: { parse: [] }, embeds: [{ image: { url: 'https://img/u.jpg' } }], thread_name: 'Deal X' });
  });
});


describe('postDealImageToDiscord', () => {
  afterEach(() => {
    delete globalThis.GM_xmlhttpRequest;
  });

  it('rejects invalid input without network', async () => {
    await assert.rejects(postDealImageToDiscord('nope', 'hi', new Blob(['x'])), /Ungültige Webhook-URL/);
    await assert.rejects(postDealImageToDiscord(HOOK, 'hi', null), /Ungültige Bilddaten/);
  });

  it('rejects without multipart transport', async () => {
    delete globalThis.GM_xmlhttpRequest;
    const realFetch = globalThis.fetch;
    delete globalThis.fetch;
    try {
      await assert.rejects(postDealImageToDiscord(HOOK, 'hi', new Blob(['x'])), /Kein Multipart-Transport/);
    } finally {
      if (realFetch === undefined) delete globalThis.fetch; else globalThis.fetch = realFetch;
    }
  });

  it('uploads payload_json + file via GM and resolves on 2xx', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, '🔥 deal', new Blob(['png'], { type: 'image/png' }));
    assert.equal(seen.method, 'POST');
    assert.equal(seen.url, `${HOOK}?wait=true`);
    assert.ok(seen.data instanceof FormData);
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: '🔥 deal', allowed_mentions: { parse: [] } });
    assert.ok(seen.data.get('file') instanceof Blob);
  });

  it('falls back to fetch multipart when GM is unavailable', async () => {
    delete globalThis.GM_xmlhttpRequest;
    const realFetch = globalThis.fetch;
    let seen = null;
    globalThis.fetch = async (url, opts) => { seen = { url, opts }; return { ok: true }; };
    try {
      await postDealImageToDiscord(HOOK, '🔥 deal', new Blob(['png'], { type: 'image/png' }));
    } finally {
      if (realFetch === undefined) delete globalThis.fetch; else globalThis.fetch = realFetch;
    }
    assert.equal(seen.url, `${HOOK}?wait=true`);
    assert.equal(seen.opts.method, 'POST');
    assert.ok(seen.opts.body instanceof FormData);
  });


  it('rejects on Discord error status', async () => {
    globalThis.GM_xmlhttpRequest = ({ onload }) => onload({ status: 400 });
    await assert.rejects(postDealImageToDiscord(HOOK, 'hi', new Blob(['x'])), /Discord 400/);
  });

  it('sends payload_json with mention-suppression flags', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, '🔥 deal', new Blob(['png'], { type: 'image/png' }));
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: '🔥 deal', allowed_mentions: { parse: [] } });
    assert.ok(seen.data.get('file') instanceof Blob);
  });

  it('sends the product image as embed image when passed', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['png']), { productImageUrl: 'https://img/u.jpg' });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: 'hi', allowed_mentions: { parse: [] }, embeds: [{ image: { url: 'https://img/u.jpg' } }] });
  });

  it('embeds and thread_name coexist', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['png']), { threadName: 'Deal X', productImageUrl: 'https://img/u.jpg' });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: 'hi', allowed_mentions: { parse: [] }, embeds: [{ image: { url: 'https://img/u.jpg' } }], thread_name: 'Deal X' });
  });

  it('sends product bytes as first attachment with inline embeds in order', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['png']), { productImageBlob: new Blob(['product']) });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: 'hi', allowed_mentions: { parse: [] }, embeds: [{ image: { url: 'attachment://produkt.png' } }, { image: { url: 'attachment://preisverlauf.png' } }] });
    assert.ok(seen.data.get('files[0]') instanceof Blob);
    assert.ok(seen.data.get('files[1]') instanceof Blob);
    assert.equal(seen.data.get('file'), null);
  });

  it('ignores a non-Blob productImageBlob (single chart file as before)', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['png']), { productImageBlob: 'https://img/u.jpg' });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: 'hi', allowed_mentions: { parse: [] } });
    assert.ok(seen.data.get('file') instanceof Blob);
  });

  it('sends keepa bytes with inline embeds when passed without product blob', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['chart']), { keepaImageBlob: new Blob(['keepa']) });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), {
      content: 'hi',
      allowed_mentions: { parse: [] },
      embeds: [
        { image: { url: 'attachment://preisverlauf.png' } },
        { image: { url: 'attachment://keepa.png' } }
      ]
    });
    assert.ok(seen.data.get('files[0]') instanceof Blob);
    assert.ok(seen.data.get('files[1]') instanceof Blob);
    assert.equal(seen.data.get('file'), null);
  });

  it('sends product, chart, and keepa bytes in order when all passed', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['chart']), {
      productImageBlob: new Blob(['product']),
      keepaImageBlob: new Blob(['keepa'])
    });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), {
      content: 'hi',
      allowed_mentions: { parse: [] },
      embeds: [
        { image: { url: 'attachment://produkt.png' } },
        { image: { url: 'attachment://preisverlauf.png' } },
        { image: { url: 'attachment://keepa.png' } }
      ]
    });
    assert.ok(seen.data.get('files[0]') instanceof Blob);
    assert.ok(seen.data.get('files[1]') instanceof Blob);
    assert.ok(seen.data.get('files[2]') instanceof Blob);
    assert.equal(seen.data.get('file'), null);
  });

  it('attaches reference footer to keepa.png embed only when keepaIsReference is true', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['chart']), {
      keepaImageBlob: new Blob(['keepa']),
      keepaIsReference: true,
      keepaFooterText: 'Amazon.de Keepa-Verlauf (nur zur Referenz · Amazon.de: CHF 129.00, nicht günstigstes Angebot)'
    });
    const refPayload = JSON.parse(seen.data.get('payload_json'));
    assert.deepEqual(refPayload.embeds[1], {
      image: { url: 'attachment://keepa.png' },
      footer: { text: 'Amazon.de Keepa-Verlauf (nur zur Referenz · Amazon.de: CHF 129.00, nicht günstigstes Angebot)' }
    });

    await postDealImageToDiscord(HOOK, 'hi', new Blob(['chart']), {
      keepaImageBlob: new Blob(['keepa']),
      keepaIsReference: false,
      keepaFooterText: 'should not appear'
    });
    const normalPayload = JSON.parse(seen.data.get('payload_json'));
    assert.deepEqual(normalPayload.embeds[1], {
      image: { url: 'attachment://keepa.png' }
    });
  });

  it('uses MIME-accurate product filename and uploads product image even without a price chart', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    const jpgBlob = new Blob(['jpeg-bytes'], { type: 'image/jpeg' });
    assert.equal(productImageFilename(jpgBlob), 'produkt.jpg');
    assert.equal(productImageFilename(new Blob(['w'], { type: 'image/webp' })), 'produkt.webp');

    await postDealImageToDiscord(HOOK, 'hi', null, { productImageBlob: jpgBlob });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), {
      content: 'hi',
      allowed_mentions: { parse: [] }
    });
    const uploaded = seen.data.get('file');
    assert.ok(uploaded instanceof Blob);
    assert.equal(uploaded.name, 'produkt.jpg');

    await postDealImageToDiscord(HOOK, 'hi', new Blob(['chart']), { productImageBlob: jpgBlob });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), {
      content: 'hi',
      allowed_mentions: { parse: [] },
      embeds: [
        { image: { url: 'attachment://produkt.jpg' } },
        { image: { url: 'attachment://preisverlauf.png' } }
      ]
    });
  });

  it('strips placeholder productImageUrl from postDealToDiscord embeds', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealToDiscord(HOOK, 'hi', { productImageUrl: 'https://imgsrv.toppreise.ch/img/0/128' });
    assert.deepEqual(JSON.parse(seen.data), { content: 'hi', allowed_mentions: { parse: [] } });
  });
});


describe('fetchImageBlob', () => {
  afterEach(() => {
    delete globalThis.GM_xmlhttpRequest;
  });

  it('resolves the downloaded bytes as Blob', async () => {
    globalThis.GM_xmlhttpRequest = opts => {
      assert.equal(opts.method, 'GET');
      assert.equal(opts.responseType, 'blob');
      opts.onload({ status: 200, response: new Blob(['img']) });
    };
    const blob = await fetchImageBlob('https://www.toppreise.ch/u.jpg');
    assert.ok(blob instanceof Blob);
  });

  it('rejects on bad URL, missing transport, and HTTP errors', async () => {
    await assert.rejects(fetchImageBlob('data:image/gif;base64,x'), /Ungültige Bild-URL/);
    await assert.rejects(fetchImageBlob('https://evil.example/u.jpg'), /Ungültige Bild-URL/);
    delete globalThis.GM_xmlhttpRequest;
    const realFetch = globalThis.fetch;
    delete globalThis.fetch;
    try {
      await assert.rejects(fetchImageBlob('https://www.toppreise.ch/u.jpg'), /Kein HTTP-Transport/);
    } finally {
      if (realFetch === undefined) delete globalThis.fetch; else globalThis.fetch = realFetch;
    }
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 404, response: null });
    await assert.rejects(fetchImageBlob('https://www.toppreise.ch/u.jpg'), /Bild-Download 404/);
  });

  it('falls back to fetch when GM is unavailable', async () => {
    delete globalThis.GM_xmlhttpRequest;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(new Blob(['img'], { type: 'image/png' }), { status: 200 });
    try {
      const blob = await fetchImageBlob('https://www.toppreise.ch/u.jpg');
      assert.ok(blob instanceof Blob);
    } finally {
      if (realFetch === undefined) delete globalThis.fetch; else globalThis.fetch = realFetch;
    }
  });

  it('rejects empty blobs', async () => {
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 200, response: new Blob([]) });
    await assert.rejects(fetchImageBlob('https://www.toppreise.ch/u.jpg'), /Leeres Bild/);
  });
  it('rejects oversized images', async () => {
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 200, response: new Blob([new Uint8Array(8 * 1024 * 1024 + 1)]) });
    await assert.rejects(fetchImageBlob('https://www.toppreise.ch/u.jpg'), /Bild zu gro[ßs]/);
  });

  it('rejects non-image MIME but accepts missing MIME', async () => {
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 200, response: new Blob(['x'], { type: 'text/plain' }) });
    await assert.rejects(fetchImageBlob('https://www.toppreise.ch/u.jpg'), /Ungültiges Bild/);
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 200, response: new Blob(['x'], { type: 'image/jpeg' }) });
    const blob = await fetchImageBlob('https://www.toppreise.ch/u.jpg');
    assert.ok(blob instanceof Blob);
  });

  it('allows graph.keepa.com and keepa.com URLs', async () => {
    globalThis.GM_xmlhttpRequest = opts => {
      assert.equal(opts.method, 'GET');
      assert.equal(opts.url, 'https://graph.keepa.com/pricehistory.png?asin=B0TEST123&domain=de');
      opts.onload({ status: 200, response: new Blob(['keepa-png'], { type: 'image/png' }) });
    };
    const blob = await fetchImageBlob('https://graph.keepa.com/pricehistory.png?asin=B0TEST123&domain=de');
    assert.ok(blob instanceof Blob);
  });

  it('rejects SVG blobs and Toppreise /img/0/ placeholder URLs, sends Accept + Referer', async () => {
    await assert.rejects(fetchImageBlob('https://imgsrv.toppreise.ch/img/0/128'), /Ungültige Bild-URL/);
    let seenHeaders = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seenHeaders = opts.headers;
      opts.onload({ status: 200, response: new Blob(['<svg/>'], { type: 'image/svg+xml' }) });
    };
    await assert.rejects(fetchImageBlob('https://imgsrv.toppreise.ch/img/818061/160-abc'), /Ungültiges Bild/);
    assert.ok(seenHeaders?.Accept?.includes('image/png'));
    assert.equal(seenHeaders?.Referer, 'https://www.toppreise.ch/');
  });

  it('retries once on transient 503 or network error and resolves on retry', async () => {
    let calls = 0;
    globalThis.GM_xmlhttpRequest = opts => {
      calls++;
      if (calls === 1) opts.onload({ status: 503, response: null });
      else opts.onload({ status: 200, response: new Blob(['ok'], { type: 'image/png' }) });
    };
    const blob = await fetchImageBlob('https://imgsrv.toppreise.ch/img/818061/160-retry', 5000, { retryDelayMs: 5 });
    assert.ok(blob instanceof Blob);
    assert.equal(calls, 2);
  });

  it('fetchCachedImageBlob caches hits, dedupes in-flight, bypasses on forceRefresh, and never caches errors', async () => {
    clearImageBlobCache();
    let calls = 0;
    globalThis.GM_xmlhttpRequest = opts => {
      calls++;
      setTimeout(() => opts.onload({ status: 200, response: new Blob([`img-${calls}`], { type: 'image/jpeg' }) }), 10);
    };
    const url = 'https://imgsrv.toppreise.ch/img/818061/160-cache';
    const [b1, b2] = await Promise.all([fetchCachedImageBlob(url), fetchCachedImageBlob(url)]);
    assert.equal(calls, 1, 'concurrent callers share one download');
    assert.equal(b1, b2);

    const b3 = await fetchCachedImageBlob(url);
    assert.equal(calls, 1, 'cached hit avoids network');
    assert.equal(b3, b1);

    const b4 = await fetchCachedImageBlob(url, { forceRefresh: true });
    assert.equal(calls, 2, 'forceRefresh re-downloads');
    assert.notEqual(b4, b1);

    evictCachedImageBlob(url);
    await fetchCachedImageBlob(url);
    assert.equal(calls, 3, 'evicted URL re-downloads');

    const failUrl = 'https://imgsrv.toppreise.ch/img/818061/160-fail';
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 404, response: null });
    await assert.rejects(fetchCachedImageBlob(failUrl), /Bild-Download 404/);
    globalThis.GM_xmlhttpRequest = opts => opts.onload({ status: 200, response: new Blob(['recovered'], { type: 'image/png' }) });
    const recovered = await fetchCachedImageBlob(failUrl);
    assert.ok(recovered instanceof Blob, 'failures are never cached');
    clearImageBlobCache();
  });
});


describe('buildKeepaUrl', () => {
  it('constructs standard Keepa chart URL with default params', () => {
    assert.equal(
      buildKeepaUrl('B0TEST123'),
      'https://graph.keepa.com/pricehistory.png?asin=B0TEST123&domain=de&amazon=1&new=1&bb=1&range=365&width=560&height=220'
    );
  });

  it('respects custom days and dimensions', () => {
    assert.equal(
      buildKeepaUrl('B0TEST123', 90, 400, 150),
      'https://graph.keepa.com/pricehistory.png?asin=B0TEST123&domain=de&amazon=1&new=1&bb=1&range=90&width=400&height=150'
    );
  });

  it('returns empty string for missing or non-string ASIN', () => {
    assert.equal(buildKeepaUrl(''), '');
    assert.equal(buildKeepaUrl(null), '');
  });
});


describe('buildThreadName', () => {
  it('collapses whitespace and trims', () => {
    assert.equal(buildThreadName('  Logitech   MX  Master  '), 'Logitech MX Master');
  });
  it('falls back on empty/null', () => {
    assert.equal(buildThreadName('   '), 'Toppreise-Deal');
    assert.equal(buildThreadName(null), 'Toppreise-Deal');
  });
  it('truncates to 100 chars', () => {
    assert.ok(buildThreadName('x'.repeat(150)).length <= 100);
  });
});


describe('isForumThreadError', () => {
  it('true only for Discord 400/405', () => {
    assert.equal(isForumThreadError(new Error('Discord 400')), true);
    assert.equal(isForumThreadError(new Error('Discord 405')), true);
    assert.equal(isForumThreadError(new Error('Discord 429')), false);
    assert.equal(isForumThreadError(new Error('Discord 401')), false);
    assert.equal(isForumThreadError(new Error('Netzwerkfehler')), false);
    assert.equal(isForumThreadError(new Error('Timeout')), false);
    assert.equal(isForumThreadError(null), false);
  });

  it('inspects HTTP 400 error codes (220001/220003 vs non-forum 50035)', () => {
    assert.equal(isForumThreadError({ status: 400, message: 'Discord 400', body: '{"code":220001,"message":"Webhooks in a forum channel require a thread_name"}' }), true);
    assert.equal(isForumThreadError({ status: 400, message: 'Discord 400', body: '{"code":220003,"message":"Cannot set both thread_id and thread_name"}' }), true);
    assert.equal(isForumThreadError({ status: 400, message: 'Discord 400', body: '{"code":50035,"message":"Invalid Form Body"}' }), false);
  });
});


describe('discordForumFlagKey', () => {
  it('deterministic, trimmed, URL-scoped, token-free', () => {
    const a = discordForumFlagKey(HOOK);
    assert.ok(a.startsWith('DISCORD_FORUM:'));
    assert.equal(a, discordForumFlagKey(`  ${HOOK}  `));
    assert.notEqual(a, discordForumFlagKey(HOOK.replace('123456789012345678', '999')));
    assert.equal(a.includes('abcDEF123'), false);
  });
});


describe('thread_name post paths', () => {
  afterEach(() => {
    delete globalThis.GM_xmlhttpRequest;
    delete globalThis.fetch;
  });
  it('postDealToDiscord sends thread_name when passed', async () => {
    let seen = null;
    globalThis.fetch = async (url, opts) => {
      seen = { url, opts };
      return { ok: true, status: 200 };
    };
    await postDealToDiscord(HOOK, 'hi', { threadName: 'Deal X' });
    assert.deepEqual(JSON.parse(seen.opts.body), { content: 'hi', allowed_mentions: { parse: [] }, thread_name: 'Deal X' });
  });

  it('postDealImageToDiscord sends thread_name when passed', async () => {
    let seen = null;
    globalThis.GM_xmlhttpRequest = opts => {
      seen = opts;
      opts.onload({ status: 200 });
    };
    await postDealImageToDiscord(HOOK, 'hi', new Blob(['png']), { threadName: 'Deal X' });
    assert.deepEqual(JSON.parse(seen.data.get('payload_json')), { content: 'hi', allowed_mentions: { parse: [] }, thread_name: 'Deal X' });
  });
  it('never auto-retries: 429 emits exactly one request', async () => {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return { ok: false, status: 429, text: async () => '', headers: undefined }; };
    await assert.rejects(postDealToDiscord(HOOK, 'hi'), /Discord 429/);
    assert.equal(calls, 1);
  });
});


describe('layout recipe', () => {
  const base = {
    title: 'HyperX Pulsefire Fuse',
    url: PRODUCT_URL,
    priceText: 'CHF 31.90',
    dealer: 'Digitec',
    dealerUrl: DEALER_URL,
    offerCount: 3,
    spark: '█▁▁',
    prevLowText: 'CHF 44.95',
    prevLowPct: 29,
    medianText: 'Ø-Preis (1J): CHF 54.05',
    medianPct: 41
  };
  it('custom order puts the price line first', () => {
    const msg = renderLayout(base, '# {price}\n## {title}');
    assert.deepEqual(msg.split('\n'), ['# 💰 CHF 31.90', `## [HyperX Pulsefire Fuse](${PRODUCT_URL})`]);
  });
  it('split history yields two rows', () => {
    const msg = renderLayout(base, '{prevlow}\n{median}');
    assert.deepEqual(msg.split('\n'), ['📉 **CHF 44.95** **-29%**', '📈 Ø-Preis (1J): **CHF 54.05** **-41%**']);
  });
  it('escapes markdown in title and dealer, link wrapping intact', () => {
    assert.equal(escapeDiscordMarkdown('A *B* _C_'), 'A \\*B\\* \\_C\\_');
    const msg = renderLayout({ title: 'Deal *kracher* _neu_', url: PRODUCT_URL, dealer: 'Shop | Top', dealerUrl: DEALER_URL }, '## {title}\n# {dealer}');
    assert.ok(msg.includes('[Deal \\*kracher\\* \\_neu\\_]('));
    assert.ok(msg.includes('Shop \\| Top'));
  });
  it('percent-encodes parentheses in URLs to preserve markdown links and preview', () => {
    const parenUrl = 'https://www.toppreise.ch/preisvergleich/SSD-(2TB)-p12345';
    const msg = renderLayout({ title: 'SSD (2TB)', url: parenUrl }, '## {title}');
    assert.ok(msg.includes('(https://www.toppreise.ch/preisvergleich/SSD-%282TB%29-p12345)'));
    const preview = renderDiscordMarkdownPreview(msg);
    assert.ok(preview.includes('class="tp-md-link"'));
    assert.ok(preview.includes('https://www.toppreise.ch/preisvergleich/SSD-%282TB%29-p12345'));
  });
  it('unknown tokens vanish', () => {
    assert.ok(!renderLayout(base, 'X {foo} Y').includes('{foo}'));
  });
  it('deprecated {spark} token renders empty', () => {
    assert.equal(renderLayout(base, '{spark}'), '');
  });
  it('· drops empty neighbors', () => {
    assert.equal(renderLayout({ ...base, dealer: '', dealerUrl: '' }, '-# {dealer} · {offers}'), '-# 🛒 3 Angebote');
  });
  it('+{offers} renders compact +N', () => {
    assert.equal(renderLayout(base, '# {dealer} +{offers}'), `# 🏬 [Digitec](${DEALER_URL}) +3`);
  });
  it('+{offers} vanishes without trace when offerCount is 0', () => {
    assert.equal(renderLayout({ ...base, offerCount: 0 }, '# {dealer} +{offers}'), `# 🏬 [Digitec](${DEALER_URL})`);
  });
  it('standalone {offers} keeps the long form', () => {
    assert.equal(renderLayout(base, '-# {offers}'), '-# 🛒 3 Angebote');
  });
  it('+{offers} survives an empty dealer', () => {
    assert.equal(renderLayout({ ...base, dealer: '', dealerUrl: '' }, '# {dealer} +{offers}'), '# +3');
  });
  it('marker-only lines drop when the token is empty', () => {
    assert.equal(renderLayout({ ...base, priceText: '' }, '# {price}\n## {title}'), `## [HyperX Pulsefire Fuse](${PRODUCT_URL})`);
  });
  it('{ai} token renders blockquote with bulb when present, drops line when empty', () => {
    assert.equal(renderLayout({ ...base, aiText: 'Guter Deal mit top Preis-Leistung' }, '{ai}'), '> 💡 Guter Deal mit top Preis-Leistung');
    assert.equal(renderLayout({ ...base, aiText: '' }, '{ai}\n# {price}'), `# 💰 CHF 31.90`);
    assert.equal(renderLayout({ ...base, aiText: undefined }, '## {title}\n> {ai}\n# {price}'), `## [HyperX Pulsefire Fuse](${PRODUCT_URL})\n# 💰 CHF 31.90`);
  });
  it('{comment} token renders with speech bubble prefix, drops line when empty', () => {
    assert.equal(renderLayout({ ...base, commentText: 'Gutscheincode: DEAL10' }, '{comment}'), '💬 Gutscheincode: DEAL10');
    assert.equal(renderLayout({ ...base, commentText: '' }, '{comment}\n# {price}'), '# 💰 CHF 31.90');
    assert.equal(renderLayout({ ...base, commentText: undefined }, '## {title}\n{comment}\n# {price}'), `## [HyperX Pulsefire Fuse](${PRODUCT_URL})\n# 💰 CHF 31.90`);
  });
  it('{comment} avoids duplicate prefix when input already has symbol/emoji/quote', () => {
    assert.equal(renderLayout({ ...base, commentText: '💬 Bereits mit Emoji' }, '{comment}'), '💬 Bereits mit Emoji');
    assert.equal(renderLayout({ ...base, commentText: '> Im Warenkorb einloesen' }, '{comment}'), '> Im Warenkorb einloesen');
    assert.equal(renderLayout({ ...base, commentText: '- Punkt 1\n- Punkt 2' }, '{comment}'), '- Punkt 1\n- Punkt 2');
    assert.equal(renderLayout({ ...base, commentText: '🔥 Heisser Deal' }, '{comment}'), '🔥 Heisser Deal');
  });
  it('commentText auto-injects before {link} when recipe lacks {comment}', () => {
    const customRecipe = '## {title}\n# {price}\n{link}';
    const rendered = renderLayout({ ...base, commentText: 'Gutschein: MEGASALE' }, customRecipe);
    assert.equal(rendered, `## [HyperX Pulsefire Fuse](${PRODUCT_URL})\n# 💰 CHF 31.90\n💬 Gutschein: MEGASALE\n${PRODUCT_URL}`);
  });
  it('commentText auto-injects at end when recipe lacks both {comment} and {link}', () => {
    const customRecipe = '## {title}\n# {price}';
    const rendered = renderLayout({ ...base, commentText: 'Gutschein: MEGASALE' }, customRecipe);
    assert.equal(rendered, `## [HyperX Pulsefire Fuse](${PRODUCT_URL})\n# 💰 CHF 31.90\n💬 Gutschein: MEGASALE`);
  });
  it('blank recipe falls back to the default layout', () => {
    assert.equal(renderLayout(base, '   \n  '), renderLayout(base, DEFAULT_LAYOUT));
    assert.equal(formatDealMessage(base, ''), formatDealMessage(base));
  });
  it('truncation keeps the message within limits and the link intact', () => {
    const msg = formatDealMessage({ ...base, title: 'x'.repeat(500) }, '## {title}\n# {price}\n{prevlow}\n{median}');
    assert.ok(msg.length <= 2000);
    assert.ok(msg.includes(PRODUCT_URL));
  });
  it('config mirror stays in sync with DEFAULT_LAYOUT', async () => {
    const { DEFAULTS } = await import('../../src/state/config.js');
    assert.equal(DEFAULTS.DISCORD_LAYOUT, DEFAULT_LAYOUT);
    for (const line of DEFAULT_LAYOUT.split('\n').slice(1)) assert.match(line, /^[^ \t]/);
  });
});

describe('forum body', () => {
  const base = {
    title: 'HyperX Pulsefire Fuse',
    url: PRODUCT_URL,
    priceText: 'CHF 31.90',
    dealer: 'Digitec',
    dealerUrl: DEALER_URL,
    offerCount: 3,
    spark: '█▁▁',
    prevLowText: 'CHF 44.95',
    prevLowPct: 29,
    medianText: 'Ø-Preis (1J): CHF 54.05',
    medianPct: 41,
    suppressProductEmbed: true
  };
  const forumFields = { ...base, forceLink: true };
  it('default layout: no title, price first, bare link last', () => {
    const msg = formatDealMessage(forumFields, forumRecipeFor(DEFAULT_LAYOUT));
    assert.ok(!msg.includes('HyperX Pulsefire Fuse'));
    const lines = msg.split('\n');
    assert.equal(lines[0], '# 💰 CHF 31.90');
    assert.ok(lines.some(l => l.includes('Digitec')));
    assert.equal(lines[lines.length - 1], PRODUCT_URL);
  });
  it('custom recipe without {link} gains a trailing bare link', () => {
    const msg = formatDealMessage(forumFields, forumRecipeFor('# {price}'));
    assert.deepEqual(msg.split('\n'), ['# 💰 CHF 31.90', PRODUCT_URL]);
  });
  it('inline title keeps the rest of the line', () => {
    const msg = formatDealMessage(forumFields, forumRecipeFor('## {title} {price}'));
    assert.ok(msg.includes('CHF 31.90'));
    assert.ok(!msg.includes('HyperX Pulsefire Fuse'));
  });
  it('normal path still starts with the title link', () => {
    assert.ok(formatDealMessage(base).startsWith(`## [HyperX Pulsefire Fuse](<${PRODUCT_URL}>)`));
  });
});


describe('validateLayoutRecipe', () => {
  it('rejects blank recipes', () => {
    assert.equal(validateLayoutRecipe(''), 'Layout ist leer');
    assert.equal(validateLayoutRecipe('   \n  '), 'Layout ist leer');
  });
  it('dedupes unknown tokens', () => {
    assert.equal(validateLayoutRecipe('## {title}\n{foo} {foo} {bar}'), 'Unbekannte Tokens: {foo}, {bar}');
  });
  it('accepts the default layout and rating token', () => {
    assert.equal(validateLayoutRecipe(DEFAULT_LAYOUT), null);
    assert.equal(validateLayoutRecipe('## {title}\n{rating}\n# {price}'), null);
  });
});


describe('getLayoutRecipeNotice', () => {
  it('returns deprecation notice when {spark} is in recipe', () => {
    const notice = getLayoutRecipeNotice('## {title}\n{spark}\n# {price}');
    assert.ok(notice);
    assert.ok(notice.includes('{spark} ist veraltet'));
  });

  it('returns null when {spark} is absent', () => {
    assert.equal(getLayoutRecipeNotice(DEFAULT_LAYOUT), null);
    assert.equal(getLayoutRecipeNotice('## {title}\n# {price}'), null);
    assert.equal(getLayoutRecipeNotice(null), null);
  });
});


describe('renderDiscordMarkdownPreview', () => {
  it('escapes hostile titles', () => {
    const out = renderDiscordMarkdownPreview('## <img src=x onerror=alert(1)>');
    assert.ok(out.includes('&lt;img'));
    assert.ok(!out.includes('<img'));
  });
  it('renders headings, bold, links, bare URLs', () => {
    const out = renderDiscordMarkdownPreview('## [T](https://x.io/a?b=1)\n# **CHF 5**\nhttps://www.toppreise.ch/p');
    assert.ok(out.includes('<span class="tp-md-md"><span class="tp-md-link">T</span>'));
    assert.ok(out.includes('<span class="tp-md-lg"><strong>CHF 5</strong></span>'));
    assert.ok(out.includes('tp-md-link'));
    assert.ok(out.includes('tp-md-url'));
    assert.ok(!out.includes('## ['));
  });
  it('renders suppression-bracket URLs once, without nesting', () => {
    const out = renderDiscordMarkdownPreview('<https://www.toppreise.ch/p>');
    assert.equal(out.match(/tp-md-url/g).length, 1);
  });
  it('renders blockquote lines with tp-md-quote', () => {
    const out = renderDiscordMarkdownPreview('> 💡 Testbericht Fazit');
    assert.ok(out.includes('tp-md-quote'));
    assert.ok(out.includes('💡 Testbericht Fazit'));
  });
});


describe('layoutOverLimitSuffix', () => {
  it('returns empty below the limit', () => {
    assert.equal(layoutOverLimitSuffix(100, DEFAULT_LAYOUT), '');
  });
  it('names title-shrink when the recipe has {title}', () => {
    assert.equal(layoutOverLimitSuffix(2001, '## {title}\n# {price}'), ' — über Limit, Titel wird gekürzt');
  });
  it('names hard truncation without {title}', () => {
    assert.equal(layoutOverLimitSuffix(2001, '# {price}\n{link}'), ' — über Limit, wird hart auf 2000 gekürzt');
  });
});


describe('commentOverflows', () => {
  const baseFields = {
    title: 'Sony WH-1000XM5',
    url: 'https://www.toppreise.ch/preisvergleich/Kopfhoerer/Sony-WH-1000XM5-p12345',
    priceText: 'CHF 249.00',
    dealer: 'Digitec',
    dealerUrl: 'https://www.digitec.ch/de/s1/product/123'
  };

  it('returns false for short comments', () => {
    assert.equal(commentOverflows({ ...baseFields, commentText: 'Guter Deal!' }), false);
  });

  it('returns true when comment pushes message over 2000 chars', () => {
    const longComment = 'A'.repeat(1950);
    assert.equal(commentOverflows({ ...baseFields, commentText: longComment }), true);
  });

  it('returns false when deal itself is over 2000 chars without comment', () => {
    const hugeTitle = 'X'.repeat(2050);
    assert.equal(commentOverflows({ ...baseFields, title: hugeTitle, commentText: 'Kurz' }), false);
  });

  it('overflows comment when long {ai} pushes message over 2000 chars and formatDealMessage preserves {link}', () => {
    const aiText = 'Analyse '.repeat(260).trim();
    const fields = { ...baseFields, aiText, commentText: 'Eigener Kommentar' };
    assert.equal(commentOverflows(fields, '{title}\n{ai}\n{comment}\n{link}'), true);
    const formatted = formatDealMessage(fields, '{title}\n{ai}\n{comment}\n{link}');
    assert.ok(formatted.length <= 2000);
    assert.ok(formatted.includes(baseFields.url));
    assert.ok(formatted.includes('Eigener Kommentar'));
  });
});

describe('{rating} layout token rendering', () => {
  it('renders rating emoji and label for known levels 0 to 4', () => {
    const levels = [
      { level: 0, emoji: '🟢', label: 'Sehr niedriger Preis' },
      { level: 1, emoji: '🟢', label: 'Niedriger Preis' },
      { level: 2, emoji: '⚪', label: 'Normaler Preis' },
      { level: 3, emoji: '🟠', label: 'Hoher Preis' },
      { level: 4, emoji: '🔴', label: 'Sehr hoher Preis' }
    ];

    for (const { level, emoji, label } of levels) {
      const rendered = renderLayout({
        title: 'AirPods Pro',
        priceText: 'CHF 199.00',
        ratingLevel: level,
        ratingText: label
      }, '## {title}\n{rating}\n# {price}');
      assert.ok(rendered.includes(`${emoji} ${label}`));
    }
  });

  it('collapses cleanly when rating is missing or empty', () => {
    const rendered = renderLayout({
      title: 'AirPods Pro',
      priceText: 'CHF 199.00',
      ratingText: ''
    }, '## {title}\n{rating}\n# {price}');
    assert.equal(rendered, '## AirPods Pro\n# 💰 CHF 199.00');
  });

  it('uses fallback emoji for out-of-range rating levels', () => {
    const rendered = renderLayout({
      title: 'AirPods Pro',
      ratingLevel: 99,
      ratingText: 'Spezialpreis'
    }, '{rating}');
    assert.equal(rendered, '📊 Spezialpreis');
  });

  it('formats multi-line {ai} with > on every line and preserves trailing + in title', () => {
    const aiOut = renderLayout({ title: 'Test', aiText: 'Line 1\nLine 2' }, '{ai}');
    assert.equal(aiOut, '> 💡 Line 1\n> Line 2');

    const plusTitle = renderLayout({ title: 'Galaxy S24 +' }, '## {title}');
    assert.equal(plusTitle, '## Galaxy S24 +');
  });

  it('formatDealMessage truncates without splitting UTF-16 surrogate pairs', async () => {
    const { formatDealMessage } = await import('../../src/features/discord-recipe.js');
    const longTitle = '🔥'.repeat(1100);
    const out = formatDealMessage({ title: longTitle, priceText: 'CHF 10' });
    assert.ok(out.length <= 2000);
    // Ensure no lone high surrogate at the end
    const lastCode = out.charCodeAt(out.length - 1);
    assert.equal(lastCode >= 0xD800 && lastCode <= 0xDBFF, false);
  });
});

describe('cleanCommentUrl', () => {
  it('strips known tracking params and utm_* while keeping functional params', () => {
    const out = cleanCommentUrl('https://www.galaxus.ch/de/p/123?offertype=retail&srsltid=abc&utm_campaign=x&fbclid=y&offerid=42');
    assert.equal(out, 'https://www.galaxus.ch/de/p/123?offertype=retail&offerid=42');
  });

  it('percent-encodes parentheses in URLs', () => {
    const out = cleanCommentUrl('https://en.wikipedia.org/wiki/Foo_(bar)');
    assert.equal(out, 'https://en.wikipedia.org/wiki/Foo_%28bar%29');
  });
});

describe('formatCommentLinks', () => {
  it('removes space between ] and ( and suppresses embeds', () => {
    const input = 'Siehe [1] (https://www.conforama.ch/de/p/1?srsltid=abc123)';
    assert.equal(formatCommentLinks(input), 'Siehe [1](<https://www.conforama.ch/de/p/1>)');
  });

  it('cleans existing markdown links without double-matching', () => {
    const input = '[Galaxus](https://www.galaxus.ch/p?offertype=retail&utm_campaign=x)';
    assert.equal(formatCommentLinks(input), '[Galaxus](<https://www.galaxus.ch/p?offertype=retail>)');
  });

  it('converts bare URLs to domain links and preserves trailing punctuation outside', () => {
    const input = 'Preis bei (https://www.galaxus.ch/p). Oder https://www.fust.ch/a, gut!';
    assert.equal(
      formatCommentLinks(input),
      'Preis bei ([galaxus.ch](<https://www.galaxus.ch/p>)). Oder [fust.ch](<https://www.fust.ch/a>), gut!'
    );
  });

  it('handles Wikipedia-style balanced parentheses in markdown and bare URLs', () => {
    assert.equal(
      formatCommentLinks('[Wiki] (https://en.wikipedia.org/wiki/Foo_(bar))'),
      '[Wiki](<https://en.wikipedia.org/wiki/Foo_%28bar%29>)'
    );
    assert.equal(
      formatCommentLinks('https://en.wikipedia.org/wiki/Foo_(bar)'),
      '[en.wikipedia.org](<https://en.wikipedia.org/wiki/Foo_%28bar%29>)'
    );
  });
});

describe('formatCommentPrefix', () => {
  it('prepends 💬 for plain text and avoids duplicate prefix for emoji/symbol/>/-', () => {
    assert.equal(formatCommentPrefix('Guter Deal'), '💬 Guter Deal');
    assert.equal(formatCommentPrefix('💬 Schon da'), '💬 Schon da');
    assert.equal(formatCommentPrefix('🔥 Heiss'), '🔥 Heiss');
    assert.equal(formatCommentPrefix('> Zitat'), '> Zitat');
    assert.equal(formatCommentPrefix('- Punkt'), '- Punkt');
  });

  it('keeps borderline comment inline in commentOverflows when tracking strip brings it under 2000', () => {
    const tracking = '?srsltid=' + 'a'.repeat(400);
    const commentText = 'Test ' + 'x'.repeat(1650) + ` [1] (https://www.galaxus.ch/p${tracking})`;
    const fields = {
      title: 'Sony WH-1000XM5',
      url: 'https://www.toppreise.ch/p1',
      priceText: 'CHF 200',
      commentText,
    };
    assert.equal(commentOverflows(fields), false);
  });
});

describe('splitDiscordChunks', () => {
  it('returns single chunk when within maxLen', () => {
    assert.deepEqual(splitDiscordChunks('Kurz', 2000), ['Kurz']);
  });

  it('prefers paragraph, then line, then space boundaries', () => {
    const text = 'A'.repeat(15) + '\n\n' + 'B'.repeat(15) + '\n' + 'C'.repeat(10) + ' ' + 'D'.repeat(10);
    const chunks = splitDiscordChunks(text, 25);
    assert.ok(chunks.every(c => c.length <= 25));
    assert.equal(chunks[0], 'A'.repeat(15));
    assert.equal(chunks[1], 'B'.repeat(15));
    assert.equal(chunks[2], 'C'.repeat(10) + ' ' + 'D'.repeat(10));
  });

  it('never splits inside a [label](<url>) link', () => {
    const link = '[Galaxus](<https://www.galaxus.ch/de/s1/product/very-long-product-name-123456>)';
    const text = 'Intro text here ' + link + ' trailing';
    const chunks = splitDiscordChunks(text, 85);
    assert.ok(chunks.some(c => c.includes(link)));
  });

  it('respects UTF-16 surrogate boundaries', () => {
    const text = '🔥'.repeat(15);
    const chunks = splitDiscordChunks(text, 11);
    assert.ok(chunks.every(c => c.length <= 11));
    for (const c of chunks) {
      const last = c.charCodeAt(c.length - 1);
      assert.equal(last >= 0xD800 && last <= 0xDBFF, false);
    }
  });

  it('collapses 3+ consecutive empty · separators cleanly', async () => {
    const { renderLayout } = await import('../../src/features/discord-recipe.js');
    const out = renderLayout({
      priceText: 'CHF 99',
      dealer: 'Digitec',
    }, '{price} · {prevlow} · {median} · {dealer}');
    assert.equal(out, '💰 CHF 99 · 🏬 Digitec');
  });
});
