/** Button of the design system. Ghost by default. Port of `components/button.rs`. */
import { Show, splitProps, type JSX } from 'solid-js';
import { Icon, type IconKind } from './Icons';

/** Look of a button. */
export type Variant = 'ghost' | 'primary' | 'danger' | 'outline';

export const VARIANTS: readonly Variant[] = ['ghost', 'primary', 'danger', 'outline'];

const BASE =
  'inline-flex items-center justify-center gap-1.5 rounded-sm border text-sm font-medium whitespace-nowrap select-none disabled:opacity-40 disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:cursor-not-allowed';

function variantClass(variant: Variant): string {
  switch (variant) {
    case 'ghost':
      return 'border-transparent bg-transparent text-text-0 not-aria-disabled:hover:bg-bg-hover';
    case 'primary':
      return 'border-accent bg-accent text-on-accent not-aria-disabled:hover:opacity-90';
    case 'danger':
      return 'border-danger bg-danger text-on-danger not-aria-disabled:hover:opacity-90';
    case 'outline':
      return 'border-border bg-transparent text-text-0 not-aria-disabled:hover:bg-bg-hover';
  }
}

/** A soft-disabled button ignores the click before the page handler sees it. */
function guard(soft: () => boolean, handler: unknown) {
  return (ev: MouseEvent) => {
    if (soft()) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      return;
    }
    if (typeof handler === 'function') (handler as (e: MouseEvent) => void)(ev);
    else if (Array.isArray(handler)) (handler[0] as (d: unknown, e: MouseEvent) => void)(handler[1], ev);
  };
}

type NativeButton = Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'title' | 'class' | 'type'>;

export interface ButtonProps extends NativeButton {
  variant?: Variant;
  icon?: IconKind;
  /** Use a smaller button. */
  small?: boolean;
  disabled?: boolean;
  /** Why the button is disabled. Empty means no reason. */
  reason?: string;
  /** Short tip. The tooltip layer shows it on hover and on keyboard focus. */
  title?: string;
  class?: string;
  /** Keep `Enter` in a dialog from clicking this primary or danger button. */
  noConfirm?: boolean;
  children?: JSX.Element;
}

/**
 * A button. `reason` tells why the button is disabled: while `disabled` is `true` and `reason`
 * has text, the button stays reachable with the keyboard, shows the reason as a tip, and ignores clicks.
 */
export function Button(props: ButtonProps) {
  const [local, rest] = splitProps(props, [
    'variant',
    'icon',
    'small',
    'disabled',
    'reason',
    'title',
    'class',
    'noConfirm',
    'children',
    'onClick',
  ]);
  const variant = () => local.variant ?? 'ghost';
  const size = () => (local.small ? 'h-(--button-sm-h) px-2' : 'h-(--button-h) px-2.5');
  // `Enter` in a dialog clicks the confirm button of its footer. See `Dialog`.
  const confirm = () => !local.noConfirm && (variant() === 'primary' || variant() === 'danger');
  // A button with a reason is not `disabled`, so the keyboard and the pointer still reach it.
  const soft = () => !!local.disabled && !!local.reason;
  return (
    <button
      {...rest}
      type="button"
      class={`${BASE} ${size()} ${variantClass(variant())} ${local.class ?? ''}`}
      title={soft() ? undefined : local.title || undefined}
      data-confirm={confirm() ? '' : undefined}
      data-tip={soft() ? local.reason : undefined}
      aria-disabled={soft() ? 'true' : undefined}
      disabled={!!local.disabled && !soft()}
      onClick={guard(soft, local.onClick)}
    >
      <Show when={local.icon}>{(kind) => <Icon kind={kind()} size={14} />}</Show>
      {local.children}
    </button>
  );
}

export interface IconButtonProps extends NativeButton {
  /** The icon. Changing it keeps the focus on the button. */
  icon: IconKind;
  /** Name and tip of the button. */
  title: string;
  variant?: Variant;
  disabled?: boolean;
  /** Why the button is disabled. Empty means no reason. */
  reason?: string;
  class?: string;
}

/** A square button with an icon only. `reason` works as in `Button`. */
export function IconButton(props: IconButtonProps) {
  const [local, rest] = splitProps(props, ['icon', 'title', 'variant', 'disabled', 'reason', 'class', 'onClick']);
  const soft = () => !!local.disabled && !!local.reason;
  return (
    <button
      {...rest}
      type="button"
      class={`${BASE} h-(--button-h) w-(--button-h) ${variantClass(local.variant ?? 'ghost')} ${local.class ?? ''}`}
      data-tip={soft() ? local.reason : local.title}
      aria-label={local.title}
      aria-disabled={soft() ? 'true' : undefined}
      disabled={!!local.disabled && !soft()}
      onClick={guard(soft, local.onClick)}
    >
      <Icon kind={local.icon} size={16} />
    </button>
  );
}
