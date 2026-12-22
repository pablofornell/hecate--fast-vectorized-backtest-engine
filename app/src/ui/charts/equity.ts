/**
 * Pure logic of the equity and drawdown chart. Port of the pure part of `charts/equity.rs` (the
 * component is in `EquityChart.tsx`), plus `readout_texts` of the app page `equity_panel.rs`.
 */
import { createSignal, type Accessor, type Setter } from 'solid-js';
import type { SeriesMarker, Time, UTCTimestamp } from 'lightweight-charts';
import * as fmt from '../lib/fmt';
import { equityDepth, NANOS_PER_SECOND, type DrawdownEpisode, type EquityPoint, type SeriesPoint } from '../domain';
import { divEuclid, partitionPoint } from './resample';

/** One chart point: time in seconds and value. */
export interface Point {
  time: number;
  value: number;
}

/** The unit of the equity curve: the currency of the run, or the change since the start value in percent. */
export type Unit = 'currency' | 'percent';

/**
 * What the user chose for the equity curve. The charts of one run share it (the small chart of the
 * overview and the large chart of the tab Equity and risk), so a change in one shows in the other.
 */
export class EquityView {
  /** The unit of the equity curve. */
  readonly unit: Accessor<Unit>;
  readonly setUnit: Setter<Unit>;
  /** `true` for a logarithmic price scale. */
  readonly log: Accessor<boolean>;
  readonly setLog: Setter<boolean>;
  /** `true` to draw the buy and hold line. */
  readonly bench: Accessor<boolean>;
  readonly setBench: Setter<boolean>;
  /** `true` to mark the five worst drawdowns (the large chart). */
  readonly marks: Accessor<boolean>;
  readonly setMarks: Setter<boolean>;
  /** The drawdown that the user selected in the table, as a place in the list of worst drawdowns. */
  readonly selected: Accessor<number | undefined>;
  readonly setSelected: Setter<number | undefined>;
  /** A counter. The large chart fits its data when the value changes. */
  readonly fit: Accessor<number>;
  readonly setFit: Setter<number>;

  /** Creates the default choice: currency, linear scale, no buy and hold, marks on. */
  constructor(init: Partial<{ unit: Unit; log: boolean; bench: boolean; marks: boolean; selected: number }> = {}) {
    [this.unit, this.setUnit] = createSignal<Unit>(init.unit ?? 'currency');
    [this.log, this.setLog] = createSignal(init.log ?? false);
    [this.bench, this.setBench] = createSignal(init.bench ?? false);
    [this.marks, this.setMarks] = createSignal(init.marks ?? true);
    [this.selected, this.setSelected] = createSignal<number | undefined>(init.selected, { equals: false });
    [this.fit, this.setFit] = createSignal(0);
  }

  /** Asks the large chart to show the whole run. */
  fitAll() {
    this.setSelected(undefined);
    this.setFit((n) => (n + 1) >>> 0);
  }
}

/**
 * Returns the unit and the scale that hold together. Buy and hold is a percent line, so it needs the
 * unit percent. A logarithmic scale needs a positive value, so it needs the unit currency and an
 * equity that stays above zero (`logOk`).
 */
export function consistent(unit: Unit, log: boolean, bench: boolean, logOk: boolean): [Unit, boolean] {
  const u: Unit = bench ? 'percent' : unit;
  return [u, log && u === 'currency' && logOk];
}

/**
 * The rows of the equity file as arrays for the chart. Rows with the same second keep the last row.
 * A row that goes back in time is dropped.
 */
export class EquitySeries {
  /** Times in seconds, strictly rising. */
  readonly times: number[] = [];
  /** Equity. */
  readonly equity: number[] = [];
  /** The lowest drawdown that each row stands for, in percent. Zero or negative. */
  readonly depth: number[] = [];
  /** The equity of the first row. */
  readonly start: number;

  private constructor(start: number) {
    this.start = start;
  }

  /** Builds the arrays. The drawdown is the true trough of the row (`equityDepth`). */
  static fromRows(points: readonly EquityPoint[]): EquitySeries {
    const s = new EquitySeries(points[0]?.equity ?? 0);
    for (const p of points) {
      const time = divEuclid(p.ts_ns, NANOS_PER_SECOND);
      const last = s.times[s.times.length - 1];
      if (last !== undefined && last === time) {
        s.times.pop();
        s.equity.pop();
        s.depth.pop();
      }
      const prev = s.times[s.times.length - 1];
      if (prev !== undefined && prev > time) continue;
      s.times.push(time);
      s.equity.push(p.equity);
      s.depth.push(equityDepth(p) * 100);
    }
    return s;
  }

  /** Returns the number of points. */
  get length(): number {
    return this.times.length;
  }

  /** Returns `true` when there is no point. */
  isEmpty(): boolean {
    return this.times.length === 0;
  }

  /** Returns the value of the equity curve at a point in a unit. */
  value(unit: Unit, index: number): number {
    const equity = this.equity[index] ?? 0;
    if (unit === 'currency') return equity;
    return this.start !== 0 ? (equity / this.start - 1) * 100 : 0;
  }

  /** Returns the points of the equity curve in a unit. */
  equityPoints(unit: Unit): Point[] {
    return this.times.map((time, i) => ({ time, value: this.value(unit, i) }));
  }

  /** Returns the points of the drawdown curve, in percent. */
  drawdownPoints(): Point[] {
    return this.times.map((time, i) => ({ time, value: this.depth[i] }));
  }

  /** Returns the index of the point that is nearest to a time. A tie goes to the earlier point. */
  nearest(secs: number): number | undefined {
    if (this.times.length === 0) return undefined;
    const after = partitionPoint(this.times, (t) => t < secs);
    if (after === 0) return 0;
    if (after === this.times.length) return after - 1;
    const [before, next] = [this.times[after - 1], this.times[after]];
    return secs - before <= next - secs ? after - 1 : after;
  }

  /** Returns the time and the depth (percent) of the deepest point. */
  deepest(): [number, number] | undefined {
    let best: [number, number] | undefined;
    this.times.forEach((time, i) => {
      if (best === undefined || this.depth[i] < best[1]) best = [time, this.depth[i]];
    });
    return best;
  }
}

/** Returns the text alternative of the chart, built from its data. */
export function ariaLabel(data: EquitySeries, currency: string): string {
  if (data.isEmpty()) return 'Equity and drawdown. The run has no equity rows.';
  let text = `Equity from ${fmt.num(data.equity[0], 0)} to ${fmt.num(data.equity[data.length - 1], 0)} ${currency}.`;
  const deepest = data.deepest();
  if (deepest) text += ` Deepest drawdown ${fmt.num(deepest[1], 2)}% on ${fmt.date(deepest[0] * 1000)}.`;
  return text + ' Left and Right move the view. Plus and minus zoom. 0 fits all data.';
}

/** Returns the number of decimals of an equity value on the axis. */
export const equityDecimals = (start: number): number => (Math.abs(start) >= 1_000 ? 0 : 2);

/**
 * Returns the number of decimals of a percent value on the axis, for values that span `span` percent.
 *
 * The axis shows about eight ticks at the most, so a tick step is an eighth of the span at the least.
 * The text needs decimals down to that step, or the ticks read the same. The result is from 1 to 6.
 * A span that is zero or not a number gives 2.
 */
export function percentDecimals(span: number): number {
  if (!(Number.isFinite(span) && span > 0)) return 2;
  return Math.min(Math.max(Math.ceil(-Math.log10(span / 8)), 1), 6);
}

/**
 * Returns the smallest and the largest percent value of the points that a view shows. `from` and `to`
 * are the logical range of the view. A range beyond the data is cut to the data.
 */
export function percentSpan(data: EquitySeries, from: number, to: number): [number, number] | undefined {
  const last = data.length - 1;
  if (last < 0 || !(Number.isFinite(from) && Number.isFinite(to)) || to < 0 || from > last) return undefined;
  const first = Math.floor(Math.max(from, 0));
  const end = Math.max(Math.ceil(Math.min(to, last)), first);
  let low = Infinity;
  let high = -Infinity;
  for (let i = first; i <= end; i++) {
    const value = data.value('percent', i);
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  return [low, high];
}

/** Returns the points of the buy and hold line in percent. Points with the same second keep the last. */
export function benchPoints(points: readonly SeriesPoint[]): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const time = divEuclid(p.ts_ns, NANOS_PER_SECOND);
    if (out.length > 0 && out[out.length - 1].time === time) out.pop();
    if (out.length > 0 && out[out.length - 1].time > time) continue;
    out.push({ time, value: p.value * 100 });
  }
  return out;
}

/** The time span of a drawdown in seconds: from the peak to the recovery, or to the last row. */
export function episodeSecs(episode: DrawdownEpisode, lastSecs: number): [number, number] {
  const start = divEuclid(episode.start_ns, NANOS_PER_SECOND);
  const end = episode.recovery_ns == null ? lastSecs : divEuclid(episode.recovery_ns, NANOS_PER_SECOND);
  return [start, Math.max(end, start)];
}

/** Margin around a selected drawdown, in seconds: 20 days. */
const VIEW_MARGIN_SECS = 20 * 86_400;

/** Returns the time range that shows a drawdown with 20 days of margin. The range stays in the data. */
export function episodeView(episode: DrawdownEpisode, firstSecs: number, lastSecs: number): [number, number] {
  const [start, end] = episodeSecs(episode, lastSecs);
  return [Math.max(start - VIEW_MARGIN_SECS, firstSecs), Math.min(end + VIEW_MARGIN_SECS, lastSecs)];
}

/** How much text a drawdown mark shows: the rank and the depth (`1  -6.73%`), the rank only, or the circle only. */
export type MarkText = 'full' | 'number' | 'nothing';

/** Width of one character of a mark text in pixels (the 11 px font of the chart). */
const MARK_CHAR_PX = 6.5;
/** Space around a mark text, in pixels. */
const MARK_PAD_PX = 10;

/** Returns the width in pixels that a text of `chars` characters takes, with its space. */
export const markWidth = (chars: number): number => chars * MARK_CHAR_PX + MARK_PAD_PX;

/** Returns the text of a mark for the rank (from 0) and the depth of the drawdown. */
export function markText(rank: number, depth: number, kind: MarkText): string {
  if (kind === 'full') return `${rank + 1}  ${fmt.pct(depth, 2)}`;
  if (kind === 'number') return String(rank + 1);
  return '';
}

const chars = (text: string) => [...text].length;

/**
 * Decides how much text each mark shows, so that no two texts overlap and no text leaves the plot.
 *
 * `episodes` are in the order of depth, the deepest first. `xs` are the x positions of the troughs in
 * pixels (`undefined` when the chart cannot tell), and `plotWidth` is the width of the plot. A deeper
 * mark keeps its text. A mark that is too close to a deeper one, or to an edge of the plot, loses the
 * depth and keeps its number when the number fits, else it shows the circle only. The first
 * `labelled` marks may show the depth.
 */
export function markTexts(episodes: readonly DrawdownEpisode[], count: number, labelled: number, xs: readonly (number | undefined)[], plotWidth: number): MarkText[] {
  // The spans in pixels that the placed texts take.
  const taken: [number, number][] = [];
  const free = (x: number, width: number) => {
    const [a, b] = [x - width / 2, x + width / 2];
    return a >= 0 && b <= plotWidth && taken.every(([c, d]) => b <= c || a >= d);
  };
  return episodes.slice(0, count).map((episode, rank) => {
    const x = xs[rank];
    if (x === undefined) return 'number';
    const options: [MarkText, boolean, number][] = [
      ['full', rank < labelled, chars(markText(rank, episode.depth, 'full'))],
      ['number', true, chars(markText(rank, episode.depth, 'number'))],
    ];
    for (const [kind, allowed, n] of options) {
      const width = markWidth(n);
      if (allowed && free(x, width)) {
        taken.push([x - width / 2, x + width / 2]);
        return kind;
      }
    }
    return 'nothing';
  });
}

/**
 * Returns the markers of the worst drawdowns: one circle at each trough, with the rank. The first
 * `labelled` markers also show the depth; a text that would overlap the text of a deeper mark is cut
 * back (see `markTexts`). The list is in the order of time.
 */
export function drawdownMarkers(
  episodes: readonly DrawdownEpisode[],
  count: number,
  labelled: number,
  color: string,
  xs: readonly (number | undefined)[],
  plotWidth: number,
): SeriesMarker<Time>[] {
  const kinds = markTexts(episodes, count, labelled, xs, plotWidth);
  const items = episodes.slice(0, count).map((episode, rank): [number, SeriesMarker<Time>] => {
    const time = divEuclid(episode.trough_ns, NANOS_PER_SECOND);
    return [time, { time: time as UTCTimestamp, position: 'belowBar', shape: 'circle', size: 0.6, color, text: markText(rank, episode.depth, kinds[rank]) }];
  });
  items.sort((a, b) => a[0] - b[0]);
  return items.map(([, marker]) => marker);
}

/** A horizontal span in pixels: distance from the left edge of the plot, and width. */
export interface Span {
  left: number;
  width: number;
}

/** Returns the span between two x positions. The span is at least 2 pixels wide. */
export function span(a: number | undefined, b: number | undefined): Span | undefined {
  if (a === undefined || b === undefined) return undefined;
  const [left, right] = a <= b ? [a, b] : [b, a];
  return { left, width: Math.max(right - left, 2) };
}

/** What the chart draws on top of the plot with HTML: brackets, the selected band, the price chart view. */
export interface Overlay {
  /** Size of the plot area in pixels. */
  size: [number, number];
  /** One bracket for each marked drawdown, from the peak to the recovery. */
  brackets: Span[];
  /** The band of the selected drawdown. */
  selected: Span | undefined;
  /** The part of the run that the price chart shows. */
  view: Span | undefined;
}

/**
 * The texts of the readout: date, equity and drawdown at the point under the crosshair. `index` is
 * the point; `undefined` (or a point that does not exist) means the last point. From the app page
 * `equity_panel.rs`, so that a host can show the same readout as the app.
 */
export function readoutTexts(data: EquitySeries, unit: Unit, index: number | undefined): [string, string, string] | undefined {
  const at = index !== undefined && index < data.length ? index : data.length - 1;
  if (at < 0) return undefined;
  const equity = unit === 'currency' ? fmt.num(data.value(unit, at), 2) : `${fmt.signed(data.value(unit, at), 2)}%`;
  return [fmt.datetime(data.times[at] * 1000), equity, `${fmt.num(data.depth[at], 2)}%`];
}
