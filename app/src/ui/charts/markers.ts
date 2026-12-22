/**
 * Trade markers for the price chart. Port of `charts/markers.rs`.
 *
 * A run can have 100 000 fills. The chart draws only the markers in the visible time range, and
 * only when there are few enough. The functions here are pure.
 */
import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import { NANOS_PER_SECOND, type BarRow, type Side, type TradeMarker } from '../domain';
import { barForFill, divEuclid, partitionPoint } from './resample';
import type { ChartTheme } from './theme';

/** Largest number of markers that the chart draws at the same time. */
export const MAX_VISIBLE_MARKERS = 1_500;

/** A marker with the time in seconds: the open time of the bar that holds the fill. */
export interface MarkerPoint {
  secs: number;
  side: Side;
}

/**
 * Converts the markers of the service. The result is in time order.
 *
 * Each marker gets the open time of the bar that holds its fill (`barForFill`), so the marker sits
 * on a candle at every timeframe. A fill before the first bar has no bar and no marker. `bars` are
 * the bars that the chart draws, in ascending order. `endNs` is the end of the drawn range when the
 * bars are a window of the run: a fill after it has no marker.
 */
export function toPoints(markers: readonly TradeMarker[], bars: readonly BarRow[], endNs?: number): MarkerPoint[] {
  const points: MarkerPoint[] = [];
  for (const m of markers) {
    if (endNs !== undefined && m.ts_ns > endNs) continue;
    const index = barForFill(bars, m.ts_ns);
    const bar = index === undefined ? undefined : bars[index];
    if (bar) points.push({ secs: divEuclid(bar.ts_ns, NANOS_PER_SECOND), side: m.side });
  }
  // A stable sort by time, like `sort_by_key`.
  points.sort((a, b) => a.secs - b.secs);
  return points;
}

/** Returns the index range `[start, end)` of the markers inside `[from, to]` (seconds). */
export function window(points: readonly MarkerPoint[], from: number, to: number): [number, number] {
  const start = partitionPoint(points, (p) => p.secs < from);
  const end = partitionPoint(points, (p) => p.secs <= to);
  return [start, Math.max(end, start)];
}

/** Result of a marker selection: draw this index range, or too many markers in view (with the count for the hint). */
export type Selection = { kind: 'draw'; start: number; end: number } | { kind: 'too_many'; count: number };

/** Selects what to draw for a visible range. */
export function select(points: readonly MarkerPoint[], from: number, to: number): Selection {
  const [start, end] = window(points, from, to);
  return end - start > MAX_VISIBLE_MARKERS ? { kind: 'too_many', count: end - start } : { kind: 'draw', start, end };
}

/** Builds the marker array for the chart library. */
export function toJson(points: readonly MarkerPoint[], theme: Pick<ChartTheme, 'up' | 'down'>): SeriesMarker<Time>[] {
  return points.map((p) =>
    p.side === 'buy'
      ? { time: p.secs as UTCTimestamp, position: 'belowBar', shape: 'arrowUp', color: theme.up, size: 1 }
      : { time: p.secs as UTCTimestamp, position: 'aboveBar', shape: 'arrowDown', color: theme.down, size: 1 },
  );
}
