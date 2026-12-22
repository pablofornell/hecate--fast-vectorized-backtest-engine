// Port of the `#[cfg(test)]` cases of `components/tabs.rs`.
import { describe, expect, it } from 'vitest';
import { keyTarget } from './Tabs';

const KEYS = ['orders', 'positions', 'fills'];

describe('Tabs keyTarget', () => {
  it('the arrows move and wrap', () => {
    expect(keyTarget(KEYS, 'orders', 'ArrowRight')).toBe('positions');
    expect(keyTarget(KEYS, 'fills', 'ArrowRight')).toBe('orders');
    expect(keyTarget(KEYS, 'orders', 'ArrowLeft')).toBe('fills');
    expect(keyTarget(KEYS, 'positions', 'ArrowLeft')).toBe('orders');
  });
  it('home and end go to the first and last tab', () => {
    expect(keyTarget(KEYS, 'positions', 'Home')).toBe('orders');
    expect(keyTarget(KEYS, 'positions', 'End')).toBe('fills');
  });
  it('other keys and an empty list do nothing', () => {
    expect(keyTarget(KEYS, 'orders', 'a')).toBeUndefined();
    expect(keyTarget([], 'orders', 'ArrowRight')).toBeUndefined();
  });
});
