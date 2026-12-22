import { describe, expect, it } from 'vitest';
import type { Metrics, ResultRow } from '../src/api/types';
import { runQuery, stats } from '../src/api/sim/query';

const m = (over: Partial<Metrics>): Metrics => ({ net_profit: 0, max_drawdown: 0, max_drawdown_pct: 0, sharpe: 0, profit_factor: 1, win_rate: 0.5, trades: 10, ...over });
const rows: ResultRow[] = [
  { id: 0, name: 'S00000 RSI14 < 30 L', sides: ['long'], metrics: m({ sharpe: 1.5, profit_factor: null }) },
  { id: 1, name: 'S00001 EMA20 x> EMA50 S', sides: ['short'], metrics: m({ sharpe: -0.2, profit_factor: 0.8 }) },
  { id: 2, name: 'S00002 rsi7 > 70 LS', sides: ['long', 'short'], metrics: m({ sharpe: 1.5, profit_factor: 2 }) },
  { id: 3, name: 'S00003 Donchian LS', sides: ['long', 'short'], metrics: m({ sharpe: null as unknown as number, trades: 0, profit_factor: null }) },
];
const q = (over: object) => ({ sort: { key: 'sharpe' as const, descending: true }, filters: [], offset: 0, limit: 100, ...over });

describe('mock query', () => {
  it('sorts null last in both directions and breaks ties by id', () => {
    expect(runQuery(rows, q({})).rows.map((r) => r.id)).toEqual([0, 2, 1, 3]);
    expect(runQuery(rows, q({ sort: { key: 'sharpe', descending: false } })).rows.map((r) => r.id)).toEqual([1, 0, 2, 3]);
  });
  it('filters with inclusive bounds; null never passes a bound', () => {
    expect(runQuery(rows, q({ filters: [{ key: 'sharpe', min: 1.5 }] })).matched).toBe(2);
    // id 0 has trades and no loss: it counts as +Infinity. id 3 has no trades: it stays null.
    expect(runQuery(rows, q({ filters: [{ key: 'profit_factor', min: 1 }] })).rows.map((r) => r.id)).toEqual([0, 2]);
    expect(runQuery(rows, q({ filters: [{ key: 'profit_factor', max: 1000 }] })).rows.map((r) => r.id)).toEqual([2, 1]);
  });
  it('sorts a profit factor without loss first and one without trades last', () => {
    expect(runQuery(rows, q({ sort: { key: 'profit_factor', descending: true } })).rows.map((r) => r.id)).toEqual([0, 2, 1, 3]);
    expect(runQuery(rows, q({ sort: { key: 'profit_factor', descending: false } })).rows.map((r) => r.id)).toEqual([1, 2, 0, 3]);
  });
  it('searches without case and filters sides', () => {
    expect(runQuery(rows, q({ search: 'RSI' })).matched).toBe(2);
    expect(runQuery(rows, q({ side: 'long' })).matched).toBe(3);
    expect(runQuery(rows, q({ side: 'both' })).matched).toBe(2);
    const page = runQuery(rows, q({ offset: 3, limit: 2 }));
    expect(page).toMatchObject({ total: 4, matched: 4, offset: 3 });
    expect(page.rows).toHaveLength(1);
    expect(() => runQuery(rows, q({ limit: 1001 }))).toThrow();
  });
  it('bins the distributions and counts the missing values', () => {
    const s = stats(rows, []).find((x) => x.key === 'profit_factor')!;
    expect(s).toMatchObject({ min: 0.8, max: 2, missing: 2 });
    expect(s.bins).toHaveLength(40);
    expect(s.bins.reduce((a, b) => a + b, 0)).toBe(2);
    expect(s.bins[39]).toBe(1);
    const one = stats([rows[0]], []).find((x) => x.key === 'sharpe')!;
    expect(one.bins[20]).toBe(1);
    const none = stats(rows, [{ key: 'trades', min: 100 }])[0];
    expect(none).toMatchObject({ min: null, max: null });
  });
});
