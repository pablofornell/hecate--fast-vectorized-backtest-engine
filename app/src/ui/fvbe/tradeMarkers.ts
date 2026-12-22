/** Pure logic of the trade markers on the price chart: which trades are in view and their markers. */
import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import type { Trade } from '../../api/types';

/** Largest number of markers that the chart draws at the same time (as Helios `MAX_VISIBLE_MARKERS`). */
export const MAX_MARKERS = 1_500;

export interface MarkerColors {
  up: string;
  down: string;
  profit: string;
  loss: string;
  ink: string;
}

/** The trades `[start, end)` whose entry or exit lies in the candle range `[from, to]` (indexes of the data set). */
export function tradesInView(trades: readonly Trade[], from: number, to: number): [number, number] {
  // Trades are in time order and do not overlap, so both their entries and exits are sorted.
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trades[mid].exit_index < from) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;
  hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trades[mid].entry_index <= to) lo = mid + 1;
    else hi = mid;
  }
  return [start, lo];
}

/**
 * Markers for the trades `[start, end)`: an arrow at the entry (up below the bar for a long, down
 * above the bar for a short) and a circle at the exit (profit or loss colour). The selected trade
 * gets a text, so its markers stand out without colour.
 */
export function tradeMarkers(
  trades: readonly Trade[],
  start: number,
  end: number,
  secs: (candle: number) => number | undefined,
  colors: MarkerColors,
  selected?: number,
): SeriesMarker<Time>[] {
  const out: SeriesMarker<Time>[] = [];
  for (let i = start; i < end; i++) {
    const t = trades[i];
    const long = t.side === 'long';
    const chosen = i === selected;
    const entry = secs(t.entry_index);
    const exit = secs(t.exit_index);
    if (entry !== undefined)
      out.push({
        time: entry as UTCTimestamp,
        position: long ? 'belowBar' : 'aboveBar',
        shape: long ? 'arrowUp' : 'arrowDown',
        color: long ? colors.up : colors.down,
        size: chosen ? 1.6 : 1,
        text: chosen ? (long ? 'Long' : 'Short') : undefined,
      });
    if (exit !== undefined)
      out.push({
        time: exit as UTCTimestamp,
        position: long ? 'aboveBar' : 'belowBar',
        shape: 'circle',
        color: t.profit > 0 ? colors.profit : colors.loss,
        size: chosen ? 1.2 : 0.7,
        text: chosen ? 'Exit' : undefined,
      });
  }
  // The library needs the markers in time order.
  out.sort((a, b) => (a.time as number) - (b.time as number));
  return out;
}

/** Candle times in whole seconds, strictly rising: the chart library needs that. */
export function chartSeconds(timesMs: readonly number[]): Float64Array {
  const out = new Float64Array(timesMs.length);
  for (let i = 0; i < timesMs.length; i++) {
    const s = Math.floor(timesMs[i] / 1000);
    out[i] = i > 0 && s <= out[i - 1] ? out[i - 1] + 1 : s;
  }
  return out;
}
