// Port of the `#[cfg(test)]` cases of `charts/link.rs`.
import { describe, expect, it } from 'vitest';
import { keyMove } from './link';

const range = (from: number, to: number) => ({ kind: 'range', from, to });

describe('link', () => {
  it('the arrows pan by a tenth of the width', () => {
    expect(keyMove('ArrowRight', 0, 100)).toEqual(range(10, 110));
    expect(keyMove('ArrowLeft', 50, 150)).toEqual(range(40, 140));
  });

  it('plus and minus zoom around the centre', () => {
    expect(keyMove('+', 0, 100)).toEqual(range(10, 90));
    expect(keyMove('-', 0, 100)).toEqual(range(-12.5, 112.5));
    expect(keyMove('=', 0, 100)).toEqual(keyMove('+', 0, 100));
  });

  it('zero fits and other keys do nothing', () => {
    expect(keyMove('0', 0, 100)).toEqual({ kind: 'fit' });
    expect(keyMove('a', 0, 100)).toBeUndefined();
    expect(keyMove('Tab', 0, 100)).toBeUndefined();
    expect(keyMove('ArrowLeft', 5, 5)).toBeUndefined();
    expect(keyMove('0', NaN, 5)).toBeUndefined();
  });
});
