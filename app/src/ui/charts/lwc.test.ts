// Port of the `#[cfg(test)]` cases of `charts/lwc.rs`.
import { describe, expect, it } from 'vitest';
import { DEFAULT_MIN_BAR_SPACING, defaultRange, minBarSpacing } from './lwc';
import { RIGHT_OFFSET } from './theme';

/** The bar spacing that Fit gives: the width divided by the bars and the empty bars at the right. */
const fitSpacing = (width: number, bars: number) => width / (bars + RIGHT_OFFSET);

describe('lwc', () => {
  it('the limit is never above the library default', () => {
    expect(minBarSpacing(1000, 10)).toBe(DEFAULT_MIN_BAR_SPACING);
    expect(minBarSpacing(1000, 500)).toBe(DEFAULT_MIN_BAR_SPACING);
  });

  it('fit shows the whole run at any number of rows', () => {
    for (const bars of [1_442, 15_001, 20_000, 250_000, 5_000_000]) {
      for (const width of [300, 886, 1262, 1800]) {
        const limit = minBarSpacing(width, bars);
        expect(limit, `${bars} bars, ${width} px`).toBeGreaterThan(0);
        expect(fitSpacing(width, bars) >= limit, `${bars} bars, ${width} px: ${limit}`).toBe(true);
      }
    }
  });

  it('the user can zoom out to twice the fit view', () => {
    const [width, bars] = [1000, 20_000];
    const limit = minBarSpacing(width, bars);
    expect(Math.abs(fitSpacing(width, bars) / limit - 2)).toBeLessThan(1e-9);
    expect(limit).toBeLessThan(0.05);
  });

  it('a plot with no width or no bars gives the default', () => {
    expect(minBarSpacing(0, 20_000)).toBe(DEFAULT_MIN_BAR_SPACING);
    expect(minBarSpacing(-5, 20_000)).toBe(DEFAULT_MIN_BAR_SPACING);
    expect(minBarSpacing(NaN, 20_000)).toBe(DEFAULT_MIN_BAR_SPACING);
    expect(minBarSpacing(1000, 0)).toBe(DEFAULT_MIN_BAR_SPACING);
  });

  it('the default view of a short run shows all bars', () => {
    expect(defaultRange(1000, 100)).toEqual([0, 103]);
  });

  it('the default view of a long run shows the last bars at the default spacing', () => {
    const [from, to] = defaultRange(1262, 20_000);
    expect(to).toBe(20_003);
    expect(Math.abs(to - from + 1 - 2_524)).toBeLessThan(1e-9);
    expect(minBarSpacing(1262, 20_000)).toBeLessThan(DEFAULT_MIN_BAR_SPACING);
  });

  it('a wider plot allows a wider limit', () => {
    expect(minBarSpacing(1800, 20_000)).toBeGreaterThan(minBarSpacing(900, 20_000));
  });
});
