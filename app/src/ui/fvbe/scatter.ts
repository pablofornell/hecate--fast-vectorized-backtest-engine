/** Pure logic of the strategy map: robust axis ranges, the Pareto front and a grid for the nearest point. */
import type { MetricKey, ResultRow } from '../../api/types';
import { METRICS } from '../../lib/metrics';
import type { Bounds } from '../../state/query';

export interface MapPoints {
  /** Index into the rows for each point (rows without a value on an axis are left out). */
  index: Uint32Array;
  x: Float64Array;
  y: Float64Array;
  /** Rows without a value on one of the axes. */
  missing: number;
}

export function points(rows: readonly ResultRow[], xKey: MetricKey, yKey: MetricKey): MapPoints {
  const index: number[] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  rows.forEach((r, i) => {
    const x = r.metrics[xKey];
    const y = r.metrics[yKey];
    if (x === null || y === null) return;
    index.push(i);
    xs.push(x);
    ys.push(y);
  });
  return { index: Uint32Array.from(index), x: Float64Array.from(xs), y: Float64Array.from(ys), missing: rows.length - index.length };
}

/**
 * The range of an axis from the 0.5th to the 99.5th percentile, so a few extreme strategies do not
 * squash the rest. A side keeps its extreme value when it lies within one robust span of the bound:
 * then the best strategies, which sit at an edge, stay in view. 5% of space on each side; points
 * beyond the range sit on the edge.
 */
export function robustRange(values: Float64Array, full = false): [number, number] {
  if (values.length === 0) return [0, 1];
  const sorted = Float64Array.from(values).sort();
  const at = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];
  const min = sorted[0];
  const max = sorted[sorted.length - 1];
  let [lo, hi] = full || sorted.length < 50 ? [min, max] : [at(0.005), at(0.995)];
  const robust = hi - lo;
  if (min >= lo - robust) lo = min;
  if (max <= hi + robust) hi = max;
  if (hi - lo < 1e-12) {
    const pad = Math.abs(lo) * 0.1 || 1;
    [lo, hi] = [lo - pad, hi + pad];
  }
  const pad = (hi - lo) * 0.05;
  return [lo - pad, hi + pad];
}

/**
 * The strategies that no other strategy beats on both axes, in the better direction of each metric
 * (for example a higher Sharpe and a lower drawdown). Indexes into the points, ordered by x.
 */
export function paretoFront(p: MapPoints, xKey: MetricKey, yKey: MetricKey): number[] {
  const xUp = METRICS[xKey].better === 'up';
  const yUp = METRICS[yKey].better === 'up';
  const order = Array.from(p.x.keys());
  // Best x first; for equal x the best y first.
  order.sort((a, b) => (xUp ? p.x[b] - p.x[a] : p.x[a] - p.x[b]) || (yUp ? p.y[b] - p.y[a] : p.y[a] - p.y[b]));
  const front: number[] = [];
  let best = yUp ? -Infinity : Infinity;
  for (const i of order) {
    const y = p.y[i];
    if (yUp ? y > best : y < best) {
      front.push(i);
      best = y;
    }
  }
  return front.sort((a, b) => p.x[a] - p.x[b]);
}

/** Rounds to 4 digits away from the box, so that a point inside the box stays inside its bounds. */
function roundOut(v: number, up: boolean): number {
  if (v === 0) return 0;
  const step = 10 ** (Math.floor(Math.log10(Math.abs(v))) - 3);
  return Number(((up ? Math.ceil : Math.floor)(v / step) * step).toPrecision(4));
}

/**
 * The bounds of a box from `low` to `high` on an axis. A side at the edge of the plot is open: the
 * points on the edge have values beyond the axis (see `robustRange`), and they are in the box. The
 * map shows only the strategies that pass the filters, so an open side keeps its bound of `active`.
 */
export const boxBounds = (low: number, high: number, openLow: boolean, openHigh: boolean, active?: Bounds): Bounds => ({
  min: openLow ? active?.min : roundOut(low, false),
  max: openHigh ? active?.max : roundOut(high, true),
});

/** A grid of the pixel positions, to find the point under the pointer fast. */
export class PointGrid {
  private cells = new Map<number, number[]>();
  constructor(
    private readonly px: Float32Array,
    private readonly py: Float32Array,
    private readonly size = 12,
  ) {
    for (let i = 0; i < px.length; i++) {
      const key = this.key(Math.floor(px[i] / size), Math.floor(py[i] / size));
      const list = this.cells.get(key);
      if (list) list.push(i);
      else this.cells.set(key, [i]);
    }
  }
  private key(cx: number, cy: number) {
    return cx * 100_003 + cy;
  }
  /** The nearest point within `radius` pixels, or `undefined`. */
  nearest(x: number, y: number, radius = 8): number | undefined {
    const cx = Math.floor(x / this.size);
    const cy = Math.floor(y / this.size);
    let best: number | undefined;
    let bestD = radius * radius;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const i of this.cells.get(this.key(cx + dx, cy + dy)) ?? []) {
          const d = (this.px[i] - x) ** 2 + (this.py[i] - y) ** 2;
          if (d <= bestD) {
            bestD = d;
            best = i;
          }
        }
      }
    }
    return best;
  }
}
