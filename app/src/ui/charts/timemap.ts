/**
 * Pure conversion between logical indices and times of one chart. Port of `charts/timemap.rs`.
 *
 * The charts share their view as a time range. Each chart keeps a logical range: the index of a bar
 * is its position in the data. The conversion keeps the empty space beyond the first and the last
 * bar, so that a chart with other timestamps shows the same view.
 *
 * Resampled bars have gaps (weekends, sessions), so the distance between two bars is not constant.
 * Between two bars the conversion is exact for any gap. For the empty space beyond the data, the axis
 * needs one step: `new TimeAxis(times)` takes the median gap, `TimeAxis.withStep` takes the length of
 * the timeframe, which is correct also when the gaps are as common as the bars.
 */
import { partitionPoint } from './resample';

/** The timestamps of one chart and the typical distance between them. */
export class TimeAxis {
  /** Times in seconds, strictly rising. */
  readonly times: readonly number[];
  /** Distance between two bars, in seconds. The empty space beyond the data uses it. */
  step: number;

  /**
   * Builds the axis from the bar times in seconds. The times must rise. The step is the median gap
   * between two bars (1 second for fewer than two bars).
   */
  constructor(times: Iterable<number> = []) {
    this.times = [...times];
    const gaps: number[] = [];
    for (let i = 1; i < this.times.length; i++) gaps.push(this.times[i] - this.times[i - 1]);
    if (gaps.length === 0) {
      this.step = 1;
    } else {
      gaps.sort((a, b) => a - b);
      this.step = Math.max(gaps[gaps.length >> 1], 1);
    }
  }

  /** Builds the axis with a given step in seconds. A step that is not finite or is below 1 second becomes the median gap. */
  static withStep(times: Iterable<number>, step: number): TimeAxis {
    const axis = new TimeAxis(times);
    if (Number.isFinite(step) && step >= 1) axis.step = step;
    return axis;
  }

  /**
   * Returns the time of a logical index. `undefined` when there is no bar or the index is not finite.
   * Between two bars the time is linear. Beyond the first or the last bar it grows by one step for each index.
   */
  toTime(logical: number): number | undefined {
    if (!Number.isFinite(logical) || this.times.length === 0) return undefined;
    const first = this.times[0];
    const last = this.times[this.times.length - 1];
    const end = this.times.length - 1;
    if (logical <= 0) return first + logical * this.step;
    if (logical >= end) return last + (logical - end) * this.step;
    const index = Math.floor(logical);
    const [a, b] = [this.times[index], this.times[index + 1]];
    return a + (b - a) * (logical - index);
  }

  /** Returns the logical index of a time. The inverse of `toTime`. */
  toLogical(time: number): number | undefined {
    if (!Number.isFinite(time) || this.times.length === 0) return undefined;
    const first = this.times[0];
    const last = this.times[this.times.length - 1];
    if (time <= first) return (time - first) / this.step;
    if (time >= last) return this.times.length - 1 + (time - last) / this.step;
    // `first < time < last`, so a bar at or before the time and a bar after it both exist.
    const index = partitionPoint(this.times, (t) => t <= time) - 1;
    const [a, b] = [this.times[index], this.times[index + 1]];
    return index + (time - a) / (b - a);
  }

  /** Returns the time of bar `index`, in seconds. */
  timeAt(index: number): number | undefined {
    return this.times[index];
  }

  /** Returns the index of the bar that is nearest to a time. A tie goes to the earlier bar. */
  nearestIndex(time: number): number | undefined {
    if (this.times.length === 0 || !Number.isFinite(time)) return undefined;
    const after = partitionPoint(this.times, (t) => t < time);
    if (after === 0) return 0;
    if (after === this.times.length) return after - 1;
    const [before, next] = [this.times[after - 1], this.times[after]];
    return time - before <= next - time ? after - 1 : after;
  }

  /** Returns the logical range of the same width, centred on a time. The centre stays on a bar. */
  centredRange(time: number, width: number): [number, number] | undefined {
    if (this.times.length === 0) return undefined;
    const logical = this.toLogical(time);
    if (logical === undefined) return undefined;
    const centre = Math.min(Math.max(logical, 0), this.times.length - 1);
    const half = Math.max(width, 0) / 2;
    return [centre - half, centre + half];
  }

  /**
   * Returns `true` when at least half of a time range lies between the first and the last bar.
   * A view that mostly lies in empty space shows nothing useful: the chart fits the data then.
   */
  mostlyCovers(fromIn: number, toIn: number): boolean {
    if (this.times.length === 0) return false;
    const first = this.times[0];
    const last = this.times[this.times.length - 1];
    const [from, to] = [Math.min(fromIn, toIn), Math.max(fromIn, toIn)];
    const inside = Math.min(to, last) - Math.max(from, first);
    // A view of zero length is inside when its time is.
    if (to - from <= 0) return from >= first && from <= last;
    return inside >= (to - from) / 2;
  }

  /** Converts a logical range to a time range. */
  rangeToTime(from: number, to: number): [number, number] | undefined {
    const a = this.toTime(from);
    const b = this.toTime(to);
    return a === undefined || b === undefined ? undefined : [a, b];
  }

  /** Converts a time range to a logical range. */
  rangeToLogical(from: number, to: number): [number, number] | undefined {
    const a = this.toLogical(from);
    const b = this.toLogical(to);
    return a === undefined || b === undefined ? undefined : [a, b];
  }
}
