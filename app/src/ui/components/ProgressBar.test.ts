import { describe, expect, it } from 'vitest';
import { waitText } from './ProgressBar';

describe('waitText', () => {
  it('a short wait shows no time', () => {
    expect(waitText(0)).toBe('');
    expect(waitText(2)).toBe('');
    expect(waitText(3)).toBe('3 s');
    expect(waitText(59)).toBe('59 s');
    expect(waitText(65)).toBe('1 min 05 s');
  });
});
