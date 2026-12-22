/** Rows of a label and a value, the value right aligned in tabular figures. */
import { For, Show, type JSX } from 'solid-js';
import { toneTextClass, type Tone } from '../components/tone';

export interface KeyValueRow {
  label: string;
  value: JSX.Element;
  tone?: Tone;
  tip?: string;
  /** A muted second part after the value, for example the unit or a share. */
  sub?: string;
}

export function KeyValue(props: { rows: KeyValueRow[]; class?: string; dense?: boolean }) {
  return (
    <dl class={`m-0 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 ${props.dense ? 'gap-y-0.5' : 'gap-y-1.5'} ${props.class ?? ''}`}>
      <For each={props.rows}>
        {(row) => (
          <>
            <dt class="truncate text-text-1" data-tip={row.tip}>
              {row.label}
            </dt>
            <dd class={`m-0 text-right tabular-nums whitespace-nowrap ${toneTextClass(row.tone ?? 'neutral')}`}>
              {row.value}
              <Show when={row.sub}>
                <span class="ml-1.5 text-text-1">{row.sub}</span>
              </Show>
            </dd>
          </>
        )}
      </For>
    </dl>
  );
}
