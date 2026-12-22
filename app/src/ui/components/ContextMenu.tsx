/**
 * Context menu: a small menu at the pointer that replaces the native menu. Port of `components/context_menu.rs`.
 *
 * `ContextMenuHost` draws the open menu once in the shell. A page calls `contextMenu.open(event,
 * items)` from an `onContextMenu` handler. `Esc`, a click outside, the wheel, a touch move, a resize
 * and a blur of the window close the menu. `ArrowUp`, `ArrowDown` and `Enter` choose an item. One
 * menu is open at a time. `blockNativeMenu` turns off the native menu in the rest of the window.
 *
 * The app kept the handle in a Leptos context and closed the menu on a route change; here the
 * handle is a module store (`contextMenu`), and the app calls `contextMenu.close()` on navigation.
 */
import { createSignal, For, onCleanup, onMount, Show } from 'solid-js';
import { Icon, type IconKind } from './Icons';

/** Space in pixels that the menu keeps from the edge of the window. */
const EDGE_MARGIN = 4;

/** An entry of a menu: an item or a separator. Build it with `MenuItem.new(...)` / `MenuItem.separator()`. */
export class MenuItem {
  label = '';
  iconKind: IconKind | undefined;
  isDanger = false;
  disabled = false;
  title = '';
  isSeparator = false;
  action: (() => void) | undefined;

  /** An item. `action` runs after the menu closed. */
  static new(label: string, action: () => void): MenuItem {
    const item = new MenuItem();
    item.label = label;
    item.action = action;
    return item;
  }

  /** A line between two groups of items. */
  static separator(): MenuItem {
    const item = new MenuItem();
    item.disabled = true;
    item.isSeparator = true;
    return item;
  }

  /** Shows an icon before the label. */
  icon(kind: IconKind): this {
    this.iconKind = kind;
    return this;
  }

  /** Draws the item in the danger color. Use it for a destructive action. */
  danger(): this {
    this.isDanger = true;
    return this;
  }

  /** Turns the item off and shows the reason as a tooltip. The item stays visible and cannot be chosen. */
  disabledBecause(reason: string): this {
    this.disabled = true;
    this.title = reason;
    return this;
  }

  /** `true` when the keyboard and the pointer can choose the item. */
  selectable(): boolean {
    return !this.isSeparator && !this.disabled;
  }
}

interface OpenMenu {
  x: number;
  y: number;
  items: MenuItem[];
}

const [openMenu, setOpenMenu] = createSignal<OpenMenu | undefined>(undefined);

/** Handle to the one menu of the window. */
export const contextMenu = {
  /** Opens a menu at the pointer of a `contextmenu` event. It replaces a menu that is open. */
  open(event: MouseEvent, items: MenuItem[]): void {
    event.preventDefault();
    event.stopPropagation();
    setOpenMenu({ x: event.clientX, y: event.clientY, items });
  },
  /** Returns `true` while a menu is open. */
  isOpen(): boolean {
    return openMenu() !== undefined;
  },
  /** Closes the menu. */
  close(): void {
    setOpenMenu(undefined);
  },
};

/** Returns the menu handle (Rust: `use_context_menu`). */
export const useContextMenu = () => contextMenu;

// ---- pure logic ----

/**
 * Moves a menu of `size` that opens at `at` so that it stays inside the window. A menu that does
 * not fit to the right of the pointer opens to its left, and the same holds below the pointer.
 */
export function clampToViewport(
  at: [number, number],
  size: [number, number],
  viewport: [number, number],
): [number, number] {
  const fit = (start: number, length: number, limit: number) => {
    const end = limit - EDGE_MARGIN;
    if (start + length <= end) return Math.max(start, EDGE_MARGIN);
    return Math.max(Math.min(Math.max(start - length, EDGE_MARGIN), end - length), EDGE_MARGIN);
  };
  return [fit(at[0], size[0], viewport[0]), fit(at[1], size[1], viewport[1])];
}

/**
 * Returns the item that an arrow key moves to. Items that cannot be chosen are skipped. The move
 * wraps around. Returns `undefined` when no entry can be chosen.
 */
export function stepActive(selectable: readonly boolean[], current: number | undefined, forward: boolean): number | undefined {
  const count = selectable.length;
  if (count === 0) return undefined;
  const start = current ?? (forward ? count - 1 : 0);
  for (let offset = 1; offset <= count; offset++) {
    const i = forward ? (start + offset) % count : (start + count - offset) % count;
    if (selectable[i]) return i;
  }
  return undefined;
}

/** Returns `true` when the native menu must stay for this target: a field with text to edit. */
export function isEditable(tag: string, inputType: string, contentEditable: boolean): boolean {
  if (contentEditable) return true;
  switch (tag.toUpperCase()) {
    case 'TEXTAREA':
      return true;
    case 'INPUT':
      return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].includes(
        inputType.toLowerCase(),
      );
    default:
      return false;
  }
}

function targetIsEditable(event: MouseEvent): boolean {
  const el = event.target;
  if (!(el instanceof HTMLElement)) return false;
  return isEditable(el.tagName, el instanceof HTMLInputElement ? el.type : '', el.isContentEditable);
}

/** Turns off the native menu of the window. A text field keeps it for copy and paste. Returns the remover. */
export function blockNativeMenu(): () => void {
  const handler = (event: MouseEvent) => {
    if (!targetIsEditable(event)) event.preventDefault();
  };
  window.addEventListener('contextmenu', handler);
  return () => window.removeEventListener('contextmenu', handler);
}

// ---- view ----

/** Draws the open menu. Mount it once in the app shell. */
export function ContextMenuHost() {
  return <Show when={openMenu()} keyed>{(open) => <MenuView open={open} />}</Show>;
}

function MenuView(props: { open: OpenMenu }) {
  const open = props.open;
  let root!: HTMLDivElement;
  const [position, setPosition] = createSignal<[number, number]>([open.x, open.y]);
  // The menu is hidden until it is measured, so that it never shows at an unclamped place.
  const [measured, setMeasured] = createSignal(false);
  const [active, setActive] = createSignal<number | undefined>(undefined);
  const selectable = open.items.map((item) => item.selectable());

  onMount(() => {
    const rect = root.getBoundingClientRect();
    setPosition(
      clampToViewport(
        [open.x, open.y],
        [rect.width, rect.height],
        [window.innerWidth || Number.MAX_VALUE, window.innerHeight || Number.MAX_VALUE],
      ),
    );
    setMeasured(true);
  });

  const choose = (index: number) => {
    const action = open.items[index]?.action;
    contextMenu.close();
    action?.();
  };

  const onKey = (event: KeyboardEvent) => {
    switch (event.key) {
      case 'Escape':
        event.stopImmediatePropagation();
        contextMenu.close();
        break;
      case 'ArrowDown':
      case 'ArrowUp':
        event.preventDefault();
        setActive((a) => stepActive(selectable, a, event.key === 'ArrowDown'));
        break;
      case 'Enter': {
        event.preventDefault();
        event.stopImmediatePropagation();
        const index = active();
        if (index !== undefined) choose(index);
        break;
      }
      case 'Tab':
        contextMenu.close();
        break;
    }
  };
  const onOutside = (event: MouseEvent) => {
    if (!(event.target instanceof Node && root.contains(event.target))) contextMenu.close();
  };
  const close = () => contextMenu.close();
  window.addEventListener('keydown', onKey);
  window.addEventListener('mousedown', onOutside);
  window.addEventListener('blur', close);
  window.addEventListener('resize', close);
  // Only a move of the user closes the menu. A `scroll` that the app makes itself must not.
  window.addEventListener('wheel', close, true);
  window.addEventListener('touchmove', close, true);
  onCleanup(() => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('mousedown', onOutside);
    window.removeEventListener('blur', close);
    window.removeEventListener('resize', close);
    window.removeEventListener('wheel', close, true);
    window.removeEventListener('touchmove', close, true);
  });

  return (
    <div
      ref={root}
      role="menu"
      class="fixed z-[60] min-w-48 max-w-80 py-1 bg-bg-2 border border-glass-border rounded-md shadow-pop select-none"
      style={{ left: `${position()[0]}px`, top: `${position()[1]}px`, visibility: measured() ? 'visible' : 'hidden' }}
      onContextMenu={(ev) => ev.preventDefault()}
    >
      <For each={open.items}>
        {(item, i) => (
          <Show
            when={!item.isSeparator}
            fallback={<div role="separator" class="my-1 border-t border-border" />}
          >
            <button
              type="button"
              role="menuitem"
              tabindex="-1"
              class={`flex items-center gap-2.5 w-full px-3 h-7 text-left text-sm ${item.isDanger ? 'text-danger-text' : 'text-text-0'} ${
                item.disabled ? 'opacity-40 cursor-not-allowed' : active() === i() ? 'bg-bg-hover' : ''
              }`}
              title={item.title || undefined}
              aria-disabled={item.disabled ? 'true' : undefined}
              onMouseDown={(ev) => ev.preventDefault()}
              onMouseMove={() => {
                if (!item.disabled) setActive(i());
              }}
              onClick={() => {
                if (!item.disabled) choose(i());
              }}
            >
              <Show when={item.iconKind}>{(kind) => <Icon kind={kind()} size={14} class="text-text-1" />}</Show>
              <span class="flex-1 truncate">{item.label}</span>
            </button>
          </Show>
        )}
      </For>
    </div>
  );
}
