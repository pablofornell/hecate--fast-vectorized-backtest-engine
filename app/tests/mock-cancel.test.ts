import { describe, expect, it } from 'vitest';
import { handle } from '../src/api/mock';

const query = { sort: { key: 'id' as const, descending: false }, filters: [], offset: 0, limit: 5 };

describe('mock run', () => {
  it('keeps the results of the previous run after a cancel, as the backend does', { timeout: 60_000 }, async () => {
    await handle('generate_data', { candles: 3_000, seed: 1 });
    await handle('generate_strategies', { count: 1_000, seed: 2 });
    const config = await handle('default_config', {});
    const first = await handle('run_batch', { config });
    const before = await handle('query_results', { query });
    expect(before.total).toBe(1_000);

    const second = handle('run_batch', { config });
    expect(await handle('cancel_run', {})).toBe(true);
    await expect(second).rejects.toMatch(/cancel/);

    const after = await handle('query_results', { query });
    expect(after).toEqual(before);
    const detail = await handle('open_strategy', { id: 0 });
    expect(detail.metrics).toEqual(before.rows[0].metrics);
    expect(first.runId).toBeGreaterThan(0);
  });
});
