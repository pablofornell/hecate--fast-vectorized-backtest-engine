/** The mock answers as the backend (app/src-tauri/src/core.rs) in the cases that the UI meets. */
import { describe, expect, it } from 'vitest';
import { configureMock, handle } from '../src/api/mock';
import { binCount } from '../src/ui/fvbe/filterGeometry';
import type { MetricStats } from '../src/api/types';

const query = (offset: number) => ({ sort: { key: 'id' as const, descending: false }, filters: [], offset, limit: 10 });

describe('mock backend', () => {
  it('gives an empty page and empty stats before the first run', async () => {
    configureMock({ latency: 0, runMs: 0, fail: null });
    await handle('generate_data', { candles: 2_000, seed: 1 });
    await handle('generate_strategies', { count: 30, seed: 1 });
    expect(await handle('query_results', { query: query(20) })).toEqual({ total: 0, matched: 0, offset: 20, rows: [] });
    const stats = await handle('result_stats', { filters: [] });
    expect(stats).toHaveLength(7);
    for (const s of stats) expect(s).toMatchObject({ min: null, max: null, missing: 0, bins: new Array(40).fill(0) });
    await expect(handle('open_strategy', { id: 0 })).rejects.toMatch(/no results/);
  });

  it('gives the offset back as asked, also past the end', async () => {
    await handle('run_batch', { config: await handle('default_config', {}) });
    expect(await handle('query_results', { query: query(25) })).toMatchObject({ total: 30, matched: 30, offset: 25 });
    const past = await handle('query_results', { query: query(50) });
    expect(past).toMatchObject({ matched: 30, offset: 50, rows: [] });
  });

  it('gives each trade the times of its candles', async () => {
    const { trades } = await handle('open_strategy', { id: 0 });
    const { time, open } = await handle('get_candles', { from: 0, to: 2_000 });
    expect(trades.length).toBeGreaterThan(0);
    const slip = (await handle('default_config', {})).slippage_bps / 10_000;
    for (const t of trades) {
      expect([t.entry_time, t.exit_time]).toEqual([time[t.entry_index], time[t.exit_index]]);
      const atOpen = t.exit_price === open[t.exit_index] * (1 - (t.side === 'long' ? 1 : -1) * slip);
      expect(t.gap_exit).toBe(atOpen && (t.exit_reason === 'stop' || t.exit_reason === 'target'));
    }
  });

  it('stops a run that is cancelled after its last strategy, in the stretch of `runms`', async () => {
    // One strategy: the first frame computes all of it, so the cancel comes in the stretch after it.
    await handle('generate_strategies', { count: 1, seed: 1 });
    configureMock({ runMs: 1_500 });
    try {
      const run = handle('run_batch', { config: await handle('default_config', {}) });
      await new Promise((r) => setTimeout(r, 150));
      expect(await handle('cancel_run', {})).toBe(true);
      await expect(run).rejects.toMatch(/cancel/);
    } finally {
      configureMock({ runMs: 0 });
    }
  });
});

describe('histogram bins under the pointer', () => {
  const stats = (min: number, max: number, bins: number[]): MetricStats => ({ key: 'sharpe', min, max, missing: 0, bins });

  it('finds all equal values in bin 20, as the backend puts them', () => {
    const bins = new Array(40).fill(0);
    bins[20] = 12;
    const s = stats(2, 2, bins);
    const dom: [number, number] = [1.5, 2.5];
    expect(binCount(s, 2, dom)).toBe(12);
    expect(binCount(s, 2.02, dom)).toBe(12);
    expect(binCount(s, 1.99, dom)).toBe(0);
    expect(binCount(s, 1.6, dom)).toBe(0);
  });

  it('puts the maximum in the last bin and nothing outside the range', () => {
    const bins = Array.from({ length: 40 }, (_, i) => i);
    const s = stats(0, 40, bins);
    expect(binCount(s, 0, [0, 40])).toBe(0);
    expect(binCount(s, 10.5, [0, 40])).toBe(10);
    expect(binCount(s, 40, [0, 40])).toBe(39);
    expect(binCount(s, -1, [0, 40])).toBe(0);
  });
});
