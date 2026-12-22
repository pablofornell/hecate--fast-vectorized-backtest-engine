// Port of the `#[cfg(test)]` cases of `components/fields/select.rs`.
import { describe, expect, it } from 'vitest';
import { GAP, layout, LIST_PAD, MAX_H, ROW_H, step, typeahead } from './Select';

describe('Select', () => {
  it('the list goes below when it fits', () => {
    const l = layout([100, 128], 5, 900);
    expect(l.below).toBe(true);
    expect(l.offset).toBe(132);
    expect(l.maxHeight).toBe(MAX_H);
  });
  it('the list goes above when the room below is small', () => {
    const l = layout([780, 808], 12, 900);
    expect(l.below).toBe(false);
    expect(l.offset).toBe(900 - 780 + GAP);
    expect(l.maxHeight).toBe(MAX_H);
  });
  it('a small list stays below even near the bottom when it fits', () => {
    expect(layout([700, 728], 2, 900).below).toBe(true);
  });
  it('the list shrinks to the room when neither side fits', () => {
    const below = layout([200, 228], 12, 480);
    expect(below.below).toBe(true);
    expect(below.maxHeight).toBe(240);
    const above = layout([300, 328], 12, 400);
    expect(above.below).toBe(false);
    expect(above.maxHeight).toBe(MAX_H);
    expect(layout([120, 148], 12, 260).maxHeight).toBeGreaterThanOrEqual(ROW_H + LIST_PAD);
  });
  it('step stops at both ends', () => {
    expect(step(0, 5, -1)).toBe(0);
    expect(step(4, 5, 1)).toBe(4);
    expect(step(2, 5, 1)).toBe(3);
    expect(step(1, 5, 8)).toBe(4);
    expect(step(3, 5, -8)).toBe(0);
    expect(step(0, 0, 1)).toBe(0);
  });
  it('a letter finds the next option and wraps', () => {
    const l = ['Alpha', 'Beta', 'Bravo', 'Charlie'];
    expect(typeahead(l, 'b', 0)).toBe(1);
    expect(typeahead(l, 'b', 1)).toBe(2);
    expect(typeahead(l, 'b', 2)).toBe(1);
  });
  it('a word starts at the current option', () => {
    const l = ['Alpha', 'Beta', 'Bravo', 'Charlie'];
    expect(typeahead(l, 'br', 1)).toBe(2);
    expect(typeahead(l, 'be', 2)).toBe(1);
  });
  it('the same letter again cycles', () => {
    expect(typeahead(['Beta', 'Bravo', 'Bold'], 'bb', 0)).toBe(1);
  });
  it('no match and empty input give none', () => {
    expect(typeahead(['Alpha'], 'z', 0)).toBeUndefined();
    expect(typeahead(['Alpha'], '', 0)).toBeUndefined();
    expect(typeahead([], 'a', 0)).toBeUndefined();
  });
});
