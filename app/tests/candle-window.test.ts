/** The window of candles and the step through the strategies, with the mock backend. */
import { beforeAll, describe, expect, it } from 'vitest';
import { timesFrom } from '../src/api/client';
import { configureMock } from '../src/api/mock';
import * as app from '../src/state/app';
import { candleTimes, candleWindow, ensureCandles, ensureTimes } from '../src/state/candles';
import { lastToast, until } from './helpers';

const TOTAL = 500_000;
const range = () => {
  const w = candleWindow();
  return w.status === 'ready' ? [w.value.from, w.value.from + w.value.slice.time.length] : undefined;
};

describe('the window of candles', () => {
  beforeAll(async () => {
    configureMock({ latency: 0, runMs: 0, fail: null });
    app.setSynthCandles('500,000');
    await app.makeSynthetic();
  }, 60_000);

  it('moves to hold a trade that crosses its edge', async () => {
    await ensureCandles('w', TOTAL, 50);
    expect(range()).toEqual([0, 200_000]);
    await ensureCandles('w', TOTAL, 199_000 - 5_000, 197_000);
    expect(range()).toEqual([0, 200_000]);
    await ensureCandles('w', TOTAL, 195_000, 200_900);
    const [from, to] = range()!;
    expect(from).toBeLessThan(195_000);
    expect(to).toBeGreaterThan(200_900);
  });

  it('shows a trade that is longer than a window from its entry, and stays there', async () => {
    await ensureCandles('w', TOTAL, 150_000, 450_000);
    expect(range()).toEqual([148_000, 348_000]);
    const w = candleWindow();
    await ensureCandles('w', TOTAL, 150_000, 450_000);
    expect(candleWindow()).toBe(w);
  });

  it('reads the times from a buffer and from a plain array of bytes', () => {
    const times = [0, 1_704_153_600_123];
    const buffer = Float64Array.from(times).buffer;
    expect(Array.from(timesFrom(buffer))).toEqual(times);
    expect(Array.from(timesFrom(Array.from(new Uint8Array(buffer))))).toEqual(times);
  });

  it('loads the time of every candle once', async () => {
    await ensureTimes('w', TOTAL);
    const times = candleTimes(TOTAL);
    if (times.status !== 'ready') throw new Error(times.status);
    expect(times.value.length).toBe(TOTAL);
    const w = candleWindow();
    if (w.status !== 'ready') throw new Error(w.status);
    expect(times.value[w.value.from + 7]).toBe(w.value.slice.time[7]);
    await ensureTimes('w', TOTAL);
    expect(candleTimes(TOTAL)).toBe(times);
  });

  it('follows a new request while another window loads', async () => {
    const old = ensureCandles('w', TOTAL, 0);
    await ensureCandles('w', TOTAL, 490_000, 490_010);
    await old;
    expect(range()).toEqual([300_000, 500_000]);
  });
});

describe('step through the order', () => {
  it('tells a backend error from the end of the order', async () => {
    app.setSynthCandles('2,000');
    app.setStrategyCount('300');
    await app.makeSynthetic();
    await app.makeStrategies();
    await app.startRun();
    await until(() => app.hasResults());
    await new Promise((r) => setTimeout(r, 100));
    await app.openStrategy(0, 249);
    configureMock({ fail: 'query_results' });
    await app.step(1);
    configureMock({ fail: null });
    expect(lastToast()).toMatch(/did not open: no results/);
    // The next try asks the backend again.
    await app.step(1);
    await until(() => app.detailIndex() === 250);
    // After a failed load the count of the table is not known until its first page is back.
    configureMock({ fail: 'generate_data' });
    await app.makeSynthetic();
    configureMock({ fail: null });
    await app.step(1);
    expect(lastToast()).not.toMatch(/last strategy/);
    await until(() => app.detailIndex() === 251);
    await app.openStrategy(0, 299);
    await app.step(1);
    expect(lastToast()).toMatch(/last strategy/);
  });
});
