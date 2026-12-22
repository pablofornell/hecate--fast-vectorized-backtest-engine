/** Equity rows for the chart of one strategy, from one equity value and one time per candle. */
import type { EquityPoint } from '../ui/domain';

/** The candle that holds a time: the last one that starts at `ms` or before, else the first one. */
export function candleAt(times: ArrayLike<number>, ms: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= ms) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}

/** Largest number of equity rows for the chart: more points than pixels only cost time. */
export const MAX_EQUITY_POINTS = 50_000;

/**
 * The equity rows for the chart, at most `MAX_EQUITY_POINTS`. When it must group candles, each row
 * keeps the lowest drawdown of its group (`group_min_drawdown`), so the deepest drawdown stays visible.
 * Times are strictly rising whole seconds, as the chart needs.
 */
export function equitySeries(times: ArrayLike<number>, equity: ArrayLike<number>, capital: number, limit = MAX_EQUITY_POINTS): EquityPoint[] {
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
    let sec = Math.floor(times[end - 1] / 1000);
    if (sec <= lastSec) sec = lastSec + 1;
    lastSec = sec;
    out.push({ ts_ns: sec * 1e9, balance: e, equity: e, drawdown: dd, group_min_drawdown: step > 1 && low < dd ? low : null });
  }
  return out;
}
