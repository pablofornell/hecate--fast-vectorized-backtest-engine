/**
 * The strategy map: one point per strategy on two metrics, drawn on a canvas (20,000 points stay
 * fast). Profitable strategies are larger round points, losing ones small squares; the legend says
 * so, so the colour is not the only sign. A drag draws a box that becomes the range filters of both
 * axes. A click selects, a double click opens. New in FVBE.
 */
import { createEffect, createMemo, createSignal, on, onCleanup, onMount, Show } from 'solid-js';
import type { MetricKey, ResultRow } from '../../api/types';
import { METRICS, metricText } from '../../lib/metrics';
import { num } from '../../lib/format';
import type { Bounds } from '../../state/query';
import { niceTicks } from '../charts/histogram';
import { watchTheme, withAlpha } from '../charts/theme';
import { observeSize } from '../lib/resize';
import { boxBounds, paretoFront, PointGrid, points, robustRange } from './scatter';

export interface ScatterPlotProps {
  rows: readonly ResultRow[];
  xKey: MetricKey;
  yKey: MetricKey;
  selectedId?: number;
  onSelect: (id: number, index: number) => void;
  onOpen: (id: number, index: number) => void;
  onBrush: (x: Bounds, y: Bounds) => void;
  /** The range filters of the two axes, drawn as a band. */
  xBounds?: Bounds;
  yBounds?: Bounds;
  showFront: boolean;
  fullRange: boolean;
}

const M = { left: 66, right: 14, top: 12, bottom: 34 };
/** A box this near to the edge of the plot touches it: about the radius of a point, in pixels. */
const EDGE = 3;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** The text of a tick value on an axis of a metric. */
function tickText(key: MetricKey, v: number): string {
  const meta = METRICS[key];
  if (meta.unit === 'ratio') return `${num(v * 100, 0)}%`;
  const a = Math.abs(v);
  if (meta.unit === 'cash' && a >= 1000) return `${num(v / 1000, a >= 10_000 ? 0 : 1)}k`;
  return num(v, a >= 100 || Number.isInteger(v) ? 0 : a >= 10 ? 1 : 2);
}

export function ScatterPlot(props: ScatterPlotProps) {
  let host!: HTMLDivElement;
  let canvas!: HTMLCanvasElement;
  const themeVersion = watchTheme();
  const [size, setSize] = createSignal<[number, number]>([0, 0]);
  const [hover, setHover] = createSignal<number>();
  const [brush, setBrush] = createSignal<[number, number, number, number]>();
  onMount(() => {
    setSize([host.clientWidth, host.clientHeight]);
    const stop = observeSize(host, (w, h) => setSize([w, h]));
    onCleanup(() => stop?.());
  });

  const pts = createMemo(() => points(props.rows, props.xKey, props.yKey));
  // A hovered index belongs to the old points.
  createEffect(on(pts, () => setHover(undefined), { defer: true }));
  const xRange = createMemo(() => robustRange(pts().x, props.fullRange));
  const yRange = createMemo(() => robustRange(pts().y, props.fullRange));
  const plot = () => {
    const [w, h] = size();
    return { x: M.left, y: M.top, w: Math.max(w - M.left - M.right, 1), h: Math.max(h - M.top - M.bottom, 1) };
  };
  const xOf = (v: number) => {
    const [lo, hi] = xRange();
    const p = plot();
    return p.x + ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * p.w;
  };
  const yOf = (v: number) => {
    const [lo, hi] = yRange();
    const p = plot();
    return p.y + p.h - ((Math.min(Math.max(v, lo), hi) - lo) / (hi - lo)) * p.h;
  };
  const xVal = (px: number) => {
    const [lo, hi] = xRange();
    const p = plot();
    return lo + ((px - p.x) / p.w) * (hi - lo);
  };
  const yVal = (py: number) => {
    const [lo, hi] = yRange();
    const p = plot();
    return lo + ((p.y + p.h - py) / p.h) * (hi - lo);
  };
  /** Pixel positions of the points, for the hit test. */
  const pixels = createMemo(() => {
    size();
    const p = pts();
    const px = new Float32Array(p.x.length);
    const py = new Float32Array(p.y.length);
    for (let i = 0; i < p.x.length; i++) {
      px[i] = xOf(p.x[i]);
      py[i] = yOf(p.y[i]);
    }
    return { px, py, grid: new PointGrid(px, py) };
  });
  const front = createMemo(() => (props.showFront ? paretoFront(pts(), props.xKey, props.yKey) : []));
  const outside = createMemo(() => {
    const p = pts();
    const [xl, xh] = xRange();
    const [yl, yh] = yRange();
    let n = 0;
    for (let i = 0; i < p.x.length; i++) if (p.x[i] < xl || p.x[i] > xh || p.y[i] < yl || p.y[i] > yh) n++;
    return n;
  });

  const draw = () => {
    const [w, h] = size();
    themeVersion();
    const ctx = canvas?.getContext('2d');
    if (!ctx || w < 10 || h < 10) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const p = plot();
    const color = {
      grid: css('--chart-grid'),
      border: css('--chart-border'),
      text: css('--text-1'),
      profit: css('--chart-profit'),
      loss: css('--chart-loss'),
      accent: css('--accent-2'),
      soft: css('--accent-soft'),
      ink: css('--text-0'),
    };
    const font = `11px ${css('--font-ui') || 'sans-serif'}`;
    ctx.font = font;
    ctx.lineWidth = 1;
    // Grid and ticks.
    ctx.fillStyle = color.text;
    ctx.strokeStyle = color.grid;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (const v of niceTicks(xRange()[0], xRange()[1], Math.max(2, Math.floor(p.w / 90)))) {
      const x = Math.round(xOf(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, p.y);
      ctx.lineTo(x, p.y + p.h);
      ctx.stroke();
      ctx.fillText(tickText(props.xKey, v), x, p.y + p.h + 6);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (const v of niceTicks(yRange()[0], yRange()[1], Math.max(2, Math.floor(p.h / 50)))) {
      const y = Math.round(yOf(v)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(p.x, y);
      ctx.lineTo(p.x + p.w, y);
      ctx.stroke();
      ctx.fillText(tickText(props.yKey, v), p.x - 6, y);
    }
    // Zero lines: the sign of a metric matters.
    ctx.strokeStyle = color.border;
    const [xl, xh] = xRange();
    const [yl, yh] = yRange();
    if (xl < 0 && xh > 0) {
      const x = Math.round(xOf(0)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, p.y);
      ctx.lineTo(x, p.y + p.h);
      ctx.stroke();
    }
    if (yl < 0 && yh > 0) {
      const y = Math.round(yOf(0)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(p.x, y);
      ctx.lineTo(p.x + p.w, y);
      ctx.stroke();
    }
    ctx.strokeRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1);
    // Axis names: the x name under the ticks on the right, the y name turned along the left edge.
    ctx.fillStyle = color.text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${METRICS[props.xKey].label} \u2192`, p.x + p.w, h - 1);
    ctx.save();
    ctx.translate(11, p.y);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${METRICS[props.yKey].label} \u2192`, 0, 0);
    ctx.restore();
    // The filter band of the two axes.
    const xb = props.xBounds;
    const yb = props.yBounds;
    if ((xb && (xb.min !== undefined || xb.max !== undefined)) || (yb && (yb.min !== undefined || yb.max !== undefined))) {
      const x0 = xb?.min !== undefined ? xOf(xb.min) : p.x;
      const x1 = xb?.max !== undefined ? xOf(xb.max) : p.x + p.w;
      const y0 = yb?.max !== undefined ? yOf(yb.max) : p.y;
      const y1 = yb?.min !== undefined ? yOf(yb.min) : p.y + p.h;
      ctx.fillStyle = color.soft;
      ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
      ctx.strokeStyle = color.accent;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1);
      ctx.setLineDash([]);
    }
    // Points: losing strategies first, small squares; profitable ones on top, larger circles.
    const { px, py } = pixels();
    const pt = pts();
    const rows = props.rows;
    ctx.save();
    ctx.beginPath();
    ctx.rect(p.x, p.y, p.w, p.h);
    ctx.clip();
    ctx.fillStyle = withAlpha(color.loss, 0.42);
    for (let i = 0; i < px.length; i++) if (rows[pt.index[i]].metrics.net_profit <= 0) ctx.fillRect(px[i] - 1.25, py[i] - 1.25, 2.5, 2.5);
    ctx.fillStyle = withAlpha(color.profit, 0.75);
    ctx.beginPath();
    for (let i = 0; i < px.length; i++) {
      if (rows[pt.index[i]].metrics.net_profit <= 0) continue;
      ctx.moveTo(px[i] + 2.6, py[i]);
      ctx.arc(px[i], py[i], 2.6, 0, Math.PI * 2);
    }
    ctx.fill();
    // The Pareto front.
    const f = front();
    if (f.length > 0) {
      ctx.strokeStyle = color.accent;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      f.forEach((i, k) => (k === 0 ? ctx.moveTo(px[i], py[i]) : ctx.lineTo(px[i], py[i])));
      ctx.stroke();
      ctx.fillStyle = color.accent;
      for (const i of f) {
        ctx.beginPath();
        ctx.arc(px[i], py[i], 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    // Selection and hover.
    const ring = (i: number, r: number, c: string, width: number) => {
      ctx.strokeStyle = c;
      ctx.lineWidth = width;
      ctx.beginPath();
      ctx.arc(px[i], py[i], r, 0, Math.PI * 2);
      ctx.stroke();
    };
    const sel = selectedPoint();
    if (sel !== undefined) {
      ctx.strokeStyle = color.ink;
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px[sel], p.y);
      ctx.lineTo(px[sel], p.y + p.h);
      ctx.moveTo(p.x, py[sel]);
      ctx.lineTo(p.x + p.w, py[sel]);
      ctx.stroke();
      ctx.setLineDash([]);
      ring(sel, 6, color.ink, 2);
    }
    const hv = hover();
    if (hv !== undefined && hv !== sel) ring(hv, 5, color.ink, 1.5);
    ctx.restore();
    const b = brush();
    if (b) {
      ctx.fillStyle = color.soft;
      ctx.strokeStyle = color.accent;
      ctx.lineWidth = 1;
      const [x0, y0, x1, y1] = b;
      ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
      ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    }
  };

  const selectedPoint = createMemo(() => {
    const id = props.selectedId;
    if (id === undefined) return undefined;
    const p = pts();
    for (let i = 0; i < p.index.length; i++) if (props.rows[p.index[i]].id === id) return i;
    return undefined;
  });

  let frame = 0;
  createEffect(() => {
    // Read everything that the drawing uses, then draw once in the next frame.
    size();
    pixels();
    front();
    selectedPoint();
    hover();
    brush();
    themeVersion();
    void props.xBounds;
    void props.yBounds;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });
  onCleanup(() => cancelAnimationFrame(frame));

  const local = (e: PointerEvent | MouseEvent) => {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  };
  let down: [number, number] | undefined;
  const onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const [x, y] = local(e);
    down = [x, y];
  };
  const onMove = (e: PointerEvent) => {
    const [x, y] = local(e);
    if (down && (Math.abs(x - down[0]) > 4 || Math.abs(y - down[1]) > 4)) {
      setBrush([down[0], down[1], x, y]);
      setHover(undefined);
      return;
    }
    if (!down) setHover(pixels().grid.nearest(x, y));
  };
  const onUp = (e: PointerEvent) => {
    const b = brush();
    const start = down;
    down = undefined;
    setBrush(undefined);
    if (b) {
      const [left, right] = [Math.min(b[0], b[2]), Math.max(b[0], b[2])];
      const [top, bottom] = [Math.min(b[1], b[3]), Math.max(b[1], b[3])];
      const p = plot();
      props.onBrush(
        boxBounds(xVal(left), xVal(right), left <= p.x + EDGE, right >= p.x + p.w - EDGE, props.xBounds),
        boxBounds(yVal(bottom), yVal(top), bottom >= p.y + p.h - EDGE, top <= p.y + EDGE, props.yBounds),
      );
      return;
    }
    if (!start) return;
    const [x, y] = local(e);
    const i = pixels().grid.nearest(x, y);
    if (i !== undefined) {
      const row = pts().index[i];
      props.onSelect(props.rows[row].id, row);
    }
  };
  const onDblClick = (e: MouseEvent) => {
    const [x, y] = local(e);
    const i = pixels().grid.nearest(x, y);
    if (i !== undefined) {
      const row = pts().index[i];
      props.onOpen(props.rows[row].id, row);
    }
  };

  const tip = () => {
    const i = hover();
    if (i === undefined || i >= pts().index.length) return undefined;
    const row = props.rows[pts().index[i]];
    if (!row) return undefined;
    const { px, py } = pixels();
    const [w] = size();
    return { row, left: px[i] + 12 > w - 230 ? px[i] - 232 : px[i] + 12, top: Math.max(4, py[i] - 30) };
  };

  return (
    <div ref={host} class="relative h-full w-full min-h-0 overflow-hidden" data-chart="map">
      <canvas
        ref={canvas}
        class="absolute inset-0 h-full w-full cursor-crosshair touch-none"
        role="img"
        aria-label={`Map of ${props.rows.length} strategies: ${METRICS[props.xKey].label} across, ${METRICS[props.yKey].label} up.`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={() => !down && setHover(undefined)}
        onDblClick={onDblClick}
      />
      <Show when={outside() > 0}>
        <span
          class="absolute top-3.5 right-4 rounded-xs bg-bg-2/90 px-1 text-2xs text-text-1"
          data-tip="The axes leave out a few far values, so they do not squash the rest. Those points sit on the edge. Turn on Full range to see them."
        >
          {`${outside().toLocaleString('en-US')} on the edge`}
        </span>
      </Show>
      <Show when={tip()}>
        {(t) => (
          <div
            class="pointer-events-none absolute z-10 w-[220px] rounded-sm border border-glass-border bg-bg-2 px-2 py-1.5 text-xs shadow-pop"
            style={{ left: `${t().left}px`, top: `${t().top}px` }}
          >
            <p class="truncate font-semibold">{t().row.name}</p>
            <dl class="m-0 mt-1 grid grid-cols-[1fr_auto] gap-x-2 tabular-nums">
              {[props.xKey, props.yKey, 'net_profit' as MetricKey, 'trades' as MetricKey]
                .filter((k, i, a) => a.indexOf(k) === i)
                .map((k) => (
                  <>
                    <dt class="text-text-1">{METRICS[k].label}</dt>
                    <dd class="m-0 text-right">{metricText(k, t().row.metrics[k], t().row.metrics)}</dd>
                  </>
                ))}
            </dl>
          </div>
        )}
      </Show>
    </div>
  );
}
