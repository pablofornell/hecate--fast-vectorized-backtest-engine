/**
 * Edges of the run in the state module, with the mock backend and two client calls that can be
 * made to fail: the progress listener, and a cancel that comes too late.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { configureMock } from '../src/api/mock';
import { lastToast, until } from './helpers';

/** `cancelAnswers`: the answers of the next `cancel_run` calls; when it is empty, the mock answers. */
const control = vi.hoisted(() => ({ listenFails: false, cancelAnswers: [] as boolean[] }));

vi.mock('../src/api/client', async (original) => {
  const real = await original<typeof import('../src/api/client')>();
  return {
    ...real,
    onRunProgress: (handler: Parameters<typeof real.onRunProgress>[0]) =>
      control.listenFails ? Promise.reject('the event listener is not available') : real.onRunProgress(handler),
    cancelRun: async () => (control.cancelAnswers.length ? control.cancelAnswers.shift()! : real.cancelRun()),
  };
});

const app = await import('../src/state/app');

describe('run edges', () => {
  beforeAll(async () => {
    configureMock({ latency: 0, runMs: 0, fail: null });
    app.setSynthCandles('2,000');
    app.setStrategyCount('100');
    await app.makeSynthetic();
    await app.makeStrategies();
  }, 60_000);

  it('does not stay in "running" when the progress listener fails', async () => {
    control.listenFails = true;
    try {
      await app.startRun();
    } finally {
      control.listenFails = false;
    }
    const r = app.run();
    expect(r.status).toBe('failed');
    expect(r.status === 'failed' && r.message).toBe('the event listener is not available');
    expect(app.runBlocked()).toBeUndefined();
  });

  it('ends "Cancelling" when the backend says that no run was active', async () => {
    configureMock({ runMs: 600 });
    const done = app.startRun();
    // After the first progress event the backend has begun: a `false` means the run has ended.
    await until(() => {
      const r = app.run();
      return r.status === 'running' && !!r.progress;
    });
    control.cancelAnswers = [false];
    await app.cancelRun();
    const r = app.run();
    expect(r.status === 'running' && r.cancelling).toBe(false);
    await done;
    expect(app.run().status).toBe('done');
    expect(lastToast()).not.toMatch(/cancel/i);
  });

  it('cancels a run that the backend had not begun when the cancel came', async () => {
    configureMock({ runMs: 3_000 });
    // The first cancel_run answers `false`, as the backend does before it begins the run. Only the
    // cancel that goes again at the first progress event can stop this run.
    control.cancelAnswers = [false];
    const done = app.startRun();
    const r = app.run();
    expect(r.status === 'running' && r.progress).toBeUndefined();
    await app.cancelRun();
    expect(control.cancelAnswers).toEqual([]);
    const now = app.run();
    expect(now.status === 'running' && now.cancelling).toBe(true);
    await done;
    expect(lastToast()).toMatch(/^Run cancelled after/);
  });
});
