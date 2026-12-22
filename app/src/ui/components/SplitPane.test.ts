// Port of the `#[cfg(test)]` cases of `components/splitter.rs`.
import { describe, expect, it } from 'vitest';
import { clampSize } from './SplitPane';

describe('SplitPane clampSize', () => {
  it('size respects both minimums', () => {
    expect(clampSize(10, 1000, 100, 200)).toBe(100);
    expect(clampSize(990, 1000, 100, 200)).toBe(795);
    expect(clampSize(400, 1000, 100, 200)).toBe(400);
  });
  it('tiny container keeps first minimum', () => {
    expect(clampSize(50, 150, 100, 200)).toBe(100);
  });
});
