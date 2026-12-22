/**
 * Skeleton: gray bars that stand for data that is still loading. Port of `components/skeleton.rs`.
 *
 * Use a skeleton instead of the text "Loading...". Each group tells a screen reader what loads.
 * The bars are hidden from a screen reader.
 */
import { For, type JSX } from 'solid-js';

/** One gray bar. `class` sets the size, for example `h-3 w-24`. */
export function Skeleton(props: { class?: string }) {
  return <span class={`skeleton block ${props.class ?? ''}`} aria-hidden="true" />;
}

/** A group of skeleton bars with a label for a screen reader, for example "Loading runs". */
export function LoadingGroup(props: { label: string; class?: string; children?: JSX.Element }) {
  return (
    <div class={props.class} role="status" aria-busy="true">
      <span class="sr-only">{props.label}</span>
      {props.children}
    </div>
  );
}

/** Width classes for the bars of a list. The widths change from row to row, so the list looks natural. */
const WIDTHS = ['w-3/5', 'w-2/5', 'w-1/2', 'w-3/4'];

const range = (n: number) => Array.from({ length: Math.max(0, n) }, (_, i) => i);

/** Rows of a list that loads. Each row has a title bar and a small bar. */
export function SkeletonRows(props: { label: string; rows?: number; class?: string }) {
  return (
    <LoadingGroup label={props.label} class={`flex flex-col ${props.class ?? ''}`}>
      <For each={range(props.rows ?? 6)}>
        {(i) => (
          <div class="flex flex-col gap-1.5 px-3.5 py-2.5 border-b border-border/40">
            <Skeleton class={`h-3 ${WIDTHS[i % WIDTHS.length]}`} />
            <Skeleton class="h-2.5 w-1/3" />
          </div>
        )}
      </For>
    </LoadingGroup>
  );
}

/** Lines of text that load. */
export function SkeletonText(props: { label: string; lines?: number; class?: string }) {
  const lines = () => props.lines ?? 3;
  return (
    <LoadingGroup label={props.label} class={`flex flex-col gap-2 ${props.class ?? ''}`}>
      <For each={range(lines())}>{(i) => <Skeleton class={`h-3 ${i + 1 === lines() ? 'w-1/2' : 'w-full'}`} />}</For>
    </LoadingGroup>
  );
}

/** Rows of a table that loads. Each row has a gray bar in each column. */
export function SkeletonTable(props: { label: string; rows?: number; columns?: number }) {
  return (
    <LoadingGroup label={props.label} class="flex flex-col">
      <For each={range(props.rows ?? 5)}>
        {() => (
          <div class="flex items-center gap-4 h-(--row-h-lg) px-3 border-b border-border/50">
            <For each={range(props.columns ?? 6)}>
              {(c) => <Skeleton class={`h-3 flex-1 ${c === 0 ? 'max-w-32' : ''}`} />}
            </For>
          </div>
        )}
      </For>
    </LoadingGroup>
  );
}
