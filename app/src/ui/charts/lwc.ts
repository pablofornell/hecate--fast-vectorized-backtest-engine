/**
 * A thin typed layer over TradingView Lightweight Charts 5.2.1 (the npm package). Port of `charts/lwc.rs`.
 *
 * The Rust code bound the global script `window.LightweightCharts`; this module imports the ES module.
 * It keeps the same calls and the same guards: a scale call on a chart without data or without size
 * does nothing instead of throwing, and `remove()` unsubscribes every handler and removes the chart.
 */
import {
  BaselineSeries,
  CandlestickSeries,
  createChart,
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  type ChartOptions,
  type CreatePriceLineOptions,
  type DeepPartial,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type PriceScaleOptions,
  type IRange,
  type SeriesMarker,
  type SeriesPartialOptionsMap,
  type SeriesType,
  type Time,
  type UTCTimestamp,
} from 'lightweight-charts';
import { RIGHT_OFFSET } from './theme';

/** The default of the library for `minBarSpacing`, in pixels. Below it a chart cannot zoom out. */
export const DEFAULT_MIN_BAR_SPACING = 0.5;

/**
 * Returns the least bar spacing (pixels for one bar) that a chart needs, so that the user can see
 * all `bars` in a plot `plotWidth` pixels wide, and zoom out to twice that.
 *
 * The library stops the zoom-out at 0.5 pixel for a bar. A run with more bars than half the width in
 * pixels then never shows its first bars. The value is never above the default, so a short run zooms
 * out as far as before. A plot with no width gives the default.
 */
export function minBarSpacing(plotWidth: number, bars: number): number {
  if (!(Number.isFinite(plotWidth) && plotWidth > 0) || bars === 0) return DEFAULT_MIN_BAR_SPACING;
  // Fit shows the bars and the empty bars to the right of the last one.
  const fit = plotWidth / (bars + RIGHT_OFFSET);
  return Math.min(fit / 2, DEFAULT_MIN_BAR_SPACING);
}

/**
 * Returns the logical range of the default view of `bars` bars in a plot `plotWidth` pixels wide.
 *
 * It is what `fitContent` gives with the default limit of 0.5 px for a bar: all bars and the empty
 * bars at the right, or, when they do not fit, the last bars at 0.5 px with the same empty bars.
 */
export function defaultRange(plotWidth: number, bars: number): [number, number] {
  const right = Math.max(bars - 1, 0) + RIGHT_OFFSET;
  const fit = plotWidth / (bars + RIGHT_OFFSET);
  return fit >= DEFAULT_MIN_BAR_SPACING ? [0, right] : [right - plotWidth / DEFAULT_MIN_BAR_SPACING + 1, right];
}

/** Kinds of series that the charts use. */
export type SeriesKind = 'Candlestick' | 'Line' | 'Baseline' | 'Histogram';

const DEFINITIONS = {
  Candlestick: CandlestickSeries,
  Line: LineSeries,
  Baseline: BaselineSeries,
  Histogram: HistogramSeries,
} as const;

type KindOptions = {
  Candlestick: SeriesPartialOptionsMap['Candlestick'];
  Line: SeriesPartialOptionsMap['Line'];
  Baseline: SeriesPartialOptionsMap['Baseline'];
  Histogram: SeriesPartialOptionsMap['Histogram'];
};

/** A time in seconds as the library type. */
const utc = (secs: number) => secs as UTCTimestamp;

/** Reads the time of an event in seconds. Business-day times do not occur in these charts. */
const eventTime = (time: Time | undefined): number | undefined => (typeof time === 'number' ? time : undefined);

/** A chart. Call `remove()` when the owner goes away: it unsubscribes the handlers and removes the chart. */
export class Chart {
  private subscriptions: (() => void)[] = [];
  /** The `minBarSpacing` that the chart has now. */
  private minSpacing = DEFAULT_MIN_BAR_SPACING;
  private removed = false;

  private constructor(
    readonly api: IChartApi,
    private readonly container: HTMLElement,
  ) {}

  /** Creates a chart in a container. Returns `undefined` when the library cannot create it. */
  static create(container: HTMLElement, options: DeepPartial<ChartOptions>): Chart | undefined {
    let api: IChartApi;
    try {
      api = createChart(container, options);
    } catch (error) {
      console.warn('Lightweight Charts could not create a chart.', error);
      return undefined;
    }
    const chart = new Chart(api, container);
    // The chart draws on a canvas, so a test cannot read the view from the page. The container
    // shows the visible time range (seconds) in two attributes.
    chart.onVisibleRange((from, to) => {
      container.setAttribute('data-range-from', String(from));
      container.setAttribute('data-range-to', String(to));
    });
    return chart;
  }

  /** Adds a series to a pane (0 is the first pane). */
  addSeries<K extends SeriesKind>(kind: K, options: KindOptions[K], pane = 0): Series<K> {
    const definition = DEFINITIONS[kind] as unknown as Parameters<IChartApi['addSeries']>[0];
    const api = this.api.addSeries(definition, options as never, pane) as unknown as ISeriesApi<K>;
    return new Series<K>(api);
  }

  /** Applies chart options. */
  applyOptions(options: DeepPartial<ChartOptions>) {
    this.api.applyOptions(options);
  }

  /** Fits the time scale to the data. The zoom-out limit of the chart decides how much shows. */
  fit() {
    this.api.timeScale().fitContent();
  }

  /** Returns the plot size when the chart is visible and has a size. A hidden chart gives `undefined`. */
  private visiblePlot(): [number, number] | undefined {
    const [width, height] = this.plotSize();
    return width > 0 && height > 0 ? [width, height] : undefined;
  }

  /** Sets the zoom-out limit of the time axis. A call with the same value does nothing. */
  private setMinSpacing(value: number) {
    if (Math.abs(this.minSpacing - value) > 1e-9) {
      this.minSpacing = value;
      this.applyOptions({ timeScale: { minBarSpacing: value } });
    }
  }

  /** Lets the user zoom out to all `bars` in a plot `plotWidth` pixels wide. Call it again when the width or the number of bars changes. */
  followSize(plotWidth: number, bars: number) {
    if (plotWidth > 0) this.setMinSpacing(minBarSpacing(plotWidth, bars));
  }

  /** Lets the user zoom out to all `bars`, for the plot width that the chart has now. */
  followPlot(bars: number) {
    const plot = this.visiblePlot();
    if (plot) this.followSize(plot[0], bars);
  }

  /**
   * Shows all `bars` of the data. The zoom-out limit follows the plot, so the whole run fits at any
   * number of bars. A hidden chart has no size: nothing happens, and the result is `false`.
   */
  fitAll(bars: number): boolean {
    const plot = this.visiblePlot();
    if (!plot) return false;
    this.followSize(plot[0], bars);
    this.fit();
    return true;
  }

  /**
   * Shows the default view: all bars when they have at least the default bar spacing, else the last
   * bars with that spacing. The user can then zoom out to all `bars`. A hidden chart has no size:
   * nothing happens, and the result is `false`.
   *
   * The view is a logical range and not a call of `fit`. The library queues its scale calls and runs
   * them at the next paint. A call of `applyOptions` for the limit queues the old bar spacing, so it
   * must come before the range, or it would undo the range.
   */
  fitDefault(bars: number): boolean {
    const plot = this.visiblePlot();
    if (!plot) return false;
    this.followSize(plot[0], bars);
    const [from, to] = defaultRange(plot[0], bars);
    this.setVisibleLogicalRange(from, to);
    return true;
  }

  /** Sets the visible logical range. A range beyond the first or the last bar shows empty space. */
  setVisibleLogicalRange(from: number, to: number) {
    try {
      this.api.timeScale().setVisibleLogicalRange({ from, to });
    } catch {
      // The library throws when the chart has no data yet.
    }
  }

  /** Sets the visible time range in seconds. The library finds the bars itself. */
  setVisibleTimeRange(from: number, to: number) {
    try {
      this.api.timeScale().setVisibleRange({ from: utc(from), to: utc(to) });
    } catch {
      // The library throws when the chart has no data yet.
    }
  }

  /** Calls `handler(from, to)` each time the visible time range changes. */
  onVisibleRange(handler: (from: number, to: number) => void) {
    const fn = (range: IRange<Time> | null) => {
      const from = eventTime(range?.from);
      const to = eventTime(range?.to);
      if (from !== undefined && to !== undefined) handler(from, to);
    };
    const scale = this.api.timeScale();
    scale.subscribeVisibleTimeRangeChange(fn);
    this.subscriptions.push(() => scale.unsubscribeVisibleTimeRangeChange(fn));
  }

  /** Calls `handler(from, to)` each time the visible logical range changes. */
  onVisibleLogicalRange(handler: (from: number, to: number) => void) {
    const fn = (range: LogicalRange | null) => {
      if (range) handler(range.from, range.to);
    };
    const scale = this.api.timeScale();
    scale.subscribeVisibleLogicalRangeChange(fn);
    this.subscriptions.push(() => scale.unsubscribeVisibleLogicalRangeChange(fn));
  }

  /** Sets the height share of a pane. */
  setPaneStretch(pane: number, factor: number) {
    this.api.panes()[pane]?.setStretchFactor(factor);
  }

  /** Returns the visible logical range, or `undefined` when the chart has no data. */
  visibleLogicalRange(): [number, number] | undefined {
    const range = this.api.timeScale().getVisibleLogicalRange();
    return range ? [range.from, range.to] : undefined;
  }

  /**
   * Calls `handler(time, user)` each time the crosshair moves. `time` is the time of the point under
   * the pointer in seconds, or `undefined` when the pointer is outside the data. `user` is `true`
   * when the user caused the event; a call of `setCrosshair` gives `false`, so a linked chart never
   * answers its own echo.
   */
  onCrosshair(handler: (time: number | undefined, user: boolean) => void) {
    const fn = (param: MouseEventParams<Time>) => handler(eventTime(param.time), param.sourceEvent != null);
    this.api.subscribeCrosshairMove(fn);
    this.subscriptions.push(() => this.api.unsubscribeCrosshairMove(fn));
  }

  /** Calls `handler(time, user)` each time the user clicks the chart. The time is in seconds. */
  onClick(handler: (time: number | undefined, user: boolean) => void) {
    const fn = (param: MouseEventParams<Time>) => handler(eventTime(param.time), param.sourceEvent != null);
    this.api.subscribeClick(fn);
    this.subscriptions.push(() => this.api.unsubscribeClick(fn));
  }

  /** Puts the crosshair on a time and a price of a series. A hidden chart or a chart without data does nothing. */
  setCrosshair(series: Series<SeriesKind>, time: number, price: number) {
    const [width, height] = this.plotSize();
    if (width > 0 && height > 0) {
      try {
        this.api.setCrosshairPosition(price, utc(time), series.api as ISeriesApi<SeriesType>);
      } catch {
        // The library throws when the chart has no scale yet.
      }
    }
  }

  /** Removes the crosshair that `setCrosshair` placed. */
  clearCrosshair() {
    this.api.clearCrosshairPosition();
  }

  /** Returns the x coordinate of a time in pixels, in the plot area. `undefined` when the time is not on the axis. */
  timeToX(time: number): number | undefined {
    const x = this.api.timeScale().timeToCoordinate(utc(time));
    return x === null ? undefined : x;
  }

  /**
   * Returns the size of the plot area in pixels: the width of the time axis and the height of all
   * panes. Charts of one column have the same width for the same right scale.
   */
  plotSize(): [number, number] {
    const scale = this.api.timeScale();
    const total = this.api.chartElement().clientHeight;
    return [scale.width(), Math.max(total - scale.height(), 0)];
  }

  /** Returns the width of the plot area in pixels. It reads no layout, so it is cheap in a handler that runs at each frame. */
  plotWidth(): number {
    return this.api.timeScale().width();
  }

  /** Unsubscribes the handlers and removes the chart from the page (Rust: `Drop`). Safe to call twice. */
  remove() {
    if (this.removed) return;
    this.removed = true;
    for (const off of this.subscriptions) off();
    this.subscriptions = [];
    this.api.remove();
    this.container.removeAttribute('data-range-from');
    this.container.removeAttribute('data-range-to');
  }
}

/** A series inside a chart. */
export class Series<K extends SeriesKind> {
  private markers: ISeriesMarkersPluginApi<Time> | undefined;

  constructor(readonly api: ISeriesApi<K>) {}

  /** Replaces all data of the series. Times are seconds. */
  setData(data: readonly object[]) {
    this.api.setData(data as never);
  }

  /** Applies series options, for example new colors. */
  applyOptions(options: KindOptions[K]) {
    this.api.applyOptions(options as never);
  }

  /** Sets a custom price format: the function turns a price into the text of the axis and the crosshair. */
  setPriceFormat(minMove: number, format: (price: number) => string) {
    this.api.applyOptions({ priceFormat: { type: 'custom', minMove, formatter: format } } as never);
  }

  /** Applies options to the price scale of the series. */
  applyPriceScaleOptions(options: DeepPartial<PriceScaleOptions>) {
    this.api.priceScale().applyOptions(options);
  }

  /** Replaces the markers of the series. */
  setMarkers(markers: SeriesMarker<Time>[]) {
    this.setMarkersWith(markers, false);
  }

  /**
   * Replaces the markers of the series. They do not change the price scale. With the default, the
   * scale grows to hold the markers; on a pane with a small height the pane then collapses. The
   * option applies when the first markers are set.
   */
  setMarkersFixed(markers: SeriesMarker<Time>[]) {
    this.setMarkersWith(markers, true);
  }

  private setMarkersWith(markers: SeriesMarker<Time>[], fixed: boolean) {
    if (this.markers) {
      this.markers.setMarkers(markers);
      return;
    }
    this.markers = fixed
      ? createSeriesMarkers(this.api as ISeriesApi<SeriesType>, markers, { autoScale: false })
      : createSeriesMarkers(this.api as ISeriesApi<SeriesType>, markers);
  }

  /** Draws a horizontal line at a price. Returns a handle for `removePriceLine`. */
  createPriceLine(options: CreatePriceLineOptions): IPriceLine {
    return this.api.createPriceLine(options);
  }

  /** Removes a line that `createPriceLine` made. */
  removePriceLine(line: IPriceLine) {
    this.api.removePriceLine(line);
  }
}
