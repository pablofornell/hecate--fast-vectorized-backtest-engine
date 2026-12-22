// Port of the `#[cfg(test)]` cases of `components/modal_stack.rs`.
import { describe, expect, it } from 'vitest';
import { Stack } from './modalStack';

describe('modal stack', () => {
  it('only the last modal is on top', () => {
    const stack = new Stack();
    expect(stack.isEmpty()).toBe(true);
    const first = stack.push();
    const second = stack.push();
    expect(stack.isTop(first)).toBe(false);
    expect(stack.isTop(second)).toBe(true);
    stack.remove(second);
    expect(stack.isTop(first)).toBe(true);
    stack.remove(first);
    expect(stack.isEmpty()).toBe(true);
  });
  it('a modal below can close first', () => {
    const stack = new Stack();
    const first = stack.push();
    const second = stack.push();
    stack.remove(first);
    expect(stack.isTop(second)).toBe(true);
    stack.remove(first);
    expect(stack.isTop(second)).toBe(true);
  });
  it('numbers are not reused', () => {
    const stack = new Stack();
    const first = stack.push();
    stack.remove(first);
    expect(stack.push()).not.toBe(first);
  });
});
