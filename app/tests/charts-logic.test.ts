import { describe, expect, it } from 'vitest';
import type { MetricStats, ResultRow, Trade } from '../src/api/types';
import { bars, domain, roundStep, roundTo, valueAt, xAt } from '../src/ui/fvbe/filterGeometry';
import { boxBounds, paretoFront, PointGrid, points, robustRange } from '../src/ui/fvbe/scatter';
import { chartSeconds, tradeMarkers, tradesInView } from '../src/ui/fvbe/tradeMarkers';

const stat = (min: number, max: number, bins: number[]): MetricStats => ({ key: 'sharpe', min, max, missing: 0, bins });

describe('filter histogram', () => {
  it('maps values and pixels both ways', () => {
    const d = domain(stat(-1, 3, [1, 2]), undefined)!;
    expect(d).toEqual([-1, 3]);
    expect(xAt(1, d, 200)).toBe(100);
    expect(valueAt(100, d, 200)).toBe(1);
    expect(valueAt(-50, d, 200)).toBe(-1);
    expect(domain(stat(2, 2, [5]), undefined)).toEqual([1.5, 2.5]);
  });
  it('draws bars with a square-root height', () => {
    const b = bars(stat(0, 4, [1, 4, 0, 16]), [0, 4], 400, 32);
    expect(b).toHaveLength(4);
    expect(b[3].height).toBe(32);
    expect(b[1].height).toBe(16);
    expect(b[2].height).toBe(0);
    expect(b[0].x).toBe(0);
  });
  it('rounds dragged values to a clean step', () => {
    expect(roundStep([0, 4], false)).toBe(0.01);
    expect(roundStep([0, 10_000], true)).toBe(50);
    expect(roundTo(0.30000000000000004, 0.01)).toBe(0.3);
  });
});

const row = (id: number, sharpe: number, dd: number, net = 1): ResultRow => ({
  id,
  name: `S${id}`,
  sides: ['long'],
  metrics: { net_profit: net, max_drawdown: 0, max_drawdown_pct: dd, sharpe, profit_factor: 1, win_rate: 0.5, trades: 10 },
});

describe('strategy map', () => {
  const rows = [row(0, 1, 0.1), row(1, 2, 0.3), row(2, 0.5, 0.05), row(3, 1.5, 0.2), row(4, 0.8, 0.15)];
  it('finds the strategies that no other beats on both axes', () => {
    const p = points(rows, 'max_drawdown_pct', 'sharpe');
    const front = paretoFront(p, 'max_drawdown_pct', 'sharpe').map((i) => rows[p.index[i]].id);
    // Lower drawdown is better, higher Sharpe is better.
    expect(front).toEqual([2, 0, 3, 1]);
  });
  it('leaves out rows without a value and pads the range', () => {
    const withNull = [...rows, { ...row(9, 0, 0), metrics: { ...row(9, 0, 0).metrics, sharpe: null as unknown as number } }];
    expect(points(withNull, 'max_drawdown_pct', 'sharpe').missing).toBe(1);
    const [lo, hi] = robustRange(Float64Array.from([0, 10]));
    expect(lo).toBeCloseTo(-0.5);
    expect(hi).toBeCloseTo(10.5);
    const base = Array.from({ length: 200 }, (_, i) => i / 2);
    // A far outlier is left out; a near extreme stays in view.
    expect(robustRange(Float64Array.from([...base, 10_000]))[1]).toBeLessThan(200);
    expect(robustRange(Float64Array.from([...base, 150]))[1]).toBeGreaterThan(150);
  });
  it('makes bounds that keep every point of a box', () => {
    expect(boxBounds(1.23456, 9.87654, false, false)).toEqual({ min: 1.234, max: 9.877 });
    expect(boxBounds(-1.23456, -0.00123456, false, false)).toEqual({ min: -1.235, max: -0.001234 });
    expect(boxBounds(0, 12_345.6, false, false)).toEqual({ min: 0, max: 12_350 });
    // A side at the edge of the plot is open: the points on the edge are beyond the axis.
    expect(boxBounds(0.5, 32.14, false, true)).toEqual({ min: 0.5, max: undefined });
    expect(boxBounds(0.5, 32.14, true, false)).toEqual({ min: undefined, max: 32.14 });
    // The filter of the axis stays on an open side: a box never brings strategies back.
    expect(boxBounds(0.9, 2.37, true, false, { min: 1 })).toEqual({ min: 1, max: 2.37 });
    expect(boxBounds(0.05, 0.21, false, true, { max: 0.2 })).toEqual({ min: 0.05, max: 0.2 });
  });
  it('finds the nearest point', () => {
    const grid = new PointGrid(Float32Array.from([10, 50, 52]), Float32Array.from([10, 50, 50]));
    expect(grid.nearest(51.5, 50)).toBe(2);
    expect(grid.nearest(30, 30)).toBeUndefined();
  });
});

const t = (entry: number, exit: number, side: 'long' | 'short' = 'long', profit = 1): Trade => ({
  side,
  entry_index: entry,
  exit_index: exit,
  entry_price: 1,
  exit_price: 1,
  units: 1,
  fees: 0,
  swap: 0,
  profit,
  exit_reason: 'signal',
  entry_time: entry * 60_000,
  exit_time: exit * 60_000,
  gap_exit: false,
});

describe('trade markers', () => {
  const trades = [t(0, 5), t(10, 12, 'short', -1), t(20, 30), t(40, 41)];
  it('finds the trades that touch a candle range', () => {
    expect(tradesInView(trades, 11, 25)).toEqual([1, 3]);
    expect(tradesInView(trades, 31, 39)).toEqual([3, 3]);
    expect(tradesInView(trades, 0, 100)).toEqual([0, 4]);
  });
  it('makes entry and exit markers in time order', () => {
    const colors = { up: 'u', down: 'd', profit: 'p', loss: 'l', ink: 'i' };
    const marks = tradeMarkers(trades, 0, 2, (c) => c * 60, colors, 1);
    expect(marks).toHaveLength(4);
    expect(marks.map((m) => m.time)).toEqual([0, 300, 600, 720]);
    expect(marks[2]).toMatchObject({ shape: 'arrowDown', position: 'aboveBar', text: 'Short' });
    expect(marks[3]).toMatchObject({ shape: 'circle', color: 'l' });
  });
  it('makes candle seconds strictly rising', () => {
    expect(Array.from(chartSeconds([1000, 1500, 2000, 5000]))).toEqual([1, 2, 3, 5]);
  });
});
