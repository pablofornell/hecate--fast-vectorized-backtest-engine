/**
 * The price chart of a strategy: candles, volume and the trades as markers. Built on the Helios chart
 * layer (`lwc.ts`, `theme.ts`, `link.ts`, `timemap.ts`) after the Helios `PriceChart`, for the FVBE
 * data: a window of candles from `get_candles` and trades with candle indexes. Only the markers in
 * view are drawn, so 100,000 candles and thousands of trades stay smooth. New in FVBE.
 */
import { createEffect, createSignal, on, onCleanup, onMount, Show, untrack } from 'solid-js';
import type { IPriceLine } from 'lightweight-charts';
import type { Trade } from '../../api/types';
import { count, plural, price } from '../../lib/format';
import type { CandleWindow } from '../../state/candles';
import { keyMove, type PriceLink } from '../charts/link';
import { Chart, type Series } from '../charts/lwc';
import { ChartTheme, PRICE_SCALE_WIDTH, watchTheme } from '../charts/theme';
import { TimeAxis } from '../charts/timemap';
import { observeSize } from '../lib/resize';
import { chartSeconds, MAX_MARKERS, tradeMarkers, tradesInView } from './tradeMarkers';

export interface CandleChartProps {
  window: CandleWindow;
  trades: readonly Trade[];
  /** The selected trade (index into `trades`). A new value moves the view to it. */
  selected?: number;
  /** Counts the requests to show the selected trade, so the same trade can be shown again. */
  showToken?: number;
  /** A candle to show first in a new window, in place of the selected trade. */
  centre?: number;
  onSelect: (trade: number) => void;
  /**
   * Earlier and Later ask for the window around a candle (data sets above 200,000 candles). The chart
   * never asks for the window of the selected trade: the host does that when the user selects one, so
   * a new window stays on the screen.
   */
  onWindow?: (center: number) => void;
  link?: PriceLink;
  hasVolume: boolean;
  /** Decimals of the prices on the axis. */
  priceDecimals: number;
}

interface Handle {
  chart: Chart;
  candles: Series<'Candlestick'>;
  volume: Series<'Histogram'>;
  axis: TimeAxis;
  secs: Float64Array;
  lines: IPriceLine[];
}

export function CandleChart(props: CandleChartProps) {
  const link = untrack(() => props.link);
  const themeVersion = watchTheme();
  let host!: HTMLDivElement;
  let h: Handle | undefined;
  let disposed = false;
  let fitPending = false;
  let stop: (() => void) | undefined;
  const [created, setCreated] = createSignal(false);
  const [visible, setVisible] = createSignal<[number, number]>();
  const [hint, setHint] = createSignal('');
  const [band, setBand] = createSignal<[number, number]>();
  const [plotH, setPlotH] = createSignal(0);

  const from = () => props.window.from;
  const length = () => props.window.slice.time.length;
  /** Seconds of a candle of the data set, when it is in the window. */
  const secsOf = (candle: number) => {
    const i = candle - from();
    return h && i >= 0 && i < h.secs.length ? h.secs[i] : undefined;
  };

  onMount(() => {
    const theme = ChartTheme.read();
    const chart = Chart.create(host, theme.chartOptions());
    if (!chart) return;
    const candles = chart.addSeries('Candlestick', theme.candleOptions(), 0);
    // Not the format `price` of the library: its text is wrong when 10 ** -decimals is not exact.
    const decimals = props.priceDecimals;
    candles.setPriceFormat(10 ** -decimals, (v) => price(v, decimals));
    const volume = chart.addSeries('Histogram', theme.volumeOptions(), 0);
    volume.applyPriceScaleOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
    candles.applyPriceScaleOptions({ scaleMargins: { top: 0.08, bottom: props.hasVolume ? 0.2 : 0.06 } });
    h = { chart, candles, volume, axis: new TimeAxis(), secs: new Float64Array(), lines: [] };
    chart.onVisibleLogicalRange((a, b) => setVisible([a, b]));
    chart.onVisibleRange((a, b) => link?.setView([a, b]));
    chart.onClick((time, user) => {
      if (!user || time === undefined || !h) return;
      const at = h.axis.nearestIndex(time);
      if (at === undefined) return;
      const candle = at + from();
      const [s, e] = tradesInView(props.trades, candle - 2, candle + 2);
      if (e > s) props.onSelect(s);
    });
    if (link) {
      chart.onCrosshair((time, user) => {
        if (user || time === undefined) {
          const next = time === undefined ? undefined : Math.trunc(time);
          if (untrack(link.fromPrice) !== next) link.setFromPrice(next);
        }
      });
    }
    stop = observeSize(host, (width, height) => {
      if (!h || disposed || width <= 0 || height <= 0) return;
      h.chart.followSize(width - PRICE_SCALE_WIDTH, h.secs.length);
      setPlotH(h.chart.plotSize()[1]);
      if (fitPending && h.secs.length > 0 && h.chart.fitDefault(h.secs.length)) {
        fitPending = false;
        showStart();
      }
    });
    setCreated(true);
  });
  onCleanup(() => {
    disposed = true;
    stop?.();
    h?.chart.remove();
    h = undefined;
  });

  // The candles of the window.
  createEffect(
    on([() => props.window, created], ([w]) => {
      if (!h || !created()) return;
      const theme = ChartTheme.read();
      const s = w.slice;
      const secs = chartSeconds(s.time);
      const bars = new Array(secs.length);
      for (let i = 0; i < secs.length; i++) bars[i] = { time: secs[i], open: s.open[i], high: s.high[i], low: s.low[i], close: s.close[i] };
      h.secs = secs;
      h.axis = new TimeAxis(secs);
      h.candles.setData(bars);
      h.volume.setData(props.hasVolume ? volumeData(w, secs, theme) : []);
      h.chart.followPlot(secs.length);
      if (!showStart() && !h.chart.fitDefault(secs.length)) fitPending = true;
    }),
  );

  /** The first view of a window: the candle that the user asked for, else the selected trade. */
  function showStart(): boolean {
    const centre = untrack(() => props.centre);
    const at = centre === undefined ? -1 : centre - from();
    if (!h || at < 0 || at >= h.secs.length) return showSelected();
    h.chart.setVisibleLogicalRange(at - 100, at + 100);
    return true;
  }

  /**
   * Centres the view on the selected trade, or on its part in this window, with room around it.
   * Returns `false` when there is none.
   */
  function showSelected(): boolean {
    const i = untrack(() => props.selected);
    const t = i === undefined ? undefined : props.trades[i];
    if (!h || !t) return false;
    const a = Math.max(t.entry_index - from(), 0);
    const b = Math.min(t.exit_index - from(), h.secs.length - 1);
    if (a > b) return false;
    const span = Math.max(b - a + 1, 1);
    const width = Math.max(span * 4, 90);
    const centre = (a + b) / 2;
    h.chart.setVisibleLogicalRange(centre - width / 2, centre + width / 2);
    return true;
  }

  // A new selection moves the view to the trade and marks its prices.
  createEffect(
    on(
      [() => props.selected, () => props.showToken],
      () => {
        if (!created()) return;
        showSelected();
      },
      { defer: true },
    ),
  );

  createEffect(() => {
    const i = props.selected;
    themeVersion();
    if (!created() || !h) return;
    for (const line of h.lines) h.candles.removePriceLine(line);
    h.lines = [];
    const t = i === undefined ? undefined : props.trades[i];
    if (!t) return;
    const theme = ChartTheme.read();
    const long = t.side === 'long';
    h.lines.push(
      h.candles.createPriceLine({ price: t.entry_price, color: long ? theme.up : theme.down, lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: 'Entry' }),
      h.candles.createPriceLine({ price: t.exit_price, color: t.profit > 0 ? theme.profit : theme.loss, lineWidth: 1, lineStyle: 1, axisLabelVisible: true, title: 'Exit' }),
    );
  });

  // The markers in view, and the band of the selected trade.
  createEffect(() => {
    const range = visible();
    void props.window;
    const sel = props.selected;
    themeVersion();
    if (!created() || !h || !range) return;
    const theme = ChartTheme.read();
    const lo = Math.max(0, Math.floor(range[0])) + from();
    const hi = Math.min(h.secs.length - 1, Math.ceil(range[1])) + from();
    const [s, e] = tradesInView(props.trades, lo, hi);
    if ((e - s) * 2 > MAX_MARKERS) {
      const only = sel !== undefined && sel >= s && sel < e ? [sel, sel + 1] : [0, 0];
      h.candles.setMarkers(tradeMarkers(props.trades, only[0], only[1], secsOf, colors(theme), sel));
      setHint(`${count(e - s)} trades in view. Zoom in to see their markers.`);
    } else {
      h.candles.setMarkers(tradeMarkers(props.trades, s, e, secsOf, colors(theme), sel));
      setHint('');
    }
    const t = sel === undefined ? undefined : props.trades[sel];
    const x0 = t && secsOf(t.entry_index) !== undefined ? h.chart.timeToX(secsOf(t.entry_index)!) : undefined;
    const x1 = t && secsOf(t.exit_index) !== undefined ? h.chart.timeToX(secsOf(t.exit_index)!) : undefined;
    setBand(x0 !== undefined && x1 !== undefined ? [x0, x1] : undefined);
  });

  createEffect(
    on(
      themeVersion,
      () => {
        if (!h) return;
        const theme = ChartTheme.read();
        h.chart.applyOptions(theme.chartOptions());
        h.candles.applyOptions(theme.candleOptions());
        h.volume.applyOptions(theme.volumeOptions());
        if (props.hasVolume) h.volume.setData(volumeData(props.window, h.secs, theme));
      },
      { defer: true },
    ),
  );

  if (link) {
    // A click on the equity chart shows that time here. A new chart ignores the click of before
    // (`defer`): `centre` gives its first view.
    createEffect(
      on(
        link.focus,
        (focus) => {
          if (!focus || !h) return;
          const at = h.axis.nearestIndex(focus[0]);
          const r = h.chart.visibleLogicalRange();
          const width = r ? Math.max(r[1] - r[0], 30) : 200;
          if (at !== undefined) {
            const range = h.axis.centredRange(h.axis.timeAt(at)!, width);
            if (range) h.chart.setVisibleLogicalRange(range[0], range[1]);
          }
        },
        { defer: true },
      ),
    );
    createEffect(() => {
      const time = link.fromEquity();
      if (!created() || !h) return;
      // A time outside the window has no candle here: the nearest one would be a wrong place.
      const inside = time !== undefined && time >= h.secs[0] && time <= h.secs[h.secs.length - 1];
      const at = inside ? h.axis.nearestIndex(time) : undefined;
      const secs = at === undefined ? undefined : h.axis.timeAt(at);
      if (secs !== undefined && at !== undefined) h.chart.setCrosshair(h.candles, secs, props.window.slice.close[at]);
      else h.chart.clearCrosshair();
    });
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey || !h) return;
    const range = h.chart.visibleLogicalRange();
    const action = range && keyMove(event.key, range[0], range[1]);
    if (!action) return;
    if (action.kind === 'range') h.chart.setVisibleLogicalRange(action.from, action.to);
    else h.chart.fitDefault(h.secs.length);
    event.preventDefault();
    event.stopPropagation();
  };

  const windowed = () => props.window.total > length();

  return (
    <div class="relative isolate h-full w-full min-h-0">
      <div
        ref={host}
        class="absolute inset-0"
        tabindex="0"
        role="img"
        data-chart="price"
        aria-label={`Price chart with ${plural(props.trades.length, 'trade')}. Left and Right move the view. Plus and minus zoom. 0 shows all candles.`}
        onKeyDown={onKey}
      />
      <div class="pointer-events-none absolute left-0 top-0 z-[2] overflow-hidden" style={{ right: `${PRICE_SCALE_WIDTH}px`, height: `${plotH()}px` }}>
        <Show when={band()}>
          {(b) => (
            <div
              class="absolute top-0 bottom-0 border-x border-dashed border-glass-border bg-glass-2"
              style={{ left: `${Math.min(b()[0], b()[1]) - 3}px`, width: `${Math.abs(b()[1] - b()[0]) + 6}px` }}
            />
          )}
        </Show>
      </div>
      <div class="pointer-events-none absolute left-2 top-1.5 z-10 flex flex-wrap items-center gap-1.5 text-2xs text-text-1">
        <span class="rounded-xs border border-glass-border bg-bg-1/85 px-1.5 leading-5">
          <span class="text-up-text">{'\u25b2'}</span> long entry <span class="ml-1 text-down-text">{'\u25bc'}</span> short entry{' '}
          <span class="ml-1">{'\u25cf'}</span> exit: <span class="text-profit-text">win</span> / <span class="text-loss">loss</span>
        </span>
        <Show when={hint()}>
          <span class="rounded-xs border border-glass-border bg-bg-1/85 px-1.5 leading-5 text-warn-text">{hint()}</span>
        </Show>
        <Show when={windowed()}>
          <span class="pointer-events-auto flex items-center gap-1 rounded-xs border border-glass-border bg-bg-1/85 px-1.5 leading-5">
            <button
              type="button"
              class="rounded-xs px-1 hover:bg-bg-hover hover:text-text-0 disabled:opacity-40"
              disabled={from() === 0}
              onClick={() => props.onWindow?.(Math.max(0, from() - length() / 2))}
            >
              {'\u2039 Earlier'}
            </button>
            <span class="text-accent-2">{`Candles ${count(from() + 1)}\u2013${count(from() + length())} of ${count(props.window.total)}`}</span>
            <button
              type="button"
              class="rounded-xs px-1 hover:bg-bg-hover hover:text-text-0 disabled:opacity-40"
              disabled={from() + length() >= props.window.total}
              onClick={() => props.onWindow?.(from() + length() * 1.5)}
            >
              {'Later \u203a'}
            </button>
          </span>
        </Show>
      </div>
    </div>
  );
}

function colors(theme: ChartTheme) {
  return { up: theme.up, down: theme.down, profit: theme.profit, loss: theme.loss, ink: theme.text };
}

/** Volume bars coloured by the direction of their candle. The colours are part of the data. */
function volumeData(w: CandleWindow, secs: Float64Array, theme: ChartTheme) {
  const s = w.slice;
  const out = new Array(secs.length);
  for (let i = 0; i < secs.length; i++) out[i] = { time: secs[i], value: s.volume[i], color: s.close[i] >= s.open[i] ? theme.upVol : theme.downVol };
  return out;
}
