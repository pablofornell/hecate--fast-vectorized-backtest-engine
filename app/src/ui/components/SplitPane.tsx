/** Resizable split view. The user drags the handle; the size is saved in `localStorage`. Port of `components/splitter.rs`. */
import { createSignal, type JSX } from 'solid-js';
import * as storage from '../lib/storage';

/** Direction of the split: `horizontal` = first pane left; `vertical` = first pane on top. */
export type Direction = 'horizontal' | 'vertical';

/** Thickness of the drag handle in pixels. */
const HANDLE = 5;

/** Limits `size` so that both panes keep their minimum size. */
export function clampSize(size: number, container: number, minFirst: number, minSecond: number): number {
  const max = Math.max(container - minSecond - HANDLE, minFirst);
  return Math.min(Math.max(size, minFirst), max);
}

export interface SplitPaneProps {
  /** Key for `localStorage` (`helios.split.<id>`). */
  id: string;
  direction: Direction;
  /** Start size of the first pane in pixels. */
  initial: number;
  /**
   * Start size of the first pane as a share of the container, from 0 to 1. It replaces `initial`
   * until the user drags the handle; the pane then keeps its share when the window changes.
   */
  fraction?: number;
  /** Default 160. */
  minFirst?: number;
  /** Default 160. */
  minSecond?: number;
  first: JSX.Element;
  second: JSX.Element;
  class?: string;
}

/** Two panes with a draggable handle. The first pane has a fixed size; the second takes the rest. */
export function SplitPane(props: SplitPaneProps) {
  const key = `split.${props.id}`;
  const minFirst = () => props.minFirst ?? 160;
  const minSecond = () => props.minSecond ?? 160;
  const [size, setSize] = createSignal(storage.getNumber(key) ?? props.initial);
  // A pane with a share has no saved size until the user drags.
  const [shared, setShared] = createSignal(props.fraction !== undefined && storage.getNumber(key) === undefined);
  const share = () => Math.min(Math.max(props.fraction ?? 0.5, 0), 1);
  const [dragging, setDragging] = createSignal(false);
  const horizontal = () => props.direction === 'horizontal';
  let container!: HTMLDivElement;

  const onMove = (ev: PointerEvent) => {
    if (!dragging() || !container) return;
    const rect = container.getBoundingClientRect();
    const [pointer, origin, total] = horizontal()
      ? [ev.clientX, rect.left, rect.width]
      : [ev.clientY, rect.top, rect.height];
    setShared(false);
    setSize(clampSize(pointer - origin - HANDLE / 2, total, minFirst(), minSecond()));
  };

  return (
    <div ref={container} class={`flex ${horizontal() ? 'flex-row' : 'flex-col'} min-h-0 min-w-0 h-full w-full ${props.class ?? ''}`}>
      <div
        class="min-h-0 min-w-0 overflow-hidden flex flex-col"
        style={{
          flex: shared() ? `0 0 calc(${share() * 100}% - ${HANDLE / 2}px)` : `0 0 ${Math.max(size(), minFirst())}px`,
          'min-width': horizontal() ? `${minFirst()}px` : undefined,
          'min-height': horizontal() ? undefined : `${minFirst()}px`,
          'max-width': horizontal() ? `calc(100% - ${minSecond() + HANDLE}px)` : undefined,
          'max-height': horizontal() ? undefined : `calc(100% - ${minSecond() + HANDLE}px)`,
        }}
      >
        {props.first}
      </div>
      <div
        class={`${horizontal() ? 'w-(--splitter-w) shrink-0 cursor-col-resize' : 'h-(--splitter-w) shrink-0 cursor-row-resize'} group flex items-stretch justify-stretch touch-none ${dragging() ? 'bg-glass-1' : 'hover:bg-glass-2'}`}
        role="separator"
        title="Drag to resize. Double-click to reset."
        onPointerDown={(ev) => {
          setDragging(true);
          (ev.currentTarget as Element).setPointerCapture?.(ev.pointerId);
        }}
        onPointerMove={onMove}
        onPointerUp={() => {
          setDragging(false);
          // A click without a drag keeps the share.
          if (!shared()) storage.setNumber(key, size());
        }}
        onDblClick={() => {
          setSize(props.initial);
          if (props.fraction !== undefined) {
            setShared(true);
            storage.remove(key);
          } else {
            storage.setNumber(key, props.initial);
          }
        }}
      >
        <div class={`${horizontal() ? 'w-px h-full mx-auto' : 'h-px w-full my-auto'} bg-border`} />
      </div>
      <div class="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col">{props.second}</div>
    </div>
  );
}
