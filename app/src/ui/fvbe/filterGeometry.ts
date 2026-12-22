/** Pure geometry of the range filter histogram: the domain, the bars and the value under the pointer. */
import type { MetricStats } from '../../api/types';

export interface FilterBar {
  x: number;
  width: number;
  height: number;
  count: number;
  from: number;
  to: number;
}

/** The value range of the axis: all strategies of the run, else the filtered ones. */
export function domain(base: MetricStats | undefined, cross: MetricStats | undefined): [number, number] | undefined {
  const s = base?.min != null ? base : cross;
  if (!s || s.min == null || s.max == null) return undefined;
  if (s.max === s.min) return [s.min - 0.5, s.max + 0.5];
  return [s.min, s.max];
}

/**
 * The bars of a distribution on an axis of `width` pixels. The height is the square root of the
 * count, so one high bin does not hide the small ones.
 */
export function bars(stats: MetricStats | undefined, dom: [number, number], width: number, height: number, peak?: number): FilterBar[] {
  if (!stats || stats.min == null || stats.max == null || width <= 0) return [];
  const n = stats.bins.length;
  const binW = stats.max > stats.min ? (stats.max - stats.min) / n : 0;
  const top = Math.sqrt(peak ?? Math.max(1, ...stats.bins));
  const span = dom[1] - dom[0] || 1;
  const xOf = (v: number) => ((v - dom[0]) / span) * width;
  return stats.bins.map((count, i) => {
    const from = stats.min! + binW * i;
    const to = binW > 0 ? from + binW : stats.max! + span / n;
    const x0 = xOf(from);
    const x1 = Math.max(xOf(to), x0 + 1);
    return { x: x0, width: Math.max(x1 - x0 - 0.5, 0.75), height: count === 0 ? 0 : Math.max(1, (Math.sqrt(count) / top) * height), count, from, to };
  });
}

/**
 * The count of the bin under a value, as the backend bins (docs/APP-API.md): 40 equal bins from the
 * minimum to the maximum, the maximum in the last bin. When all values are equal they are all in
 * bin `bins.length / 2`, drawn as one bar from that value to one bar width above it (see `bars`).
 */
export function binCount(stats: MetricStats, value: number, dom: [number, number]): number {
  if (stats.min == null || stats.max == null) return 0;
  const n = stats.bins.length;
  if (stats.max === stats.min) return value >= stats.min && value <= stats.min + (dom[1] - dom[0]) / n ? stats.bins[n / 2] ?? 0 : 0;
  if (value < stats.min || value > stats.max) return 0;
  const i = Math.min(n - 1, Math.floor(((value - stats.min) / (stats.max - stats.min)) * n));
  return stats.bins[i] ?? 0;
}

export const valueAt = (x: number, dom: [number, number], width: number): number =>
  dom[0] + (Math.min(Math.max(x, 0), width) / Math.max(width, 1)) * (dom[1] - dom[0]);

export const xAt = (value: number, dom: [number, number], width: number): number =>
  ((Math.min(Math.max(value, dom[0]), dom[1]) - dom[0]) / (dom[1] - dom[0] || 1)) * width;

/** A step to round a dragged value to: about a 400th of the range, as 1, 2 or 5 times a power of ten. */
export function roundStep(dom: [number, number], integer: boolean): number {
  const raw = (dom[1] - dom[0]) / 400;
  if (!(raw > 0)) return integer ? 1 : 0.01;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  return integer ? Math.max(1, Math.round(step)) : step;
}

export const roundTo = (value: number, step: number): number => {
  const r = Math.round(value / step) * step;
  // Remove the binary noise of the multiplication (0.30000000000000004).
  return Number(r.toPrecision(12));
};
