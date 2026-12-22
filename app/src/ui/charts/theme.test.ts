// Port of the `#[cfg(test)]` cases of `charts/theme.rs`.
import { describe, expect, it } from 'vitest';
import { percentFormat, withAlpha } from './theme';

describe('chart theme', () => {
  it('alpha is added to hex', () => {
    expect(withAlpha('#ff0000', 0.5)).toBe('rgba(255, 0, 0, 0.5)');
    expect(withAlpha('not a color', 0.5)).toBe('not a color');
  });

  it('percent format gives two digits', () => {
    // The library reads `precision` as a base. 100 gives two digits, the default 2 gives halves.
    const format = percentFormat();
    expect(format.type).toBe('percent');
    expect(format.precision).toBe(100);
  });
});
