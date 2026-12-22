/**
 * Times and equity rows for the charts of one strategy. The backend gives one equity value per
 * candle without times; the times come from the candles. Above 200,000 candles only a window of
 * candles is loaded, so the other times are estimated from the first time and the interval.
 */
import type { EquityPoint } from '../ui/domain';

export interface TimeSource {
  /** First candle of the loaded window, and its times in ms. */
  from: number;
  times: ArrayLike<number>;
  firstTime: number;
  intervalMs: number;
}

/**
 * The time of a candle in ms: exact inside the window, estimated outside it from the nearest window
 * edge and the interval. Data with gaps (weekends) makes the estimate early, never out of order.
 */
export function candleMs(src: TimeSource, index: number): number {
  const n = src.times.length;
  const i = index - src.from;
  if (n === 0) return src.firstTime + index * src.intervalMs;
  if (i < 0) return src.times[0] + i * src.intervalMs;
  if (i >= n) return src.times[n - 1] + (i - n + 1) * src.intervalMs;
  return src.times[i];
}

/** `true` when every candle time is exact (the window holds all candles). */
export const exactTimes = (src: TimeSource, total: number): boolean => src.from === 0 && src.times.length >= total;

/** Largest number of equity rows for the chart: more points than pixels only cost time. */
export const MAX_EQUITY_POINTS = 50_000;

/**
 * The equity rows for the chart, at most `MAX_EQUITY_POINTS`. When it must group candles, each row
 * keeps the lowest drawdown of its group (`group_min_drawdown`), so the deepest drawdown stays visible.
 * Times are strictly rising whole seconds, as the chart needs.
 */
export function equitySeries(src: TimeSource, equity: ArrayLike<number>, capital: number, limit = MAX_EQUITY_POINTS): EquityPoint[] {
  const n = equity.length;
  const step = Math.max(1, Math.ceil(n / limit));
  const out: EquityPoint[] = [];
  let peak = capital;
  let lastSec = -Infinity;
  for (let start = 0; start < n; start += step) {
    const end = Math.min(n, start + step);
    let low = 0;
    for (let i = start; i < end; i++) {
      if (equity[i] > peak) peak = equity[i];
      const dd = peak > 0 ? equity[i] / peak - 1 : 0;
      if (dd < low) low = dd;
    }
    const e = equity[end - 1];
    const dd = peak > 0 ? e / peak - 1 : 0;
    let sec = Math.floor(candleMs(src, end - 1) / 1000);
    if (sec <= lastSec) sec = lastSec + 1;
    lastSec = sec;
    out.push({ ts_ns: sec * 1e9, balance: e, equity: e, drawdown: dd, group_min_drawdown: step > 1 && low < dd ? low : null });
  }
  return out;
}
