/** Panel, page header, empty and error states. Port of `components/panel.rs`. */
import { Show, type JSX } from 'solid-js';
import { Button } from './Button';
import { Icon, type IconKind } from './Icons';

export interface PanelProps {
  title?: string;
  /** Content for the right side of the title bar. */
  actions?: JSX.Element;
  /** Add the padding of the token `--panel-pad` to the body. Default `true`. */
  padded?: boolean;
  class?: string;
  bodyClass?: string;
  children?: JSX.Element;
}

/** A bordered container with an optional title bar and action area. */
export function Panel(props: PanelProps) {
  const pad = () => ((props.padded ?? true) ? 'p-(--panel-pad)' : '');
  return (
    <section class={`flex flex-col min-h-0 min-w-0 bg-bg-1 border border-border rounded-md ${props.class ?? ''}`}>
      <Show when={props.title}>
        <header class="flex items-center justify-between gap-2 h-(--panel-head-h) shrink-0 px-(--panel-pad) border-b border-border">
          <h3 class="text-md font-semibold truncate">{props.title}</h3>
          <div class="flex items-center gap-1.5">{props.actions}</div>
        </header>
      </Show>
      <div class={`flex-1 min-h-0 min-w-0 overflow-auto ${pad()} ${props.bodyClass ?? ''}`}>{props.children}</div>
    </section>
  );
}

/** Title row of a page, with an optional action area. */
export function PageHeader(props: { title: string; subtitle?: string; actions?: JSX.Element }) {
  return (
    <div class="flex items-center justify-between gap-3 shrink-0 mb-3">
      <div class="min-w-0">
        <h1 class="text-lg font-semibold leading-6">{props.title}</h1>
        <Show when={props.subtitle}>
          <p class="text-text-1 text-sm">{props.subtitle}</p>
        </Show>
      </div>
      <div class="flex items-center gap-2 shrink-0">{props.actions}</div>
    </div>
  );
}

/** Empty-state message with an optional icon and hint. The icon sits in a round badge. `children` can hold an action. */
export function EmptyState(props: { title: string; hint?: string; icon?: IconKind; children?: JSX.Element }) {
  return (
    <div class="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center">
      <Show when={props.icon}>
        {(kind) => (
          <span class="inline-flex items-center justify-center h-10 w-10 mb-1 rounded-pill border border-border bg-glass-2 text-text-1">
            <Icon kind={kind()} size={18} />
          </span>
        )}
      </Show>
      <p class="text-md font-semibold">{props.title}</p>
      <Show when={props.hint}>
        <p class="text-text-1 max-w-md">{props.hint}</p>
      </Show>
      <div class="mt-2 flex items-center gap-2 empty:hidden">{props.children}</div>
    </div>
  );
}

/** Error state of a view that could not load its data. `onRetry` adds a "Reload" button. */
export function ErrorState(props: { title: string; message: string; onRetry?: () => void }) {
  return (
    <div class="flex flex-col items-center justify-center gap-1.5 px-6 py-10 text-center" role="alert">
      <span class="inline-flex items-center justify-center h-10 w-10 mb-1 rounded-pill border border-danger bg-glass-2 text-danger-text">
        <Icon kind="alert" size={18} />
      </span>
      <p class="text-md font-semibold">{props.title}</p>
      <p class="text-text-1 max-w-md break-words">{props.message}</p>
      <Show when={props.onRetry}>
        {(retry) => (
          <div class="mt-2">
            <Button variant="outline" icon="refresh" onClick={() => retry()()}>
              Reload
            </Button>
          </div>
        )}
      </Show>
    </div>
  );
}

/** Inline error box for a failed call. */
export function ErrorBox(props: { code: string; message: string }) {
  return (
    <div class="flex items-start gap-2 border border-danger rounded-sm px-3 py-2 text-danger-text" role="alert">
      <Icon kind="alert" size={14} class="mt-px shrink-0" />
      <p class="min-w-0 break-words">
        <span class="font-semibold">{props.code}</span>
        <span class="text-text-0"> {props.message}</span>
      </p>
    </div>
  );
}
