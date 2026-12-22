/**
 * Modal shell: a window in the center of the screen above a dimmed backdrop. Port of `components/modal.rs`.
 *
 * The shell joins the modal stack, so one `Esc` closes only the top modal. It keeps the focus
 * inside the window (`Tab` goes round), and it gives the focus back to the control that opened
 * the modal when the modal closes. A click on the backdrop closes it.
 */
import { onCleanup, Show, type JSX } from 'solid-js';
import * as modalStack from './modalStack';

/** Elements that `Tab` can reach. */
const FOCUSABLE =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** The element that had the focus when a modal opened, by modal number. */
const RETURN_TO = new Map<number, HTMLElement>();

/** Returns the visible elements of `root` that `Tab` can reach, in tab order. */
function focusable(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
}

const byId = (id: string): HTMLElement | null => (id ? (document.getElementById(id) as HTMLElement | null) : null);

/** Keeps `Tab` and `Shift+Tab` inside `root`. */
function trapTab(event: KeyboardEvent, root: HTMLElement, home: string) {
  const items = focusable(root);
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  const inside = !!active && root.contains(active);
  if (!inside) {
    // The focus is outside, for example on the page after a control went away.
    event.preventDefault();
    const target = byId(home);
    (target && root.contains(target) ? target : first).focus();
  } else if (event.shiftKey && (active === first || active === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Moves the focus into a window that has just opened: to the element with `data-autofocus`, else
 * to the first field of the body (a text input, a text area or a select), else to the window. A
 * button never gets the focus here, because `Enter` on a button does not confirm the dialog.
 */
function focusInto(root: HTMLElement) {
  const active = document.activeElement;
  if (active && active !== root && root.contains(active)) return;
  const marked = root.querySelector<HTMLElement>('[data-autofocus]');
  const target =
    marked ??
    focusable(root).find((el) => {
      const field = el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.getAttribute('role') === 'combobox';
      return field && !el.closest('header, footer');
    });
  (target ?? root).focus();
}

/**
 * Moves the focus to the home control when the focus is lost (a focused control went away and
 * the browser moved the focus to the body). A focus on another control stays.
 */
function recoverFocus(root: HTMLElement, home: string, toRoot: boolean) {
  setTimeout(() => {
    const a = document.activeElement;
    const lost = !a || a.tagName === 'BODY' || a.tagName === 'HTML' || a === root;
    if (!lost || !root.isConnected) return;
    if (toRoot) {
      // A dialog keeps the focus on the window. A header button must not take it.
      root.focus();
      return;
    }
    const h = byId(home);
    const target = h && root.contains(h) ? h : focusable(root)[0];
    target?.focus();
  }, 0);
}

/**
 * Gives the focus back after a modal closed: to the element with id `returnId`, else to the
 * element that had the focus before. Waits one tick, and does nothing when another control
 * already has the focus (for example the field of the next modal).
 */
export function restoreFocus(modal: number, returnId: string) {
  const previous = RETURN_TO.get(modal);
  RETURN_TO.delete(modal);
  setTimeout(() => {
    const a = document.activeElement;
    const free = !a || a.tagName === 'BODY' || a.tagName === 'HTML';
    if (!free) return;
    const target = byId(returnId) ?? previous;
    target?.focus();
  }, 0);
}

/** Remembers the element that has the focus now, for `restoreFocus` of the modal `modal`. */
export function rememberFocus(modal: number) {
  const active = document.activeElement;
  if (active instanceof HTMLElement) RETURN_TO.set(modal, active);
}

export interface ModalProps {
  /** Show the modal. */
  open: boolean;
  /** Called when the modal asks to close (Esc, backdrop click). */
  onClose: () => void;
  /** Name of the window. A modal with a visible title sets `labelledBy` instead. */
  label?: string;
  labelledBy?: string;
  /** Id of the control that gets the focus when the modal closes. */
  returnFocus?: string;
  /** Id of the control that gets the focus when the focus is lost inside the modal. */
  home?: string;
  /** Runs first on `Esc`. Return `true` when it used the key (the modal stays open). */
  onEscape?: () => boolean;
  /** Gets each key (not `Tab` and not `Esc`) while the modal is the top one. */
  onKey?: (event: KeyboardEvent) => void;
  /** Dialog mode: move the focus into the window when it opens; a lost focus goes to the window. */
  focusFirst?: boolean;
  class?: string;
  /** Inline style of the window, for example a width. */
  style?: string | JSX.CSSProperties;
  children?: JSX.Element;
}

/** A modal window. Show it by setting `open` to `true`. */
export function Modal(props: ModalProps) {
  return (
    <Show when={props.open}>
      <ModalWindow {...props} />
    </Show>
  );
}

function ModalWindow(props: ModalProps) {
  let root!: HTMLDivElement;
  const id = modalStack.push();
  rememberFocus(id);
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Tab' && modalStack.isTop(id) && root) {
      // The listener is on the window, so it also sees a `Tab` that starts from the page body
      // after the focus was lost.
      trapTab(event, root, props.home ?? '');
      return;
    }
    if (event.key !== 'Escape') {
      if (modalStack.isTop(id) && !event.defaultPrevented) props.onKey?.(event);
      return;
    }
    if (event.defaultPrevented || !modalStack.isTop(id) || !props.open) return;
    // Mark the key as used, so that no other Esc listener acts on it.
    event.preventDefault();
    if (props.onEscape?.()) return;
    props.onClose();
  };
  window.addEventListener('keydown', onKeydown);
  onCleanup(() => {
    window.removeEventListener('keydown', onKeydown);
    modalStack.remove(id);
    restoreFocus(id, props.returnFocus ?? '');
  });
  if (props.focusFirst) {
    // Wait one tick, so that the window exists and the controls inside are drawn.
    setTimeout(() => root && focusInto(root), 0);
  }
  return (
    <div
      class="modal-backdrop fixed inset-0 z-50 flex items-center justify-center bg-overlay p-3"
      onMouseDown={(ev) => {
        if (ev.target === ev.currentTarget) props.onClose();
      }}
    >
      <div
        ref={root}
        class={`modal-pop ${props.class ?? ''}`}
        style={props.style}
        role="dialog"
        aria-modal="true"
        aria-label={props.label || undefined}
        aria-labelledby={props.labelledBy || undefined}
        tabindex="-1"
        onFocusOut={(ev) => {
          // `relatedTarget` is empty when the focused control goes away.
          if (ev.relatedTarget === null) recoverFocus(root, props.home ?? '', !!props.focusFirst);
        }}
      >
        {props.children}
      </div>
    </div>
  );
}
