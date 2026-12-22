/**
 * Chart colors. They come from the CSS variables of the Helios theme (`src/theme/index.css`).
 * Port of `charts/theme.rs`.
 *
 * The chart library does not read CSS. So the charts read the variables with `getComputedStyle`
 * on the root element and build the chart options. A theme switch reads the variables again
 * (see `watchTheme`). In Storybook the tokens are scoped to `html.lib-helios`, which is the root
 * element, so the read works the same as in the app.
 */
import { createSignal, onCleanup, type Accessor } from 'solid-js';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  type BaselineSeriesPartialOptions,
  type CandlestickSeriesPartialOptions,
  type ChartOptions,
  type CreatePriceLineOptions,
  type DeepPartial,
  type HistogramSeriesPartialOptions,
  type LineSeriesPartialOptions,
  type PriceFormatBuiltIn,
} from 'lightweight-charts';
import { parseColor, rgb, type Rgb } from '../lib/heat';
import { PALETTE_VARS } from './compare';

/** Empty bars to the right of the last bar on the time axis. */
export const RIGHT_OFFSET = 4;

/** Width of the right price scale in pixels. The scale has this width at the least. */
export const PRICE_SCALE_WIDTH = 76;

/** Returns `rgba(r, g, b, alpha)` for a CSS color. A color that does not parse stays unchanged. */
export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color);
  return c ? `rgba(${c.r}, ${c.g}, ${c.b}, ${alpha})` : color;
}

/**
 * Price format of a series whose values are percent numbers: `-3.32` shows as `-3.32%`.
 *
 * For the type `percent`, Lightweight Charts uses `precision` as the base of the number, not as the
 * count of digits. The default of 2 rounds to halves: `-3.32` shows as `-3.1%`. A base of 100 gives
 * two digits (checked with v5.2.1).
 */
export const percentFormat = (): Pick<PriceFormatBuiltIn, 'type' | 'precision'> => ({ type: 'percent', precision: 100 });

/** Color for a token that is missing. It draws nothing, so the problem stays visible. */
const MISSING_COLOR = 'transparent';
/** Font family for a missing font token. This is a generic keyword, not a theme color. */
const MISSING_FONT = 'sans-serif';

/** Names of the tokens that the library already reported as missing. */
const reported = new Set<string>();

/** Writes one console warning for each missing token name. */
function reportMissing(name: string) {
  if (reported.has(name)) return;
  reported.add(name);
  console.warn(`The CSS token ${name} is missing. Check the Helios theme (src/theme/index.css).`);
}

/** Returns the computed style of the root element, when there is a document. */
function rootStyle(): CSSStyleDeclaration | undefined {
  if (typeof document === 'undefined' || typeof getComputedStyle === 'undefined') return undefined;
  return getComputedStyle(document.documentElement);
}

/** Reads one CSS variable from a computed style. Returns `undefined` when the variable is empty. */
function readVar(style: CSSStyleDeclaration | undefined, name: string): string | undefined {
  const value = style?.getPropertyValue(name).trim() ?? '';
  return value === '' ? undefined : value;
}

/** Colors of the active theme. */
export class ChartTheme {
  constructor(
    /** Chart background. */
    public bg: string,
    /** Axis text. */
    public text: string,
    /** Grid lines. */
    public grid: string,
    /** Axis border and pane separator. */
    public border: string,
    /** Crosshair line. */
    public crosshair: string,
    /** Crosshair label background. */
    public crosshairLabel: string,
    /** Up candle. */
    public up: string,
    /** Down candle. */
    public down: string,
    /** Up volume bar. */
    public upVol: string,
    /** Down volume bar. */
    public downVol: string,
    /** Main line. */
    public line: string,
    /** Profit. */
    public profit: string,
    /** Loss. */
    public loss: string,
    /** Line of the buy and hold curve. It comes from `--rainbow-1`, a neutral gray. */
    public bench: string,
    /** Rainbow colors for several lines, for example in the comparison (`PALETTE_VARS`). */
    public palette: string[],
    /** Font family. */
    public font: string,
  ) {}

  /**
   * Reads the colors from the root element. The theme tokens are the only source of colors.
   * A missing token gets a warning in the console, once, and a transparent color.
   */
  static read(): ChartTheme {
    const style = rootStyle();
    const v = (name: string) => {
      const value = readVar(style, name);
      if (value === undefined) {
        reportMissing(name);
        return MISSING_COLOR;
      }
      return value;
    };
    const font = readVar(style, '--font-ui');
    if (font === undefined) reportMissing('--font-ui');
    return new ChartTheme(
      v('--chart-bg'),
      v('--chart-text'),
      v('--chart-grid'),
      v('--chart-border'),
      v('--chart-crosshair'),
      v('--chart-crosshair-label'),
      v('--chart-up'),
      v('--chart-down'),
      v('--chart-up-vol'),
      v('--chart-down-vol'),
      v('--chart-line'),
      v('--chart-profit'),
      v('--chart-loss'),
      v('--rainbow-1'),
      PALETTE_VARS.map(v),
      font ?? MISSING_FONT,
    );
  }

  /** Chart options: layout, grid, scales and crosshair. */
  chartOptions(): DeepPartial<ChartOptions> {
    return {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: this.bg },
        textColor: this.text,
        fontFamily: this.font,
        fontSize: 11,
        // The attribution link of the host page gives the credit. The charts show no logo.
        attributionLogo: false,
        panes: { separatorColor: this.border, separatorHoverColor: this.grid, enableResize: true },
      },
      grid: { vertLines: { color: this.grid }, horzLines: { color: this.grid } },
      // The width is fixed, so that the plot areas of two charts in one column have one width.
      rightPriceScale: { borderColor: this.border, minimumWidth: PRICE_SCALE_WIDTH },
      timeScale: { borderColor: this.border, timeVisible: true, secondsVisible: false, rightOffset: RIGHT_OFFSET },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: this.crosshair, labelBackgroundColor: this.crosshairLabel },
        horzLine: { color: this.crosshair, labelBackgroundColor: this.crosshairLabel },
      },
    };
  }

  /** Options of a candlestick series. */
  candleOptions(): CandlestickSeriesPartialOptions {
    return {
      upColor: this.up,
      downColor: this.down,
      borderUpColor: this.up,
      borderDownColor: this.down,
      wickUpColor: this.up,
      wickDownColor: this.down,
      priceLineVisible: false,
    };
  }

  /**
   * Options of the equity series. The line has the neutral text color on both sides of the base
   * value, so that it does not shout. The fill is green above the base and red below it.
   */
  equityOptions(base: number): BaselineSeriesPartialOptions {
    return {
      baseValue: { type: 'price', price: base },
      topLineColor: this.text,
      topFillColor1: withAlpha(this.profit, 0.14),
      topFillColor2: withAlpha(this.profit, 0.02),
      bottomLineColor: this.text,
      bottomFillColor1: withAlpha(this.loss, 0.02),
      bottomFillColor2: withAlpha(this.loss, 0.14),
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: true,
    };
  }

  /** Options of the drawdown series: filled between zero and the line. It is the only red plot. */
  drawdownOptions(): BaselineSeriesPartialOptions {
    return {
      baseValue: { type: 'price', price: 0 },
      topLineColor: this.loss,
      topFillColor1: withAlpha(this.loss, 0.02),
      topFillColor2: withAlpha(this.loss, 0.02),
      bottomLineColor: this.loss,
      bottomFillColor1: withAlpha(this.loss, 0.04),
      bottomFillColor2: withAlpha(this.loss, 0.32),
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      priceFormat: percentFormat(),
    };
  }

  /** Options of the buy and hold line. It uses a thin neutral line and the percent axis. */
  benchOptions(): LineSeriesPartialOptions {
    return {
      color: this.bench,
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'Buy and hold',
      priceFormat: percentFormat(),
    };
  }

  /** Options of the dashed line at the start value of the equity. */
  startLineOptions(price: number): CreatePriceLineOptions {
    return { price, color: this.crosshair, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: 'Start' };
  }

  /** Options of a plain line series with a palette color. */
  lineOptions(index: number): LineSeriesPartialOptions {
    const color = this.palette[index % Math.max(this.palette.length, 1)] ?? this.line;
    return { color, lineWidth: 2, priceLineVisible: false, lastValueVisible: true };
  }

  /** Options of the volume histogram. */
  volumeOptions(): HistogramSeriesPartialOptions {
    return { priceFormat: { type: 'volume' }, priceScaleId: '', color: this.upVol, lastValueVisible: false, priceLineVisible: false };
  }
}

/**
 * Reads one CSS variable of the root element. Returns `undefined` and writes one console warning
 * when the variable is missing.
 */
export function cssVar(name: string): string | undefined {
  const value = readVar(rootStyle(), name);
  if (value === undefined) reportMissing(name);
  return value;
}

/** Returns a token as a color for math, for example in a heatmap. A missing token gives black and one console warning. */
export function cssRgb(name: string): Rgb {
  const value = cssVar(name);
  return (value !== undefined ? parseColor(value) : undefined) ?? rgb(0, 0, 0);
}

/**
 * Watches the theme of the page: `data-theme` and `class` of the root element. Returns a counter that
 * changes on each switch, so that an effect that reads it reads the chart colors again.
 *
 * Replaces `use_app().theme` of the app: the library has no app state, and the host page (or
 * Storybook) switches the theme on `<html data-theme>`. Call it inside a component: the observer
 * stops when the owner is disposed.
 */
export function watchTheme(): Accessor<number> {
  const [version, setVersion] = createSignal(0);
  if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return version;
  const root = document.documentElement;
  let last = `${root.getAttribute('data-theme')}|${root.className}`;
  const observer = new MutationObserver(() => {
    const now = `${root.getAttribute('data-theme')}|${root.className}`;
    if (now !== last) {
      last = now;
      setVersion((v) => v + 1);
    }
  });
  observer.observe(root, { attributes: true, attributeFilter: ['data-theme', 'class'] });
  onCleanup(() => observer.disconnect());
  return version;
}
