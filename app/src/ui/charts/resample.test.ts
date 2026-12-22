// Port of the `#[cfg(test)]` cases of `backtester-core/src/domain/resample.rs`.
import { describe, expect, it } from 'vitest';
import { NANOS_PER_SECOND, type BarRow } from '../domain';
import {
  barForFill,
  bucketStart,
  check,
  DAY_NS,
  fromNs,
  HOUR_NS,
  I64_MAX,
  label,
  lengthNs,
  MINUTE_NS,
  nextBucketStart,
  resample,
  STANDARD,
  timeframeOptions,
  trimIncomplete,
  WEEK_NS,
  type Timeframe,
  type TimeframeOption,
} from './resample';

/** 2016-05-24 22:00:00 UTC, a Tuesday. */
const T0 = 1_464_127_200 * NANOS_PER_SECOND;

const bar = (ts_ns: number, open: number, high: number, low: number, close: number, volume: number): BarRow => ({
  ts_ns, open, high, low, close, volume, count: null, bucket_ns: null,
});
const flat = (ts: number) => bar(ts, 1, 1, 1, 1, 1);
/** Returns the time of a UTC date and time in nanoseconds. */
const at = (y: number, mo: number, d: number, h: number, mi: number) => Date.UTC(y, mo - 1, d, h, mi) * 1_000_000;

describe('resample', () => {
  it('ohlcv aggregation', () => {
    const bars = [
      bar(at(2024, 3, 4, 10, 0), 10, 12, 9, 11, 5),
      bar(at(2024, 3, 4, 10, 1), 11, 15, 10.5, 14, 6),
      bar(at(2024, 3, 4, 10, 2), 14, 14.5, 8, 9.5, 7),
    ];
    const out = resample(bars, 5 * MINUTE_NS);
    expect(out).toEqual([bar(at(2024, 3, 4, 10, 0), 10, 15, 8, 9.5, 18)]);
  });

  it('a stored bar time is the open time', () => {
    const bars = [
      bar(at(2024, 3, 4, 10, 13), 1, 1, 1, 1, 1),
      bar(at(2024, 3, 4, 10, 14), 2, 2, 2, 2, 2),
      bar(at(2024, 3, 4, 10, 15), 3, 3, 3, 3, 4),
    ];
    const out = resample(bars, 15 * MINUTE_NS);
    expect(out.length).toBe(2);
    expect(out[0].ts_ns).toBe(at(2024, 3, 4, 10, 0));
    expect([out[0].open, out[0].close, out[0].volume]).toEqual([1, 2, 3]);
    expect(out[1].ts_ns).toBe(at(2024, 3, 4, 10, 15));
    expect([out[1].open, out[1].volume]).toEqual([3, 4]);
  });

  it('buckets align to utc', () => {
    const four = 4 * HOUR_NS;
    expect(bucketStart(four, at(2024, 3, 4, 3, 59))).toBe(at(2024, 3, 4, 0, 0));
    expect(bucketStart(four, at(2024, 3, 4, 4, 0))).toBe(at(2024, 3, 4, 4, 0));
    expect(bucketStart(four, at(2024, 3, 4, 23, 59))).toBe(at(2024, 3, 4, 20, 0));
    expect(bucketStart(DAY_NS, at(2024, 3, 4, 23, 59))).toBe(at(2024, 3, 4, 0, 0));
    expect(bucketStart(DAY_NS, at(2024, 3, 5, 0, 0))).toBe(at(2024, 3, 5, 0, 0));
    // Before the epoch the bucket still rounds down.
    expect(bucketStart(MINUTE_NS, -1)).toBe(-MINUTE_NS);
  });

  it('a week starts on monday', () => {
    const monday = at(2024, 3, 4, 0, 0);
    expect(bucketStart('week', monday)).toBe(monday);
    expect(bucketStart('week', at(2024, 3, 10, 23, 59))).toBe(monday);
    expect(bucketStart('week', at(2024, 3, 11, 0, 0))).toBe(at(2024, 3, 11, 0, 0));
    expect(bucketStart('week', T0)).toBe(at(2016, 5, 23, 0, 0));
    expect(bucketStart('week', 0)).toBe(at(1969, 12, 29, 0, 0));
  });

  it('a month is a calendar month', () => {
    expect(bucketStart('month', at(2024, 2, 29, 23, 59))).toBe(at(2024, 2, 1, 0, 0));
    expect(bucketStart('month', at(2024, 3, 1, 0, 0))).toBe(at(2024, 3, 1, 0, 0));
    expect(bucketStart('month', at(2024, 12, 31, 23, 59))).toBe(at(2024, 12, 1, 0, 0));
    const bars = [flat(at(2024, 2, 28, 0, 0)), flat(at(2024, 2, 29, 0, 0)), flat(at(2024, 3, 1, 0, 0)), flat(at(2024, 3, 31, 0, 0))];
    const out = resample(bars, 'month');
    expect(out.map((b) => b.ts_ns)).toEqual([at(2024, 2, 1, 0, 0), at(2024, 3, 1, 0, 0)]);
    expect(out[0].volume).toBe(2);
  });

  it('an empty bucket makes no bar', () => {
    const bars = [flat(at(2024, 3, 1, 21, 59)), flat(at(2024, 3, 3, 22, 0)), flat(at(2024, 3, 3, 22, 1))];
    expect(resample(bars, HOUR_NS).map((b) => b.ts_ns)).toEqual([at(2024, 3, 1, 21, 0), at(2024, 3, 3, 22, 0)]);
    expect(resample(bars, 'week').length).toBe(1);
    const monday = [flat(at(2024, 3, 1, 21, 59)), flat(at(2024, 3, 4, 0, 0))];
    expect(resample(monday, 'week').length).toBe(2);
    expect(resample([], 'week')).toEqual([]);
  });

  it('a bar out of order does not repeat a time', () => {
    const bars = [flat(at(2024, 3, 4, 10, 20)), flat(at(2024, 3, 4, 10, 5))];
    expect(resample(bars, 15 * MINUTE_NS).length).toBe(1);
  });

  it('labels', () => {
    expect(STANDARD.map(label)).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1mo']);
    expect(label(18 * MINUTE_NS)).toBe('18m');
    expect(label(90 * NANOS_PER_SECOND)).toBe('90s');
    expect(label(2 * DAY_NS)).toBe('2D');
    expect(fromNs(WEEK_NS)).toBe('week');
    expect(fromNs(0)).toBeUndefined();
  });

  it('the check rejects a lower timeframe and a non multiple', () => {
    const m5 = 5 * MINUTE_NS;
    expect(check(MINUTE_NS, m5)).toBe('too_low');
    expect(check(5 * MINUTE_NS, m5)).toBeNull();
    expect(check(15 * MINUTE_NS, m5)).toBeNull();
    expect(check('week', m5)).toBeNull();
    expect(check('month', m5)).toBeNull();
    const m18 = 18 * MINUTE_NS;
    expect(check(30 * MINUTE_NS, m18)).toBe('not_multiple');
    expect(check(HOUR_NS, m18)).toBe('not_multiple');
    expect(check(DAY_NS, m18)).toBeNull();
    expect(check(4 * HOUR_NS, DAY_NS)).toBe('too_low');
    expect(check('week', DAY_NS)).toBeNull();
    expect(check('month', DAY_NS)).toBeNull();
    expect(check('month', WEEK_NS)).toBe('not_multiple');
    expect(check('month', 40 * DAY_NS)).toBe('too_low');
    expect(check('week', null)).toBe('not_time_based');
    expect(check('week', 0)).toBe('not_time_based');
  });

  const find = (options: TimeframeOption[], l: string) => {
    const o = options.find((o) => label(o.timeframe) === l);
    if (!o) throw new Error(`no option ${l}`);
    return o;
  };

  it('options for fifteen minute bars', () => {
    const options = timeframeOptions(15 * MINUTE_NS, 15 * MINUTE_NS);
    expect(options.map((o) => label(o.timeframe))).toEqual(['1m', '5m', '15m', '30m', '1h', '4h', '1D', '1W', '1mo']);
    expect(find(options, '5m').unavailable).toBe('too_low');
    expect(find(options, '15m').unavailable).toBeNull();
    expect(find(options, '1h').unavailable).toBeNull();
    expect(options.every((o) => !o.needs_window)).toBe(true);
    expect(options.filter((o) => o.is_source).length).toBe(1);
    const backtest = options.find((o) => o.is_backtest)!;
    expect(label(backtest.timeframe)).toBe('15m');
    expect(backtest.is_source).toBe(true);
  });

  it('options for merged bars', () => {
    const options = timeframeOptions(MINUTE_NS, 18 * MINUTE_NS);
    expect(label(options.find((o) => o.is_source)!.timeframe)).toBe('18m');
    expect(find(options, '18m').unavailable).toBeNull();
    expect(find(options, '18m').needs_window).toBe(false);
    const backtest = options.find((o) => o.is_backtest)!;
    expect(label(backtest.timeframe)).toBe('1m');
    expect([backtest.unavailable, backtest.needs_window]).toEqual([null, true]);
    for (const l of ['5m', '15m', '30m', '1h', '4h']) {
      expect(find(options, l).unavailable, l).toBeNull();
      expect(find(options, l).needs_window, l).toBe(true);
    }
    expect(find(options, '1D').needs_window).toBe(false);
    expect(find(options, '1W').needs_window).toBe(false);
    const lengths = options.map((o) => lengthNs(o.timeframe) ?? I64_MAX);
    expect(lengths.every((v, i) => i === 0 || lengths[i - 1] < v)).toBe(true);
  });

  it('options for a grid merge', () => {
    const options = timeframeOptions(MINUTE_NS, 15 * MINUTE_NS);
    expect(label(options.find((o) => o.is_source)!.timeframe)).toBe('15m');
    for (const l of ['30m', '1h', '4h', '1D', '1W', '1mo']) {
      expect(find(options, l).unavailable, l).toBeNull();
      expect(find(options, l).needs_window, `${l} comes from the rows`).toBe(false);
    }
    for (const l of ['1m', '5m']) expect(find(options, l).needs_window, `${l} comes from the catalog`).toBe(true);
  });

  it('a timeframe below the bars is never available', () => {
    const options = timeframeOptions(5 * MINUTE_NS, 30 * MINUTE_NS);
    expect(find(options, '1m').unavailable).toBe('too_low');
    expect(find(options, '1m').needs_window).toBe(false);
    expect(find(options, '5m').needs_window).toBe(true);
    expect(find(options, '15m').needs_window).toBe(true);
    const odd = timeframeOptions(7 * MINUTE_NS, 7 * 60 * MINUTE_NS);
    expect(find(odd, '15m').unavailable).toBe('not_multiple');
  });

  it('options for bars without a time length', () => {
    const options = timeframeOptions(null, null);
    expect(options.length).toBe(STANDARD.length);
    expect(options.every((o) => o.unavailable === 'not_time_based')).toBe(true);
    expect(options.every((o) => !o.is_source && !o.is_backtest)).toBe(true);
  });

  const fillBars = () => [
    flat(at(2024, 3, 1, 21, 58)),
    flat(at(2024, 3, 1, 21, 59)),
    flat(at(2024, 3, 3, 22, 0)),
    flat(at(2024, 3, 3, 22, 1)),
    flat(at(2024, 3, 3, 22, 2)),
  ];

  it('a fill belongs to the last bar that opened before it', () => {
    const bars = fillBars();
    expect(barForFill(bars, at(2024, 3, 1, 21, 58) + 30 * NANOS_PER_SECOND)).toBe(0);
    expect(barForFill(bars, at(2024, 3, 1, 21, 59))).toBe(0);
    expect(barForFill(bars, at(2024, 3, 3, 22, 2))).toBe(3);
    expect(barForFill(bars, at(2024, 3, 3, 22, 3))).toBe(4);
    expect(barForFill(bars, at(2025, 1, 1, 0, 0))).toBe(4);
  });

  it('a fill in a gap belongs to the bar before the gap', () => {
    const bars = fillBars();
    expect(barForFill(bars, at(2024, 3, 2, 12, 0))).toBe(1);
    expect(barForFill(bars, at(2024, 3, 1, 22, 0))).toBe(1);
    expect(barForFill(bars, at(2024, 3, 3, 22, 0))).toBe(1);
  });

  it('a fill before the first bar belongs to no bar', () => {
    const bars = fillBars();
    expect(barForFill(bars, at(2024, 3, 1, 21, 0))).toBeUndefined();
    expect(barForFill(bars, at(2024, 3, 1, 21, 58))).toBeUndefined();
    expect(barForFill([], 5)).toBeUndefined();
  });

  it('a fill maps to a bar of every timeframe', () => {
    const bars = fillBars();
    const fill = at(2024, 3, 1, 21, 59) + 30 * NANOS_PER_SECOND;
    const cases: [Timeframe, number][] = [
      [MINUTE_NS, at(2024, 3, 1, 21, 59)],
      [15 * MINUTE_NS, at(2024, 3, 1, 21, 45)],
      [HOUR_NS, at(2024, 3, 1, 21, 0)],
      [DAY_NS, at(2024, 3, 1, 0, 0)],
      ['week', at(2024, 2, 26, 0, 0)],
      ['month', at(2024, 3, 1, 0, 0)],
    ];
    for (const [tf, expected] of cases) {
      const resampled = resample(bars, tf);
      expect(resampled[barForFill(resampled, fill)!].ts_ns, label(tf)).toBe(expected);
    }
    const hours = resample(bars, HOUR_NS);
    expect(hours[barForFill(hours, at(2024, 3, 1, 22, 0))!].ts_ns).toBe(at(2024, 3, 1, 21, 0));
  });

  /** One-minute bars from a time to a time (inclusive). A price depends on the time of the bar only. */
  const minutes = (from: [number, number], to: [number, number]) => {
    const start = at(2024, 3, 4, from[0], from[1]);
    const end = at(2024, 3, 4, to[0], to[1]);
    const out: BarRow[] = [];
    for (let i = 0; i <= (end - start) / MINUTE_NS; i++) {
      const ts = start + i * MINUTE_NS;
      const price = (ts / MINUTE_NS) % 1000;
      out.push(bar(ts, price, price + 1, price - 0.5, price + 0.5, 1));
    }
    return out;
  };

  it('the next bucket follows the bucket', () => {
    expect(nextBucketStart(5 * MINUTE_NS, at(2024, 3, 4, 12, 5))).toBe(at(2024, 3, 4, 12, 10));
    expect(nextBucketStart('week', at(2024, 3, 4, 0, 0))).toBe(at(2024, 3, 11, 0, 0));
    expect(nextBucketStart('month', at(2024, 2, 1, 0, 0))).toBe(at(2024, 3, 1, 0, 0));
    expect(nextBucketStart('month', at(2024, 12, 1, 0, 0))).toBe(at(2025, 1, 1, 0, 0));
  });

  it('a window that starts inside a bucket loses that bucket', () => {
    const five = 5 * MINUTE_NS;
    const window = minutes([12, 7], [12, 24]);
    const raw = resample(window, five);
    expect(raw[0].ts_ns).toBe(at(2024, 3, 4, 12, 5));
    expect(raw[0].volume).toBe(3);
    const kept = trimIncomplete(window, MINUTE_NS, five, true, true);
    const candles = resample(kept, five);
    expect(candles.map((c) => c.ts_ns)).toEqual([at(2024, 3, 4, 12, 10), at(2024, 3, 4, 12, 15), at(2024, 3, 4, 12, 20)]);
    expect(candles.every((c) => c.volume === 5)).toBe(true);
    expect(kept[kept.length - 1].ts_ns).toBe(at(2024, 3, 4, 12, 24));
  });

  it('the same time shows the same candle in two windows', () => {
    const five = 5 * MINUTE_NS;
    const candle = (window: BarRow[]) => resample(trimIncomplete(window, MINUTE_NS, five, true, true), five).find((c) => c.ts_ns === at(2024, 3, 4, 12, 15))!;
    const a = candle(minutes([12, 7], [12, 24]));
    const b = candle(minutes([12, 13], [12, 31]));
    expect(a).toEqual(b);
    expect(a.volume).toBe(5);
  });

  it('a window that ends inside a bucket loses that bucket', () => {
    const five = 5 * MINUTE_NS;
    const kept = trimIncomplete(minutes([12, 5], [12, 22]), MINUTE_NS, five, true, true);
    expect(kept[0].ts_ns).toBe(at(2024, 3, 4, 12, 5));
    expect(kept[kept.length - 1].ts_ns).toBe(at(2024, 3, 4, 12, 19));
    expect(resample(kept, five).length).toBe(3);
  });

  it('the run edges keep their partial buckets', () => {
    const five = 5 * MINUTE_NS;
    const window = minutes([12, 7], [12, 22]);
    expect(trimIncomplete(window, MINUTE_NS, five, false, false).length).toBe(window.length);
    const kept = trimIncomplete(window, MINUTE_NS, five, false, true);
    expect(kept[0].ts_ns).toBe(at(2024, 3, 4, 12, 7));
    expect(kept[kept.length - 1].ts_ns).toBe(at(2024, 3, 4, 12, 19));
  });

  it('a window that starts on a bucket loses nothing at the start', () => {
    expect(trimIncomplete(minutes([12, 5], [12, 19]), MINUTE_NS, 5 * MINUTE_NS, true, true).length).toBe(15);
  });

  it('a window shorter than a bucket is not emptied', () => {
    const window = minutes([12, 7], [12, 24]);
    expect(trimIncomplete(window, MINUTE_NS, HOUR_NS, true, true).length).toBe(window.length);
    expect(trimIncomplete([], MINUTE_NS, HOUR_NS, true, true)).toEqual([]);
  });
});
