// Port of the `#[cfg(test)]` cases of `components/mod.rs`.
import { describe, expect, it } from 'vitest';
import { toneOfSign, toneTextClass } from './tone';

describe('Tone', () => {
  it('profit text uses the token for text', () => {
    // `--profit` on white is too pale for small text. The text token is darker in the light theme.
    expect(toneTextClass('profit')).toBe('text-profit-text');
    expect(toneTextClass('loss')).toBe('text-loss');
  });
  it('the sign decides the tone and zero has none', () => {
    expect(toneOfSign(0.5)).toBe('profit');
    expect(toneOfSign(-0.5)).toBe('loss');
    expect(toneOfSign(0)).toBe('neutral');
  });
});
