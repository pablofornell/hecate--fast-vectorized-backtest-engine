// Port of the `#[cfg(test)]` cases of `src/heat.rs`.
import { describe, expect, it } from 'vitest';
import { diverging, divergingCapped, mix, parseColor, rgb, type Palette } from './heat';

const PALETTE: Palette = { negative: rgb(255, 0, 0), neutral: rgb(0, 0, 0), positive: rgb(0, 255, 0) };

describe('heat', () => {
  it('parses hex and rgb', () => {
    expect(parseColor('#ff3b5c')).toEqual(rgb(255, 59, 92));
    expect(parseColor('#0f0')).toEqual(rgb(0, 255, 0));
    expect(parseColor('rgb(1, 2, 3)')).toEqual(rgb(1, 2, 3));
    expect(parseColor('rgba(1, 2, 3, 0.5)')).toEqual(rgb(1, 2, 3));
    expect(parseColor('nonsense')).toBeUndefined();
    expect(parseColor('#12')).toBeUndefined();
  });

  it('zero is neutral when range crosses zero', () => {
    expect(diverging(0, -10, 10, PALETTE)).toEqual(PALETTE.neutral);
  });

  it('extremes get the strong color', () => {
    const hi = diverging(10, -10, 10, PALETTE);
    const lo = diverging(-10, -10, 10, PALETTE);
    expect(hi.g > 200 && hi.r === 0).toBe(true);
    expect(lo.r > 200 && lo.g === 0).toBe(true);
  });

  it('one sided ranges start at neutral', () => {
    expect(diverging(1, 1, 5, PALETTE)).toEqual(PALETTE.neutral);
    expect(diverging(5, 1, 5, PALETTE).g).toBeGreaterThan(200);
    expect(diverging(-1, -5, -1, PALETTE)).toEqual(PALETTE.neutral);
    expect(diverging(-5, -5, -1, PALETTE).r).toBeGreaterThan(200);
  });

  it('flat range and nan are neutral', () => {
    expect(diverging(3, 3, 3, PALETTE)).toEqual(PALETTE.neutral);
    expect(diverging(NaN, -1, 1, PALETTE)).toEqual(PALETTE.neutral);
  });

  it('a cap limits the strongest color', () => {
    expect(divergingCapped(10, -10, 10, PALETTE, 1)).toEqual(rgb(0, 255, 0));
    expect(divergingCapped(10, -10, 10, PALETTE, 0.5)).toEqual(rgb(0, 128, 0));
    expect(divergingCapped(0, -10, 10, PALETTE, 0.5)).toEqual(PALETTE.neutral);
    expect(diverging(10, -10, 10, PALETTE)).toEqual(divergingCapped(10, -10, 10, PALETTE, 0.85));
  });

  it('mix is linear', () => {
    expect(mix(rgb(0, 0, 0), rgb(200, 100, 50), 0.5)).toEqual(rgb(100, 50, 25));
  });
});
