import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PRESET_DATA_R5, PRESET_DATA_SYNTHETIC, expandRleSeries, previewStats, previewCoords } from '../../src/ui/calc-preview.js';

describe('calc-preview rolling ribbon', () => {
  it('draws a 2n-vertex corridor tracking local medians that contains the Ø line (R5 @ 90T)', () => {
    const now = Date.now();
    const points = expandRleSeries(PRESET_DATA_R5, now);
    assert.ok(points.length > 365, `expected multi-year preset, got ${points.length}`);
    const st = previewStats(points, { band: 0.10, hours: 48, enabled: true, horizonDays: 90, weightRecord: 0.5, minPoints: 1, cardPrice: 1299, now });
    assert.ok(Math.abs(st.median - st.filterMedian) > 1, `medians must diverge for this fixture (median=${st.median}, filterMedian=${st.filterMedian})`);
    const co = previewCoords(st.clean, { median: st.median, localMedians: st.localMedians, band: 0.10, cardPrice: 1299, dropped: st.dropped, recordLow: st.recordLow });
    assert.ok(co.ribbonAttr, 'expected a ribbon polygon');
    assert.equal(co.ribbonAttr.split(' ').length, 2 * st.clean.length);
    const ys = co.ribbonAttr.split(' ').map(v => parseFloat(v.split(',')[1]));
    const tops = ys.slice(0, st.clean.length);
    const bots = ys.slice(st.clean.length);
    assert.ok(Math.min(...tops) <= co.medianY && co.medianY <= Math.max(...bots), `corridor must contain the Ø line ${co.medianY}`);
    assert.equal(co.ribbonTopAttr + ' ' + co.ribbonBotAttr.split(' ').reverse().join(' '), co.ribbonAttr, 'edge paths must reconstruct the ribbon polygon');
  });
});

describe('calc-preview anchor link', () => {
  it('connects curve end to anchor when demo price differs (synthetic @ 400)', () => {
    const now = Date.now();
    const points = expandRleSeries(PRESET_DATA_SYNTHETIC, now);
    const st = previewStats(points, { band: 0.10, hours: 48, enabled: true, horizonDays: 0, weightRecord: 0.5, minPoints: 1, cardPrice: 400, now });
    const co = previewCoords(st.clean, { median: st.median, localMedians: st.localMedians, band: 0.10, cardPrice: 400, dropped: st.dropped, recordLow: st.recordLow });
    assert.ok(co.anchor, 'expected an anchor point');
    assert.ok(co.anchorLink, 'expected a connector segment');
    assert.ok(Math.abs(co.anchorLink.x1 - co.anchorLink.x2) < 1e-9, 'connector must be vertical');
    assert.ok(Math.abs(co.anchorLink.x1 - (296 - 10)) < 1e-9, `connector must sit at right edge, got ${co.anchorLink.x1}`);
    assert.notEqual(co.anchorLink.y1, co.anchorLink.y2);
  });
  it('omits the connector when anchor matches curve end', () => {
    const now = Date.now();
    const points = expandRleSeries(PRESET_DATA_SYNTHETIC, now);
    const st = previewStats(points, { band: 0.10, hours: 48, enabled: true, horizonDays: 0, weightRecord: 0.5, minPoints: 1, cardPrice: 400, now });
    const lastPrice = st.clean[st.clean.length - 1][1];
    const co = previewCoords(st.clean, { median: st.median, localMedians: st.localMedians, band: 0.10, cardPrice: lastPrice, dropped: st.dropped, recordLow: st.recordLow });
    assert.equal(co.anchorLink, null);
  });
});

describe('calc-preview getPageProductOptions', () => {
  it('extracts canonical PID and share title from catalog cards (F-06)', async () => {
    const { getPageProductOptions } = await import('../../src/ui/calc-preview.js');
    const { setCachedPriceStats } = await import('../../src/scanner/cache.js');
    const prevDoc = globalThis.document;

    const dummyStats = {
      tiefstpreis: 100,
      medianPrice: 120,
      timeSeries: [[Date.now() - 86400000, 120], [Date.now(), 100]]
    };
    setCachedPriceStats('p999', dummyStats, false, null, false);
    setCachedPriceStats('p999', dummyStats, false, null, true);

    const mockCard = {
      dataset: { entityId: 'p999' },
      querySelector: sel => {
        if (sel === 'a[href*="/p/"]') return { getAttribute: () => '/de/p/p999', textContent: 'Canon EOS R5' };
        if (sel.includes('.product-name') || sel.includes('.title')) return { textContent: 'Canon EOS R5' };
        return null;
      },
      querySelectorAll: () => []
    };

    globalThis.document = {
      querySelectorAll: sel => (sel.includes('.Plugin_Product, .mixedBrowsingListProduct') ? [mockCard] : [])
    };

    try {
      const opts = getPageProductOptions();
      assert.equal(opts.length, 1);
      assert.equal(opts[0].pid, 'p999');
      assert.ok(opts[0].label.includes('Canon EOS R5'));
    } finally {
      if (prevDoc) globalThis.document = prevDoc;
      else delete globalThis.document;
    }
  });

  it('reconstructs full unstripped series for page products with filtered outliers', async () => {
    const { fullSeries } = await import('../../src/scanner/cache.js');
    const now = Date.now();
    const entry = {
      timeSeries: [[now - 200000, 100], [now, 100]],
      filteredOutliers: [{ timestamp: now - 100000, price: 10, hours: 24, ratio: 0.1 }]
    };
    const reconstructed = fullSeries(entry);
    assert.equal(reconstructed.length, 3);
    assert.deepEqual(reconstructed.map(p => p[1]), [100, 10, 100]);
  });

  it('qualifies 0%-margin verified all-time low deals with badge: 0', () => {
    const now = Date.now();
    const points = [
      [now - 86400000 * 10, 100],
      [now - 86400000 * 8, 105],
      [now - 86400000 * 5, 100],
      [now - 86400000 * 4, 100],
      [now - 86400000 * 3, 100],
      [now - 86400000 * 2, 100],
      [now, 100]
    ];
    const st = previewStats(points, {
      band: 0.50,
      hours: 48,
      enabled: true,
      horizonDays: 365,
      weightRecord: 0.50,
      minPoints: 5,
      cardPrice: 100,
      now
    });
    assert.equal(st.qualifies, true);
    assert.equal(st.badge, 0);
    assert.equal(st.dMedian, 0);
    assert.equal(st.dRecord, 0);
  });

  it('previewCoords with maxPoints decimates 2200-point series while preserving bounds', () => {
    const base = Date.UTC(2020, 0, 1);
    const pts = [];
    const medians = [];
    for (let i = 0; i < 2200; i++) {
      const price = 100 + Math.sin(i / 20) * 15 + (i === 1234 ? -40 : 0);
      pts.push([base + i * 86400000, Math.round(price * 100) / 100]);
      medians.push(100);
    }
    const coFull = previewCoords(pts, { localMedians: medians, band: 0.2 });
    const coDec = previewCoords(pts, { localMedians: medians, band: 0.2, maxPoints: 200 });
    assert.equal(coFull.pointsAttr.split(' ').length, 2200);
    assert.ok(coDec.pointsAttr.split(' ').length <= 200);
    assert.ok(coDec.ribbonAttr.split(' ').length <= 400);
    assert.deepEqual(coDec.ticks.map(t => t.label), coFull.ticks.map(t => t.label));
  });

  it('previewStats reports failReason for min-points, flat-history, and above-low', () => {
    const now = Date.now();
    const pts = [
      [now - 86400000 * 10, 100],
      [now - 86400000 * 5, 120],
      [now, 100]
    ];
    const rMin = previewStats(pts, { minPoints: 5, cardPrice: 90, now });
    assert.equal(rMin.qualifies, false);
    assert.equal(rMin.failReason, 'min-points');

    const flatPts = Array.from({ length: 6 }, (_, i) => [now - 86400000 * (6 - i), 100]);
    const rFlat = previewStats(flatPts, { minPoints: 5, cardPrice: 100, now });
    assert.equal(rFlat.qualifies, false);
    assert.equal(rFlat.failReason, 'flat-history');

    const rAbove = previewStats(pts, { minPoints: 2, cardPrice: 115, now });
    assert.equal(rAbove.qualifies, false);
    assert.equal(rAbove.failReason, 'above-low');

    const rOk = previewStats(pts, { minPoints: 2, cardPrice: 90, now });
    assert.equal(rOk.qualifies, true);
    assert.equal(rOk.failReason, null);
  });

  it('previewCoords respects custom w, h, and marginRight for annotated gutter', () => {
    const now = Date.now();
    const points = expandRleSeries(PRESET_DATA_SYNTHETIC, now);
    const st = previewStats(points, { band: 0.10, hours: 48, enabled: true, horizonDays: 0, weightRecord: 0.5, minPoints: 1, cardPrice: 400, now });
    const co = previewCoords(st.clean, { w: 420, h: 132, marginRight: 64, median: st.median, localMedians: st.localMedians, band: 0.10, cardPrice: 400, dropped: st.dropped, recordLow: st.recordLow });
    assert.ok(Math.abs(co.anchor.x - (420 - 64)) < 1e-9);
  });
});
