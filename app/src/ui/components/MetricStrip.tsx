/**
 * Metric strip: one row of figures split by hairlines. Port of `components/metric_strip.rs`.
 *
 * The first figure is the lead. It is larger, and only the lead has a color. A sign or a word
 * must carry the meaning of a figure without color. A missing value is a small muted dash.
 */
import { For, Match, Show, Switch } from 'solid-js';
import { DASH } from '../lib/fmt';
import { Skeleton } from './Skeleton';
import { toneTextClass, type Tone } from './tone';

/** One figure of the strip. */
export interface Figure {
  /** Label above the value. */
  label: string;
  /** The value. `undefined` while it loads: the strip shows a gray bar of the real size. */
  value?: string;
  /** Color of the value. Use it for the lead figure only. */
  tone?: Tone;
  /** The line below the value. `undefined` while it loads. */
  sub?: string;
  /** A longer explanation for the tooltip. */
  tip?: string;
}

/** A row of figures. `label` names the group for a screen reader. */
export function MetricStrip(props: { figures: Figure[]; label: string }) {
  return (
    <dl
      class="m-0 grid min-h-16 grid-cols-[minmax(250px,1.5fr)_repeat(5,minmax(0,1fr))] max-[1279px]:grid-cols-[minmax(200px,1.4fr)_repeat(5,minmax(0,1fr))] max-[899px]:grid-cols-3 max-[899px]:gap-y-3 [@media(max-height:760px)]:min-h-12"
      aria-label={props.label}
      data-hero="strip"
    >
      <For each={props.figures}>{(figure, index) => <Cell figure={figure} lead={index() === 0} />}</For>
    </dl>
  );
}

/** One figure with its label and its line below. */
function Cell(props: { figure: Figure; lead: boolean }) {
  const f = () => props.figure;
  return (
    <div
      class="flex min-w-0 flex-col justify-end border-l border-border px-5 first:border-l-0 first:pl-0 max-[1279px]:px-3 max-[899px]:[&:nth-child(3n+1)]:border-l-0 max-[899px]:[&:nth-child(3n+1)]:pl-0"
      data-tip={f().tip}
      data-hero="figure"
    >
      <dt class="truncate text-xs text-text-1">{f().label}</dt>
      <dd class="m-0 min-w-0">
        <Switch fallback={<span class="block truncate text-xl font-medium">{f().value}</span>}>
          <Match when={f().value === undefined}>
            <span class={`flex items-center ${props.lead ? 'h-8' : 'h-6'}`} role="status">
              <span class="sr-only">Loading</span>
              <Skeleton class={props.lead ? 'h-6 w-28' : 'h-4 w-14'} />
            </span>
          </Match>
          <Match when={f().value === DASH}>
            <span class={`flex items-center text-sm text-text-1 ${props.lead ? 'h-8' : 'h-6'}`}>{f().value}</span>
          </Match>
          <Match when={props.lead}>
            <span class={`block truncate text-3xl font-semibold tracking-tight ${toneTextClass(f().tone ?? 'neutral')}`}>
              {f().value}
            </span>
          </Match>
        </Switch>
      </dd>
      <dd class="m-0 min-w-0 [@media(max-height:760px)]:hidden">
        <Show
          when={f().sub !== undefined}
          fallback={
            <span class="flex h-4 items-center">
              <Skeleton class="h-2.5 w-24" />
            </span>
          }
        >
          <span class="block truncate text-xs text-text-1">{f().sub}</span>
        </Show>
      </dd>
    </div>
  );
}

/** A strip with one line of text, for a run that has no metrics: it failed, waits or works. */
export function MetricLine(props: { label: string; text: string; sub?: string; tone?: Tone }) {
  return (
    <div class="flex min-h-16 flex-col justify-end [@media(max-height:760px)]:min-h-12" data-hero="line">
      <span class="text-xs text-text-1">{props.label}</span>
      <span class={`truncate text-xl font-medium ${toneTextClass(props.tone ?? 'neutral')}`}>{props.text}</span>
      <Show when={props.sub}>
        <span class="truncate text-xs text-text-1 [@media(max-height:760px)]:hidden">{props.sub}</span>
      </Show>
    </div>
  );
}
