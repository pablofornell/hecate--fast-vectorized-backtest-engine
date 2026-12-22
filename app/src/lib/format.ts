/**
 * Number and time texts of FVBE, on top of the Helios `fmt` module. Negative numbers use the minus
 * sign (U+2212): it has the width of a digit, so signed columns stay aligned in tabular figures.
 */
import * as fmt from '../ui/lib/fmt';

export const MINUS = '\u2212';
export const DASH = '\u2013';
export const INFINITY = '\u221e';
export const TIMES = '\u00d7';

/** Replaces a leading hyphen with the minus sign. */
export const minus = (text: string): string => (text.startsWith('-') ? MINUS + text.slice(1) : text);

/** A number with thousands separators and a minus sign. A value that is not finite gives a dash. */
export function num(value: number | null | undefined, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return minus(fmt.num(value, decimals));
}

/** A number with an explicit sign: `+1,234.56`, `−812.40`, `0.00`. */
export function signed(value: number | null | undefined, decimals: number): string {
  if (value == null || !Number.isFinite(value)) return DASH;
  return minus(fmt.signed(value, decimals));
}

/** A ratio as a percentage: `0.1234` gives `12.34%`. */
export function pct(ratio: number | null | undefined, decimals = 2): string {
  if (ratio == null || !Number.isFinite(ratio)) return DASH;
  return `${num(ratio * 100, decimals)}%`;
}

/** A ratio as a signed percentage. */
export function signedPct(ratio: number | null | undefined, decimals = 2): string {
  if (ratio == null || !Number.isFinite(ratio)) return DASH;
  return `${signed(ratio * 100, decimals)}%`;
}

/** A whole count with thousands separators. */
export const count = (value: number): string => (Number.isFinite(value) ? fmt.count(value) : DASH);

/** A large count in words: `1.0 billion`, `25.8 million`, else the full number. */
export function bigCount(value: number): string {
  if (value >= 1e9) return `${num(value / 1e9, value >= 1e10 ? 0 : 1)} billion`;
  if (value >= 1e6) return `${num(value / 1e6, value >= 1e7 ? 0 : 1)} million`;
  return count(value);
}

/** A price with decimals that suit its size. */
export function price(value: number): string {
  const a = Math.abs(value);
  return num(value, a >= 1000 ? 2 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6);
}

/** The length of a candle: `1 h`, `15 min`, `1 d`. */
export function interval(ms: number): string {
  if (!(ms > 0)) return DASH;
  const units: [number, string][] = [
    [7 * 86_400_000, 'w'],
    [86_400_000, 'd'],
    [3_600_000, 'h'],
    [60_000, 'min'],
    [1_000, 's'],
  ];
  for (const [size, unit] of units) if (ms >= size && ms % size === 0) return `${ms / size} ${unit}`;
  for (const [size, unit] of units) if (ms >= size) return `${num(ms / size, 1)} ${unit}`;
  return `${ms} ms`;
}

/** A wall-clock time span: `850 ms`, `2.09 s`, `1 min 05 s`, `1 h 02 min`. */
export function elapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  if (ms < 1_000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${num(ms / 1000, ms < 10_000 ? 2 : 1)} s`;
  const secs = Math.round(ms / 1000);
  if (secs < 3_600) return `${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, '0')} s`;
  return `${Math.floor(secs / 3_600)} h ${String(Math.floor((secs % 3_600) / 60)).padStart(2, '0')} min`;
}

/** A span of market time in a readable unit: `3 d 4 h`, `16 h`, `45 min`. */
export function span(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return DASH;
  const d = Math.floor(ms / 86_400_000);
  const h = Math.floor((ms % 86_400_000) / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  if (d >= 365) return `${num(ms / (365.25 * 86_400_000), 1)} years`;
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

/** A rate per second: `4,777/s`. */
export const perSecond = (value: number): string => `${count(Math.round(value))}/s`;

/** Basis points with their percent: `5 bps (0.05%)`. */
export const bps = (value: number): string => `${num(value, value % 1 === 0 ? 0 : 2)} bps (${num(value / 100, 2)}%)`;

/** The size of a job: `10,000 strategies × 100,000 candles`. */
export const jobSize = (strategies: number, candles: number): string =>
  `${count(strategies)} ${strategies === 1 ? 'strategy' : 'strategies'} ${TIMES} ${count(candles)} candles`;

/** A date and time in UTC, as everywhere in the app. */
export const datetime = (ms: number): string => fmt.datetime(ms);
export const date = (ms: number): string => fmt.date(ms);

/** A UTC time for a candle of a given length: the time part is left out for daily candles. */
export const candleTime = (ms: number, intervalMs: number): string => (intervalMs >= 86_400_000 ? fmt.date(ms) : fmt.datetime(ms));

/** Plural of a noun after a count: `1 trade`, `2 trades`. */
export const plural = (n: number, one: string, many = `${one}s`): string => `${count(n)} ${n === 1 ? one : many}`;
