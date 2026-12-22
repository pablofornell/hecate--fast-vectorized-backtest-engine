/**
 * The equity of a strategy for the Helios equity chart: rows with the drawdown (SPEC section 5: the
 * first peak is the initial capital), the worst drawdown episodes and the buy and hold line.
 */
import type { DrawdownEpisode, EquityPoint, SeriesPoint } from '../ui/domain';

const NS_PER_MS = 1_000_000;

/** One row per candle. `drawdown` is `equity / peak - 1`, zero or negative. */
export function equityRows(timesMs: ArrayLike<number>, equity: ArrayLike<number>, capital: number): EquityPoint[] {
  const rows: EquityPoint[] = new Array(equity.length);
  let peak = capital;
  for (let i = 0; i < equity.length; i++) {
    const e = equity[i];
    if (e > peak) peak = e;
    rows[i] = { ts_ns: timesMs[i] * NS_PER_MS, balance: e, equity: e, drawdown: peak > 0 ? e / peak - 1 : 0 };
  }
  return rows;
}

/**
 * The drawdowns from a peak to the recovery, the deepest first, at most `limit`. A drawdown that has
 * not recovered at the last candle has no recovery time.
 */
export function drawdownEpisodes(timesMs: ArrayLike<number>, equity: ArrayLike<number>, capital: number, limit = 5): DrawdownEpisode[] {
  const out: DrawdownEpisode[] = [];
  let peak = capital;
  let peakAt = 0;
  let trough = 0;
  let troughAt = -1;
  const close = (recovery: number | null) => {
    if (troughAt < 0) return;
    const end = recovery ?? equity.length - 1;
    out.push({
      start_ns: timesMs[peakAt] * NS_PER_MS,
      trough_ns: timesMs[troughAt] * NS_PER_MS,
      recovery_ns: recovery === null ? null : timesMs[recovery] * NS_PER_MS,
      depth: peak > 0 ? trough / peak - 1 : 0,
      duration_ns: (timesMs[end] - timesMs[peakAt]) * NS_PER_MS,
    });
    troughAt = -1;
  };
  for (let i = 0; i < equity.length; i++) {
    const e = equity[i];
    if (e >= peak) {
      close(i);
      peak = e;
      peakAt = i;
    } else if (troughAt < 0 || e < trough) {
      trough = e;
      troughAt = i;
    }
  }
  close(null);
  out.sort((a, b) => a.depth - b.depth);
  return out.slice(0, limit);
}

/** Buy and hold from the first close, as a ratio. */
export function buyAndHold(timesMs: ArrayLike<number>, closes: ArrayLike<number>): SeriesPoint[] {
  const first = closes[0];
  if (!(first > 0)) return [];
  const out: SeriesPoint[] = new Array(closes.length);
  for (let i = 0; i < closes.length; i++) out[i] = { ts_ns: timesMs[i] * NS_PER_MS, value: closes[i] / first - 1 };
  return out;
}

/** `true` when the equity stays above zero, so a log scale can show it. */
export function staysPositive(equity: ArrayLike<number>): boolean {
  for (let i = 0; i < equity.length; i++) if (!(equity[i] > 0)) return false;
  return equity.length > 0;
}
