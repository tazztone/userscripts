import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractShareData,
  extractDetailImageUrl,
  isPlaceholderImageUrl,
  parseBestSrcsetUrl,
  extractCheapestDealerRow,
  isAllowedAmazonUrl,
  resolveAmazonAsin,
  parseJsonLdOffer,
  parseProductOffers,
  fetchProductInfo,
  fetchProductInfoDetailed,
} from '../../src/page/product-offers.js';
import { resetOriginCooldown } from '../../src/state/net.js';

describe('product-offers module', () => {
  it('extractShareData skips data: image src and resolves relative URLs with toppreise fallback', () => {
    const prevLoc = globalThis.location;
    delete globalThis.location;
    try {
      const card = {
        querySelector: (sel) => {
          if (sel.includes('img')) {
            return {
              currentSrc: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
              src: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
              getAttribute: (k) => (k === 'data-src' ? '/img/prod.jpg' : null),
            };
          }
          if (sel.includes('a[')) {
            return { getAttribute: () => '/preisvergleich/Cat/Prod-p123', textContent: 'Prod 123' };
          }
          return null;
        },
        querySelectorAll: () => [],
      };
      const data = extractShareData(card);
      assert.equal(data.imageUrl, 'https://www.toppreise.ch/img/prod.jpg');
      assert.equal(data.url, 'https://www.toppreise.ch/preisvergleich/Cat/Prod-p123');
    } finally {
      if (prevLoc !== undefined) globalThis.location = prevLoc;
    }
  });

  it('extractCheapestDealerRow picks lowest priced row or falls back to first row', () => {
    const row1 = { querySelector: () => ({ textContent: 'CHF 120.00' }) };
    const row2 = { querySelector: () => ({ textContent: 'CHF 99.00' }) };
    const card = { querySelectorAll: () => [row1, row2] };
    assert.equal(extractCheapestDealerRow(card), row2);
  });

  it('extractCheapestDealerRow returns null when filtered dealer row exceeds card headline price', () => {
    const jumboRow = {
      querySelector: sel => (sel === '.productPrice .Plugin_Price' ? { textContent: "CHF 1'199.00" } : null)
    };
    const headlineEl = { textContent: 'CHF 499.95' };
    const card = {
      querySelector: sel => (sel === '.priceContainer.shippingPrice .Plugin_Price' || sel === '.priceContainer.productPrice .Plugin_Price' ? headlineEl : null),
      querySelectorAll: () => [jumboRow]
    };
    assert.equal(extractCheapestDealerRow(card, true), null);

    // Matching price (within 0.05 tolerance) still returns the row.
    const matchRow = {
      querySelector: sel => (sel === '.productPrice .Plugin_Price' ? { textContent: 'CHF 499.95' } : null)
    };
    const matchCard = {
      querySelector: card.querySelector,
      querySelectorAll: () => [matchRow]
    };
    assert.equal(extractCheapestDealerRow(matchCard, true), matchRow);
  });

  it('isAllowedAmazonUrl and resolveAmazonAsin gate inline ASINs on allowed Amazon hosts', async () => {
    assert.equal(isAllowedAmazonUrl('https://www.amazon.de/dp/B08N5WRWNW'), true);
    assert.equal(isAllowedAmazonUrl('http://amazon.de/dp/B08N5WRWNW'), true);
    assert.equal(isAllowedAmazonUrl('https://evil.example.com/dp/B08N5WRWNW'), false);
    assert.equal(isAllowedAmazonUrl('javascript:alert(1)'), false);
    assert.equal(isAllowedAmazonUrl('ftp://amazon.de/dp/B08N5WRWNW'), false);
    assert.equal(isAllowedAmazonUrl('data:text/html,<script>1</script>'), false);
    assert.equal(isAllowedAmazonUrl('amazon.de/dp/B08N5WRWNW'), false);
    const blocked = await resolveAmazonAsin('https://evil.example.com/dp/B08N5WRWNW', 'p-blocked');
    assert.equal(blocked, null);
  });

  it('parseJsonLdOffer handles single-object AggregateOffer.offers and empty @graph AggregateOffer', () => {
    const single = parseJsonLdOffer({
      '@type': 'Product',
      offers: {
        '@type': 'AggregateOffer',
        offerCount: 5,
        offers: { '@type': 'Offer', price: 42, seller: { name: 'Digitec' } },
      },
    });
    assert.equal(single.dealer, 'Digitec');
    assert.equal(single.totalOffers, 5);

    const graph = parseJsonLdOffer({
      '@graph': [
        { '@type': 'Product', offers: { '@type': 'AggregateOffer', offerCount: 0 } },
        { '@type': 'Product', offers: [{ '@type': 'Offer', price: 50, seller: 'Galaxus' }] },
      ],
    });
    assert.equal(graph.dealer, 'Galaxus');
  });

  it('extractShareData supports /price-comparison/, /comparateur-de-prix/, and data-link fallback', () => {
    const prevLoc = globalThis.location;
    delete globalThis.location;
    try {
      for (const path of ['/price-comparison/Mice/Prod-p123', '/comparateur-de-prix/Souris/Prod-p123']) {
        const card = {
          getAttribute: (k) => (k === 'data-link' ? path : null),
          querySelector: () => null,
          querySelectorAll: () => [],
        };
        const data = extractShareData(card);
        assert.equal(data.url, `https://www.toppreise.ch${path}`);
      }
    } finally {
      if (prevLoc !== undefined) globalThis.location = prevLoc;
    }
  });

  it('parseProductOffers falls back to shop link/tooltip text and data-link when img[alt] is absent', () => {
    const doc = {
      querySelectorAll: (sel) => {
        if (sel !== '.Plugin_Offer') return [];
        return [{
          getAttribute: (k) => (k === 'data-link' ? '/ext_de-shop1' : null),
          querySelector: (s) => {
            if (s === '.AbstractTooltip_ShopRatingDetailsTooltip[title]') {
              return { getAttribute: () => 'Shopbewertungen für Brack.ch' };
            }
            if (s.includes('productPrice')) return { textContent: 'CHF 49.00' };
            if (s.includes('shippingPrice')) return { textContent: 'CHF 55.00' };
            return null;
          },
        }];
      },
    };
    const offers = parseProductOffers(doc);
    assert.equal(offers.length, 1);
    assert.equal(offers[0].dealer, 'Brack.ch');
    assert.equal(offers[0].url, '/ext_de-shop1');
    assert.equal(offers[0].product, 49);
    assert.equal(offers[0].shipping, 55);
  });

  it('fetchProductInfo retries on 429/5xx, does not retry on 404, and preserves return shape', async () => {
    const prevFetch = globalThis.fetch;
    const prevParser = globalThis.DOMParser;
    resetOriginCooldown();
    globalThis.DOMParser = class {
      parseFromString() {
        return {
          querySelectorAll: (sel) => {
            if (sel === 'script[type="application/ld+json"]') {
              return [{
                textContent: JSON.stringify({
                  '@type': 'Product',
                  offers: [{ '@type': 'Offer', price: 88, seller: { name: 'Digitec' } }],
                }),
              }];
            }
            return [];
          },
        };
      }
    };
    try {
      let calls = 0;
      globalThis.fetch = async () => {
        calls++;
        if (calls === 1) return { ok: false, status: 429, headers: { get: () => '0' }, text: async () => '' };
        return { ok: true, status: 200, text: async () => '<html></html>' };
      };
      const res429 = await fetchProductInfo('https://www.toppreise.ch/preisvergleich/Cat/Prod-p1', 2000, false);
      assert.equal(calls, 2);
      assert.deepEqual(res429, { dealer: 'Digitec', offers: 1, dealerUrl: '', totalOffers: 0 });

      calls = 0;
      globalThis.fetch = async () => {
        calls++;
        return { ok: false, status: 404, text: async () => '' };
      };
      const res404 = await fetchProductInfo('https://www.toppreise.ch/preisvergleich/Cat/Prod-p2', 2000, false);
      assert.equal(calls, 1);
      assert.deepEqual(res404, { dealer: '', offers: 0, dealerUrl: '', totalOffers: 0 });
    } finally {
      resetOriginCooldown();
      globalThis.fetch = prevFetch;
      if (prevParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevParser;
    }
  });

  it('rejects javascript: dealerUrl in fetchProductInfoDetailed', async () => {
    const prevFetch = globalThis.fetch;
    const prevParser = globalThis.DOMParser;
    resetOriginCooldown();
    globalThis.DOMParser = class {
      parseFromString() {
        return {
          querySelectorAll: (sel) => {
            if (sel === '.Plugin_Offer') {
              return [{
                querySelector: (s) => {
                  if (s.includes('img[alt]')) return { getAttribute: () => 'ShopX' };
                  if (s.includes('productPrice')) return { textContent: 'CHF 50.00' };
                  if (s.includes('/ext_')) return { getAttribute: () => 'javascript:alert(1)' };
                  return null;
                },
                getAttribute: () => null,
              }];
            }
            return [];
          },
        };
      }
    };
    try {
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '<html></html>' });
      const res = await fetchProductInfoDetailed('https://www.toppreise.ch/preisvergleich/Cat/Prod-p3', 2000, false);
      assert.equal(res.info.dealer, 'ShopX');
      assert.equal(res.info.dealerUrl, '');
    } finally {
      resetOriginCooldown();
      globalThis.fetch = prevFetch;
      if (prevParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevParser;
    }
  });

  it('ignores occasion/used and auction .Plugin_Offer blocks when picking cheapest offer', async () => {
    const mkOffer = ({ dealer, product, shipping, href, excluded = false }) => ({
      closest: (sel) => (excluded && sel.includes('.Plugin_OccasionList') ? {} : null),
      getAttribute: () => null,
      querySelector: (s) => {
        if (s.includes('img[alt]')) return { getAttribute: () => dealer };
        if (s.includes('productPrice')) return { textContent: `CHF ${product}` };
        if (s.includes('shippingPrice')) return { textContent: `CHF ${shipping}` };
        if (s.includes('/ext_')) return { getAttribute: () => href };
        return null;
      },
    });
    const newOffer = mkOffer({
      dealer: 'Amazon.de',
      product: '444.61',
      shipping: '444.61',
      href: '/ext_de?pid=794895&did=1&oid=1',
      excluded: false,
    });
    const usedOffer = mkOffer({
      dealer: 'verkaufen.ch',
      product: '418.00',
      shipping: '427.00',
      href: '/ext_de?pid=794895&did=1672&oid=2',
      excluded: true,
    });
    const doc = {
      querySelectorAll: (sel) => (sel === '.Plugin_Offer' ? [newOffer, usedOffer] : []),
    };
    const parsed = parseProductOffers(doc);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0].dealer, 'Amazon.de');

    const prevFetch = globalThis.fetch;
    const prevParser = globalThis.DOMParser;
    resetOriginCooldown();
    globalThis.DOMParser = class {
      parseFromString() { return doc; }
    };
    try {
      globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => '<html></html>' });
      const res = await fetchProductInfoDetailed('https://www.toppreise.ch/preisvergleich/Smartphones/SAMSUNG-Galaxy-S25-p794895', 2000, true);
      assert.equal(res.info.dealer, 'Amazon.de');
      assert.equal(res.info.offers, 1);
      assert.equal(res.info.dealerUrl, 'https://www.toppreise.ch/ext_de?pid=794895&did=1&oid=1');
    } finally {
      resetOriginCooldown();
      globalThis.fetch = prevFetch;
      if (prevParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevParser;
    }
  });
});

describe('fetchProductInfoDetailed dual-basis & URL dedup', () => {
  it('returns both p and s dealer info and deduplicates concurrent callers on the same URL', async () => {
    const prevFetch = globalThis.fetch;
    const prevParser = globalThis.DOMParser;
    resetOriginCooldown();
    const mkOffer = (dealer, product, shipping, href) => ({
      closest: () => null,
      getAttribute: () => null,
      querySelector: s => {
        if (s.includes('img[alt]')) return { getAttribute: () => dealer };
        if (s.includes('productPrice')) return { textContent: `CHF ${product}` };
        if (s.includes('shippingPrice')) return { textContent: `CHF ${shipping}` };
        if (s.includes('/ext_')) return { getAttribute: () => href };
        return null;
      }
    });
    const doc = {
      querySelectorAll: sel => (sel === '.Plugin_Offer' ? [
        mkOffer('ShopProd', '100.00', '115.00', '/ext_de?oid=1'),
        mkOffer('ShopShip', '104.00', '104.00', '/ext_de?oid=2')
      ] : [])
    };
    globalThis.DOMParser = class { parseFromString() { return doc; } };
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      await new Promise(r => setTimeout(r, 15));
      return { ok: true, status: 200, text: async () => '<html></html>' };
    };
    try {
      const url = 'https://www.toppreise.ch/preisvergleich/Cat/Dual-p9911';
      const [pRes, sRes] = await Promise.all([
        fetchProductInfoDetailed(url, 2000, false),
        fetchProductInfoDetailed(url, 2000, true)
      ]);
      assert.equal(calls, 1, 'concurrent p + s share one GET');
      assert.equal(pRes.info.dealer, 'ShopProd');
      assert.equal(pRes.altInfo.dealer, 'ShopShip');
      assert.equal(sRes.info.dealer, 'ShopShip');
      assert.equal(sRes.altInfo.dealer, 'ShopProd');
      const plain = await fetchProductInfo(url, 2000, false);
      assert.deepEqual(Object.keys(plain).sort(), ['dealer', 'dealerUrl', 'offers', 'totalOffers']);
    } finally {
      resetOriginCooldown();
      globalThis.fetch = prevFetch;
      if (prevParser === undefined) delete globalThis.DOMParser; else globalThis.DOMParser = prevParser;
    }
  });
});

describe('product image extraction & placeholder safety', () => {
  it('isPlaceholderImageUrl rejects blank /img/0/, data:, blob:, and prod_badges URLs', () => {
    assert.equal(isPlaceholderImageUrl(''), true);
    assert.equal(isPlaceholderImageUrl('data:image/svg+xml,<svg/>'), true);
    assert.equal(isPlaceholderImageUrl('blob:https://www.toppreise.ch/123'), true);
    assert.equal(isPlaceholderImageUrl('https://imgsrv.toppreise.ch/img/0/128'), true);
    assert.equal(isPlaceholderImageUrl('//imgsrv.toppreise.ch/img/0/80'), true);
    assert.equal(isPlaceholderImageUrl('https://www.toppreise.ch/files-34232123-/images/prod_badges/serie_48.png'), true);
    assert.equal(isPlaceholderImageUrl('https://imgsrv.toppreise.ch/img/818061/160-abc123'), false);
  });

  it('parseBestSrcsetUrl chooses highest density descriptor and ignores placeholders', () => {
    assert.equal(
      parseBestSrcsetUrl('//imgsrv.toppreise.ch/img/807691/50-aaa 1x, //imgsrv.toppreise.ch/img/807691/100-aaa 2x'),
      '//imgsrv.toppreise.ch/img/807691/100-aaa'
    );
    assert.equal(
      parseBestSrcsetUrl('//imgsrv.toppreise.ch/img/807691/160-aaa 2x'),
      '//imgsrv.toppreise.ch/img/807691/160-aaa'
    );
    assert.equal(parseBestSrcsetUrl('//imgsrv.toppreise.ch/img/0/128 2x'), '');
  });

  it('extractShareData ignores /img/0/ placeholder src and prefers 2x data-srcset', () => {
    const imgEl = {
      currentSrc: 'https://imgsrv.toppreise.ch/img/0/128',
      src: 'https://imgsrv.toppreise.ch/img/0/128',
      getAttribute: k => ({
        'data-src': '//imgsrv.toppreise.ch/img/818061/80-abc123',
        'data-srcset': '//imgsrv.toppreise.ch/img/818061/160-abc123 2x',
      }[k] || null),
    };
    const card = {
      querySelector: sel => (sel.includes('img') ? imgEl : null),
      querySelectorAll: sel => (sel === '.product-image img.Plugin_Image' ? [imgEl] : []),
    };
    assert.equal(extractShareData(card).imageUrl, 'https://imgsrv.toppreise.ch/img/818061/160-abc123');
  });

  it('extractShareData skips .overlay serie_48.png badge and picks real sibling Plugin_Image', () => {
    const overlayImg = {
      classList: { contains: c => c === 'overlay' },
      src: 'https://www.toppreise.ch/files-34232123-/images/prod_badges/serie_48.png',
      getAttribute: k => (k === 'class' ? 'overlay' : null),
    };
    const realImg = {
      classList: { contains: () => false },
      src: 'data:image/svg+xml,<svg/>',
      getAttribute: k => (k === 'data-srcset' ? '//imgsrv.toppreise.ch/img/779631/256-cbdbd7 2x' : null),
    };
    const card = {
      querySelector: sel => (sel === '.product-image img' ? overlayImg : null),
      querySelectorAll: sel => (sel === '.product-image img' ? [overlayImg, realImg] : []),
    };
    assert.equal(extractShareData(card).imageUrl, 'https://imgsrv.toppreise.ch/img/779631/256-cbdbd7');
  });

  it('extractShareData does not freeze empty imageUrl in card._tpShareData when image hydrates later', () => {
    let hydrated = false;
    const imgEl = {
      get src() { return hydrated ? '//imgsrv.toppreise.ch/img/818061/80-abc' : 'https://imgsrv.toppreise.ch/img/0/128'; },
      getAttribute: k => (hydrated && k === 'data-srcset' ? '//imgsrv.toppreise.ch/img/818061/160-abc 2x' : null),
    };
    const card = {
      classList: { contains: c => c === 'Plugin_Product' },
      querySelector: sel => (sel === 'img' ? imgEl : null),
      querySelectorAll: sel => (sel === 'img' ? [imgEl] : []),
    };
    assert.equal(extractShareData(card).imageUrl, '');
    hydrated = true;
    assert.equal(extractShareData(card).imageUrl, 'https://imgsrv.toppreise.ch/img/818061/160-abc');
  });

  it('extractDetailImageUrl prefers gallery rsImg over empty hover img, with og:image and JSON-LD fallbacks', () => {
    const hoverImg = { src: '', getAttribute: () => null };
    const rsImg = {
      src: '//imgsrv.toppreise.ch/img/818734/200-f3dabf',
      getAttribute: k => ({
        'srcset': '//imgsrv.toppreise.ch/img/818734/400-f3dabf 2x',
        'data-rsBigImg': '//imgsrv.toppreise.ch/img/818734/720-f3dabf',
      }[k] || null),
    };
    const docGallery = {
      querySelectorAll: sel => (sel === '#gallery img.rsImg' ? [rsImg] : (sel === 'img' ? [hoverImg, rsImg] : [])),
      querySelector: () => null,
    };
    assert.equal(extractDetailImageUrl(docGallery), 'https://imgsrv.toppreise.ch/img/818734/720-f3dabf');

    const docOg = {
      querySelectorAll: () => [],
      querySelector: sel => (sel.includes('og:image') ? { getAttribute: () => 'https://imgsrv.toppreise.ch/img/818734/360-f3dabf' } : null),
    };
    assert.equal(extractDetailImageUrl(docOg), 'https://imgsrv.toppreise.ch/img/818734/360-f3dabf');

    const docLd = {
      querySelector: () => null,
      querySelectorAll: sel => (sel === 'script[type="application/ld+json"]'
        ? [{ textContent: JSON.stringify({ '@type': 'Product', image: ['https://imgsrv.toppreise.ch/img/818734/400-f3dabf'] }) }]
        : []),
    };
    assert.equal(extractDetailImageUrl(docLd), 'https://imgsrv.toppreise.ch/img/818734/400-f3dabf');
  });
});

