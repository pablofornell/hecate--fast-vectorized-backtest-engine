/**
 * Formatting of numbers, money, ratios and times for display. Port of `src/fmt.rs`.
 *
 * All functions are pure. Times are `Timestamp` values (milliseconds since the epoch) and are
 * always shown in UTC, like every other date in the UI.
 */
import { NANOS_PER_SECOND, type Timestamp } from '../domain';

/** Text for a missing value. */
export const DASH = '-';

const DAY_MS = 86_400_000;

/** Inserts thousands separators into the integer part of a plain decimal text. */
function groupDigits(text: string): string {
  const negative = text.startsWith('-');
  const rest = negative ? text.slice(1) : text;
  const dot = rest.indexOf('.');
  const intPart = dot >= 0 ? rest.slice(0, dot) : rest;
  const fracPart = dot >= 0 ? rest.slice(dot + 1) : undefined;
  let out = negative ? '-' : '';
  const len = intPart.length;
  for (let index = 0; index < len; index++) {
    if (index > 0 && (len - index) % 3 === 0) out += ',';
    out += intPart[index];
  }
  if (fracPart !== undefined) out += '.' + fracPart;
  return out;
}

/** Formats a number with fixed decimals and thousands separators. A value that is not finite gives a dash. */
export function num(value: number, decimals: number): string {
  if (!Number.isFinite(value)) return DASH;
  let text = value.toFixed(decimals);
  // Avoid the text "-0.00".
  if (/^-?[0.]*$/.test(text)) text = text.replace(/^-/, '');
  return groupDigits(text);
}

/** Formats a number with an explicit sign. */
export function signed(value: number, decimals: number): string {
  const text = num(value, decimals);
  return value > 0 && text !== DASH && !text.startsWith('-') ? `+${text}` : text;
}

/** Formats an optional number. `null`/`undefined` gives a dash. */
export const optNum = (value: number | null | undefined, decimals: number): string =>
  value == null ? DASH : num(value, decimals);

/** Formats a ratio as a percentage. `0.1234` gives `12.34%`. */
export function pct(ratio: number, decimals: number): string {
  if (!Number.isFinite(ratio)) return DASH;
  return `${num(ratio * 100, decimals)}%`;
}

/** Formats a ratio as a signed percentage. */
export function signedPct(ratio: number, decimals: number): string {
  if (!Number.isFinite(ratio)) return DASH;
  return `${signed(ratio * 100, decimals)}%`;
}

/** Formats an optional ratio as a signed percentage. A missing value gives a dash. */
export const optSignedPct = (ratio: number | null | undefined, decimals: number): string =>
  ratio == null ? DASH : signedPct(ratio, decimals);

/** Formats an optional ratio as a percentage. */
export const optPct = (ratio: number | null | undefined, decimals: number): string =>
  ratio == null ? DASH : pct(ratio, decimals);

/** Formats an integer count with thousands separators. */
export const count = (value: number): string => groupDigits(String(Math.trunc(value)));

/** Formats a count in a short form: `1.2K`, `3.5M`. */
export function compact(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1e9).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1e6).toFixed(1)}M`;
  if (value >= 10_000) return `${(value / 1e3).toFixed(1)}K`;
  return count(value);
}

/** Formats a price with the given precision. */
export const price = (value: number, precision: number): string => num(value, precision);

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** Formats a time as `YYYY-MM-DD` (UTC). */
export function date(ts: Timestamp): string {
  const d = new Date(ts);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Formats a time as `YYYY-MM-DD HH:MM` (UTC). */
export function datetime(ts: Timestamp): string {
  const d = new Date(ts);
  return `${date(ts)} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Formats a time as `YYYY-MM-DD HH:MM:SS` (UTC). */
export function datetimeSec(ts: Timestamp): string {
  return `${datetime(ts)}:${pad(new Date(ts).getUTCSeconds())}`;
}

/** Formats a time as `HH:MM:SS.mmm` for log lines. */
export function clockMs(ts: Timestamp): string {
  const d = new Date(ts);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;
}

/** Converts nanoseconds since the Unix epoch to a timestamp (milliseconds). */
export const nsToTs = (ns: number): Timestamp => Math.floor(ns / 1_000_000);

/** Formats a nanosecond timestamp as `YYYY-MM-DD HH:MM:SS`. */
export const nsDatetime = (ns: number): string => datetimeSec(nsToTs(ns));

/** Converts nanoseconds to whole seconds for the chart time axis (floor division). */
export const nsToSecs = (ns: number): number => Math.floor(ns / NANOS_PER_SECOND);

/** Formats a duration in seconds as `1d 02h`, `3h 04m`, `5m 06s` or `7s`. */
export function duration(totalSecs: number): string {
  const secs = Math.max(0, Math.trunc(totalSecs));
  const d = Math.floor(secs / 86_400);
  const h = Math.floor((secs % 86_400) / 3_600);
  const m = Math.floor((secs % 3_600) / 60);
  const s = secs % 60;
  if (d > 0) return `${d}d ${pad(h)}h`;
  if (h > 0) return `${h}h ${pad(m)}m`;
  if (m > 0) return `${m}m ${pad(s)}s`;
  return `${s}s`;
}

/** Formats the age of a time as `12s ago`, `5m ago`, `3h ago` or `2d ago`. */
export function ago(now: Timestamp, then: Timestamp): string {
  const secs = Math.trunc((now - then) / 1000);
  if (secs < 5) return 'just now';
  if (secs < 60) return `${secs}s ago`;
  if (secs < 3_600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86_400) return `${Math.floor(secs / 3_600)}h ago`;
  return `${Math.floor(secs / 86_400)}d ago`;
}

/** Returns the first 8 characters of an identifier. */
export const shortId = (id: string): string => [...id].slice(0, 8).join('');

/** Parses the value of an `<input type="date">` (`YYYY-MM-DD`) as midnight UTC. */
export function parseDateInput(text: string): Timestamp | undefined {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text.trim());
  if (!m) return undefined;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const ts = Date.UTC(y, mo - 1, d);
  const back = new Date(ts);
  // Reject days that do not exist, for example 2026-02-30.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return undefined;
  return ts;
}

/** Formats a time as the value of an `<input type="date">`. */
export const dateInput = (ts: Timestamp): string => date(ts);

/** Returns midnight UTC of the day of a time. */
export const dayFloor = (ts: Timestamp): Timestamp => Math.floor(ts / DAY_MS) * DAY_MS;

/**
 * Returns the end time that a run uses for the end date that the user selected.
 * The engine treats the end as exclusive, so the run ends at the start of the next day, or at
 * `catalogLast` when that time is earlier.
 */
export const runEnd = (selected: Timestamp, catalogLast: Timestamp): Timestamp =>
  Math.min(dayFloor(selected) + DAY_MS, catalogLast);

/** Returns midnight of the end date that the user selected for a run that ends at `endAt`. Inverse of `runEnd`. */
export function selectedEnd(endAt: Timestamp): Timestamp {
  const day = dayFloor(endAt);
  return day === endAt ? day - DAY_MS : day;
}

/** Formats the last day of a run as `YYYY-MM-DD`. */
export const endDate = (endAt: Timestamp): string => date(selectedEnd(endAt));

/** Clamps a date range into `[min, max]`. The result always has `start <= end`. */
export function clampRange(
  start: Timestamp,
  end: Timestamp,
  min: Timestamp,
  max: Timestamp,
): [Timestamp, Timestamp] {
  const s = Math.min(Math.max(start, min), max);
  const e = Math.min(Math.max(end, min), max);
  return s <= e ? [s, e] : [e, s];
}

/** Formats a byte count as `12 KB`, `3.4 MB`. */
export function bytes(value: number): string {
  if (value >= 2 ** 30) return `${(value / 2 ** 30).toFixed(1)} GB`;
  if (value >= 2 ** 20) return `${(value / 2 ** 20).toFixed(1)} MB`;
  if (value >= 2 ** 10) return `${(value / 1024).toFixed(0)} KB`;
  return `${value} B`;
}
