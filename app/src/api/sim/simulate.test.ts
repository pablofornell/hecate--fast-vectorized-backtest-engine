import { describe, expect, it } from 'vitest';
import type { Config } from '../types';
import { synthetic } from './candles';
import { AtrCache, simulate } from './simulate';
import { strategies } from './strategies';

const config: Config = { initial_capital: 10_000, trade_value: 10_000, fee_bps: 5, slippage_bps: 2 };

describe('mock simulation', () => {
  const candles = synthetic(20_000, 1);
  const atrs = new AtrCache(candles);
  const set = strategies(200, 7);

  it('gives the same metrics in the batch and in the detail', () => {
    for (let id = 0; id < 40; id++) {
      const batch = simulate(candles, set[id], config, 7, id, atrs, false);
      const detail = simulate(candles, set[id], config, 7, id, atrs, true);
      expect(detail.metrics).toEqual(batch.metrics);
      expect(detail.equity!.length).toBe(20_000);
      expect(detail.trades!.length).toBe(batch.metrics.trades);
    }
  });

  it('keeps the equity, the trades and the metrics consistent (SPEC section 5)', () => {
    for (let id = 0; id < 40; id++) {
      const { metrics, trades, equity } = simulate(candles, set[id], config, 7, id, atrs, true);
      const net = trades!.reduce((s, t) => s + t.profit, 0);
      expect(metrics.net_profit).toBeCloseTo(net, 6);
      expect(equity![equity!.length - 1]).toBeCloseTo(config.initial_capital + net, 6);
      let peak = config.initial_capital;
      let dd = 0;
      for (const e of equity!) {
        peak = Math.max(peak, e);
        dd = Math.max(dd, peak - e);
      }
      expect(metrics.max_drawdown).toBeCloseTo(dd, 6);
      for (let i = 1; i < trades!.length; i++) expect(trades![i].entry_index).toBeGreaterThan(trades![i - 1].exit_index);
      for (const t of trades!) {
        expect(t.exit_index).toBeGreaterThanOrEqual(t.entry_index);
        if (t.exit_reason === 'signal') expect(t.exit_index).toBeGreaterThan(t.entry_index);
      }
      if (metrics.trades === 0) expect(metrics.win_rate).toBeNull();
    }
  });

  it('gives a spread of results, with some profitable strategies', () => {
    const metrics = set.map((s, id) => simulate(candles, s, config, 7, id, atrs, false).metrics);
    const profitable = metrics.filter((m) => m.net_profit > 0).length;
    expect(profitable).toBeGreaterThan(10);
    expect(profitable).toBeLessThan(190);
    expect(metrics.some((m) => m.trades > 100)).toBe(true);
  });
});
