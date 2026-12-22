// Port of the `#[cfg(test)]` cases of `charts/timemap.rs`.
import { describe, expect, it } from 'vitest';
import { TimeAxis } from './timemap';

// Steps of 10 seconds with one gap of 50 seconds: the median step is 10.
const axis = () => new TimeAxis([100, 110, 120, 170, 180, 190]);

/** Bars of 4 hours, two for each day (09:00 and 13:00), with 20 hours between the days. 9 bars. */
function sessionTimes(): number[] {
  const hour = 3_600;
  const times: number[] = [];
  for (let day = 0; day < 5; day++) times.push(day * 24 * hour + 9 * hour, day * 24 * hour + 13 * hour);
  times.pop();
  return times;
}

const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);

describe('timemap', () => {
  it('the nearest bar is found inside and beyond the data', () => {
    const a = axis();
    expect(a.nearestIndex(100)).toBe(0);
    expect(a.nearestIndex(104)).toBe(0);
    expect(a.nearestIndex(106)).toBe(1);
    expect(a.nearestIndex(105)).toBe(0);
    expect(a.nearestIndex(140)).toBe(2);
    expect(a.nearestIndex(150)).toBe(3);
    expect(a.nearestIndex(1_000)).toBe(5);
    expect(a.nearestIndex(-1)).toBe(0);
    expect(new TimeAxis().nearestIndex(1)).toBeUndefined();
    expect(a.timeAt(2)).toBe(120);
    expect(a.timeAt(6)).toBeUndefined();
  });

  it('a centred range keeps its width and stays on the data', () => {
    const a = axis();
    expect(a.centredRange(115, 2)).toEqual([0.5, 2.5]);
    expect(a.centredRange(10_000, 4)).toEqual([3, 7]);
    expect(a.centredRange(0, 4)).toEqual([-2, 2]);
    expect(new TimeAxis().centredRange(1, 2)).toBeUndefined();
  });

  it('inside the data the time is linear between bars', () => {
    const a = axis();
    expect(a.toTime(0)).toBe(100);
    expect(a.toTime(1.5)).toBe(115);
    expect(a.toTime(2.5)).toBe(145);
    expect(a.toTime(5)).toBe(190);
    expect(a.toLogical(115)).toBe(1.5);
    expect(a.toLogical(145)).toBe(2.5);
    expect(a.toLogical(190)).toBe(5);
  });

  it('beyond the end the space grows by the step', () => {
    const a = axis();
    expect(a.toTime(7)).toBe(210);
    expect(a.toLogical(210)).toBe(7);
    expect(a.toLogical(195)).toBe(5.5);
  });

  it('before the start the space grows by the step', () => {
    const a = axis();
    expect(a.toTime(-3)).toBe(70);
    expect(a.toLogical(70)).toBe(-3);
    expect(a.toLogical(95)).toBe(-0.5);
  });

  it('a range keeps the empty space between two axes', () => {
    const leader = axis();
    const follower = new TimeAxis([105, 125, 145, 165, 185]);
    const [from, to] = leader.rangeToTime(2, 8)!;
    expect([from, to]).toEqual([120, 220]);
    const [lFrom, lTo] = follower.rangeToLogical(from, to)!;
    expect(lFrom).toBe(0.75);
    expect(lTo).toBe(5.75);
    expect(follower.rangeToTime(lFrom, lTo)).toEqual([from, to]);
  });

  it('the median step fails when gaps are as common as bars', () => {
    const times = sessionTimes();
    const last = times[times.length - 1];
    const a = new TimeAxis(times);
    expect(a.toTime(9)).toBe(last + 20 * 3_600);
    expect(a.toTime(9)).not.toBe(last + 4 * 3_600);
  });

  it('a given step fixes the space beyond gappy data', () => {
    const times = sessionTimes();
    const last = times[times.length - 1];
    const a = TimeAxis.withStep(times, 4 * 3_600);
    expect(a.toTime(10)).toBe(last + 2 * 4 * 3_600);
    expect(a.toLogical(last + 2 * 4 * 3_600)).toBe(10);
    const [x, y] = [times[1], times[2]];
    expect(a.toLogical((x + y) / 2)).toBe(1.5);
    expect(a.toTime(1.5)).toBe((x + y) / 2);
    expect(a.toTime(-1)).toBe(times[0] - 4 * 3_600);
  });

  it('a view keeps its time range when the bars change', () => {
    const hours = [...range(0, 24), ...range(72, 96)].map((h) => h * 3_600);
    const fours = [...range(0, 6), ...range(18, 24)].map((h) => h * 4 * 3_600);
    const old = TimeAxis.withStep(hours, 3_600);
    const next = TimeAxis.withStep(fours, 4 * 3_600);
    const [from, to] = old.rangeToTime(10, 30)!;
    const [lFrom, lTo] = next.rangeToLogical(from, to)!;
    expect(next.rangeToTime(lFrom, lTo)).toEqual([from, to]);
  });

  it('a step below one second is ignored', () => {
    const times = [100, 110, 120];
    for (const step of [0, -5, NaN, Infinity]) expect(TimeAxis.withStep(times, step)).toEqual(new TimeAxis(times));
  });

  it('a view in empty space is not kept', () => {
    const a = new TimeAxis([100, 110, 120, 130]);
    expect(a.mostlyCovers(100, 130)).toBe(true);
    expect(a.mostlyCovers(90, 130)).toBe(true);
    expect(a.mostlyCovers(0, 130)).toBe(false);
    expect(a.mostlyCovers(200, 300)).toBe(false);
    expect(a.mostlyCovers(115, 115)).toBe(true);
    expect(a.mostlyCovers(500, 500)).toBe(false);
    expect(new TimeAxis([]).mostlyCovers(0, 1)).toBe(false);
  });

  it('one point uses a step of one second', () => {
    const a = new TimeAxis([500]);
    expect(a.toTime(0)).toBe(500);
    expect(a.toTime(3)).toBe(503);
    expect(a.toTime(-2)).toBe(498);
    expect(a.toLogical(500)).toBe(0);
    expect(a.toLogical(504)).toBe(4);
    expect(a.toLogical(499)).toBe(-1);
  });

  it('empty data converts nothing', () => {
    const a = new TimeAxis([]);
    expect(a.toTime(1)).toBeUndefined();
    expect(a.toLogical(1)).toBeUndefined();
    expect(a.rangeToTime(0, 1)).toBeUndefined();
    expect(a.rangeToLogical(0, 1)).toBeUndefined();
    expect(new TimeAxis()).toEqual(a);
  });

  it('values that are not finite convert to nothing', () => {
    for (const a of [axis(), new TimeAxis([500])]) {
      for (const value of [NaN, Infinity, -Infinity]) {
        expect(a.toTime(value)).toBeUndefined();
        expect(a.toLogical(value)).toBeUndefined();
      }
    }
  });
});
