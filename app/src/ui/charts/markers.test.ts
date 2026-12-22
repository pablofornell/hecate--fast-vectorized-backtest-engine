// Port of the `#[cfg(test)]` cases of `charts/markers.rs`.
import { describe, expect, it } from 'vitest';
import { NANOS_PER_SECOND, type BarRow, type Side, type TradeMarker } from '../domain';
import { select, toPoints, window, type MarkerPoint } from './markers';
import { resample } from './resample';

const points = (count: number): MarkerPoint[] =>
  Array.from({ length: count }, (_, i) => ({ secs: i * 10, side: i % 2 === 0 ? 'buy' : 'sell' }));

const marker = (tsS: number, side: Side, id: string): TradeMarker => ({ ts_ns: tsS * NANOS_PER_SECOND, side, price: 1, quantity: 1, order_id: id });

/** Bars of one minute from t = 600 s, with a gap from t = 720 s to t = 1200 s. */
const bars = (): BarRow[] =>
  [600, 660, 1200, 1260].map((s) => ({ ts_ns: s * NANOS_PER_SECOND, open: 1, high: 1, low: 1, close: 1, volume: 0, count: null, bucket_ns: null }));

describe('markers', () => {
  it('window is inclusive', () => {
    const p = points(10);
    expect(window(p, 20, 40)).toEqual([2, 5]);
    expect(window(p, 25, 25)).toEqual([3, 3]);
    expect(window(p, 500, 600)).toEqual([10, 10]);
  });

  it('many markers are not drawn', () => {
    const p = points(5_000);
    expect(select(p, 0, 100)).toEqual({ kind: 'draw', start: 0, end: 11 });
    expect(select(p, 0, 50_000)).toEqual({ kind: 'too_many', count: 5_000 });
  });

  it('points are sorted and sit on bars', () => {
    const p = toPoints([marker(1_320, 'buy', 'a'), marker(670, 'sell', 'b')], bars());
    expect(p).toEqual([
      { secs: 660, side: 'sell' },
      { secs: 1_260, side: 'buy' },
    ]);
  });

  it('fills in a gap and before the first bar', () => {
    const p = toPoints(
      [marker(300, 'buy', 'before'), marker(600, 'buy', 'at the first open'), marker(900, 'sell', 'in the gap'), marker(1_200, 'sell', 'at the open after the gap')],
      bars(),
    );
    expect(p.map((x) => x.secs)).toEqual([660, 660]);
  });

  it('markers follow the timeframe', () => {
    const oneMinute = bars();
    const fiveMinutes = resample(oneMinute, 300 * NANOS_PER_SECOND);
    const markers = [marker(670, 'buy', 'a'), marker(1_290, 'sell', 'b')];
    const secs = (b: BarRow[]) => toPoints(markers, b).map((p) => p.secs);
    expect(secs(oneMinute)).toEqual([660, 1_260]);
    expect(secs(fiveMinutes)).toEqual([600, 1_200]);
    for (const b of [oneMinute, fiveMinutes]) {
      const times = b.map((x) => x.ts_ns / NANOS_PER_SECOND);
      expect(secs(b).every((t) => times.includes(t))).toBe(true);
    }
  });

  it('no bars give no markers', () => {
    expect(toPoints([marker(5, 'buy', 'a')], [])).toEqual([]);
  });

  it('a window shows only the fills inside it', () => {
    const win = bars().slice(0, 2);
    const markers = [
      marker(300, 'buy', 'before the window'),
      marker(670, 'sell', 'inside'),
      marker(720, 'buy', 'at the close of the last bar'),
      marker(900, 'sell', 'after the window'),
      marker(1_300, 'buy', 'far after'),
    ];
    const secs = (end?: number) => toPoints(markers, win, end).map((p) => p.secs);
    expect(secs()).toEqual([660, 660, 660, 660]);
    expect(secs(720 * NANOS_PER_SECOND)).toEqual([660, 660]);
  });
});
