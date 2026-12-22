/**
 * The state module (src/state/app.ts) with the mock backend, as the app uses them: a cancelled or
 * failed run, and a failed load, show the previous results again, with the open strategy
 * (docs/APP-API.md, "Cancel or failure").
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { setBrowserPicker } from '../src/api/client';
import { configureMock, handle } from '../src/api/mock';
import * as app from '../src/state/app';
import { toResultQuery } from '../src/state/query';
import { matchedCount, tableStatus } from '../src/state/results';
import { lastToast, until } from './helpers';

const doneRun = () => {
  const r = app.run();
  return r.status === 'done' ? r.summary.runId : undefined;
};
const openId = () => {
  const d = app.detail();
  return d.status === 'ready' ? d.value.id : undefined;
};
/** The id at a display index in the order of the table, from the backend. */
const idAt = async (index: number) => (await handle('query_results', { query: toResultQuery(app.query(), index, 1) })).rows[0].id;

/** Starts a run that lasts about `ms` and waits until it runs. `done` settles when it ends. */
async function startLongRun(ms: number): Promise<{ done: Promise<unknown> }> {
  configureMock({ runMs: ms });
  const done = app.startRun();
  await until(() => app.run().status === 'running');
  return { done };
}

describe('the state layer keeps the previous results', () => {
  beforeAll(async () => {
    configureMock({ latency: 0, runMs: 0, fail: null });
    app.setSynthCandles('3,000');
    app.setStrategyCount('400');
    await app.makeSynthetic();
    await app.makeStrategies();
    await app.startRun();
    expect(doneRun()).toBe(1);
    await until(() => tableStatus() === 'ready');
  }, 60_000);

  it('shows the open strategy again after a cancel, with previous and next', async () => {
    const id = await idAt(3);
    await app.openStrategy(id, 3);
    expect(openId()).toBe(id);

    const { done: run } = await startLongRun(3_000);
    // While the run is active, the old results and the strategy are hidden.
    expect(app.hasResults()).toBe(false);
    expect(app.viewBlocked('strategy')).toBeDefined();
    await app.cancelRun();
    await run;

    expect(doneRun()).toBe(1);
    expect(openId()).toBe(id);
    expect(app.detailIndex()).toBe(3);
    expect(app.selectedId()).toBe(id);
    expect(app.viewBlocked('strategy')).toBeUndefined();
    expect(app.viewBlocked('results')).toBeUndefined();
    expect(lastToast()).toMatch(/^Run cancelled after .* results of run 1 are still shown/);
    await until(() => tableStatus() === 'ready');
    expect(matchedCount()).toBe(400);

    // Next and previous step through the same order as before the run.
    await app.step(1);
    const next = await idAt(4);
    await until(() => openId() === next);
    expect(app.detailIndex()).toBe(4);
    await app.step(-1);
    await until(() => openId() === id);
    expect(app.detailIndex()).toBe(3);
  });

  it('shows the open strategy again after a failed run', async () => {
    const id = openId();
    configureMock({ fail: 'run_batch' });
    try {
      await app.startRun();
    } finally {
      configureMock({ fail: null });
    }
    expect(doneRun()).toBe(1);
    expect(openId()).toBe(id);
    expect(app.detailIndex()).toBe(3);
    expect(lastToast()).toMatch(/^The run failed: .*results of run 1 are still shown/);
  });

  it('opens again a strategy that was still loading when the run started', async () => {
    const id = await idAt(7);
    const opening = app.openStrategy(id, 7);
    expect(app.detail().status).toBe('loading');
    const { done: run } = await startLongRun(3_000);
    await app.cancelRun();
    await Promise.all([run, opening]);
    await until(() => openId() === id);
    expect(app.detailIndex()).toBe(7);
  });

  it('forgets the place in the order when the order changed during the run', async () => {
    const id = openId();
    const { done: run } = await startLongRun(3_000);
    app.setQuery({ ...app.query(), sort: { key: 'net_profit', descending: true } });
    await app.cancelRun();
    await run;
    expect(openId()).toBe(id);
    expect(app.detailIndex()).toBeUndefined();
    app.setQuery({ ...app.query(), sort: { key: 'sharpe', descending: true } });
  });

  it('keeps the old candles and results when a CSV file does not load', async () => {
    const before = app.data();
    const id = openId();
    setBrowserPicker(async () => '/data/bad.csv');
    await app.openCsv();
    expect(app.data()).toBe(before);
    expect(app.dataMode()).toBe('synthetic');
    expect(doneRun()).toBe(1);
    expect(openId()).toBe(id);
    expect(lastToast()).toMatch(/^The candles did not load, the old candles stay: invalid candles/);
  });

  it('keeps the old strategies and results when a JSON file does not load', async () => {
    const before = app.strategies();
    setBrowserPicker(async () => '/data/bad-strategies.json');
    await app.openStrategiesFile();
    expect(app.strategies()).toBe(before);
    expect(app.strategyMode()).toBe('random');
    expect(doneRun()).toBe(1);
    expect(lastToast()).toMatch(/^The strategies did not load, the old strategies stay: invalid strategy/);
  });

  it('does not show old results again when another load replaced them meanwhile', async () => {
    const strategiesBefore = app.strategies();
    // With latency the CSV fails after about 120 ms, the strategies work after about 40 ms.
    configureMock({ latency: 20 });
    setBrowserPicker(async () => '/data/bad.csv');
    try {
      const csv = app.openCsv();
      // The CSV load has begun (after the dialog) and keeps run 1 to show again if it fails.
      await until(() => app.data().status === 'loading');
      expect(app.hasResults()).toBe(false);
      await app.makeStrategies();
      expect(app.data().status).toBe('loading');
      await csv;
    } finally {
      configureMock({ latency: 0 });
    }
    expect(app.strategies()).not.toBe(strategiesBefore);
    expect(app.data().status).toBe('ready');
    expect(app.hasResults()).toBe(false);
    expect(app.detail().status).toBe('idle');
    // A new run for the next tests.
    await app.startRun();
    await until(() => tableStatus() === 'ready');
    expect(app.hasResults()).toBe(true);
  });

  it('checks again for a run after the file dialog', async () => {
    const before = app.data();
    const id = doneRun();
    let run: Promise<unknown> | undefined;
    setBrowserPicker(async () => {
      run = (await startLongRun(3_000)).done;
      return '/data/other.csv';
    });
    await app.openCsv();
    expect(app.data()).toBe(before);
    expect(lastToast()).toBe('Wait for the run to end, or cancel it.');
    await app.cancelRun();
    await run;
    expect(doneRun()).toBe(id);
  });

  it('tells the way out when the backend still runs a batch that the page did not start', async () => {
    const id = doneRun();
    configureMock({ runMs: 3_000 });
    const orphan = handle('run_batch', { config: await handle('default_config', {}) }).catch((e: unknown) => e);
    await app.startRun();
    expect(doneRun()).toBe(id);
    expect(lastToast()).toMatch(/still runs an earlier batch .* Press Ctrl\+\. to cancel it/);
    // The page has no run, but Cancel still stops the one of the backend.
    await app.cancelRun();
    expect(lastToast()).toBe('A run that was still active was cancelled.');
    expect(await orphan).toMatch(/cancel/);
    await app.cancelRun();
    expect(lastToast()).toBe('No run is active.');
  });

  it('shows the config of the run, not a later change of the setup', async () => {
    const { done: run } = await startLongRun(3_000);
    const fee = (app.run() as { config: { fee_bps: number } }).config.fee_bps;
    app.setConfig({ ...app.config(), fee_bps: '99' });
    expect((app.run() as { config: { fee_bps: number } }).config.fee_bps).toBe(fee);
    await app.cancelRun();
    await run;
    app.setConfig({ ...app.config(), fee_bps: String(fee) });
  });
});
