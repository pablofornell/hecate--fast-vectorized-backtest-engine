// Port of the `#[cfg(test)]` cases of `components/context_menu.rs`.
import { describe, expect, it } from 'vitest';
import { clampToViewport, isEditable, stepActive } from './ContextMenu';

const VIEWPORT: [number, number] = [800, 600];
const SIZE: [number, number] = [200, 100];

describe('ContextMenu', () => {
  it('menu that fits opens at the pointer', () => {
    expect(clampToViewport([100, 120], SIZE, VIEWPORT)).toEqual([100, 120]);
  });
  it('menu flips at the right and bottom edge', () => {
    expect(clampToViewport([700, 100], SIZE, VIEWPORT)).toEqual([500, 100]);
    expect(clampToViewport([100, 550], SIZE, VIEWPORT)).toEqual([100, 450]);
    expect(clampToViewport([790, 590], SIZE, VIEWPORT)).toEqual([590, 490]);
  });
  it('menu stays inside a small window', () => {
    expect(clampToViewport([10, 50], [200, 300], [400, 200])).toEqual([10, 4]);
    expect(clampToViewport([-20, -5], SIZE, VIEWPORT)).toEqual([4, 4]);
  });
  it('arrow keys skip entries that cannot be chosen', () => {
    const flags = [true, false, true, false];
    expect(stepActive(flags, undefined, true)).toBe(0);
    expect(stepActive(flags, undefined, false)).toBe(2);
    expect(stepActive(flags, 0, true)).toBe(2);
    expect(stepActive(flags, 2, true)).toBe(0);
    expect(stepActive(flags, 0, false)).toBe(2);
    expect(stepActive(flags, 2, false)).toBe(0);
  });
  it('arrow keys find nothing when all entries are off', () => {
    expect(stepActive([false, false], undefined, true)).toBeUndefined();
    expect(stepActive([], 0, true)).toBeUndefined();
    expect(stepActive([true], 0, true)).toBe(0);
  });
  it('only fields with text keep the native menu', () => {
    expect(isEditable('TEXTAREA', '', false)).toBe(true);
    expect(isEditable('INPUT', 'text', false)).toBe(true);
    expect(isEditable('input', '', false)).toBe(true);
    expect(isEditable('INPUT', 'number', false)).toBe(true);
    expect(isEditable('DIV', '', true)).toBe(true);
    expect(isEditable('INPUT', 'checkbox', false)).toBe(false);
    expect(isEditable('BUTTON', '', false)).toBe(false);
    expect(isEditable('DIV', '', false)).toBe(false);
  });
});
