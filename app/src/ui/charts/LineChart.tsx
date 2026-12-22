/**
 * A line over time as inline SVG, for a series with few points (the rolling Sharpe ratio).
 * Port of `LineChart` in `charts/line.rs`.
 *
 * The chart has no library, no zoom and no crosshair: it may sit in a page that scrolls, where a
 * wheel turn must scroll the page and not zoom a chart.
 */
import { createSignal, For, onCleanup, onMount } from 'solid-js';
import * as fmt from '../lib/fmt';
import { observeSize } from '../lib/resize';
import { layout } from './line';

export interface LineChartProps {
  /** Points `[seconds, value]` in time order. */
  points: readonly (readonly [number, number])[];
  /** The sentence for a screen reader. */
  alt: string;
}

/** A line chart in an SVG that fills its container. */
export function LineChart(props: LineChartProps) {
  let host!: HTMLDivElement;
  const [size, setSize] = createSignal<[number, number]>([0, 0]);
  onMount(() => {
    setSize([host.clientWidth, host.clientHeight]);
    const stop = observeSize(host, (w, h) => setSize([w, h]));
    onCleanup(() => stop?.());
  });

  const drawing = () => {
    const [width, height] = size();
    if (width < 60 || height < 60) return undefined;
    const l = layout(props.points, width, height, { left: 36, right: 8, top: 8, bottom: 22 });
    if (!l) return undefined;
    const plot = l.plot;
    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} class="block text-xs" aria-hidden="true">
        <For each={l.yTicks}>
          {([y, value]) => (
            <>
              <line x1={plot[0]} x2={plot[0] + plot[2]} y1={y} y2={y} class="stroke-(--chart-grid)" />
              <text x={plot[0] - 6} y={y + 4} text-anchor="end" class="fill-(--text-1)">
                {fmt.num(value, 1)}
              </text>
            </>
          )}
        </For>
        <line x1={plot[0]} x2={plot[0] + plot[2]} y1={l.zeroY} y2={l.zeroY} class="stroke-(--text-1)" stroke-dasharray="3 3" />
        <path d={l.path} fill="none" stroke-width="1.5" class="stroke-(--chart-text)" />
        <circle cx={l.last[0]} cy={l.last[1]} r="3" class="fill-(--chart-text)" />
        <For each={l.xTicks}>
          {([x, year]) => (
            <text x={x} y={height - 6} text-anchor="middle" class="fill-(--text-1)">
              {String(year)}
            </text>
          )}
        </For>
      </svg>
    );
  };

  return (
    <figure class="relative m-0 h-full min-h-0 w-full" role="img" aria-label={props.alt}>
      <div ref={host} class="absolute inset-0 overflow-hidden">
        {drawing()}
      </div>
    </figure>
  );
}
