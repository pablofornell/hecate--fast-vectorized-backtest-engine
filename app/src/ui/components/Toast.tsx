/**
 * Toasts: short messages in the bottom right corner. Port of `components/toast.rs` and of the toast
 * part of the app state (`AppState::toast`, `toast_ok`, `toast_error`, `dismiss_toast`).
 *
 * The app kept the list in `AppState`; here it is a module store: call `toast(...)` from anywhere
 * and mount one `ToastHost`. A toast removes itself after a few seconds. The countdown stops while
 * the pointer is over the toast or the keyboard focus is inside it.
 */
import { createSignal, For, onCleanup, Show } from 'solid-js';
import type { ApiError } from '../domain';
import { IconButton } from './Button';
import { Icon, type IconKind } from './Icons';

/** Kind of a toast message. */
export type ToastKind = 'info' | 'success' | 'warn' | 'error';

/** A short message in the corner of the window. */
export interface Toast {
  /** Unique number. */
  id: number;
  kind: ToastKind;
  text: string;
  /** Optional link: `[label, href]`. */
  link?: [string, string];
}

/** Time that an error toast stays, in milliseconds. A user needs more time to read an error. */
const ERROR_MS = 9_000;
/** Time that another toast stays, in milliseconds. */
const NORMAL_MS = 5_000;
/** Least time that a toast stays after the pointer left it, in milliseconds. */
export const GRACE_MS = 2_000;
/** Largest number of toasts on screen. */
const MAX_TOASTS = 5;

// ---- store ----

const [toasts, setToasts] = createSignal<Toast[]>([]);
let nextToast = 1;

/** The toasts on screen (reactive). */
export { toasts };

/** Shows a toast and returns its id. The stack keeps the last five. */
export function toast(kind: ToastKind, text: string, link?: [string, string]): number {
  const id = nextToast++;
  setToasts((list) => {
    const next = [...list, { id, kind, text, link }];
    // Keep the stack short.
    return next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next;
  });
  return id;
}

/** Shows a success toast. */
export const toastOk = (text: string): number => toast('success', text);

/** Shows an error toast for a failed call. */
export const toastError = (context: string, error: Pick<ApiError, 'message'>): number =>
  toast('error', `${context}: ${error.message}`);

/** Removes a toast. */
export function dismissToast(id: number): void {
  setToasts((list) => list.filter((t) => t.id !== id));
}

/** Removes every toast. */
export const clearToasts = (): void => {
  setToasts([]);
};

// ---- countdown ----

/** The countdown of a toast. It keeps the time that is left across pauses. */
export class Countdown {
  private leftMs: number;
  private runningSince: number | undefined;

  /** A countdown of `total` milliseconds. It does not run yet. */
  constructor(total: number) {
    this.leftMs = total;
  }

  /** The time for the kind of a toast. */
  static forKind(kind: ToastKind): Countdown {
    return new Countdown(kind === 'error' ? ERROR_MS : NORMAL_MS);
  }

  /** Starts or restarts the countdown at time `now`. Returns the time to wait (at least `GRACE_MS` after a pause). */
  resume(now: number, pausedBefore: boolean): number {
    this.runningSince = now;
    if (pausedBefore) this.leftMs = Math.max(this.leftMs, GRACE_MS);
    return this.leftMs;
  }

  /** Stops the countdown at time `now` and keeps the time that is left. */
  pause(now: number): void {
    if (this.runningSince !== undefined) {
      this.leftMs = Math.max(this.leftMs - (now - this.runningSince), 0);
      this.runningSince = undefined;
    }
  }

  /** The time that is left, in milliseconds. */
  left(): number {
    return this.leftMs;
  }
}

function barClass(kind: ToastKind): string {
  switch (kind) {
    case 'info':
      return 'border-l-info';
    case 'success':
      return 'border-l-up';
    case 'warn':
      return 'border-l-warn';
    case 'error':
      return 'border-l-danger';
  }
}

function iconOf(kind: ToastKind): [IconKind, string] {
  switch (kind) {
    case 'info':
      return ['info', 'text-info'];
    case 'success':
      return ['check', 'text-up-text'];
    case 'warn':
      return ['alert', 'text-warn-text'];
    case 'error':
      return ['alert', 'text-danger-text'];
  }
}

export interface ToastHostProps {
  /**
   * Called when the user follows the link of a toast (the app used its router). Without it the
   * link is a plain `<a href>`.
   */
  onLink?: (href: string, event: MouseEvent) => void;
}

/** Renders the toast stack. Mount it once in the app shell. */
export function ToastHost(props: ToastHostProps) {
  return (
    <div
      class="fixed right-4 bottom-8 z-50 flex flex-col gap-2 w-(--toast-w) max-w-[92vw]"
      role="region"
      aria-label="Notifications"
      aria-live="polite"
    >
      <For each={toasts()}>{(t) => <ToastItem toast={t} onLink={props.onLink} />}</For>
    </div>
  );
}

function ToastItem(props: { toast: Toast; onLink?: ToastHostProps['onLink'] }) {
  const { id, kind } = props.toast;
  const countdown = Countdown.forKind(kind);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };
  const start = (pausedBefore: boolean) => {
    cancel();
    const wait = countdown.resume(Date.now(), pausedBefore);
    timer = setTimeout(() => dismissToast(id), wait);
  };
  start(false);
  onCleanup(cancel);
  // The countdown stops while the pointer is over the toast or the focus is inside it.
  let held: [boolean, boolean] = [false, false];
  const hold = (hover?: boolean, focus?: boolean) => {
    const before = held;
    held = [hover ?? before[0], focus ?? before[1]];
    const was = before[0] || before[1];
    const is = held[0] || held[1];
    if (is && !was) {
      cancel();
      countdown.pause(Date.now());
    } else if (was && !is) {
      start(true);
    }
  };
  const [icon, iconTone] = iconOf(kind);
  return (
    <div
      class={`toast-in flex items-start gap-2 px-3 py-2 bg-bg-2 border border-border border-l-[3px] rounded-md shadow-pop ${barClass(kind)}`}
      role={kind === 'error' ? 'alert' : 'status'}
      onMouseEnter={() => hold(true, undefined)}
      onMouseLeave={() => hold(false, undefined)}
      onFocusIn={() => hold(undefined, true)}
      onFocusOut={(event) => {
        // The focus can move inside the toast, for example to the dismiss button.
        const related = event.relatedTarget as Node | null;
        if (!(related && event.currentTarget.contains(related))) hold(undefined, false);
      }}
    >
      <Icon kind={icon} size={14} class={`mt-0.5 shrink-0 ${iconTone}`} />
      <div class="flex-1 min-w-0">
        <p class="break-words">{props.toast.text}</p>
        <Show when={props.toast.link}>
          {(link) => (
            <a
              href={link()[1]}
              class="text-brand-2-text hover:underline"
              onClick={(ev) => {
                if (props.onLink) {
                  ev.preventDefault();
                  props.onLink(link()[1], ev);
                }
              }}
            >
              {link()[0]}
            </a>
          )}
        </Show>
      </div>
      <IconButton icon="close" title="Dismiss" class="h-5! w-5!" onClick={() => dismissToast(id)} />
    </div>
  );
}
