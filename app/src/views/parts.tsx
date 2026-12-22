/** Small view parts that several views share. */
import { Show, type JSX } from 'solid-js';
import { Icon, type IconKind } from '../ui/components/Icons';
import { Kbd } from '../ui/fvbe/Kbd';

/** The title row of a view. */
export function ViewHeader(props: { title: string; sub?: JSX.Element; icon: IconKind; actions?: JSX.Element; children?: JSX.Element }) {
  return (
    <div class="flex min-h-12 shrink-0 items-center gap-3 border-b border-border bg-bg-1 px-4 py-1.5">
      <Icon kind={props.icon} size={18} class="text-accent-2" />
      <div class="min-w-0">
        <h1 class="m-0 text-lg font-semibold leading-6">{props.title}</h1>
        <Show when={props.sub}>
          <p class="m-0 truncate text-xs text-text-1">{props.sub}</p>
        </Show>
      </div>
      {props.children}
      <div class="flex-1" />
      <div class="flex shrink-0 items-center gap-2">{props.actions}</div>
    </div>
  );
}

/** A panel of a form: title, optional key hint and actions, body. */
export function Card(props: { title: string; icon?: IconKind; step?: string; actions?: JSX.Element; class?: string; bodyClass?: string; children: JSX.Element }) {
  return (
    <section class={`flex min-h-0 min-w-0 flex-col rounded-md border border-border bg-bg-1 ${props.class ?? ''}`}>
      <header class="flex h-(--panel-head-h) shrink-0 items-center gap-2 border-b border-border px-3.5">
        <Show when={props.step}>
          <span class="inline-flex h-5 w-5 items-center justify-center rounded-pill bg-bg-active text-2xs font-bold text-accent-2">{props.step}</span>
        </Show>
        <Show when={props.icon}>{(i) => <Icon kind={i()} size={15} class="text-text-1" />}</Show>
        <h2 class="m-0 flex-1 truncate text-md font-semibold">{props.title}</h2>
        <div class="flex items-center gap-1.5">{props.actions}</div>
      </header>
      <div class={`min-h-0 flex-1 p-3.5 ${props.bodyClass ?? ''}`}>{props.children}</div>
    </section>
  );
}

/** A button label with its key. */
export function WithKey(props: { label: string; keys: string; light?: boolean }) {
  return (
    <span class="inline-flex items-center gap-2">
      {props.label}
      <Kbd keys={props.keys} class={props.light ? '[&_kbd]:border-white/40 [&_kbd]:bg-white/15 [&_kbd]:text-on-accent' : ''} />
    </span>
  );
}
