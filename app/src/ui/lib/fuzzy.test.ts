// Port of the `#[cfg(test)]` cases of `src/fuzzy.rs`.
import { describe, expect, it } from 'vitest';
import { fuzzyMatch, rank } from './fuzzy';

describe('fuzzy', () => {
  it('empty query matches', () => {
    expect(fuzzyMatch('', 'anything')!.score).toBe(0);
  });
  it('subsequence matches in order', () => {
    expect(fuzzyMatch('rbt', 'Run backtest')).toBeDefined();
    expect(fuzzyMatch('tbr', 'Run backtest')).toBeUndefined();
  });
  it('case is ignored', () => {
    expect(fuzzyMatch('RUN', 'run backtest')).toBeDefined();
  });
  it('adjacent and word start score higher', () => {
    expect(fuzzyMatch('run', 'Run backtest')!.score).toBeGreaterThan(fuzzyMatch('run', 'Pointer unwind')!.score);
  });
  it('positions are reported', () => {
    expect(fuzzyMatch('gd', 'Go to data')!.positions).toEqual([0, 6]);
  });
  it('rank sorts best first', () => {
    const ranked = rank('run', ['Open settings', 'Go to runs', 'Run backtest'], (s) => s);
    expect(ranked[0][0]).toBe('Run backtest');
    expect(ranked.length).toBe(2);
  });
});
