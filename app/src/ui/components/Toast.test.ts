// Port of the `#[cfg(test)]` cases of `components/toast.rs`, plus the store.
import { describe, expect, it } from 'vitest';
import { clearToasts, Countdown, dismissToast, GRACE_MS, toast, toasts } from './Toast';

describe('Toast countdown', () => {
  it('an error stays longer than other toasts', () => {
    expect(Countdown.forKind('error').left()).toBeGreaterThan(Countdown.forKind('success').left());
  });
  it('a pause keeps the time that is left', () => {
    const c = new Countdown(5_000);
    expect(c.resume(1_000, false)).toBe(5_000);
    c.pause(3_000);
    expect(c.left()).toBe(3_000);
  });
  it('a pause that is not running changes nothing', () => {
    const c = new Countdown(5_000);
    c.pause(10_000);
    expect(c.left()).toBe(5_000);
  });
  it('a resume after a pause waits at least the grace time', () => {
    const c = new Countdown(5_000);
    c.resume(0, false);
    c.pause(4_800);
    expect(c.resume(10_000, true)).toBe(GRACE_MS);
  });
  it('the time never goes below zero', () => {
    const c = new Countdown(1_000);
    c.resume(0, false);
    c.pause(9_000);
    expect(c.left()).toBe(0);
  });
});

describe('Toast store', () => {
  it('keeps the last five toasts and removes one by id', () => {
    clearToasts();
    const ids = [1, 2, 3, 4, 5, 6].map((n) => toast('info', `message ${n}`));
    expect(toasts().map((t) => t.text)).toEqual(['message 2', 'message 3', 'message 4', 'message 5', 'message 6']);
    dismissToast(ids[3]);
    expect(toasts().map((t) => t.id)).not.toContain(ids[3]);
    clearToasts();
  });
});
