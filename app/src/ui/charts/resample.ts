/**
 * Chart timeframes: resampling of price bars and the mapping of a fill to its bar.
 * Port of `backtester-core/src/domain/resample.rs`. All functions are pure.
 *
 * The `ts_ns` of a `BarRow` is the **open** time of the bar. A bucket starts at a UTC time and holds
 * the bars with an open time inside it:
 * - a fixed timeframe starts at a multiple of its length since the Unix epoch;
 * - a week starts on Monday 00:00 UTC (ISO 8601);
 * - a month starts on the first day of the calendar month, 00:00 UTC.
 * A bucket without a bar makes no bar: the result has gaps for weekends and sessions.
 */
import { NANOS_PER_SECOND, type BarRow } from '../domain';

export const MINUTE_NS = 60 * NANOS_PER_SECOND;
export const HOUR_NS = 60 * MINUTE_NS;
export const DAY_NS = 24 * HOUR_NS;
export const WEEK_NS = 7 * DAY_NS;
/** Day number of the first Monday after the Unix epoch (1970-01-05). The epoch was a Thursday. */
const FIRST_MONDAY = 4;
/** The shortest month. A bar source longer than this cannot make months. */
const SHORTEST_MONTH_NS = 28 * DAY_NS;

/** `i64::MAX` and `i64::MIN` as numbers, for the saturating arithmetic of the Rust code. */
export const I64_MAX = 9_223_372_036_854_775_807;
export const I64_MIN = -9_223_372_036_854_775_808;
/** Saturates a value to the `i64` range, like `saturating_add` / `saturating_mul`. */
export const sat = (value: number): number => Math.min(I64_MAX, Math.max(I64_MIN, value));

/** Rust `i64::div_euclid` for a positive divisor. */
export const divEuclid = (value: number, by: number): number => Math.floor(value / by);

/**
 * A timeframe of the chart: a fixed length in nanoseconds from the epoch (a number above 0),
 * `'week'` (from Monday 00:00 UTC) or `'month'` (a calendar month from the first day 00:00 UTC).
 *
 * Rust: `enum Timeframe { Fixed(i64), Week, Month }`. A primitive keeps `===` and signal equality.
 */
export type Timeframe = number | 'week' | 'month';

/** Why a timeframe is not available for a bar source. */
export type Unavailable = 'not_time_based' | 'too_low' | 'not_multiple';

/** One entry of the timeframe control. */
export interface TimeframeOption {
  timeframe: Timeframe;
  /** `true` for the timeframe of the source rows. The chart shows the stored rows as they are. */
  is_source: boolean;
  /** `true` for the timeframe of the backtest. */
  is_backtest: boolean;
  /** The reason why the user cannot select the timeframe. `null` when it is available. */
  unavailable: Unavailable | null;
  /** `true` when the stored rows cannot make the timeframe, but a read of the run bars from the catalog can. */
  needs_window: boolean;
}

/** The timeframes that the control always lists, from short to long. */
export const STANDARD: readonly Timeframe[] = [
  MINUTE_NS,
  5 * MINUTE_NS,
  15 * MINUTE_NS,
  30 * MINUTE_NS,
  HOUR_NS,
  4 * HOUR_NS,
  DAY_NS,
  'week',
  'month',
];

/** Returns the timeframe of a bar length. `undefined` for a length of zero or less. 7 days give `'week'`. */
export function fromNs(ns: number): Timeframe | undefined {
  if (ns <= 0) return undefined;
  if (ns === WEEK_NS) return 'week';
  return ns;
}

/** Returns the length in nanoseconds. A month has no fixed length: the result is `undefined`. */
export function lengthNs(tf: Timeframe): number | undefined {
  if (tf === 'week') return WEEK_NS;
  if (tf === 'month') return undefined;
  return tf;
}

/** Returns a short label: `15s`, `5m`, `4h`, `1D`, `1W` or `1mo`. */
export function label(tf: Timeframe): string {
  if (tf === 'week') return '1W';
  if (tf === 'month') return '1mo';
  const ns = tf;
  if (ns % DAY_NS === 0) return `${ns / DAY_NS}D`;
  if (ns % HOUR_NS === 0) return `${ns / HOUR_NS}h`;
  if (ns % MINUTE_NS === 0) return `${ns / MINUTE_NS}m`;
  if (ns % NANOS_PER_SECOND === 0) return `${ns / NANOS_PER_SECOND}s`;
  return `${Math.trunc(ns / 1_000_000)}ms`;
}

/** Returns the start of the bucket that holds an open time. The unit is nanoseconds. */
export function bucketStart(tf: Timeframe, tsNs: number): number {
  if (tf === 'week') {
    const day = divEuclid(tsNs, DAY_NS);
    return (Math.floor((day - FIRST_MONDAY) / 7) * 7 + FIRST_MONDAY) * DAY_NS;
  }
  if (tf === 'month') {
    const date = new Date(Math.floor(tsNs / 1_000_000));
    const start = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
    // Outside the range of a date: keep the time as it is.
    return Number.isFinite(start) ? start * 1_000_000 : tsNs;
  }
  const ns = Math.max(tf, 1);
  return sat(divEuclid(tsNs, ns) * ns);
}

/** Returns the start of the bucket after the bucket that starts at `startNs`. */
export function nextBucketStart(tf: Timeframe, startNs: number): number {
  if (tf === 'week') return sat(startNs + WEEK_NS);
  // A month has 28 to 31 days: 32 days after the start is inside the next month.
  if (tf === 'month') return bucketStart(tf, sat(startNs + 32 * DAY_NS));
  return sat(startNs + Math.max(tf, 1));
}

/**
 * Checks that rows of the length `sourceNs` can make this timeframe. Returns the reason when they
 * cannot, else `null`. `sourceNs` is `null`/`undefined` when the rows have no fixed time length.
 */
export function check(tf: Timeframe, sourceNs: number | null | undefined): Unavailable | null {
  if (sourceNs == null || !(sourceNs > 0)) return 'not_time_based';
  const source = sourceNs;
  if (tf === 'month') {
    if (source > SHORTEST_MONTH_NS) return 'too_low';
    // A row would cross the start of a month.
    if (DAY_NS % source !== 0) return 'not_multiple';
    return null;
  }
  const length = lengthNs(tf) ?? 1;
  if (length < source) return 'too_low';
  if (length % source !== 0) return 'not_multiple';
  return null;
}

/**
 * Builds the entries of the timeframe control, from short to long.
 *
 * `barNs` is the bar length of the run. `rowNs` is the length of one stored row: it is longer than a
 * bar when the sidecar merged bars. The list holds the standard timeframes, the timeframe of the
 * stored rows and the timeframe of the backtest, when they are not standard.
 */
export function timeframeOptions(barNsIn: number | null | undefined, rowNsIn: number | null | undefined): TimeframeOption[] {
  const barNs = barNsIn != null && barNsIn > 0 ? barNsIn : undefined;
  // A stored row is never shorter than a bar. Without a bar length nothing is known.
  const rowNs = barNs === undefined ? undefined : rowNsIn != null && rowNsIn > 0 ? Math.max(rowNsIn, barNs) : barNs;
  const source = rowNs === undefined ? undefined : fromNs(rowNs);
  const backtest = barNs === undefined ? undefined : fromNs(barNs);
  const merged = barNs !== undefined && rowNs !== undefined && rowNs > barNs;
  const list: Timeframe[] = [...STANDARD];
  for (const extra of [source, backtest]) {
    if (extra !== undefined && !list.includes(extra)) list.push(extra);
  }
  // A month has no length: it sorts after everything else (a stable sort, like Rust).
  list.sort((a, b) => (lengthNs(a) ?? I64_MAX) - (lengthNs(b) ?? I64_MAX));
  return list.map((timeframe) => {
    const isSource = timeframe === source;
    const fromRows = isSource ? null : check(timeframe, rowNs);
    let unavailable: Unavailable | null = null;
    let needsWindow = false;
    if (fromRows !== null) {
      if (merged) {
        // The rows are too coarse. The catalog can still make the timeframe.
        const reason = check(timeframe, barNs);
        if (reason === null) needsWindow = true;
        else unavailable = reason;
      } else {
        unavailable = fromRows;
      }
    }
    return { timeframe, is_source: isSource, is_backtest: timeframe === backtest, unavailable, needs_window: needsWindow };
  });
}

/**
 * Resamples bars to a timeframe. The input must be in ascending order of `ts_ns`. The result has
 * one bar for each bucket that holds a bar; its `ts_ns` is the start of the bucket, open/close come
 * from the first/last bar, high/low are the extremes, volume is the sum. `count` is `null`.
 */
export function resample(bars: readonly BarRow[], tf: Timeframe): BarRow[] {
  const out: BarRow[] = [];
  for (const bar of bars) {
    const start = bucketStart(tf, bar.ts_ns);
    const last = out[out.length - 1];
    // A bar out of order joins the last bucket. The result never has a repeated time.
    if (last && start <= last.ts_ns) {
      last.high = Math.max(last.high, bar.high);
      last.low = Math.min(last.low, bar.low);
      last.close = bar.close;
      last.volume += bar.volume;
    } else {
      out.push({ ts_ns: start, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume, count: null, bucket_ns: null });
    }
  }
  return out;
}

/** Returns the number of leading items for which `pred` holds (Rust `partition_point`). */
export function partitionPoint<T>(items: readonly T[], pred: (item: T) => boolean): number {
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (pred(items[mid])) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Cuts the bars at the edges of a window, so that a candle of `tf` never holds partial data because
 * of the window edge. `barNs` is the length of one bar. `barsBefore` / `barsAfter` tell that the run
 * has bars outside the window. The result is a slice of `bars` (all bars when the cut would leave
 * nothing: an empty chart helps nobody).
 */
export function trimIncomplete(bars: readonly BarRow[], barNs: number, tf: Timeframe, barsBefore: boolean, barsAfter: boolean): readonly BarRow[] {
  const first = bars[0];
  const last = bars[bars.length - 1];
  if (!first || !last) return bars;
  let start = 0;
  if (barsBefore) {
    const bucket = bucketStart(tf, first.ts_ns);
    if (first.ts_ns > bucket) start = partitionPoint(bars, (b) => bucketStart(tf, b.ts_ns) === bucket);
  }
  let end = bars.length;
  if (barsAfter) {
    const bucket = bucketStart(tf, last.ts_ns);
    if (sat(last.ts_ns + barNs) < nextBucketStart(tf, bucket)) end = partitionPoint(bars, (b) => bucketStart(tf, b.ts_ns) < bucket);
  }
  return start >= end ? bars : bars.slice(start, end);
}

/**
 * Returns the index of the bar that holds a fill: the last bar with an open time less than the fill
 * time. A fill at or before the open of the first bar belongs to no bar: the result is `undefined`.
 */
export function barForFill(bars: readonly BarRow[], fillNs: number): number | undefined {
  const index = partitionPoint(bars, (bar) => bar.ts_ns < fillNs) - 1;
  return index >= 0 ? index : undefined;
}
