/** Stat tile: a label with one large number. Port of `components/stat_tile.rs`. */
import { Show } from 'solid-js';
import { Skeleton } from './Skeleton';
import { toneEdgeClass, toneTextClass, type Tone } from './tone';

export interface StatTileProps {
  label: string;
  value: string;
  /** Optional second line. */
  sub?: string;
  tone?: Tone;
  /** Show a gray bar in place of the value while the data loads. */
  loading?: boolean;
}

/** A tile with a label, a value and an optional second line. */
export function StatTile(props: StatTileProps) {
  const tone = () => props.tone ?? 'neutral';
  return (
    <div
      class={`flex flex-col gap-0.5 min-w-0 px-3 py-2 bg-glass-2 border border-glass-border border-l-2 rounded-md ${toneEdgeClass(tone())}`}
    >
      <span class="section-label truncate">{props.label}</span>
      <Show
        when={!props.loading}
        fallback={
          <span class="flex items-center h-7" role="status">
            <span class="sr-only">Loading</span>
            <Skeleton class="h-4 w-20" />
          </span>
        }
      >
        <span class={`text-xl font-semibold leading-7 truncate ${toneTextClass(tone())}`}>{props.value}</span>
      </Show>
      <Show when={props.sub}>
        <span class="text-xs text-text-1 truncate">{props.sub}</span>
      </Show>
    </div>
  );
}
