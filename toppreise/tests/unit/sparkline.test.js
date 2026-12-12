import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { renderSparkline, renderDiscordChart, openSparklinePopout, closeSparklinePopout, mountKeepaSection, buildKeepaUrl, buildHagglezonUrl, buildAmazonSearchUrl, KEEPA_DOMAINS } from '../../src/ui/sparkline.js';
import { STYLES_OVERLAYS } from '../../src/ui/styles/overlays.js';

const DAY_S = 86400; // seconds, not helpers.js DAY (ms) — do not "fix"

describe('Interactive SVG Sparkline Component', () => {
  beforeEach(() => {
    // Mock document.createElementNS for Node environment
    globalThis.document = {
      body: {
        children: [],
        appendChild(ch) { this.children.push(ch); return ch; }
      },
      createElement(tag) {
        return {
          tagName: tag.toUpperCase(),
          id: '',
          textContent: '',
          style: {},
          attributes: {},
          children: [],
          classList: {
            classes: new Set(),
            add(c) { this.classes.add(c); },
            contains(c) { return this.classes.has(c); }
          },
          setAttribute(k, v) { this.attributes[k] = v; },
          getAttribute(k) { return this.attributes[k]; },
          appendChild(ch) { this.children.push(ch); return ch; },
          replaceChildren(...items) { this.children = [...items]; },
          remove() {
            const idx = globalThis.document.body.children.indexOf(this);
            if (idx >= 0) globalThis.document.body.children.splice(idx, 1);
          },
          listeners: {},
          addEventListener(type, fn) {
            (this.listeners[type] ||= []).push(fn);
          },
          removeEventListener() {},
          click() {
            (this.listeners.click || []).forEach(fn => fn());
          },
          focus() {},
          attachShadow() {
            return { innerHTML: '', getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], appendChild: () => {} };
          }
        };
      },
      createElementNS: (ns, tag) => {
        const el = {
          namespaceURI: ns,
          tagName: tag,
          style: {},
          attributes: {},
          classList: {
            classes: new Set(),
            add(c) { this.classes.add(c); },
            contains(c) { return this.classes.has(c); }
          },
          children: [],
          setAttribute(k, v) { this.attributes[k] = v; },
          getAttribute(k) { return this.attributes[k]; },
          appendChild(ch) { this.children.push(ch); return ch; },
          insertBefore(ch, ref) {
            const idx = this.children.indexOf(ref);
            if (idx >= 0) this.children.splice(idx, 0, ch);
            else this.children.unshift(ch);
            return ch;
          },
          querySelector(sel) {
            if (sel === 'polyline') return this.children.find(c => c.tagName === 'polyline');
            return null;
          }
        };
        return el;
      },
      getElementById(id) {
        if (id === 'tp-sparkline-popout') return globalThis.document.body.children.find(c => c.id === 'tp-sparkline-popout') || null;
        return null;
      },
      addEventListener() {},
      removeEventListener() {}
    };
  });

  it('renderDiscordChart embeds title text when provided', () => {
    const timeSeries = [
      [1700000000, 100],
      [1700100000, 90]
    ];
    const svgNoTitle = renderDiscordChart(timeSeries, 560, 220);
    assert.ok(svgNoTitle);
    assert.ok(!svgNoTitle.children.some(c => c.tagName === 'text' && c.getAttribute('font-size') === '12'));

    const svgWithTitle = renderDiscordChart(timeSeries, 560, 220, 'Thermaltake View 390');
    assert.ok(svgWithTitle);
    const titleText = svgWithTitle.children.find(c => c.tagName === 'text' && c.getAttribute('font-size') === '12');
    assert.ok(titleText, 'expected title text element in SVG');
    assert.ok(titleText.textContent.includes('Thermaltake View 390'));
  });

  it('openSparklinePopout stacks Keepa section for Amazon deals and includes copy buttons', () => {
    const timeSeries = [
      [1700000000, 100],
      [1700100000, 90]
    ];
    const popout = openSparklinePopout(timeSeries, {
      title: 'Thermaltake View 390',
      pid: '12345',
      dealer: 'Amazon.de',
      directUrl: 'https://www.amazon.de/dp/B0FHWR36F6'
    });
    assert.ok(popout);
    assert.equal(popout.getAttribute('role'), 'dialog');
    assert.equal(popout.getAttribute('aria-modal'), 'true');
    const panel = popout.children[0];
    assert.ok(panel);
    assert.ok(panel.className.includes('tp-popout-panel'));
    assert.ok(STYLES_OVERLAYS.includes('.tp-popout-panel') && STYLES_OVERLAYS.includes('max-height: 90vh'));
    assert.ok(STYLES_OVERLAYS.includes('.tp-popout-btn[hidden]'));
    assert.ok(STYLES_OVERLAYS.includes('@media (hover: none), (pointer: coarse)'));

    // Check header title contains product title
    const header = panel.children[0];
    const titleEl = header.children[0];
    assert.ok(titleEl.textContent.includes('Thermaltake View 390'));

    // Check copy button + close button in header
    const headerActions = header.children[1];
    const copyBtn = headerActions.children.find(c => c.textContent.includes('Bild kopieren'));
    assert.ok(copyBtn, 'expected Toppreise copy button');
    assert.equal(copyBtn.className, 'tp-popout-btn');
    const closeBtn = headerActions.children.find(c => c.className === 'tp-popout-close');
    assert.ok(closeBtn, 'expected popout close button');

    // Check Keepa section was appended with hidden copy button and chip range buttons
    const keepaSection = panel.children.find(c => c.id === 'tp-keepa-section');
    assert.ok(keepaSection, 'expected #tp-keepa-section for Amazon deal');
    const keepaToolbar = keepaSection.children[0].children[1];
    const keepaCopyBtn = keepaToolbar.children.find(c => c.textContent.includes('Bild kopieren'));
    assert.equal(keepaCopyBtn?.hidden, true);
    const activeRangeBtn = keepaToolbar.children.find(c => c.textContent === '365T');
    assert.equal(activeRangeBtn?.className, 'tp-popout-chip tp-active');
    assert.equal(activeRangeBtn?.getAttribute('aria-pressed'), 'true');

    closeSparklinePopout();
  });

  it('closeSparklinePopout cleans up popout element from document.body', () => {
    const timeSeries = [[1700000000, 100], [1700100000, 90]];
    globalThis.document.getElementById = id => globalThis.document.body.children.find(c => c.id === id) || null;
    const popout = openSparklinePopout(timeSeries, { title: 'Test Product' });
    assert.ok(popout);
    assert.equal(globalThis.document.body.children.includes(popout), true);

    closeSparklinePopout();
    assert.equal(globalThis.document.body.children.includes(popout), false);
  });

  it('returns null for insufficient data points (< 2)', () => {
    assert.equal(renderSparkline(null), null);
    assert.equal(renderSparkline([]), null);
    assert.equal(renderSparkline([[1700000000, 100]]), null);
  });

  it('renders SVG polyline with single neutral color for price drop', () => {
    const timeSeries = [
      [1700000000, 120.00],
      [1700100000, 110.00],
      [1700200000, 99.00]
    ];
    const svg = renderSparkline(timeSeries, 60, 20);
    assert.ok(svg);
    assert.equal(svg.getAttribute('width'), '60');
    assert.equal(svg.getAttribute('height'), '20');
    assert.ok(svg.classList.contains('tp-sparkline'));

    const titleEl = svg.children[0];
    assert.equal(titleEl.tagName, 'title');
    assert.ok(!svg.getAttribute('title'));
    const polyline = svg.children[1];
    assert.ok(polyline);
    assert.equal(polyline.getAttribute('stroke'), '#3b82f6'); // Single color, no trend coding
    assert.ok(titleEl.textContent.includes('120.00'));
    assert.ok(titleEl.textContent.includes('99.00'));
  });

  it('renders the same single color when price increases', () => {
    const timeSeries = [
      [1700000000, 80.00],
      [1700100000, 95.00]
    ];
    const svg = renderSparkline(timeSeries, 60, 20);
    assert.ok(svg);
    const polyline = svg.children[1];
    assert.equal(polyline.getAttribute('stroke'), '#3b82f6'); // Same color regardless of direction
  });

  it('bare path renders title + polyline + endpoint dot (no grid)', () => {
    const timeSeries = [
      [1700000000, 120.00],
      [1700100000, 110.00],
      [1700200000, 99.00]
    ];
    const svg = renderSparkline(timeSeries, 44, 13);
    assert.equal(svg.children.length, 3);
    assert.equal(svg.children[0].tagName, 'title');
    assert.equal(svg.children[1].tagName, 'polyline');
    assert.equal(svg.children[2].tagName, 'circle');
    assert.ok(!svg.children.some(c => c.tagName === 'line' || c.tagName === 'text'));
    const polyline = svg.children[1];
    const pts = polyline.getAttribute('points').split(' ');
    const [lx, ly] = pts[pts.length - 1].split(',');
    assert.equal(svg.children[2].getAttribute('cx'), lx);
    assert.equal(svg.children[2].getAttribute('cy'), ly);
  });

  it('axes:true draws Y grid + month grid + endpoint dot', () => {
    const start = Date.UTC(2025, 0, 1) / 1000; // Jan 1 2025 (s timestamps)
    const timeSeries = Array.from({ length: 100 }, (_, i) => [start + i * DAY_S, 100 - i * 0.2 + (i % 7)]);
    const svg = renderSparkline(timeSeries, 360, 100, { axes: true });
    assert.ok(svg);
    const lines = svg.children.filter(c => c.tagName === 'line');
    const yLines = lines.filter(l => l.getAttribute('opacity') === '0.8');
    const xLines = lines.filter(l => l.getAttribute('opacity') === '0.6');
    assert.ok(yLines.length >= 2, `expected >=2 Y lines, got ${yLines.length}`);
    assert.ok(xLines.length >= 1, `expected >=1 X month line, got ${xLines.length}`);
    const circles = svg.children.filter(c => c.tagName === 'circle');
    assert.equal(circles.length, 1);
    const polyline = svg.children.find(c => c.tagName === 'polyline');
    assert.equal(circles[0].getAttribute('fill'), polyline.getAttribute('stroke'));
    // Dot sits at last polyline point
    const pts = polyline.getAttribute('points').split(' ');
    const [lx, ly] = pts[pts.length - 1].split(',');
    assert.equal(circles[0].getAttribute('cx'), lx);
    assert.equal(circles[0].getAttribute('cy'), ly);
  });

  it('axes:true on young series falls back to day labels', () => {
    const start = Date.UTC(2025, 0, 1) / 1000;
    const timeSeries = Array.from({ length: 10 }, (_, i) => [start + i * DAY_S, 50 + i]);
    const svg = renderSparkline(timeSeries, 360, 100, { axes: true });
    assert.ok(svg);
    const lines = svg.children.filter(c => c.tagName === 'line');
    assert.ok(lines.filter(l => l.getAttribute('opacity') === '0.8').length >= 2);
    assert.ok(lines.filter(l => l.getAttribute('opacity') === '0.6').length >= 1);
    const xLabels = svg.children.filter(c => c.tagName === 'text' && !c.textContent.startsWith('CHF'));
    assert.ok(xLabels.length >= 1, `expected day labels like 5.1, got ${JSON.stringify(xLabels.map(t => t.textContent))}`);
    assert.equal(svg.children.filter(c => c.tagName === 'circle').length, 1);
  });

  it('axes:true on few-weeks series falls back to week labels', () => {
    const start = Date.UTC(2025, 0, 6) / 1000; // a Monday
    const timeSeries = Array.from({ length: 21 }, (_, i) => [start + i * DAY_S, 50 + (i % 5)]);
    const svg = renderSparkline(timeSeries, 360, 100, { axes: true });
    assert.ok(svg);
    const lines = svg.children.filter(c => c.tagName === 'line');
    assert.ok(lines.filter(l => l.getAttribute('opacity') === '0.6').length >= 1);
  });

  it('axes:true deduplicates Y-axis labels when min === max', () => {
    const timeSeries = [[1700000000, 100], [1700086400, 100]];
    const svg = renderSparkline(timeSeries, 360, 100, { axes: true });
    assert.ok(svg);
    const yLabels = svg.children.filter(c => c.tagName === 'text' && c.textContent.startsWith('CHF '));
    assert.equal(yLabels.length, 1);
  });

  it('filters out Infinity prices instead of producing NaN coordinates', () => {
    const timeSeries = [[1700000000, 100], [1700040000, Infinity], [1700086400, 120]];
    const svg = renderSparkline(timeSeries, 360, 100);
    assert.ok(svg);
    const polyline = svg.children.find(c => c.tagName === 'polyline');
    assert.ok(polyline);
    assert.equal(polyline.getAttribute('points').includes('NaN'), false);
  });

  it('returns null for zero, negative, NaN, or collapsed chart dimensions', () => {
    const ts = [[1700000000, 100], [1700086400, 90]];
    assert.equal(renderSparkline(ts, 0, 20), null);
    assert.equal(renderSparkline(ts, 60, 0), null);
    assert.equal(renderSparkline(ts, -10, 20), null);
    assert.equal(renderSparkline(ts, NaN, 20), null);
    assert.equal(renderSparkline(ts, 5, 20), null);
    assert.equal(renderDiscordChart(ts, 40, 100, 'T'), null);
  });

  it('copyKeepaChartToClipboard falls back to URL copy when imgEl has 0x0 natural size', async () => {
    const { copyKeepaChartToClipboard } = await import('../../src/ui/sparkline.js');
    const prevNav = globalThis.navigator;
    const origDebug = console.debug;
    console.debug = () => {};
    let copiedText = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async t => { copiedText = t; }, write: async () => { throw new Error('must not write blank png'); } } }
    });
    try {
      const ok = await copyKeepaChartToClipboard({ complete: false, naturalWidth: 0, naturalHeight: 0 }, 'Title', 'B000000000', 'https://graph.keepa.com/x.png');
      assert.equal(ok, true);
      assert.equal(copiedText, 'https://graph.keepa.com/x.png');
    } finally {
      console.debug = origDebug;
      if (prevNav === undefined) delete globalThis.navigator;
      else Object.defineProperty(globalThis, 'navigator', { configurable: true, value: prevNav });
    }
  });

  it('buildKeepaUrl supports whitelisted EU domains and falls back to de', () => {
    assert.equal(KEEPA_DOMAINS.length, 5);
    assert.ok(buildKeepaUrl('B0FHWR36F6', 90, 560, 220, 'fr').includes('domain=fr'));
    assert.ok(buildKeepaUrl('B0FHWR36F6', 365, 560, 220, 'co.uk').includes('domain=co.uk'));
    assert.ok(buildKeepaUrl('B0FHWR36F6', 365, 560, 220, 'it').includes('domain=it'));
    assert.ok(buildKeepaUrl('B0FHWR36F6', 365, 560, 220, 'es').includes('domain=es'));
    assert.ok(buildKeepaUrl('B0FHWR36F6', 365, 560, 220, 'xx&evil=1').includes('domain=de'));
  });

  it('buildHagglezonUrl builds ASIN deep-link and rejects empty input', () => {
    assert.equal(buildHagglezonUrl('B0FHWR36F6'), 'https://www.hagglezon.com/de/s/B0FHWR36F6');
    assert.equal(buildHagglezonUrl('  B0FHWR36F6  '), 'https://www.hagglezon.com/de/s/B0FHWR36F6');
    assert.equal(buildHagglezonUrl(''), '');
    assert.equal(buildHagglezonUrl('   '), '');
    assert.equal(buildHagglezonUrl(null), '');
  });

  it('openSparklinePopout switches EU Keepa domains and renders Hagglezon link only when ASIN resolves', async () => {
    const timeSeries = [[1700000000, 100], [1700100000, 90]];
    const popout = openSparklinePopout(timeSeries, {
      title: 'Thermaltake View 390',
      pid: 'eu-test-1',
      dealer: 'Amazon.de',
      directUrl: 'https://www.amazon.de/dp/B0FHWR36F6'
    });
    await new Promise(r => setTimeout(r, 0));
    const panel = popout.children[0];
    const keepaSection = panel.children.find(c => c.id === 'tp-keepa-section');
    const keepaTitle = keepaSection.children[0].children[0];
    const keepaToolbar = keepaSection.children[0].children[1];
    const keepaBody = keepaSection.children[1];

    const deBtn = keepaToolbar.children.find(c => c.textContent === 'DE');
    const frBtn = keepaToolbar.children.find(c => c.textContent === 'FR');
    assert.equal(deBtn?.getAttribute('aria-pressed'), 'true');
    assert.equal(frBtn?.getAttribute('aria-pressed'), 'false');

    const linksRow = keepaBody.children.find(c => c.className === 'tp-keepa-links');
    assert.ok(linksRow, 'expected .tp-keepa-links');
    const hagglezonLink = linksRow.children.find(c => c.textContent.includes('Hagglezon'));
    assert.equal(hagglezonLink?.href, 'https://www.hagglezon.com/de/s/B0FHWR36F6');

    // Switch to FR
    frBtn.click();
    assert.equal(frBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(deBtn.getAttribute('aria-pressed'), 'false');
    const img = keepaBody.children.find(c => c.tagName === 'IMG');
    assert.ok(img.src.includes('domain=fr'));
    assert.ok(keepaTitle.textContent.includes('Amazon.fr'));
    const keepaLink = linksRow.children[0];
    const amzLink = linksRow.children[1];
    assert.equal(keepaLink.href, 'https://keepa.com/#!product/4-B0FHWR36F6');
    assert.equal(amzLink.href, 'https://www.amazon.fr/dp/B0FHWR36F6');
    assert.equal(amzLink.textContent, 'Auf Amazon.fr ansehen ↗');
    closeSparklinePopout();

    // Missing ASIN omits Hagglezon link
    const popoutNoAsin = openSparklinePopout(timeSeries, {
      title: 'No ASIN Product',
      pid: 'eu-test-no-asin',
      dealer: 'Amazon.de',
      directUrl: ''
    });
    await new Promise(r => setTimeout(r, 0));
    const noAsinBody = popoutNoAsin.children[0].children.find(c => c.id === 'tp-keepa-section').children[1];
    assert.equal(noAsinBody.children.some(c => c.className === 'tp-keepa-links'), false);
    closeSparklinePopout();
  });

  it('buildAmazonSearchUrl builds encoded search URL and rejects blank input', () => {
    assert.equal(buildAmazonSearchUrl('  Sony   WH-1000XM5  '), 'https://www.amazon.de/s?k=Sony%20WH-1000XM5');
    assert.equal(buildAmazonSearchUrl('Sony WH-1000XM5', 'fr'), 'https://www.amazon.fr/s?k=Sony%20WH-1000XM5');
    assert.equal(buildAmazonSearchUrl('Sony WH-1000XM5', 'bad'), 'https://www.amazon.de/s?k=Sony%20WH-1000XM5');
    assert.equal(buildAmazonSearchUrl('   '), '');
    assert.equal(buildAmazonSearchUrl(null), '');
  });

  it('openSparklinePopout marks Keepa chart as reference when Amazon is not the cheapest offer', async () => {
    const timeSeries = [[1700000000, 100], [1700100000, 90]];
    const popout = openSparklinePopout(timeSeries, {
      title: 'Sony WH-1000XM5',
      pid: 'ref-test-1',
      dealer: 'Digitec',
      amazonDealer: 'Amazon.de',
      amazonUrl: 'https://www.amazon.de/dp/B0REFCHAR1',
      amazonPrice: 129.5
    });
    await new Promise(r => setTimeout(r, 0));

    const panel = popout.children[0];
    const keepaSection = panel.children.find(c => c.id === 'tp-keepa-section');
    assert.ok(keepaSection);
    assert.ok(keepaSection.className.includes('tp-keepa-reference'));
    assert.equal(keepaSection.getAttribute('data-tp-keepa-reference'), 'true');
    const keepaHeader = keepaSection.children[0];
    assert.equal(keepaHeader.hidden, false);
    const keepaTitle = keepaHeader.children[0];
    assert.ok(keepaTitle.textContent.includes('(Referenz)'));

    const keepaBody = keepaSection.children[1];
    const refBanner = keepaBody.children.find(c => c.className === 'tp-keepa-ref-banner');
    assert.ok(refBanner, 'expected .tp-keepa-ref-banner');
    const refBadge = refBanner.children.find(c => c.className === 'tp-keepa-ref-badge');
    const refText = refBanner.children.find(c => c.className === 'tp-keepa-ref-text');
    assert.equal(refBadge?.textContent, 'Zur Referenz');
    assert.ok(refText?.textContent.includes('CHF 129.50'));
    assert.ok(refText?.textContent.includes('nicht günstigstes Angebot'));
    closeSparklinePopout();
  });

  it('openSparklinePopout collapses to subtle Amazon search link when no Amazon listing exists', async () => {
    const timeSeries = [[1700000000, 100], [1700100000, 90]];
    const popout = openSparklinePopout(timeSeries, {
      title: 'Swiss Exclusive Toaster',
      pid: 'no-amz-fallback-1',
      dealer: 'Digitec'
    });
    await new Promise(r => setTimeout(r, 0));

    const panel = popout.children[0];
    const keepaSection = panel.children.find(c => c.id === 'tp-keepa-section');
    assert.ok(keepaSection);
    assert.ok(keepaSection.className.includes('tp-keepa-fallback'));
    assert.equal(keepaSection.children[0].hidden, true);
    const keepaBody = keepaSection.children[1];
    const row = keepaBody.children.find(c => c.className === 'tp-keepa-fallback-row');
    assert.ok(row, 'expected .tp-keepa-fallback-row');
    assert.ok(row.children.some(c => c.textContent.includes('Kein Amazon-Angebot auf Toppreise')));
    const searchLink = row.children.find(c => c.tagName === 'A' && c.textContent.includes('Auf Amazon.de suchen'));
    assert.ok(searchLink);
    assert.equal(searchLink.href, 'https://www.amazon.de/s?k=Swiss%20Exclusive%20Toaster');
    closeSparklinePopout();
  });

  it('mountKeepaSection preserves extraClass across reference and fallback transitions', async () => {
    const host1 = globalThis.document.createElement('div');
    const sec1 = mountKeepaSection(host1, {
      title: 'Logitech MX Keys S',
      pid: 'native-extra-ref',
      dealer: 'Digitec',
      amazonDealer: 'Amazon.de',
      amazonUrl: 'https://www.amazon.de/dp/B0MXKEYS01',
      amazonPrice: 99.9
    }, { sectionId: '', extraClass: 'tp-native-chart-keepa' });
    assert.ok(sec1.className.includes('tp-native-chart-keepa'));
    await new Promise(r => setTimeout(r, 0));
    assert.ok(sec1.className.includes('tp-native-chart-keepa'));
    assert.ok(sec1.className.includes('tp-keepa-reference'));

    const host2 = globalThis.document.createElement('div');
    const sec2 = mountKeepaSection(host2, {
      title: 'No Amazon Product',
      pid: 'native-extra-fallback',
      dealer: 'Digitec'
    }, { sectionId: '', extraClass: 'tp-native-chart-keepa' });
    await new Promise(r => setTimeout(r, 0));
    assert.ok(sec2.className.includes('tp-native-chart-keepa'));
    assert.ok(sec2.className.includes('tp-keepa-fallback'));
  });
});

