/**
 * Virtual table: renders only the rows in view. Port of `components/virtual_table.rs`.
 *
 * The rows have a fixed height. A tall spacer gives the scroll bar its size. The table renders the
 * rows in the visible window plus an overscan, and moves them with one transform. The header is
 * sticky. A table with 100 000 rows keeps about 40 rows in the DOM.
 *
 * The scroll area takes the keyboard focus. Up, Down, Page Up, Page Down, Home and End move the
 * selection. Enter activates the selected row. Each header has `aria-sort`.
 *
 * FVBE changes (see ../SOURCE.md): a host can take the header click (`onHeaderClick`, for a sort in
 * the backend), a cell can render its own content (`Cell.node`) and a tip, a double click activates
 * a row (`onRowActivate`), `reveal` scrolls a row into view, `onRowContext` opens a menu, headers
 * have a tip, and the grid can have an id and a label.
 */
import { createEffect, createMemo, createSignal, For, Index, on, onCleanup, onMount, Show, type JSX } from 'solid-js';
import { observeSize } from '../lib/resize';
import { DEFAULT_OVERSCAN, navTarget, scrollToShow, totalHeight, visibleRange } from '../lib/vwindow';
import { Icon } from './Icons';
import { Skeleton, SkeletonTable } from './Skeleton';
import { toneTextClass, type Tone } from './tone';

/** Height of a row in pixels. It must match the token `--row-h`, because the window math needs pixels. */
export const ROW_H = 24;

/** Text alignment of a column: `left` for text, `right` for numbers. */
export type Align = 'left' | 'right';

/** A column of a virtual table. */
export interface Column {
  /** Title in the header. */
  title: string;
  /** Minimum width in pixels. Extra width goes to the columns in proportion to this value. */
  width: number;
  align: Align;
  /** `true` when a click on the header sorts the column. */
  sortable: boolean;
  /** Tip of the header: what the column means. */
  tip?: string;
}

/** Column constructors (Rust: `Column::text`, `Column::number`). */
export const Column = {
  /** A left aligned text column. */
  text: (title: string, width: number): Column => ({ title, width, align: 'left', sortable: true }),
  /** A right aligned number column. */
  number: (title: string, width: number): Column => ({ title, width, align: 'right', sortable: true }),
};

/** One cell: text and color. */
export interface Cell {
  text: string;
  tone: Tone;
  /** Own content in place of the text (the text stays the accessible value). */
  node?: () => JSX.Element;
  tip?: string;
}

/** Cell constructors (Rust: `Cell::plain`, `Cell::toned`). */
export const Cell = {
  plain: (text: string): Cell => ({ text, tone: 'neutral' }),
  toned: (text: string, tone: Tone): Cell => ({ text, tone }),
};

/** The sorted column and the direction (`true` is descending), or `undefined` for no sort. */
export type SortState = [column: number, descending: boolean] | undefined;

/** Returns the CSS `grid-template-columns` value for the columns. */
export const gridTemplate = (columns: readonly Column[]): string =>
  columns.map((c) => `minmax(${c.width}px, ${c.width}fr)`).join(' ');

/** Returns the minimum width of the table in pixels. */
export const minWidth = (columns: readonly Column[]): number => columns.reduce((s, c) => s + c.width, 0) + 16;

/** Next sort state after a click on header `index`: ascending, then descending, then none. */
export function nextSort(sort: SortState, index: number): SortState {
  if (sort && sort[0] === index) return sort[1] ? undefined : [index, true];
  return [index, false];
}

export interface VirtualTableProps {
  columns: readonly Column[];
  /** Number of rows. */
  total: number;
  /** Returns the cells of a display row, or `undefined` while the row loads. Reactive. */
  row: (index: number) => Cell[] | undefined;
  sort: SortState;
  onSort: (sort: SortState) => void;
  /** Receives the window `[start, end)` of rendered rows each time the window changes. */
  onRange?: (range: [number, number]) => void;
  /** Row height in pixels. Default `ROW_H`. */
  rowH?: number;
  /** Default `No rows.` */
  emptyText?: string;
  /** Receives the row when the user clicks it or presses Enter on it. */
  onRowClick?: (row: number) => void;
  /** Receives the display row when a navigation key moves the selection. */
  onSelect?: (row: number) => void;
  selected?: number;
  /** `true` while the first rows load. The table shows gray rows, not the empty text. */
  loading?: boolean;
  /** Takes the header click instead of the built-in sort cycle. */
  onHeaderClick?: (column: number) => void;
  /** Receives the row on a double click and on Enter. Without it, `onRowClick` gets Enter. */
  onRowActivate?: (row: number) => void;
  /** Receives the row and the event of a right click. */
  onRowContext?: (row: number, event: MouseEvent) => void;
  /** Scrolls this row into view when the value changes. */
  reveal?: number;
  /** Content in place of the empty text, for example a message with an action. */
  empty?: JSX.Element;
  id?: string;
  label?: string;
}

/** A table that renders only the visible rows. */
export function VirtualTable(props: VirtualTableProps) {
  let scroller!: HTMLDivElement;
  const rowH = () => props.rowH ?? ROW_H;
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportH, setViewportH] = createSignal(400);
  const template = () => gridTemplate(props.columns);

  // Watch the size of the scroll area.
  onMount(() => {
    setViewportH(scroller.clientHeight);
    const stop = observeSize(scroller, (_, h) => setViewportH(h));
    onCleanup(() => stop?.());
  });

  const window = createMemo(
    () => visibleRange(scrollTop(), viewportH(), rowH(), props.total, DEFAULT_OVERSCAN),
    undefined,
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  );
  createEffect(() => props.onRange?.(window()));
  // Return to the top when the sort changes.
  createEffect(
    on(
      () => props.sort,
      () => {
        if (scroller) scroller.scrollTop = 0;
      },
      { defer: true },
    ),
  );
  const indexes = createMemo(() => {
    const [start, end] = window();
    return Array.from({ length: end - start }, (_, i) => start + i);
  });

  // Height of the sticky header in pixels.
  const headerH = () => rowH() + 4;
  const onKeyDown = (event: KeyboardEvent) => {
    const key = event.key;
    if (key === 'Enter') {
      const activate = props.onRowActivate ?? props.onRowClick;
      if (props.selected !== undefined && activate) {
        event.preventDefault();
        activate(props.selected);
      }
      return;
    }
    const pageRows = Math.max(Math.floor((viewportH() - headerH()) / rowH()), 0);
    const target = navTarget(key, props.selected, props.total, Math.max(pageRows - 1, 0));
    if (target === undefined) return;
    // The keys scroll the area by default. The table moves the view itself.
    event.preventDefault();
    props.onSelect?.(target);
    scroller.scrollTop = scrollToShow(scroller.scrollTop, scroller.clientHeight, rowH(), headerH(), target);
  };

  createEffect(
    on(
      () => props.reveal,
      (row) => {
        if (row === undefined || !scroller) return;
        scroller.scrollTop = scrollToShow(scroller.scrollTop, scroller.clientHeight, rowH(), headerH(), row);
      },
    ),
  );

  return (
    <div
      ref={scroller}
      id={props.id}
      class="relative flex-1 min-h-0 overflow-auto bg-bg-1"
      tabindex="0"
      role="grid"
      aria-label={props.label}
      aria-rowcount={props.total + 1}
      onKeyDown={onKeyDown}
      onScroll={() => setScrollTop(scroller.scrollTop)}
    >
      <div style={{ 'min-width': `${minWidth(props.columns)}px` }}>
        <div
          role="row"
          class="sticky top-0 z-10 grid bg-bg-2 border-b border-border"
          style={{ 'grid-template-columns': template(), height: `${headerH()}px` }}
        >
          <For each={props.columns}>
            {(col, index) => {
              const sorted = () => (props.sort && props.sort[0] === index() ? props.sort : undefined);
              return (
                <div
                  role="columnheader"
                  class="min-w-0"
                  aria-sort={sorted() ? (sorted()![1] ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    type="button"
                    class={`flex items-center gap-1 px-2 w-full h-full text-xs font-semibold uppercase tracking-wide text-text-1 select-none ${
                      col.align === 'right' ? 'justify-end text-right' : 'justify-start'
                    } ${col.sortable ? 'hover:text-text-0 cursor-pointer' : 'cursor-default'}`}
                    data-tip={col.tip}
                    onClick={() => {
                      if (!col.sortable) return;
                      if (props.onHeaderClick) props.onHeaderClick(index());
                      else props.onSort(nextSort(props.sort, index()));
                    }}
                  >
                    <span class="truncate">{col.title}</span>
                    <Show when={sorted()}>
                      {(s) => <Icon kind={s()[1] ? 'arrow-down' : 'arrow-up'} size={11} class="text-brand-2-text" />}
                    </Show>
                  </button>
                </div>
              );
            }}
          </For>
        </div>
        <div class="relative" style={{ height: `${totalHeight(props.total, rowH())}px` }}>
          <div class="absolute left-0 right-0 top-0" style={{ transform: `translateY(${window()[0] * rowH()}px)` }}>
            <For each={indexes()}>
              {(index) => (
                <div
                  role="row"
                  aria-rowindex={index + 2}
                  aria-selected={String(props.selected === index) as 'true' | 'false'}
                  class={
                    props.selected === index
                      ? 'vt-row row-selected grid items-center border-b border-border/40 cursor-default'
                      : 'vt-row grid items-center border-b border-border/40 cursor-default'
                  }
                  style={{ 'grid-template-columns': template(), height: `${rowH()}px` }}
                  onClick={() => props.onRowClick?.(index)}
                  onDblClick={() => props.onRowActivate?.(index)}
                  onContextMenu={(event) => {
                    if (!props.onRowContext) return;
                    event.preventDefault();
                    props.onRowClick?.(index);
                    props.onRowContext(index, event);
                  }}
                >
                  <Show when={props.row(index)} fallback={<Skeleton class="mx-2 h-3 w-24" />}>
                    {(cells) => (
                      <Index each={cells()}>
                        {(cell, c) => (
                          <span
                            role="gridcell"
                            class={`px-2 truncate ${props.columns[c]?.align === 'right' ? 'text-right' : 'text-left'} ${toneTextClass(cell().tone)}`}
                            data-tip={cell().tip}
                          >
                            <Show when={cell().node} fallback={cell().text}>
                              {(node) => (
                                <>
                                  <span class="sr-only">{cell().text}</span>
                                  {node()()}
                                </>
                              )}
                            </Show>
                          </span>
                        )}
                      </Index>
                    )}
                  </Show>
                </div>
              )}
            </For>
          </div>
        </div>
        <Show when={props.loading}>
          <SkeletonTable label="Loading the rows" rows={6} columns={5} />
        </Show>
        <Show when={props.total === 0 && !props.loading}>
          <Show when={props.empty} fallback={<p class="px-3 py-6 text-center text-text-1">{props.emptyText || 'No rows.'}</p>}>
            {props.empty}
          </Show>
        </Show>
      </div>
    </div>
  );
}
