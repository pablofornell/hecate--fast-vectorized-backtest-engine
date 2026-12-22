// Port of the `#[cfg(test)]` cases of `charts/histogram.rs`.
import { describe, expect, it } from 'vitest';
import { binsDomain, binsFrom, binsHigh, decimalsFor, layout, niceMax, niceTicks, tip, xOf, type Bins } from './histogram';

const MARGINS = { left: 30, right: 10, top: 20, bottom: 20 };

// Four bins of width 100 from -200 to 200, and overflow bins on both sides.
const bins = (): Bins => ({ low: -200, width: 100, below: 2, counts: [4, 10, 20, 6], above: 1 });

describe('histogram', () => {
  it('the range has an overflow bin on each side', () => {
    expect(binsHigh(bins())).toBe(200);
    expect(binsDomain(bins())).toEqual([-300, 300]);
  });

  it('a core histogram converts without loss', () => {
    const b = binsFrom({ low: -50, high: 100, bin_width: 5, below: 3, counts: Array(30).fill(1), above: 4 });
    expect(b.counts.length).toBe(30);
    expect([b.below, b.above]).toEqual([3, 4]);
    expect(binsHigh(b)).toBe(100);
  });

  it('the layout has one bar for each bin and each overflow', () => {
    const l = layout(bins(), 400, 200, MARGINS);
    expect(l.bars.length).toBe(6);
    expect(l.bars[0].overflow && l.bars[5].overflow).toBe(true);
    expect(l.bars[1].overflow).toBe(false);
    expect(l.plot).toEqual([30, 20, 360, 160]);
    expect(Math.abs(l.bars[1].width - 58)).toBeLessThan(1e-9);
    expect(Math.abs(l.bars[1].x - 91)).toBeLessThan(1e-9);
  });

  it('the tallest bar reaches the top value and heights follow the counts', () => {
    const l = layout(bins(), 400, 200, MARGINS);
    expect(l.top).toBe(20);
    const tallest = l.bars[3];
    expect(tallest.count).toBe(20);
    expect(Math.abs(tallest.height - 160)).toBeLessThan(1e-9);
    expect(Math.abs(tallest.y - 20)).toBeLessThan(1e-9);
    expect(Math.abs(l.bars[2].height - 80)).toBeLessThan(1e-9);
    for (const bar of l.bars) expect(Math.abs(bar.y + bar.height - l.baseY)).toBeLessThan(1e-9);
  });

  it('a rare value keeps one pixel and an empty bin has none', () => {
    const l = layout({ low: 0, width: 1, below: 0, counts: [1, 0, 10_000], above: 0 }, 300, 200, MARGINS);
    expect(l.bars[1].height).toBeGreaterThanOrEqual(1);
    expect(l.bars[2].height).toBe(0);
    expect(l.bars[0].height).toBe(0);
  });

  it('the side of zero sets the color and the zero line stays in range', () => {
    const l = layout(bins(), 400, 200, MARGINS);
    expect(l.bars.map((b) => b.negative)).toEqual([true, true, true, false, false, false]);
    expect(Math.abs(l.zeroX! - 210)).toBeLessThan(1e-9);
    expect(layout({ ...bins(), low: 500 }, 400, 200, MARGINS).zeroX).toBeUndefined();
  });

  it('the labels have the decimals that the bin width needs', () => {
    expect(decimalsFor(100)).toBe(0);
    expect(decimalsFor(10)).toBe(0);
    expect(decimalsFor(2.5)).toBe(1);
    expect(decimalsFor(0.25)).toBe(2);
    expect(decimalsFor(0.01)).toBe(3);
    expect(decimalsFor(NaN)).toBe(0);
  });

  it('the axis top is a round number', () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(1)).toBe(1);
    expect(niceMax(3)).toBe(5);
    expect(niceMax(20)).toBe(20);
    expect(niceMax(21)).toBe(25);
    expect(niceMax(51)).toBe(100);
    expect(niceMax(NaN)).toBe(1);
  });

  it('the ticks are round and include zero when the range does', () => {
    expect(niceTicks(-300, 300, 5)).toEqual([-200, 0, 200]);
    expect(niceTicks(0, 100, 5)).toEqual([0, 20, 40, 60, 80, 100]);
    const ticks = niceTicks(-1_000, 1_000, 4);
    expect(ticks).toContain(0);
    expect(ticks.every((t) => t >= -1_000 && t <= 1_000)).toBe(true);
    expect(niceTicks(5, 5, 4)).toEqual([]);
    expect(niceTicks(0, 1, 0)).toEqual([]);
  });

  it('the tooltip names the range and the count', () => {
    const l = layout(bins(), 400, 200, MARGINS);
    expect(tip(l.bars[3], 0, 'position')).toBe('0 to +100: 20 positions');
    expect(tip(l.bars[0], 0, 'position')).toBe('Below -200: 2 positions');
    expect(tip(l.bars[5], 0, 'position')).toBe('Above +200: 1 position');
  });

  it('a mark stays inside the plot', () => {
    const l = layout(bins(), 400, 200, MARGINS);
    expect(Math.abs(xOf(bins(), 0, l.plot) - 210)).toBeLessThan(1e-9);
    expect(xOf(bins(), -10_000, l.plot)).toBe(30);
    expect(xOf(bins(), 10_000, l.plot)).toBe(390);
  });
});
