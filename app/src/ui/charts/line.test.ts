// Port of the `#[cfg(test)]` cases of `charts/line.rs`.
import { describe, expect, it } from 'vitest';
import { layout, newYear } from './line';

const MARGINS = { left: 30, right: 10, top: 10, bottom: 20 };
const year = newYear;

describe('line chart', () => {
  it('a line needs two points', () => {
    expect(layout([], 300, 200, MARGINS)).toBeUndefined();
    expect(layout([[1, 1]], 300, 200, MARGINS)).toBeUndefined();
    expect(layout([[5, 1], [5, 2]], 300, 200, MARGINS)).toBeUndefined();
  });

  it('the range always holds zero and the line stays inside the plot', () => {
    const l = layout([[year(2022), 0.5], [year(2023), 1.5], [year(2024), 1]], 300, 200, MARGINS)!;
    const [left, top, width, height] = l.plot;
    expect([left, top, width, height]).toEqual([30, 10, 260, 170]);
    expect(l.zeroY > top && l.zeroY <= top + height).toBe(true);
    expect(l.path.startsWith('M30.0 ')).toBe(true);
    expect(Math.abs(l.last[0] - 290)).toBeLessThan(1e-9);
    expect(l.last[1]).toBeLessThan(l.zeroY);
  });

  it('the x axis has one tick for each new year inside the range', () => {
    const l = layout([[year(2022) + 100, 0], [year(2025) + 100, 1]], 400, 200, MARGINS)!;
    expect(l.xTicks.map(([, y]) => y)).toEqual([2023, 2024, 2025]);
    expect(l.xTicks.every((t, i) => i === 0 || l.xTicks[i - 1][0] < t[0])).toBe(true);
  });

  it('a long run has fewer year labels', () => {
    const l = layout([[year(2000), 0], [year(2024), 1]], 400, 200, MARGINS)!;
    expect(l.xTicks.length).toBeLessThanOrEqual(8);
    expect(l.xTicks.length).toBeGreaterThan(0);
  });

  it('a flat line at zero has a range', () => {
    const l = layout([[year(2022), 0], [year(2024), 0]], 300, 200, MARGINS)!;
    expect(l.yTicks.length).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(l.zeroY)).toBe(true);
  });
});
