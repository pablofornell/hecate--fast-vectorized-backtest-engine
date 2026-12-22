/**
 * Drop-down list with the look of the other menus. Port of `components/fields/select.rs`.
 *
 * The browser draws a native `<select>` list with the system style. This component draws its own
 * list. The pattern is the select-only combobox of the ARIA guide: the button keeps the focus, and
 * `aria-activedescendant` names the active option.
 *
 * Keys on the closed button: `Enter`, `Space`, `Up` and `Down` open the list. A letter selects
 * the next option that starts with it. Keys on the open list: `Up`, `Down`, `Home`, `End`,
 * `PageUp` and `PageDown` move. `Enter` and `Space` select. `Tab` selects and moves on. `Esc`
 * closes the list and keeps a dialog open.
 */
import { createEffect, createSignal, For, onCleanup, Show } from 'solid-js';
import { nextId } from '../lib/ids';
import { Icon } from './Icons';

/** Height of one option in pixels. It matches the class `h-7`. */
export const ROW_H = 28;
/** Padding of the list and its two borders in pixels. */
export const LIST_PAD = 10;
/** Highest list in pixels. It matches the token `--menu-max-h`. */
export const MAX_H = 280;
/** Space between the button and the list. */
export const GAP = 4;
/** Least space between the list and the edge of the window. */
const MARGIN = 8;
/** A pause this long (in milliseconds) ends a typed word. */
const TYPE_RESET_MS = 700;

/** Where the list goes. */
export interface SelectLayout {
  /** `true` when the list is below the button. */
  below: boolean;
  /** Distance from the top (below) or from the bottom (above) of the window. */
  offset: number;
  /** Highest size of the list. */
  maxHeight: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Decides if the list goes below or above the button. `anchor` is `[top, bottom]` of the button. */
export function layout(anchor: [number, number], rows: number, windowHeight: number): SelectLayout {
  const wanted = Math.min(rows * ROW_H + LIST_PAD, MAX_H);
  const belowRoom = windowHeight - anchor[1] - GAP - MARGIN;
  const aboveRoom = anchor[0] - GAP - MARGIN;
  if (belowRoom >= wanted || belowRoom >= aboveRoom) {
    return { below: true, offset: anchor[1] + GAP, maxHeight: clamp(belowRoom, ROW_H + LIST_PAD, MAX_H) };
  }
  return { below: false, offset: windowHeight - anchor[0] + GAP, maxHeight: clamp(aboveRoom, ROW_H + LIST_PAD, MAX_H) };
}

/** Moves the active index by `delta` and stops at the ends. */
export function step(current: number, len: number, delta: number): number {
  if (len === 0) return 0;
  return Math.min(Math.max(current + delta, 0), Math.max(len - 1, 0));
}

/**
 * Finds the option for a typed word. The search starts at the option after `current` for one
 * letter, and at `current` for a longer word. It wraps round the end.
 */
export function typeahead(labels: readonly string[], typed: string, current: number): number | undefined {
  if (labels.length === 0 || typed.trim() === '') return undefined;
  const word = typed.toLowerCase();
  const chars = [...word];
  const first = chars[0];
  // The same letter again and again cycles through the options with that letter.
  const cycle = chars.every((c) => c === first);
  const [needle, from] = cycle ? [first, current + 1] : [word, current];
  for (let k = 0; k < labels.length; k++) {
    const i = (from + k) % labels.length;
    if (labels[i].toLowerCase().startsWith(needle)) return i;
  }
  return undefined;
}

/** Calls `handler` for each `scroll`, `wheel` and `touchmove` event of the window (capture). Returns the remover. */
function listenOuter(handler: (event: Event) => void): () => void {
  const names = ['scroll', 'wheel', 'touchmove'];
  for (const name of names) window.addEventListener(name, handler, true);
  return () => names.forEach((name) => window.removeEventListener(name, handler, true));
}

export interface SelectProps {
  value: string;
  onChange: (value: string) => void;
  /** `[value, label]` pairs. */
  options: readonly (readonly [string, string])[];
  disabled?: boolean;
  class?: string;
  /** Name for a screen reader, for a list that has no field label. A `Field` names the button otherwise. */
  ariaLabel?: string;
  /** Text of the button while no option matches the value. Default `Select...`. */
  placeholder?: string;
}

/** Drop-down list (select-only combobox). */
export function Select(props: SelectProps) {
  const id = nextId('select');
  const listId = `${id}-list`;
  const optionId = (index: number) => `${id}-opt-${index}`;
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const [place, setPlace] = createSignal<SelectLayout>({ below: true, offset: 0, maxHeight: MAX_H });
  const [box, setBox] = createSignal<[number, number]>([0, 0]);
  let trigger!: HTMLButtonElement;
  let typed = { word: '', at: 0 };

  const selectedIndex = () => {
    const i = props.options.findIndex(([v]) => v === props.value);
    return i < 0 ? undefined : i;
  };
  const choose = (index: number) => {
    const option = props.options[index];
    if (option) props.onChange(option[0]);
    setOpen(false);
  };
  const openList = (start?: number) => {
    if (props.disabled || !trigger) return;
    const rect = trigger.getBoundingClientRect();
    // A click on the label text does not focus the button. The keys need the focus there.
    trigger.focus();
    setPlace(layout([rect.top, rect.bottom], props.options.length, window.innerHeight || 768));
    setBox([rect.left, rect.width]);
    setActive(start ?? selectedIndex() ?? 0);
    setOpen(true);
  };

  // Keep the active option in view.
  createEffect(() => {
    if (open()) {
      const el = document.getElementById(optionId(active()));
      el?.scrollIntoView?.({ block: 'nearest' });
    }
  });
  // Close the list when the page scrolls (outside the list).
  createEffect(() => {
    if (!open()) return;
    const stop = listenOuter((event) => {
      const list = document.getElementById(listId);
      const inside = !!list && event.target instanceof Node && list.contains(event.target);
      if (!inside) setOpen(false);
    });
    onCleanup(stop);
  });
  const onResize = () => setOpen(false);
  window.addEventListener('resize', onResize);
  onCleanup(() => window.removeEventListener('resize', onResize));

  const onKeyDown = (event: KeyboardEvent) => {
    const key = event.key;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const len = props.options.length;
    if (open()) {
      const current = active();
      const moves: Record<string, number> = {
        ArrowDown: step(current, len, 1),
        ArrowUp: step(current, len, -1),
        PageDown: step(current, len, 8),
        PageUp: step(current, len, -8),
        Home: 0,
        End: Math.max(len - 1, 0),
      };
      if (key in moves) {
        event.preventDefault();
        setActive(moves[key]);
        return;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        // The dialog must not read this `Enter` as a confirm.
        event.stopPropagation();
        choose(current);
        return;
      }
      if (key === 'Tab') {
        choose(current);
        return;
      }
      if (key === 'Escape') {
        // Close the list only. The key does not reach the dialog.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        return;
      }
    } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Enter' || key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      openList();
      return;
    }
    // A letter jumps to an option. A pause starts a new word.
    const chars = [...key];
    if (chars.length === 1 && !/[\p{Cc}\s]/u.test(key)) {
      const now = Date.now();
      const fresh = now - typed.at > TYPE_RESET_MS;
      typed = { word: fresh ? key : typed.word + key, at: now };
      const labels = props.options.map(([, l]) => l);
      const from = open() ? active() : (selectedIndex() ?? 0);
      const found = typeahead(labels, typed.word, from);
      if (found !== undefined) {
        event.preventDefault();
        if (open()) setActive(found);
        else choose(found);
      }
    }
  };

  const shown = () => props.options.find(([v]) => v === props.value)?.[1];
  return (
    <div class="relative">
      <button
        ref={trigger}
        type="button"
        role="combobox"
        class={`field-input flex items-center justify-between gap-2 text-left cursor-pointer ${props.class ?? ''}`}
        aria-haspopup="listbox"
        aria-expanded={String(open()) as 'true' | 'false'}
        aria-controls={listId}
        aria-activedescendant={open() ? optionId(active()) : undefined}
        aria-label={props.ariaLabel || undefined}
        disabled={!!props.disabled}
        onClick={() => (open() ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      >
        <span class={shown() !== undefined ? 'truncate' : 'truncate text-text-1'}>
          {shown() ?? (props.placeholder || 'Select...')}
        </span>
        <Icon kind="chevron-down" size={14} class="shrink-0 text-text-1" />
      </button>
      <Show when={open()}>
        <ul
          id={listId}
          role="listbox"
          tabindex="-1"
          class="fixed z-[60] overflow-y-auto p-1 bg-bg-2 border border-glass-border rounded-md shadow-pop select-none"
          style={{
            left: `${box()[0]}px`,
            'min-width': `${box()[1]}px`,
            'max-width': 'min(32rem, 94vw)',
            'max-height': `${place().maxHeight}px`,
            top: place().below ? `${place().offset}px` : undefined,
            bottom: place().below ? undefined : `${place().offset}px`,
          }}
          // A click inside the list must not take the focus from the button.
          onMouseDown={(ev) => ev.preventDefault()}
        >
          <For each={props.options}>
            {([v, label], index) => {
              const chosen = () => v === props.value;
              return (
                <li
                  id={optionId(index())}
                  role="option"
                  aria-selected={String(chosen()) as 'true' | 'false'}
                  class={`flex items-center gap-2 h-7 px-2 rounded-sm text-sm cursor-pointer ${active() === index() ? 'bg-bg-hover' : ''}`}
                  onMouseMove={() => {
                    if (active() !== index()) setActive(index());
                  }}
                  onClick={(ev) => {
                    // The list sits inside the `<label>` of a field. Without this, the label sends
                    // a second click to the button, and the list opens again.
                    ev.preventDefault();
                    ev.stopPropagation();
                    choose(index());
                  }}
                >
                  <span class="flex justify-center w-3.5 shrink-0 text-brand-2-text">
                    <Show when={chosen()}>
                      <Icon kind="check" size={13} />
                    </Show>
                  </span>
                  <span class="flex-1 truncate">{label}</span>
                </li>
              );
            }}
          </For>
        </ul>
      </Show>
    </div>
  );
}
