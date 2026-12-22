/**
 * Geometry of the histogram chart. Port of the pure part of `charts/histogram.rs` (the component is
 * in `HistogramChart.tsx`).
 *
 * The bins have equal width. Two more bins at the ends hold the values outside the range. A bar below
 * zero is red and a bar above zero is green. The sign of the ticks and the zero line carry the same
 * meaning without color.
 */
import * as fmt from '../lib/fmt';
import type { PnlHistogram } from '../domain';

/** The bins of a histogram: equal width, plus one overflow bin at each end. */
export interface Bins {
  /** Lower edge of the first regular bin. */
  low: number;
  /** Width of each bin. */
  width: number;
  /** Count of the values below `low`. */
  below: number;
  /** Counts of the regular bins. */
  counts: readonly number[];
  /** Count of the values above the last regular bin. */
  above: number;
}

/** Converts the histogram of the analytics. */
export const binsFrom = (h: PnlHistogram): Bins => ({ low: h.low, width: h.bin_width, below: h.below, counts: [...h.counts], above: h.above });

/** Returns the upper edge of the last regular bin. */
export const binsHigh = (b: Bins): number => b.low + b.width * b.counts.length;

/** Returns the range of the x axis: one overflow bin wider on each side. */
export const binsDomain = (b: Bins): [number, number] => [b.low - b.width, binsHigh(b) + b.width];

/** A dashed mark at a value, for example the average win. */
export interface Mark {
  /** Value on the x axis. */
  value: number;
  /** Text above the plot. */
  label: string;
  /** `true` to write the label to the left of the mark, `false` to the right. */
  left: boolean;
}

/** One bar of the histogram. */
export interface Bar {
  /** Left edge in pixels. */
  x: number;
  /** Width in pixels, with a gap of 2 pixels. */
  width: number;
  /** Top edge in pixels. */
  y: number;
  /** Height in pixels. */
  height: number;
  /** Count of values. */
  count: number;
  /** Lower edge of the bin in data units. `undefined` for the overflow bin below. */
  from: number | undefined;
  /** Upper edge of the bin in data units. `undefined` for the overflow bin above. */
  to: number | undefined;
  /** `true` when the bar is on the loss side of zero. */
  negative: boolean;
  /** `true` for an overflow bin. */
  overflow: boolean;
}

/** Position of a value on an axis: pixels and data units. */
export interface Tick {
  at: number;
  value: number;
}

/** The size of the margins around the plot, in pixels. */
export interface Margins {
  /** Left: room for the count labels. */
  left: number;
  right: number;
  /** Top: room for the labels of the marks. */
  top: number;
  /** Bottom: room for the tick labels. */
  bottom: number;
}

/** Plot area: left, top, width, height. */
export type Plot = [number, number, number, number];

/** The pixel layout of a histogram. */
export interface Layout {
  /** All bars, from the overflow bin below to the overflow bin above. */
  bars: Bar[];
  /** The count at the top of the plot. */
  top: number;
  /** Lines of the count axis: the count and its y position. */
  grid: [number, number][];
  /** Ticks of the x axis. */
  ticks: Tick[];
  /** The x position of the value zero, when the range holds it. */
  zeroX: number | undefined;
  /** The y position of the base line. */
  baseY: number;
  plot: Plot;
}

/** Returns the number of decimals for the labels of an axis whose bins have this width. */
export function decimalsFor(binWidth: number): number {
  if (!Number.isFinite(binWidth) || binWidth >= 10) return 0;
  if (binWidth >= 1) return 1;
  if (binWidth >= 0.1) return 2;
  return 3;
}

const STEPS = [1, 2, 2.5, 5, 10];

/** Returns a round count for the top of the axis that is at least `value`: 1, 2, 2.5, 5 or 10 times a power of ten. */
export function niceMax(value: number): number {
  if (!(Number.isFinite(value) && value > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(value));
  for (const step of STEPS) if (step * power >= value - 1e-9) return step * power;
  return 10 * power;
}

/** Returns ticks at round values between `min` and `max`. About `target` ticks. */
export function niceTicks(min: number, max: number, target: number): number[] {
  if (!(Number.isFinite(min) && Number.isFinite(max) && max > min) || target === 0) return [];
  const rough = (max - min) / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = STEPS.map((m) => m * power).find((s) => s >= rough) ?? 10 * power;
  const out: number[] = [];
  for (let k = Math.ceil(min / step); k * step <= max + step * 1e-9; k++) {
    // Avoid the value "-0".
    out.push(k === 0 ? 0 : k * step);
    if (out.length > 40) break;
  }
  return out;
}

/** Builds the layout for a plot of `width` by `height` pixels. */
export function layout(bins: Bins, width: number, height: number, margins: Margins): Layout {
  const plotW = Math.max(width - margins.left - margins.right, 1);
  const plotH = Math.max(height - margins.top - margins.bottom, 1);
  const [lo, hi] = binsDomain(bins);
  const span = Math.max(hi - lo, Number.MIN_VALUE);
  const xOf = (value: number) => margins.left + ((value - lo) / span) * plotW;
  const columns = bins.counts.length + 2;
  const columnW = plotW / columns;
  const maxCount = Math.max(0, bins.below, bins.above, ...bins.counts);
  const top = niceMax(maxCount);
  const baseY = margins.top + plotH;
  const yOf = (count: number) => margins.top + plotH - (count / top) * plotH;
  const bar = (index: number, count: number, from: number | undefined, to: number | undefined, overflow: boolean): Bar => {
    const y = yOf(count);
    // A bar with a count has at least one pixel of height, so a rare value stays visible.
    const h = count === 0 ? 0 : Math.max(baseY - y, 1);
    const centre = from !== undefined && to !== undefined ? (from + to) / 2 : (from ?? to ?? 0);
    return { x: margins.left + index * columnW + 1, width: Math.max(columnW - 2, 1), y: baseY - h, height: h, count, from, to, negative: centre < 0, overflow };
  };
  const bars: Bar[] = [bar(0, bins.below, undefined, bins.low, true)];
  bins.counts.forEach((count, i) => {
    const from = bins.low + bins.width * i;
    bars.push(bar(i + 1, count, from, from + bins.width, false));
  });
  bars.push(bar(columns - 1, bins.above, binsHigh(bins), undefined, true));
  const ticks = niceTicks(bins.low, binsHigh(bins), 5).map((value) => ({ at: xOf(value), value }));
  const zeroX = lo < 0 && hi > 0 ? xOf(0) : undefined;
  const grid = [0, top / 2, top].map((count): [number, number] => [count, yOf(count)]);
  return { bars, top, grid, ticks, zeroX, baseY, plot: [margins.left, margins.top, plotW, plotH] };
}

/** Returns the x position of a value, for the marks. The value is clamped to the plot. */
export function xOf(bins: Bins, value: number, plot: Plot): number {
  const [lo, hi] = binsDomain(bins);
  const span = Math.max(hi - lo, Number.MIN_VALUE);
  return plot[0] + Math.min(Math.max((value - lo) / span, 0), 1) * plot[2];
}

/** Returns the text of the tooltip of a bar, for example `-500 to -450: 12 positions`. */
export function tip(bar: Bar, decimals: number, noun: string): string {
  const { from, to } = bar;
  const range =
    from !== undefined && to !== undefined
      ? `${fmt.signed(from, decimals)} to ${fmt.signed(to, decimals)}`
      : to !== undefined
        ? `Below ${fmt.signed(to, decimals)}`
        : from !== undefined
          ? `Above ${fmt.signed(from, decimals)}`
          : '';
  return `${range}: ${fmt.count(bar.count)} ${bar.count === 1 ? noun : `${noun}s`}`;
}
