/** The sides of a strategy as letters with a shape: ▲ L for long, ▼ S for short. The letter says it, the colour helps. */
import { For } from 'solid-js';
import type { Side } from '../../api/types';

export function SideTag(props: { side: Side; long?: boolean }) {
  const isLong = () => props.side === 'long';
  return (
    <span
      class={`inline-flex items-center gap-0.5 rounded-xs px-1 text-2xs font-semibold leading-4 ${
        isLong() ? 'bg-brand-2-soft text-up-text' : 'bg-accent-soft text-down-text'
      }`}
    >
      <span aria-hidden="true" class="text-[8px]">
        {isLong() ? '\u25b2' : '\u25bc'}
      </span>
      {props.long ? (isLong() ? 'Long' : 'Short') : isLong() ? 'L' : 'S'}
    </span>
  );
}

export function SideBadges(props: { sides: readonly Side[]; long?: boolean }) {
  return (
    <span class="inline-flex items-center gap-1" aria-label={props.sides.map((s) => (s === 'long' ? 'long' : 'short')).join(' and ')}>
      <For each={props.sides}>{(s) => <SideTag side={s} long={props.long} />}</For>
    </span>
  );
}
