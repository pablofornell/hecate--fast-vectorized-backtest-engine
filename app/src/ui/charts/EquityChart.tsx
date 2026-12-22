/**
 * Equity and drawdown chart of one run. One chart with two panes: both curves share one time axis and
 * one crosshair. Port of `EquityChart` in `charts/equity.rs`.
 *
 * The host loads the rows and the analytics; this component draws them. Two instances can share one
 * `EquityView`, so a change of the unit in one chart shows in the other.
 */
import { createEffect, createSignal, For, on, onCleanup, onMount, Show, untrack } from 'solid-js';
import type { IPriceLine } from 'lightweight-charts';
import * as fmt from '../lib/fmt';
import { observeSize } from '../lib/resize';
import { NANOS_PER_SECOND, type DrawdownEpisode, type SeriesPoint } from '../domain';
import {
  benchPoints,
  consistent,
  drawdownMarkers,
  episodeSecs,
  episodeView,
  equityDecimals,
  EquitySeries,
  EquityView,
  markText,
  markTexts,
  percentDecimals,
  percentSpan,
  span,
  type Overlay,
  type Unit,
} from './equity';
import { keyMove, type PriceLink } from './link';
import { Chart, type Series } from './lwc';
import { divEuclid } from './resample';
import { ChartTheme, PRICE_SCALE_WIDTH, watchTheme } from './theme';

export interface EquityChartProps {
  /** The equity rows as arrays (`EquitySeries.fromRows`). Read once: give a new chart (a `keyed` Show) for new data. */
  data: EquitySeries;
  /** The worst drawdowns, the deepest first. */
  episodes: readonly DrawdownEpisode[];
  /** The buy and hold curve (ratios). Empty when the run has no bars. */
  bench: readonly SeriesPoint[];
  /** The choice of unit, scale, buy and hold, marks, selection and fit. Share it between the charts of one run. */
  view: EquityView;
  /** `true` when the equity stays above zero, so that the log scale works. */
  logOk: boolean;
  /** Receives the point under the crosshair. `undefined` means the pointer is away. (Rust: the `readout` signal.) */
  onReadout?: (index: number | undefined) => void;
  /** The large chart: five marks, a taller equity pane, and a zoom to a selected drawdown. */
  full?: boolean;
  /** Connects the chart to the price chart: the view band, the shared crosshair and the click. */
  link?: PriceLink;
  /** The text alternative (`ariaLabel(data, currency)`). */
  label: string;
}

interface Handle {
  chart: Chart;
  equity: Series<'Baseline'>;
  drawdown: Series<'Baseline'>;
  bench: Series<'Line'>;
  startLine: IPriceLine | undefined;
}

const EMPTY_OVERLAY: Overlay = { size: [0, 0], brackets: [], selected: undefined, view: undefined };

/** Equity curve on top, drawdown below. */
export function EquityChart(props: EquityChartProps) {
  const data = untrack(() => props.data);
  const full = untrack(() => props.full ?? false);
  const link = untrack(() => props.link);
  const view = untrack(() => props.view);
  const themeVersion = watchTheme();
  let host!: HTMLDivElement;
  let h: Handle | undefined;
  let disposed = false;
  let scheduled = false;
  let fitted = false;
  let stopObserver: (() => void) | undefined;
  const [created, setCreated] = createSignal(false);
  const [overlay, setOverlay] = createSignal<Overlay>(EMPTY_OVERLAY);
  const marked = full ? 5 : 3;
  const lastSecs = data.times[data.length - 1] ?? 0;
  const rows = data.length;
  // The unit that the chart shows, the decimals of its percent axis, the color of the marks, and the
  // text of the marks that the chart has now.
  let shownUnit: Unit = 'currency';
  let axisDecimals = percentDecimals(0);
  let markColor = '';
  let markTextNow = '';

  // Puts the percent format on the equity axis with the given decimals.
  const setPercentFormat = (handle: Handle, decimals: number) =>
    handle.equity.setPriceFormat(10 ** -decimals, (v) => `${fmt.signed(v, decimals)}%`);

  // The x position of the point nearest to a time.
  const xOfSecs = (handle: Handle, secs: number) => {
    const at = data.nearest(secs);
    return at === undefined ? undefined : handle.chart.timeToX(data.times[at]);
  };

  // Draws the marks of the worst drawdowns. The text of a mark depends on the x position of the
  // troughs, so it changes with the zoom and the width of the plot.
  const placeMarks = () => {
    if (!h || disposed) return;
    const list = untrack(() => props.episodes);
    const on = !full || untrack(view.marks);
    const count = on ? marked : 0;
    const xs = list.slice(0, count).map((ep) => xOfSecs(h!, divEuclid(ep.trough_ns, NANOS_PER_SECOND)));
    const plotWidth = h.chart.plotWidth();
    const markers = drawdownMarkers(list, count, 3, markColor, xs, plotWidth);
    const text = JSON.stringify(markers);
    if (markTextNow !== text) {
      h.drawdown.setMarkersFixed(markers);
      markTextNow = text;
      // The marks are on a canvas. The container lists them, so that a test can read them.
      const kinds = markTexts(list, count, 3, xs, plotWidth);
      const info = kinds.map((kind, rank) => ({ rank: rank + 1, x: xs[rank] ?? null, text: markText(rank, list[rank].depth, kind) }));
      host.setAttribute('data-marks', JSON.stringify(info));
    }
  };

  // The percent axis needs decimals for the range that the view shows: -0.01% reads 0.0% with one.
  const placeAxis = () => {
    if (!h || disposed || shownUnit !== 'percent') return;
    const range = h.chart.visibleLogicalRange();
    const s = range && percentSpan(data, range[0], range[1]);
    if (!s) return;
    const decimals = percentDecimals(s[1] - s[0]);
    if (axisDecimals !== decimals) {
      axisDecimals = decimals;
      setPercentFormat(h, decimals);
      // The axis is on a canvas. The container tells the decimals, so that a test can read them.
      host.setAttribute('data-percent-decimals', String(decimals));
    }
  };

  // Computes the HTML overlay from the state of the chart.
  const redraw = () => {
    if (!h || disposed) return;
    const handle = h;
    const [width, height] = handle.chart.plotSize();
    const x = (secs: number) => xOfSecs(handle, secs);
    const list = untrack(() => props.episodes);
    const shown = !full || untrack(view.marks) ? marked : 0;
    const brackets = list
      .slice(0, shown)
      .map((ep) => {
        const [start, end] = episodeSecs(ep, lastSecs);
        return span(x(start), x(end));
      })
      .filter((s) => s !== undefined);
    const selectedIndex = full ? untrack(view.selected) : undefined;
    const selectedEpisode = selectedIndex === undefined ? undefined : list[selectedIndex];
    const selected = selectedEpisode
      ? (() => {
          const [start, end] = episodeSecs(selectedEpisode, lastSecs);
          return span(x(start), x(end));
        })()
      : undefined;
    const band = link ? untrack(link.view) : undefined;
    setOverlay({ size: [width, height], brackets, selected, view: band ? span(x(Math.trunc(band[0])), x(Math.trunc(band[1]))) : undefined });
  };

  // Draws the overlay once before the next paint, however many events came.
  const schedule = () => {
    if (scheduled || disposed) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      if (disposed) return;
      redraw();
      placeMarks();
      placeAxis();
    });
  };

  // Create the chart when the container exists.
  onMount(() => {
    const theme = ChartTheme.read();
    const chart = Chart.create(host, theme.chartOptions());
    if (!chart) return;
    chart.onVisibleLogicalRange(() => schedule());
    chart.onCrosshair((time, user) => {
      props.onReadout?.(time === undefined ? undefined : data.nearest(Math.trunc(time)));
      // The pointer that leaves the chart gives no time. That counts as the user too.
      if ((user || time === undefined) && link) {
        const next = time === undefined ? undefined : Math.trunc(time);
        if (untrack(link.fromEquity) !== next) link.setFromEquity(next);
      }
    });
    if (link) {
      chart.onClick((time, user) => {
        if (user && time !== undefined) link.show(Math.trunc(time));
      });
    }
    const equity = chart.addSeries('Baseline', theme.equityOptions(data.start), 0);
    const drawdown = chart.addSeries('Baseline', theme.drawdownOptions(), 1);
    const bench = chart.addSeries('Line', theme.benchOptions(), 0);
    equity.applyPriceScaleOptions({ scaleMargins: { top: 0.1, bottom: 0.08 } });
    drawdown.applyPriceScaleOptions({ scaleMargins: { top: 0.1, bottom: 0.3 } });
    chart.setPaneStretch(0, full ? 2 : 1.5);
    chart.setPaneStretch(1, 1);
    drawdown.setData(data.drawdownPoints());
    h = { chart, equity, drawdown, bench, startLine: undefined };
    // A hidden chart has no size. It fits its data when it gets one.
    stopObserver = observeSize(host, (width, height) => {
      if (width > 0 && height > 0 && h && !disposed) {
        // The zoom-out limit follows the width, so that Fit shows all rows.
        h.chart.followSize(width - PRICE_SCALE_WIDTH, rows);
        if (!fitted && !data.isEmpty() && h.chart.fitAll(rows)) fitted = true;
        schedule();
      }
    });
    setCreated(true);
  });

  onCleanup(() => {
    disposed = true;
    stopObserver?.();
    h?.chart.remove();
    h = undefined;
  });

  // The unit, the scale and the colors. The first run also fits the view.
  createEffect(() => {
    const unitWanted = view.unit();
    const logWanted = view.log();
    themeVersion();
    if (!created() || !h) return;
    const [unit, log] = consistent(unitWanted, logWanted, untrack(view.bench), untrack(() => props.logOk));
    const theme = ChartTheme.read();
    const base = unit === 'percent' ? 0 : data.start;
    const decimals = equityDecimals(data.start);
    shownUnit = unit;
    if (unit === 'percent') host.setAttribute('data-percent-decimals', String(axisDecimals));
    else host.removeAttribute('data-percent-decimals');
    h.chart.applyOptions(theme.chartOptions());
    h.equity.applyOptions(theme.equityOptions(base));
    h.drawdown.applyOptions(theme.drawdownOptions());
    h.bench.applyOptions(theme.benchOptions());
    if (unit === 'currency') h.equity.setPriceFormat(10 ** -decimals, (v) => fmt.num(v, decimals));
    else setPercentFormat(h, axisDecimals);
    h.equity.setData(data.equityPoints(unit));
    h.equity.applyPriceScaleOptions({ mode: log ? 1 : 0 });
    if (h.startLine) h.equity.removePriceLine(h.startLine);
    h.startLine = h.equity.createPriceLine(theme.startLineOptions(base));
    if (!fitted) {
      // The library keeps the height shares only after the data is in.
      h.chart.setPaneStretch(0, full ? 2 : 1.5);
      h.chart.setPaneStretch(1, 1);
      // A chart that is hidden cannot fit. It fits when it gets a size.
      if (h.chart.fitAll(data.length)) fitted = true;
    }
    schedule();
  });

  // The buy and hold line.
  createEffect(() => {
    const on = view.bench() && view.unit() === 'percent';
    const points = props.bench;
    if (!created() || !h) return;
    h.bench.setData(on ? benchPoints(points) : []);
  });

  // The marks of the worst drawdowns.
  createEffect(() => {
    void props.episodes;
    view.marks();
    themeVersion();
    const loss = ChartTheme.read().loss;
    if (!created()) return;
    markColor = loss;
    // The new color or list gives other text, so the next draw is not skipped.
    markTextNow = '';
    placeMarks();
    schedule();
  });

  // The overlay follows the selection, the view of the price chart and the list of drawdowns.
  createEffect(() => {
    view.selected();
    view.marks();
    void props.episodes;
    link?.view();
    schedule();
  });

  // A selected drawdown fills the large chart. The button Fit goes back to the whole run.
  if (full) {
    const firstSecs = data.times[0] ?? 0;
    createEffect(() => {
      const selected = view.selected();
      const list = untrack(() => props.episodes);
      if (!created() || !h) return;
      const episode = selected === undefined ? undefined : list[selected];
      if (!episode) return;
      const [from, to] = episodeView(episode, firstSecs, lastSecs);
      h.chart.setVisibleTimeRange(from, to);
    });
    createEffect(
      on(
        view.fit,
        () => {
          h?.chart.fitAll(rows);
        },
        { defer: true },
      ),
    );
  }

  // The crosshair of the price chart.
  if (link) {
    createEffect(() => {
      const time = link.fromPrice();
      if (!created() || !h) return;
      const unit = untrack(view.unit);
      const at = time === undefined ? undefined : data.nearest(time);
      // A crosshair that the code sets does not call the handler of the crosshair. So the readout follows here.
      props.onReadout?.(at);
      if (at === undefined) h.chart.clearCrosshair();
      else h.chart.setCrosshair(h.equity, data.times[at], data.value(unit, at));
    });
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !h) return;
    const range = h.chart.visibleLogicalRange();
    const action = range && keyMove(event.key, range[0], range[1]);
    if (!action) return;
    if (action.kind === 'range') h.chart.setVisibleLogicalRange(action.from, action.to);
    else h.chart.fitAll(rows);
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    // `isolate`: the pane separator of the library has z-index 50. It must not rise above a dialog.
    <div class="relative isolate h-full w-full min-h-0">
      <div ref={host} class="absolute inset-0" tabindex="0" role="img" aria-label={props.label} data-chart="equity" onKeyDown={onKey} />
      <div
        class="absolute left-0 top-0 overflow-hidden pointer-events-none z-[2]"
        aria-hidden="true"
        style={{ width: `${overlay().size[0]}px`, height: `${overlay().size[1]}px` }}
      >
        <Show when={overlay().view}>
          {(band) => (
            <div
              class="absolute top-0 bottom-0 bg-glass-2 border-x border-accent-2"
              data-overlay="view"
              style={{ left: `${band().left}px`, width: `${band().width}px` }}
            />
          )}
        </Show>
        <Show when={overlay().selected}>
          {(band) => (
            <div class="absolute top-0 bottom-0 bg-glass-2" data-overlay="selected" style={{ left: `${band().left}px`, width: `${band().width}px` }} />
          )}
        </Show>
        <For each={overlay().brackets}>
          {(bracket) => (
            <div
              class="absolute top-1 h-0.5 bg-(--chart-crosshair)"
              data-overlay="bracket"
              style={{ left: `${bracket.left}px`, width: `${bracket.width}px` }}
            />
          )}
        </For>
      </div>
    </div>
  );
}
