/** JSON with the code colours of the Helios theme (`--code-*`), in a scrolling block. New in FVBE. */
import { For, createMemo } from 'solid-js';
import { tokenizeJson } from '../../lib/rules';

const CLASS: Record<string, string> = {
  key: 'text-(--code-function)',
  string: 'text-(--code-string)',
  number: 'text-(--code-number)',
  literal: 'text-(--code-keyword)',
  punct: 'text-(--code-operator)',
  space: '',
};

export function JsonView(props: { text: string; label: string }) {
  const tokens = createMemo(() => tokenizeJson(props.text));
  return (
    <pre class="m-0 overflow-auto rounded-sm border border-border bg-bg-0 p-2.5 font-mono text-xs leading-[18px]" aria-label={props.label} tabindex="0">
      <code>
        <For each={tokens()}>{(t) => <span class={CLASS[t.kind]}>{t.text}</span>}</For>
      </code>
    </pre>
  );
}
