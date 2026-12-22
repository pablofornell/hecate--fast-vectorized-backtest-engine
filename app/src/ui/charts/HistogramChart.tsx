/** Histogram as inline SVG. No chart library: the geometry is pure (`histogram.ts`). Port of `HistogramChart` in `charts/histogram.rs`. */
import { createSignal, For, Index, onCleanup, onMount, Show } from 'solid-js';
import * as fmt from '../lib/fmt';
import { observeSize } from '../lib/resize';
import { layout, tip, xOf, type Bins, type Mark } from './histogram';

export interface HistogramChartProps {
  bins: Bins;
  /** Dashed marks at values, for example the average win. */
  marks?: Mark[];
  /** The sentence for a screen reader. The component also writes a table of the bins that only a screen reader sees. */
  alt: string;
  /** Number of decimals of the x labels. Default 0 (see `decimalsFor`). */
  decimals?: number;
  /** What the bars count. Default `position`. */
  noun?: string;
}

/** A histogram in an SVG that fills its container. */
export function HistogramChart(props: HistogramChartProps) {
  let host!: HTMLDivElement;
  const [size, setSize] = createSignal<[number, number]>([0, 0]);
  onMount(() => {
    setSize([host.clientWidth, host.clientHeight]);
    const stop = observeSize(host, (w, h) => setSize([w, h]));
    onCleanup(() => stop?.());
  });
  const decimals = () => props.decimals ?? 0;
  const noun = () => props.noun ?? 'position';
  const marks = () => props.marks ?? [];

  const drawing = () => {
    const [width, height] = size();
    if (width < 40 || height < 40) return undefined;
    const margins = { left: 36, right: 6, top: marks().length === 0 ? 8 : 24, bottom: 22 };
    const l = layout(props.bins, width, height, margins);
    const plot = l.plot;
    return (
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} class="block text-xs" aria-hidden="true">
        <For each={l.grid}>
          {([count, y]) => (
            <>
              <line x1={plot[0]} x2={plot[0] + plot[2]} y1={y} y2={y} class="stroke-(--chart-grid)" />
              <text x={plot[0] - 6} y={y + 4} text-anchor="end" class="fill-(--text-1)">
                {fmt.num(count, count % 1 !== 0 ? 1 : 0)}
              </text>
            </>
          )}
        </For>
        <For each={l.bars}>
          {(b) => (
            <>
              <rect
                x={b.x}
                y={b.y}
                width={b.width}
                height={b.height}
                fill-opacity="0.5"
                class={b.negative ? 'fill-(--chart-loss)' : 'fill-(--chart-profit)'}
                data-bar={b.count}
              />
              <rect x={b.x} y={plot[1]} width={b.width} height={plot[3]} class="fill-transparent" data-tip={tip(b, decimals(), noun())} />
            </>
          )}
        </For>
        <line x1={plot[0]} x2={plot[0] + plot[2]} y1={l.baseY} y2={l.baseY} class="stroke-(--chart-border)" />
        <Show when={l.zeroX}>{(x) => <line x1={x()} x2={x()} y1={plot[1]} y2={l.baseY} class="stroke-(--text-0)" />}</Show>
        <For each={l.ticks}>
          {(t) => (
            <text x={t.at} y={height - 6} text-anchor="middle" class="fill-(--text-1)">
              {fmt.signed(t.value, decimals())}
            </text>
          )}
        </For>
        <For each={marks()}>
          {(m) => {
            const x = xOf(props.bins, m.value, plot);
            const [dx, anchor] = m.left ? ([-4, 'end'] as const) : ([4, 'start'] as const);
            return (
              <>
                <line x1={x} x2={x} y1={plot[1] - 3} y2={l.baseY} stroke-dasharray="3 3" class="stroke-(--text-0)" />
                <text x={x + dx} y={plot[1] - 8} text-anchor={anchor} class="fill-(--text-0)">
                  {m.label}
                </text>
              </>
            );
          }}
        </For>
      </svg>
    );
  };

  return (
    <figure class="relative h-full w-full min-h-0 m-0" role="img" aria-label={props.alt}>
      <div ref={host} class="absolute inset-0 overflow-hidden">
        {drawing()}
      </div>
      <table class="sr-only">
        <caption>{props.alt}</caption>
        <thead>
          <tr>
            <th scope="col">Range</th>
            <th scope="col">Count</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th scope="row">Below the range</th>
            <td>{fmt.count(props.bins.below)}</td>
          </tr>
          <Index each={props.bins.counts}>
            {(count, i) => {
              const from = () => props.bins.low + props.bins.width * i;
              return (
                <tr>
                  <th scope="row">{`${fmt.signed(from(), decimals())} to ${fmt.signed(from() + props.bins.width, decimals())}`}</th>
                  <td>{fmt.count(count())}</td>
                </tr>
              );
            }}
          </Index>
          <tr>
            <th scope="row">Above the range</th>
            <td>{fmt.count(props.bins.above)}</td>
          </tr>
        </tbody>
      </table>
    </figure>
  );
}
