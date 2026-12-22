/**
 * Modal dialog on the modal shell. Port of `components/dialog.rs`.
 *
 * The dialog keeps the focus inside, moves the focus in when it opens, and gives the focus back
 * when it closes (see `Modal`). `Esc` and a click on the backdrop close it. `Enter` clicks the
 * confirm button (a primary or danger `Button` in the footer).
 */
import type { JSX } from 'solid-js';
import { nextId } from '../lib/ids';
import { IconButton } from './Button';
import { Modal } from './Modal';

/** Selector of the confirm button of a footer. A soft-disabled button (`aria-disabled`) is not ready. */
const CONFIRM = 'button[data-confirm]:not(:disabled):not([aria-disabled="true"])';

export interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** Width in pixels. Default 520. */
  width?: number;
  footer?: JSX.Element;
  children?: JSX.Element;
}

/** A modal dialog. Show it by setting `open` to `true`. */
export function Dialog(props: DialogProps) {
  const titleId = nextId('dialog-title');
  let footerRef: HTMLElement | undefined;
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && confirms(event)) {
      const button = footerRef?.querySelector<HTMLElement>(CONFIRM);
      if (button) {
        event.preventDefault();
        event.stopPropagation();
        button.click();
      }
    }
  };
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      labelledBy={titleId}
      onKey={onKey}
      focusFirst
      class="flex flex-col max-h-full bg-bg-2 border border-glass-border rounded-lg shadow-pop overflow-hidden"
      style={`width: min(${props.width ?? 520}px, 100%)`}
    >
      <header class="flex items-center justify-between h-(--dialog-head-h) shrink-0 px-4 border-b border-border bg-glass-2">
        <h2 id={titleId} class="text-md font-semibold">
          {props.title}
        </h2>
        <IconButton icon="close" title="Close (Esc)" onClick={() => props.onClose()} />
      </header>
      <div class="flex-1 min-h-0 overflow-auto p-4">{props.children}</div>
      <footer
        ref={footerRef}
        class="flex items-center justify-end gap-2 shrink-0 px-4 py-2.5 border-t border-border bg-bg-1 empty:hidden"
      >
        {props.footer}
      </footer>
    </Modal>
  );
}

/**
 * Returns `true` when `Enter` must click the confirm button. A button, a link, a select and a
 * text area use `Enter` for themselves. A key with a modifier, during text composition, or a
 * repeated key (the press that opened the dialog) is not a confirm.
 */
export function confirms(event: KeyboardEvent): boolean {
  if (
    event.defaultPrevented ||
    event.repeat ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    event.shiftKey
  ) {
    return false;
  }
  const tag = ((event.target as Element | null)?.tagName ?? '').toUpperCase();
  return !['BUTTON', 'A', 'SELECT', 'TEXTAREA'].includes(tag);
}
