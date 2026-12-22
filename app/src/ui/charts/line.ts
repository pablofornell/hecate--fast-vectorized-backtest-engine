/** Geometry of the line chart. Port of the pure part of `charts/line.rs` (the component is in `LineChart.tsx`). */
import { niceTicks } from './histogram';

/** The margins around the plot in pixels. */
export interface Margins {
  /** Left: room for the value labels. */
  left: number;
  right: number;
  top: number;
  /** Bottom: room for the year labels. */
  bottom: number;
}

/** The pixel layout of a line chart. */
export interface LineLayout {
  /** The `d` attribute of the path of the line. */
  path: string;
  /** Ticks of the y axis: the y position and the value. */
  yTicks: [number, number][];
  /** Ticks of the x axis: the x position and the year. One tick for each January 1st. */
  xTicks: [number, number][];
  /** The y position of the value zero. The range always holds zero. */
  zeroY: number;
  /** The plot area: left, top, width, height. */
  plot: [number, number, number, number];
  /** The position of the last point. */
  last: [number, number];
}

/** Returns the time of January 1st of a year, in seconds. */
export const newYear = (year: number): number => Date.UTC(year, 0, 1) / 1000;

const yearOf = (secs: number): number => new Date(secs * 1000).getUTCFullYear();

/** Builds the layout for `points` (time in seconds, value). `undefined` for fewer than two points or no time span. */
export function layout(points: readonly (readonly [number, number])[], width: number, height: number, margins: Margins): LineLayout | undefined {
  if (points.length < 2) return undefined;
  const first = points[0][0];
  const last = points[points.length - 1][0];
  if (last <= first) return undefined;
  const plotW = Math.max(width - margins.left - margins.right, 1);
  const plotH = Math.max(height - margins.top - margins.bottom, 1);
  let low = 0;
  let high = 0;
  for (const [, v] of points) {
    low = Math.min(low, v);
    high = Math.max(high, v);
  }
  // A flat line at zero still has a range.
  if (high - low < 1e-9) high = low + 1;
  const pad = (high - low) * 0.08;
  [low, high] = [low - pad, high + pad];
  const xOf = (secs: number) => margins.left + ((secs - first) / (last - first)) * plotW;
  const yOf = (value: number) => margins.top + ((high - value) / (high - low)) * plotH;
  const path = points.map(([secs, value], i) => `${i === 0 ? 'M' : 'L'}${xOf(secs).toFixed(1)} ${yOf(value).toFixed(1)}`).join(' ');
  const yTicks = niceTicks(low, high, 4).map((v): [number, number] => [yOf(v), v]);
  const firstYear = yearOf(first);
  const lastYear = yearOf(last);
  // At most about 8 labels: with a long run, every second or fifth year.
  const step = Math.max(Math.trunc((lastYear - firstYear) / 8) + 1, 1);
  const xTicks: [number, number][] = [];
  for (let year = firstYear + 1; year <= lastYear; year++) {
    if ((year - firstYear) % step !== 0) continue;
    const secs = newYear(year);
    if (secs > first && secs < last) xTicks.push([xOf(secs), year]);
  }
  const [lastSecs, lastValue] = points[points.length - 1];
  return { path, yTicks, xTicks, zeroY: yOf(0), plot: [margins.left, margins.top, plotW, plotH], last: [xOf(lastSecs), yOf(lastValue)] };
}
