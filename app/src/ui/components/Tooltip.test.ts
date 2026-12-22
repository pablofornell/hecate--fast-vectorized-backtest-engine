// Port of the `#[cfg(test)]` cases of `components/tooltip.rs`.
import { describe, expect, it } from 'vitest';
import { GAP, MARGIN, place, type Rect } from './Tooltip';

const WINDOW: [number, number] = [1000, 800];
const anchor = (left: number, top: number): Rect => ({ left, top, width: 40, height: 20 });

describe('Tooltip place', () => {
  it('the tooltip goes below and is centered', () => {
    const p = place(anchor(480, 100), [100, 24], WINDOW);
    expect(p.below).toBe(true);
    expect(p.left).toBe(450);
    expect(p.top).toBe(126);
  });
  it('the tooltip goes above when there is no room below', () => {
    const p = place(anchor(480, 770), [100, 24], WINDOW);
    expect(p.below).toBe(false);
    expect(p.top).toBe(770 - GAP - 24);
  });
  it('the tooltip stays inside the left and right edges', () => {
    expect(place(anchor(0, 100), [200, 24], WINDOW).left).toBe(MARGIN);
    expect(place(anchor(990, 100), [200, 24], WINDOW).left).toBe(1000 - 200 - MARGIN);
  });
  it('a tooltip wider than the window starts at the margin', () => {
    expect(place(anchor(500, 100), [2000, 24], WINDOW).left).toBe(MARGIN);
  });
  it('the side with more room wins when neither side fits', () => {
    const p = place(anchor(480, 300), [100, 500], [1000, 600]);
    expect(p.top).toBeGreaterThanOrEqual(MARGIN);
    expect(p.top + 500).toBeLessThanOrEqual(600 - MARGIN + 0.001);
  });
});
