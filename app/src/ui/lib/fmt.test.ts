// Port of the `#[cfg(test)]` cases of `src/fmt.rs`.
import { describe, expect, it } from 'vitest';
import {
  ago, clampRange, compact, count, dateInput, dayFloor, duration, endDate, nsDatetime, nsToSecs, num, optPct,
  optSignedPct, parseDateInput, pct, runEnd, selectedEnd, signed, signedPct,
} from './fmt';

const utc = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, mo - 1, d, h, mi, s);
const day = (text: string) => parseDateInput(text)!;

describe('fmt', () => {
  it('groups thousands', () => {
    expect(num(1234567.891, 2)).toBe('1,234,567.89');
    expect(num(-1234.5, 1)).toBe('-1,234.5');
    expect(num(999.0, 0)).toBe('999');
    expect(num(NaN, 2)).toBe('-');
  });

  it('negative zero has no sign', () => {
    expect(num(-0.001, 2)).toBe('0.00');
    expect(signed(-0.001, 2)).toBe('0.00');
  });

  it('signed adds plus', () => {
    expect(signed(12.5, 1)).toBe('+12.5');
    expect(signed(-12.5, 1)).toBe('-12.5');
  });

  it('an optional signed percent gives a dash for a missing value', () => {
    expect(optSignedPct(0.0123, 2)).toBe('+1.23%');
    expect(optSignedPct(-0.0151, 2)).toBe('-1.51%');
    expect(optSignedPct(0.0, 2)).toBe('0.00%');
    expect(optSignedPct(null, 2)).toBe('-');
    expect(optSignedPct(NaN, 2)).toBe('-');
  });

  it('percent and count', () => {
    expect(pct(0.1234, 2)).toBe('12.34%');
    expect(signedPct(-0.05, 1)).toBe('-5.0%');
    expect(optPct(null, 1)).toBe('-');
    expect(count(3_499_990)).toBe('3,499,990');
    expect(compact(3_499_990)).toBe('3.5M');
    expect(compact(1_200)).toBe('1,200');
  });

  it('durations', () => {
    expect(duration(7)).toBe('7s');
    expect(duration(306)).toBe('5m 06s');
    expect(duration(3_900)).toBe('1h 05m');
    expect(duration(93_600)).toBe('1d 02h');
    expect(duration(-5)).toBe('0s');
  });

  it('nanosecond times', () => {
    const ns = 1_464_127_260_000_000_000;
    expect(nsDatetime(ns)).toBe('2016-05-24 22:01:00');
    expect(nsToSecs(ns)).toBe(1_464_127_260);
  });

  it('date input round trip', () => {
    expect(dateInput(day('2016-05-24'))).toBe('2016-05-24');
    expect(parseDateInput('nonsense')).toBeUndefined();
  });

  it('range is clamped and ordered', () => {
    const [min, max, early, late] = [day('2016-05-24'), day('2026-10-14'), day('2000-01-01'), day('2030-01-01')];
    expect(clampRange(early, late, min, max)).toEqual([min, max]);
    expect(clampRange(late, early, min, max)).toEqual([min, max]);
  });

  it('day floor drops the time of day', () => {
    expect(dayFloor(utc(2016, 5, 24, 22, 1))).toBe(day('2016-05-24'));
    const midnight = day('2016-05-24');
    expect(dayFloor(midnight)).toBe(midnight);
  });

  it('day range of a catalog is a fixed point', () => {
    const first = utc(2016, 5, 24, 22, 1);
    const last = utc(2016, 6, 14, 9, 20);
    const start = day(dateInput(first));
    const end = day(dateInput(last));
    expect(clampRange(start, end, dayFloor(first), dayFloor(last))).toEqual([start, end]);
  });

  it('relative age', () => {
    const now = day('2026-10-30');
    expect(ago(now, now)).toBe('just now');
    expect(ago(now, now - 5 * 60_000)).toBe('5m ago');
    expect(ago(now, now - 2 * 86_400_000)).toBe('2d ago');
  });

  it('the selected end date counts as a whole day', () => {
    const selected = day('2016-06-14');
    const later = utc(2016, 7, 1);
    expect(runEnd(selected, later)).toBe(utc(2016, 6, 15));
    const last = utc(2016, 6, 14, 9, 20);
    expect(runEnd(selected, last)).toBe(last);
    const noon = utc(2016, 6, 14, 12);
    expect(runEnd(noon, later)).toBe(runEnd(selected, later));
  });

  it('the end date round trips', () => {
    const later = utc(2016, 7, 1);
    const last = utc(2016, 6, 14, 9, 20);
    const selected = day('2016-06-14');
    expect(selectedEnd(runEnd(selected, later))).toBe(selected);
    expect(selectedEnd(runEnd(selected, last))).toBe(selected);
    expect(endDate(runEnd(selected, later))).toBe('2016-06-14');
    expect(endDate(runEnd(selected, last))).toBe('2016-06-14');
  });
});
