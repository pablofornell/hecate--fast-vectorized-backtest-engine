/**
 * Tooltip: a short text near a control. Port of `components/tooltip.rs`.
 *
 * One `TooltipHost` serves the whole page. It reads the attribute `data-tip` of the element under
 * the pointer or under the keyboard focus. It also takes over a native `title` attribute: it moves
 * the text to `data-tip`, so the browser does not draw a second tooltip.
 *
 * - A pointer shows the tooltip after a short delay. The keyboard focus shows it at once.
 * - A key, a click, a wheel turn and a focus change hide it. The pointer can move onto it.
 * - The host sets `aria-describedby` on the element while the tooltip is visible.
 * - Use `Tooltip` to add a tip to an element that is not a control. A disabled control cannot get
 *   the focus: give it the `reason` prop of `Button`, or wrap it in a focusable `Tooltip`.
 */
import { onCleanup, type JSX } from 'solid-js';

/** The id of the tooltip element. Elements point to it with `aria-describedby`. */
export const TIP_ID = 'app-tooltip';

const SHOW_DELAY_MS = 400;
const HIDE_DELAY_MS = 120;
/** Space between the element and the tooltip. */
export const GAP = 6;
/** Least space between the tooltip and the edge of the window. */
export const MARGIN = 8;
/** Selector of an element that has a tip. */
const OWNER = '[data-tip], [title]';

/** The box of an element, in window coordinates. */
export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Where the tooltip goes. */
export interface Placement {
  left: number;
  top: number;
  /** `true` when the tooltip is below the element. */
  below: boolean;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/**
 * Puts a tooltip of `size` `[width, height]` near `anchor`. The tooltip is centered on the
 * element. It goes below the element, or above it when there is no room below. It always stays
 * inside the window.
 */
export function place(anchor: Rect, size: [number, number], window: [number, number]): Placement {
  const [w, h] = size;
  const maxLeft = Math.max(window[0] - w - MARGIN, MARGIN);
  const left = clamp(anchor.left + anchor.width / 2 - w / 2, MARGIN, maxLeft);
  const spaceBelow = window[1] - (anchor.top + anchor.height);
  const spaceAbove = anchor.top;
  const below = spaceBelow >= h + GAP + MARGIN || spaceBelow >= spaceAbove;
  const top = below ? anchor.top + anchor.height + GAP : anchor.top - GAP - h;
  const maxTop = Math.max(window[1] - h - MARGIN, MARGIN);
  return { left, top: clamp(top, MARGIN, maxTop), below };
}

/** The element that owns the visible tooltip. */
let current: Element | undefined;
/** Counter. A timer acts only when no later event changed the counter. */
let turn = 0;
const nextTurn = () => ++turn;
const isTurn = (t: number) => turn === t;

const tipElement = () => document.getElementById(TIP_ID) as HTMLElement | null;

/** Moves a native `title` to `data-tip`. An element with no text keeps its name in `aria-label`. */
function adoptTitle(el: Element) {
  const title = el.getAttribute('title');
  if (title === null || title.trim() === '') return;
  // A `data-tip` that the page wrote wins over a title. The host marks the tips that it made.
  const explicit = !!el.getAttribute('data-tip') && !el.hasAttribute('data-tip-adopted');
  if (explicit) {
    el.removeAttribute('title');
    return;
  }
  const hasName =
    el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') || (el.textContent ?? '').trim() !== '';
  if (!hasName) el.setAttribute('aria-label', title);
  el.setAttribute('data-tip', title);
  el.setAttribute('data-tip-adopted', '');
  el.removeAttribute('title');
}

/** Returns the element with a tip at or above `target`, and its text. */
function ownerOf(target: Element): [Element, string] | undefined {
  const owner = target.closest(OWNER);
  if (!owner) return undefined;
  adoptTitle(owner);
  const text = owner.getAttribute('data-tip');
  return text && text.trim() !== '' ? [owner, text] : undefined;
}

const targetOf = (event: Event) => (event.target instanceof Element ? event.target : undefined);

function describe(owner: Element, on: boolean) {
  const tokens = (owner.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((t) => t && t !== TIP_ID);
  if (on) tokens.push(TIP_ID);
  if (tokens.length === 0) owner.removeAttribute('aria-describedby');
  else owner.setAttribute('aria-describedby', tokens.join(' '));
}

function hide() {
  nextTurn();
  const tip = tipElement();
  if (tip) tip.style.visibility = 'hidden';
  if (current) describe(current, false);
  current = undefined;
}

function show(owner: Element, text: string) {
  // The element can go away while the delay runs. A removed element has an empty box, and the
  // tooltip would show at the corner of the window.
  if (!owner.isConnected) return;
  const tip = tipElement();
  if (!tip) return;
  hide();
  tip.textContent = text;
  // Measure the tooltip at the corner. Then put it near the element.
  tip.style.visibility = 'hidden';
  tip.style.left = '0px';
  tip.style.top = '0px';
  const rect = owner.getBoundingClientRect();
  const p = place(
    { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    [tip.offsetWidth, tip.offsetHeight],
    [window.innerWidth || 1024, window.innerHeight || 768],
  );
  tip.style.left = `${p.left}px`;
  tip.style.top = `${p.top}px`;
  tip.style.visibility = 'visible';
  describe(owner, true);
  current = owner;
}

const inside = (parent: Element, node: EventTarget | null) => node instanceof Node && parent.contains(node);

/** The tooltip layer. Mount it once in the app shell. */
export function TooltipHost() {
  const listeners: [string, (event: Event) => void][] = [
    [
      'mouseover',
      (event) => {
        const target = targetOf(event);
        if (!target) return;
        const tip = tipElement();
        if (tip?.contains(target)) {
          // The pointer moved onto the tooltip. Keep it.
          nextTurn();
          return;
        }
        const found = ownerOf(target);
        if (!found) return;
        const [owner, text] = found;
        if (current === owner) {
          nextTurn();
          return;
        }
        // Another element: the old tip goes away, and the new tip comes after the delay.
        hide();
        const t = nextTurn();
        setTimeout(() => {
          // The pointer must still be on the element. A key can have moved the page.
          if (isTurn(t) && owner.matches(':hover')) show(owner, text);
        }, SHOW_DELAY_MS);
      },
    ],
    [
      'mouseout',
      (event) => {
        const target = targetOf(event);
        if (!target) return;
        const tip = tipElement();
        const fromTip = !!tip?.contains(target);
        const owner = fromTip ? current : ownerOf(target)?.[0];
        if (!owner) return;
        const related = (event as MouseEvent).relatedTarget;
        if ((tip && inside(tip, related)) || inside(owner, related)) return;
        const t = nextTurn();
        setTimeout(() => {
          if (isTurn(t)) hide();
        }, HIDE_DELAY_MS);
      },
    ],
    [
      'focusin',
      (event) => {
        const target = targetOf(event);
        // Only a keyboard focus shows the tooltip. A click on a control does not.
        if (!target || !safeMatches(target, ':focus-visible')) return;
        const found = ownerOf(target);
        if (found) show(found[0], found[1]);
      },
    ],
    ['focusout', () => hide()],
    [
      'keydown',
      (event) => {
        // Each key hides the tooltip. The key itself goes on.
        if (!['Shift', 'Control', 'Alt', 'Meta'].includes((event as KeyboardEvent).key)) hide();
      },
    ],
    ['mousedown', () => hide()],
    ['wheel', () => hide()],
    ['resize', () => hide()],
  ];
  for (const [name, handler] of listeners) window.addEventListener(name, handler);
  onCleanup(() => {
    for (const [name, handler] of listeners) window.removeEventListener(name, handler);
    hide();
  });
  return (
    <div
      id={TIP_ID}
      role="tooltip"
      class="fixed z-[80] left-0 top-0 w-max max-w-(--tooltip-max-w) px-2 py-1 rounded-sm border border-glass-border bg-bg-2 text-xs text-text-0 shadow-pop break-words"
      style={{ visibility: 'hidden' }}
    />
  );
}

function safeMatches(el: Element, selector: string): boolean {
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

export interface TooltipProps {
  text: string;
  /** Set it when the content is not a control and a keyboard user must reach the text. */
  focusable?: boolean;
  class?: string;
  children?: JSX.Element;
}

/**
 * Adds a tooltip to its content. A disabled button inside the wrapper still shows the tip,
 * because the wrapper takes the pointer.
 */
export function Tooltip(props: TooltipProps) {
  return (
    <span
      class={`inline-flex [&>button:disabled]:pointer-events-none ${props.class ?? ''}`}
      data-tip={props.text}
      tabindex={props.focusable ? '0' : undefined}
    >
      {props.children}
    </span>
  );
}
