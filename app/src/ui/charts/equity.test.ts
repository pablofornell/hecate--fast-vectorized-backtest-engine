// Port of the `#[cfg(test)]` cases of `charts/equity.rs` (+ the readout tests of `pages/results/equity_panel.rs`).
import { createEffect, createRoot } from 'solid-js';
import { describe, expect, it } from 'vitest';
import * as fmt from '../lib/fmt';
import { NANOS_PER_SECOND, type DrawdownEpisode, type EquityPoint } from '../domain';
import {
  ariaLabel,
  benchPoints,
  consistent,
  drawdownMarkers,
  episodeSecs,
  episodeView,
  equityDecimals,
  EquitySeries,
  EquityView,
  markText,
  markTexts,
  markWidth,
  percentDecimals,
  percentSpan,
  readoutTexts,
  span,
} from './equity';

const row = (tsS: number, equity: number, drawdown: number, low: number | null = null): EquityPoint => ({
  ts_ns: tsS * NANOS_PER_SECOND,
  balance: equity,
  equity,
  drawdown,
  group_min_drawdown: low,
});

const episode = (start: number, trough: number, recovery: number | null, depth: number): DrawdownEpisode => ({
  start_ns: start * NANOS_PER_SECOND,
  trough_ns: trough * NANOS_PER_SECOND,
  recovery_ns: recovery === null ? null : recovery * NANOS_PER_SECOND,
  depth,
  duration_ns: 0,
});

/** The width of the plot in the tests of the mark texts. */
const PLOT = 1000;
const deep = (depth: number) => episode(0, 10, 20, depth);

describe('equity', () => {
  it('rows with the same second keep the last row', () => {
    const s = EquitySeries.fromRows([row(10, 100, 0), row(10, 101, 0), row(20, 99, -0.02), row(15, 50, -0.5)]);
    expect(s.times).toEqual([10, 20]);
    expect(s.equity).toEqual([101, 99]);
    expect(s.start).toBe(100);
  });

  it('the drawdown is the true trough of the row', () => {
    const s = EquitySeries.fromRows([row(10, 100, 0), row(20, 99, -0.01, -0.04), row(30, 98, -0.02)]);
    expect(s.depth).toEqual([0, -4, -2]);
    expect(s.deepest()).toEqual([20, -4]);
    expect(s.drawdownPoints()[1].value).toBe(-4);
  });

  it('the percent unit is the change since the start', () => {
    const s = EquitySeries.fromRows([row(10, 200, 0), row(20, 210, 0)]);
    expect(s.value('currency', 1)).toBe(210);
    expect(Math.abs(s.value('percent', 1) - 5)).toBeLessThan(1e-9);
    expect(s.value('percent', 0)).toBe(0);
    const points = s.equityPoints('percent');
    expect(points.length).toBe(2);
    expect(Math.abs(points[1].value - 5)).toBeLessThan(1e-9);
    const flat = EquitySeries.fromRows([row(10, 0, 0), row(20, 5, 0)]);
    expect(flat.value('percent', 1)).toBe(0);
  });

  it('the nearest point is found for any time', () => {
    const s = EquitySeries.fromRows([row(100, 1, 0), row(200, 1, 0), row(400, 1, 0)]);
    expect(s.nearest(0)).toBe(0);
    expect(s.nearest(149)).toBe(0);
    expect(s.nearest(150)).toBe(0);
    expect(s.nearest(151)).toBe(1);
    expect(s.nearest(301)).toBe(2);
    expect(s.nearest(10_000)).toBe(2);
    expect(EquitySeries.fromRows([]).nearest(5)).toBeUndefined();
  });

  it('a unit and a scale that conflict are made consistent', () => {
    expect(consistent('currency', true, true, true)).toEqual(['percent', false]);
    expect(consistent('percent', true, false, true)).toEqual(['percent', false]);
    expect(consistent('currency', true, false, true)).toEqual(['currency', true]);
    expect(consistent('currency', true, false, false)).toEqual(['currency', false]);
  });

  it('an open drawdown lasts to the last row', () => {
    expect(episodeSecs(episode(100, 150, 200, -0.05), 1_000)).toEqual([100, 200]);
    expect(episodeSecs(episode(300, 350, null, -0.1), 1_000)).toEqual([300, 1_000]);
  });

  it('a selected drawdown gets twenty days of margin inside the data', () => {
    const day = 86_400;
    expect(episodeView(episode(100 * day, 110 * day, 130 * day, -0.05), 0, 1_000 * day)).toEqual([80 * day, 150 * day]);
    expect(episodeView(episode(5 * day, 6 * day, 7 * day, -0.05), 0, 1_000 * day)).toEqual([0, 27 * day]);
    expect(episodeView(episode(990 * day, 995 * day, null, -0.05), 0, 1_000 * day)).toEqual([970 * day, 1_000 * day]);
  });

  it('the markers have a rank and the first ones a depth', () => {
    const list = [episode(0, 300, 400, -0.0673), episode(0, 100, 150, -0.0509), episode(0, 200, 250, -0.0335), episode(0, 50, 60, -0.01)];
    const xs = [900, 300, 600, 100];
    const items = drawdownMarkers(list, 4, 3, 'red', xs, PLOT);
    expect(items.length).toBe(4);
    expect(items.map((m) => m.time)).toEqual([50, 100, 200, 300]);
    expect(items.map((m) => m.text)).toEqual(['4', '2  -5.09%', '3  -3.35%', '1  -6.73%']);
    expect(drawdownMarkers(list, 3, 3, 'red', xs, PLOT).length).toBe(3);
    expect(drawdownMarkers(list, 0, 3, 'red', xs, PLOT).length).toBe(0);
  });

  it('a text never leaves the plot', () => {
    const list = [deep(-0.0673), deep(-0.0509), deep(-0.0335), deep(-0.02)];
    expect(markTexts(list, 4, 3, [20, 990, 5, -30], PLOT)).toEqual(['number', 'number', 'nothing', 'nothing']);
    expect(markTexts(list, 1, 3, [500], PLOT)).toEqual(['full']);
  });

  it('a mark close to a deeper mark loses its depth', () => {
    const list = [deep(-0.0673), deep(-0.0509), deep(-0.0335)];
    expect(markTexts(list, 3, 3, [100, 110, 112], PLOT)).toEqual(['full', 'nothing', 'nothing']);
  });

  it('a mark keeps its number when the number fits', () => {
    expect(markTexts([deep(-0.0673), deep(-0.0509)], 2, 3, [100, 150], PLOT)).toEqual(['full', 'number']);
  });

  it('the deeper mark wins wherever it stands', () => {
    const list = [deep(-0.0673), deep(-0.0509), deep(-0.0335)];
    expect(markTexts(list, 3, 3, [300, 290, 120], PLOT)).toEqual(['full', 'nothing', 'full']);
  });

  it('marks beyond the labelled ones show a number at the most', () => {
    const list = [deep(-0.05), deep(-0.04), deep(-0.03), deep(-0.02)];
    expect(markTexts(list, 4, 2, [100, 300, 500, 700], PLOT)).toEqual(['full', 'full', 'number', 'number']);
    expect(markTexts(list, 1, 3, [undefined], PLOT)).toEqual(['number']);
    expect(markTexts(list, 2, 3, [], PLOT)).toEqual(['number', 'number']);
  });

  it('no two texts overlap for any positions', () => {
    const list = Array.from({ length: 5 }, (_, i) => deep(-0.05 + i * 0.01));
    for (const step of [1, 3, 7, 15, 30, 60, 90]) {
      const xs = Array.from({ length: 5 }, (_, i) => 100 + i * step);
      const kinds = markTexts(list, 5, 3, xs, PLOT);
      const spans = kinds
        .map((kind, rank) => [kind, rank] as const)
        .filter(([kind]) => kind !== 'nothing')
        .map(([kind, rank]) => {
          const w = markWidth([...markText(rank, list[rank].depth, kind)].length);
          return [xs[rank] - w / 2, xs[rank] + w / 2];
        });
      for (let i = 0; i < spans.length; i++) {
        for (const b of spans.slice(i + 1)) {
          const a = spans[i];
          expect(a[1] <= b[0] || b[1] <= a[0], `step ${step}: ${a} ${b}`).toBe(true);
        }
      }
    }
  });

  it('the percent axis gets decimals for its range', () => {
    expect(percentDecimals(0.01)).toBe(3);
    expect(percentDecimals(0.0004)).toBe(5);
    expect(percentDecimals(5)).toBe(1);
    expect(percentDecimals(120)).toBe(1);
    expect(percentDecimals(0.9)).toBe(1);
    expect(percentDecimals(0.5)).toBe(2);
    expect(percentDecimals(0)).toBe(2);
    expect(percentDecimals(NaN)).toBe(2);
    expect(percentDecimals(1e-12)).toBe(6);
  });

  it('the ticks of a percent axis read differently', () => {
    for (const s of [0.002, 0.01, 0.05, 0.3, 0.9, 4, 37, 250]) {
      const decimals = percentDecimals(s);
      const step = s / 8;
      expect(fmt.signed(-0.5 * s, decimals), `span ${s}, ${decimals} decimals`).not.toBe(fmt.signed(-0.5 * s + step, decimals));
    }
  });

  it('the span of a view covers only the points in view', () => {
    const s = EquitySeries.fromRows(Array.from({ length: 10 }, (_, i) => row(i, 100 + i, 0)));
    const [low, high] = percentSpan(s, 2, 4)!;
    expect(Math.abs(low - 2) < 1e-9 && Math.abs(high - 4) < 1e-9).toBe(true);
    const [low2, high2] = percentSpan(s, -50, 500)!;
    expect(Math.abs(low2) < 1e-9 && Math.abs(high2 - 9) < 1e-9).toBe(true);
    expect(percentSpan(s, 20, 30)).toBeUndefined();
    expect(percentSpan(s, -30, -20)).toBeUndefined();
    expect(percentSpan(EquitySeries.fromRows([]), 0, 1)).toBeUndefined();
  });

  it('a span has a least width and needs both ends', () => {
    expect(span(10, 50)).toEqual({ left: 10, width: 40 });
    expect(span(50, 10)).toEqual({ left: 10, width: 40 });
    expect(span(10, 10)?.width).toBe(2);
    expect(span(undefined, 10)).toBeUndefined();
    expect(span(10, undefined)).toBeUndefined();
  });

  it('the buy and hold line is in percent', () => {
    const out = benchPoints([
      { ts_ns: 10 * NANOS_PER_SECOND, value: 0 },
      { ts_ns: 10 * NANOS_PER_SECOND, value: 0.01 },
      { ts_ns: 20 * NANOS_PER_SECOND, value: -0.5 },
    ]);
    expect(out.length).toBe(2);
    expect(Math.abs(out[0].value - 1)).toBeLessThan(1e-9);
    expect(Math.abs(out[1].value + 50)).toBeLessThan(1e-9);
  });

  it('the text alternative names the range and the deepest drawdown', () => {
    const s = EquitySeries.fromRows([row(0, 100_000, 0), row(86_400, 93_270, -0.0673), row(2 * 86_400, 96_284, -0.0372)]);
    const text = ariaLabel(s, 'USD');
    expect(text.startsWith('Equity from 100,000 to 96,284 USD.'), text).toBe(true);
    expect(text).toContain('Deepest drawdown -6.73% on 1970-01-02.');
    expect(text).toContain('Left and Right');
    expect(ariaLabel(EquitySeries.fromRows([]), 'USD')).toContain('no equity rows');
  });

  it('the axis shows cents only for a small balance', () => {
    expect(equityDecimals(100_000)).toBe(0);
    expect(equityDecimals(1_000)).toBe(0);
    expect(equityDecimals(999)).toBe(2);
  });
});

describe('equity readout (equity_panel.rs)', () => {
  const data = () => EquitySeries.fromRows([row(0, 100_000, 0), row(3_600, 99_000, -0.01), row(7_200, 96_284.2, -0.0372)]);

  it('the readout defaults to the last point', () => {
    expect(readoutTexts(data(), 'currency', undefined)).toEqual(['1970-01-01 02:00', '96,284.20', '-3.72%']);
  });

  it('the readout follows the point and the unit', () => {
    expect(readoutTexts(data(), 'percent', 1)).toEqual(['1970-01-01 01:00', '-1.00%', '-1.00%']);
    expect(readoutTexts(data(), 'currency', 99)![1]).toBe('96,284.20');
    expect(readoutTexts(EquitySeries.fromRows([]), 'currency', undefined)).toBeUndefined();
  });
});

describe('equity view selection', () => {
  it('selecting the same drawdown again notifies, so the chart zooms again (Leptos `set`)', () => {
    const view = new EquityView({ selected: 2 });
    let runs = 0;
    const dispose = createRoot((d) => {
      createEffect(() => {
        view.selected();
        runs += 1;
      });
      return d;
    });
    return Promise.resolve().then(() => {
      const first = runs;
      view.setSelected(2);
      return Promise.resolve().then(() => {
        expect(runs).toBe(first + 1);
        dispose();
      });
    });
  });
});
