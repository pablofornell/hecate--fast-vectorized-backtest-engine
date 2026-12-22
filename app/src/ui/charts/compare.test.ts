// Port of the `#[cfg(test)]` cases of `charts/compare.rs`.
import { describe, expect, it } from 'vitest';
import { curvePoints, PALETTE_VARS, seriesVar, tagVar, type Curve } from './compare';

describe('compare', () => {
  it('series colors wrap and tags are stable', () => {
    expect(seriesVar(0)).toBe('--rainbow-8');
    expect(seriesVar(8)).toBe(seriesVar(0));
    expect(tagVar('EMA cross')).toBe(tagVar('EMA cross'));
    expect(PALETTE_VARS).toContain(tagVar('any key'));
  });

  it('normalized curve starts at zero percent', () => {
    const curve: Curve = { label: 'a', points: [[1, 100], [2, 110], [2, 111], [3, 90]] };
    const points = curvePoints(curve, true);
    expect(points.length).toBe(3);
    expect(points[0].value).toBe(0);
    expect(Math.abs(points[1].value - 10)).toBeLessThan(1e-9);
    expect(Math.abs(points[2].value + 10)).toBeLessThan(1e-9);
    expect(curvePoints(curve, false)[0].value).toBe(100);
  });
});
