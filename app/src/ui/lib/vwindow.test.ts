// Port of the `#[cfg(test)]` cases of `src/vwindow.rs`.
import { describe, expect, it } from 'vitest';
import { invertOrder, missingPages, navTarget, scrollToShow, SortKey, sortedOrder, totalHeight, visibleRange } from './vwindow';

const arr = (a: Uint32Array) => Array.from(a);

describe('vwindow', () => {
  it('window at top', () => {
    expect(visibleRange(0, 240, 24, 100_000, 8)).toEqual([0, 19]);
  });
  it('window in middle has overscan', () => {
    const [start, end] = visibleRange(2400, 240, 24, 100_000, 8);
    expect(start).toBe(92);
    expect(end).toBe(100 + 11 + 8);
    expect(end - start).toBeLessThan(40);
  });
  it('window clamps at end', () => {
    const [start, end] = visibleRange(24 * 99_990, 240, 24, 100_000, 8);
    expect(end).toBe(100_000);
    expect(start).toBeLessThan(end);
  });
  it('window of empty table', () => {
    expect(visibleRange(500, 240, 24, 0, 8)).toEqual([0, 0]);
  });
  it('window beyond end is empty', () => {
    const [start, end] = visibleRange(1e9, 240, 24, 10, 8);
    expect(start <= end && end <= 10).toBe(true);
  });
  it('height is exact', () => {
    expect(totalHeight(100_000, 24)).toBe(2_400_000);
  });
  it('missing pages skip loaded', () => {
    expect(missingPages(450, 1_250, 500, (p) => p === 1)).toEqual([0, 2]);
    expect(missingPages(10, 10, 500, () => false)).toEqual([]);
  });
  it('sort is stable and none last', () => {
    const data = [3, undefined, 1, 3, 2];
    const key = (i: number) => (data[i] === undefined ? SortKey.none : SortKey.num(data[i]!));
    expect(arr(sortedOrder(5, key, false))).toEqual([2, 4, 0, 3, 1]);
    expect(arr(sortedOrder(5, key, true))).toEqual([0, 3, 4, 2, 1]);
  });
  it('non finite numbers sort last in both directions', () => {
    const data = [1, NaN, 3, Infinity];
    const key = (i: number) => SortKey.num(data[i]);
    expect(arr(sortedOrder(4, key, false))).toEqual([0, 2, 1, 3]);
    expect(arr(sortedOrder(4, key, true))).toEqual([2, 0, 1, 3]);
  });
  it('text sort', () => {
    const data = ['b', 'a', 'c'];
    expect(arr(sortedOrder(3, (i) => SortKey.text(data[i]), false))).toEqual([1, 0, 2]);
  });
  it('keys move the selection', () => {
    expect(navTarget('ArrowDown', undefined, 10, 5)).toBe(0);
    expect(navTarget('ArrowDown', 3, 10, 5)).toBe(4);
    expect(navTarget('ArrowDown', 9, 10, 5)).toBe(9);
    expect(navTarget('ArrowUp', 0, 10, 5)).toBe(0);
    expect(navTarget('ArrowUp', 3, 10, 5)).toBe(2);
    expect(navTarget('PageDown', 3, 10, 5)).toBe(8);
    expect(navTarget('PageDown', 8, 10, 5)).toBe(9);
    expect(navTarget('PageUp', 3, 10, 5)).toBe(0);
    expect(navTarget('Home', 7, 10, 5)).toBe(0);
    expect(navTarget('End', 2, 10, 5)).toBe(9);
    expect(navTarget('x', 2, 10, 5)).toBeUndefined();
    expect(navTarget('End', undefined, 0, 5)).toBeUndefined();
    // The function clamps a stale selection beyond the end.
    expect(navTarget('ArrowUp', 50, 10, 5)).toBe(8);
  });
  it('scroll shows a row under the header', () => {
    expect(scrollToShow(100, 240, 24, 28, 5)).toBe(100);
    expect(scrollToShow(100, 240, 24, 28, 2)).toBe(48);
    expect(scrollToShow(100, 240, 24, 28, 20)).toBe(292);
    expect(scrollToShow(0, 240, 24, 28, 0)).toBe(0);
  });
  it('order inverts', () => {
    const order = [2, 0, 3, 1];
    const inverse = invertOrder(order);
    expect(arr(inverse)).toEqual([1, 3, 0, 2]);
    order.forEach((source, display) => expect(inverse[source]).toBe(display));
  });
});
