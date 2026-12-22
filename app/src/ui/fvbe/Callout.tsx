/** A short note in a panel: information or a warning. The icon and the first word carry the kind, not only the colour. */
import type { JSX } from 'solid-js';
import { Icon } from '../components/Icons';

export function Callout(props: { tone?: 'info' | 'warn'; title?: string; children: JSX.Element; class?: string }) {
  const warn = () => props.tone === 'warn';
  return (
    <div
      class={`flex items-start gap-2 rounded-sm border border-l-2 px-2.5 py-1.5 text-xs ${
        warn() ? 'border-border border-l-warn bg-glass-2' : 'border-border border-l-info bg-glass-2'
      } ${props.class ?? ''}`}
      role="note"
    >
      <Icon kind={warn() ? 'alert' : 'info'} size={13} class={`mt-px shrink-0 ${warn() ? 'text-warn-text' : 'text-info'}`} />
      <p class="min-w-0 text-text-0">
        {props.title && <span class="font-semibold">{props.title} </span>}
        <span class="text-text-1">{props.children}</span>
      </p>
    </div>
  );
}
