/** A key chord as small key caps: `Ctrl` `Enter`. New in FVBE, in the look of the Helios palette's `Esc` cap. */
import { For } from 'solid-js';

const NAMES: Record<string, string> = { Escape: 'Esc', ArrowUp: '\u2191', ArrowDown: '\u2193', ArrowLeft: '\u2190', ArrowRight: '\u2192', Backspace: '\u232b' };

export function Kbd(props: { keys: string; class?: string }) {
  const parts = () => (props.keys === '+' ? ['+'] : props.keys.split('+').map((p) => (p === '' ? '+' : p)));
  return (
    <span class={`inline-flex items-center gap-0.5 ${props.class ?? ''}`}>
      <For each={parts()}>
        {(p) => (
          <kbd class="inline-flex min-w-4 h-4 items-center justify-center rounded-xs border border-glass-border bg-glass-2 px-1 font-sans text-2xs leading-none text-text-1">
            {NAMES[p] ?? p}
          </kbd>
        )}
      </For>
    </span>
  );
}
