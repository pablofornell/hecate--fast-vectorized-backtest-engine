// Port of the `#[cfg(test)]` cases of `src/numeric.rs`.
import { describe, expect, it } from 'vitest';
import { check, NumberRule } from './numeric';

const err = (error: string) => ({ ok: false, error });
const ok = (value: number) => ({ ok: true, value });

describe('numeric', () => {
  it('an empty text asks for a value', () => {
    expect(check('  ', NumberRule.ANY)).toEqual(err('Enter a value.'));
  });
  it('text that is not a number is rejected', () => {
    for (const text of ['abc', '1,5', '1e', 'NaN', 'inf', '--1']) {
      expect(check(text, NumberRule.ANY), text).toEqual(err('Enter a number.'));
    }
  });
  it('a decimal is accepted when the rule allows it', () => {
    expect(check(' 0.0002 ', NumberRule.atLeast(0))).toEqual(ok(0.0002));
    expect(check('1e3', NumberRule.ANY)).toEqual(ok(1000));
  });
  it('a whole number rule rejects a decimal', () => {
    const rule = NumberRule.wholeAtLeast(1);
    expect(check('2.5', rule)).toEqual(err('Enter a whole number.'));
    expect(check('2', rule)).toEqual(ok(2));
  });
  it('the limits name the bound without a trailing zero', () => {
    expect(check('99', NumberRule.wholeAtLeast(100))).toEqual(err('Use a value of 100 or more.'));
    expect(check('0', NumberRule.atLeast(0.000_001))).toEqual(err('Use a value of 0.000001 or more.'));
  });
  it('two limits give one range message', () => {
    const rule = NumberRule.wholeBetween(1, 366);
    expect(check('0', rule)).toEqual(err('Use a value from 1 to 366.'));
    expect(check('367', rule)).toEqual(err('Use a value from 1 to 366.'));
    expect(check('366', rule)).toEqual(ok(366));
  });
  it('an upper limit alone gives an or less message', () => {
    expect(check('11', { max: 10, integer: false })).toEqual(err('Use a value of 10 or less.'));
  });
});
