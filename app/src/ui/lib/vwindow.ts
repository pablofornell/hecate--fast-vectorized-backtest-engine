/**
 * Math for the virtual table: visible row window, page loading and sorting. Port of `src/vwindow.rs`.
 *
 * All functions are pure. The virtual table renders only the rows in the window.
 */

/** Rows rendered above and below the visible area. */
export const DEFAULT_OVERSCAN = 8;

/** Returns the half-open range `[start, end)` of rows to render. */
export function visibleRange(
  scrollTop: number,
  viewportH: number,
  rowH: number,
  total: number,
  overscan: number,
): [number, number] {
  if (total === 0 || rowH <= 0) return [0, 0];
  const first = Math.floor(Math.max(scrollTop, 0) / rowH);
  const visible = Math.ceil(Math.max(viewportH, 0) / rowH) + 1;
  const start = Math.min(Math.max(first - overscan, 0), total);
  const end = Math.min(first + visible + overscan, total);
  return [start, Math.max(end, start)];
}

/** Returns the total height of the scrollable content in pixels. */
export const totalHeight = (total: number, rowH: number): number => total * rowH;

/** Returns the page index that holds a row. */
export const pageOf = (row: number, pageSize: number): number => Math.floor(row / Math.max(pageSize, 1));

/** Returns the indexes of pages that cover `[start, end)` and are not loaded yet. */
export function missingPages(start: number, end: number, pageSize: number, isLoaded: (page: number) => boolean): number[] {
  if (end <= start) return [];
  const out: number[] = [];
  for (let page = pageOf(start, pageSize); page <= pageOf(end - 1, pageSize); page++) {
    if (!isLoaded(page)) out.push(page);
  }
  return out;
}

/**
 * Returns the display row to select after a navigation key, or `undefined` for a key that does
 * not move the selection or for an empty table. `pageRows` is the number of rows in one page.
 */
export function navTarget(key: string, current: number | undefined, total: number, pageRows: number): number | undefined {
  if (total === 0) return undefined;
  const last = total - 1;
  const cur = current === undefined ? undefined : Math.min(current, last);
  const page = Math.max(pageRows, 1);
  switch (key) {
    case 'ArrowDown':
      return cur === undefined ? 0 : Math.min(cur + 1, last);
    case 'ArrowUp':
      return cur === undefined ? 0 : Math.max(cur - 1, 0);
    case 'PageDown':
      return cur === undefined ? 0 : Math.min(cur + page, last);
    case 'PageUp':
      return cur === undefined ? 0 : Math.max(cur - page, 0);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return undefined;
  }
}

/** Returns the scroll position that shows a row under the sticky header. Unchanged when the row is in view. */
export function scrollToShow(scrollTop: number, viewportH: number, rowH: number, headerH: number, row: number): number {
  const rowTop = row * rowH;
  const rowBottom = headerH + (row + 1) * rowH;
  if (scrollTop > rowTop) return rowTop;
  if (scrollTop + viewportH < rowBottom) return Math.max(rowBottom - viewportH, 0);
  return scrollTop;
}

/** Returns the inverse of a row order: for each source row, its display row. */
export function invertOrder(order: ArrayLike<number>): Uint32Array {
  const inverse = new Uint32Array(order.length);
  for (let display = 0; display < order.length; display++) inverse[order[display]] = display;
  return inverse;
}

/** Sort key of one cell: missing (always last), a number or a text. */
export type SortKey = { kind: 'none' } | { kind: 'num'; value: number } | { kind: 'text'; value: string };

export const SortKey = {
  none: { kind: 'none' } as SortKey,
  num: (value: number): SortKey => ({ kind: 'num', value }),
  text: (value: string): SortKey => ({ kind: 'text', value }),
};

/** Rust `f64::total_cmp` for the finite values that reach it (and -0 < +0). */
function totalCmp(a: number, b: number): number {
  if (a < b) return -1;
  if (a > b) return 1;
  if (a === 0 && b === 0) return Object.is(a, -0) === Object.is(b, -0) ? 0 : Object.is(a, -0) ? -1 : 1;
  return 0;
}

/** Compares two keys in ascending order. A missing key is greater than any value; numbers come before texts. */
export function cmpAsc(a: SortKey, b: SortKey): number {
  if (a.kind === 'none') return b.kind === 'none' ? 0 : 1;
  if (b.kind === 'none') return -1;
  if (a.kind === 'num' && b.kind === 'num') return totalCmp(a.value, b.value);
  if (a.kind === 'text' && b.kind === 'text') return a.value < b.value ? -1 : a.value > b.value ? 1 : 0;
  return a.kind === 'num' ? -1 : 1;
}

/** Returns the row order that sorts `len` rows by a key. Stable; a missing key stays last in both directions. */
export function sortedOrder(len: number, key: (index: number) => SortKey, descending: boolean): Uint32Array {
  // A number that is not finite counts as missing, so NaN does not lead a descending sort.
  const keys: SortKey[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const k = key(i);
    keys[i] = k.kind === 'num' && !Number.isFinite(k.value) ? SortKey.none : k;
  }
  const order = Array.from({ length: len }, (_, i) => i);
  order.sort((a, b) => {
    const [ka, kb] = [keys[a], keys[b]];
    if (ka.kind === 'none' && kb.kind === 'none') return 0;
    if (ka.kind === 'none') return 1;
    if (kb.kind === 'none') return -1;
    return descending ? cmpAsc(kb, ka) : cmpAsc(ka, kb);
  });
  return Uint32Array.from(order);
}
