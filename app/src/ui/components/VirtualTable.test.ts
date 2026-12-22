// The Rust file has no tests; these cover the pure helpers of the port.
import { describe, expect, it } from 'vitest';
import { Column, gridTemplate, minWidth, nextSort } from './VirtualTable';

describe('VirtualTable helpers', () => {
  it('grid template and min width follow the column widths', () => {
    const cols = [Column.text('Symbol', 90), Column.number('PnL', 80)];
    expect(gridTemplate(cols)).toBe('minmax(90px, 90fr) minmax(80px, 80fr)');
    expect(minWidth(cols)).toBe(186);
  });
  it('a header click cycles ascending, descending, none', () => {
    expect(nextSort(undefined, 2)).toEqual([2, false]);
    expect(nextSort([2, false], 2)).toEqual([2, true]);
    expect(nextSort([2, true], 2)).toBeUndefined();
    expect(nextSort([1, true], 2)).toEqual([2, false]);
  });
});
