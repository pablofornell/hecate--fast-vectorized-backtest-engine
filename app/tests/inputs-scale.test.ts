import { describe, expect, it } from 'vitest';
import { cleanNumber, errorOf, parseConfig, RULES } from '../src/state/inputs';
import { fitting, parseSize, sizeFor, isWebKitGtk } from '../src/state/scale';

describe('inputs', () => {
  it('accepts the separators that people type', () => {
    expect(cleanNumber('100,000')).toBe('100000');
    expect(cleanNumber('1 000_000')).toBe('1000000');
    expect(errorOf('100,000', RULES.candles)).toBeUndefined();
    expect(errorOf('1', RULES.candles)).toBeDefined();
    expect(errorOf('2.5', RULES.count)).toBeDefined();
    expect(errorOf('abc', RULES.seed)).toBeDefined();
    expect(cleanNumber('-1,234,567.5')).toBe('-1234567.5');
  });
  it('never reads a decimal comma as a thousands separator', () => {
    for (const text of ['2,5', '0,75', '0,500', '10.000,50', '1,2345', '1000,000', '1,00,000', ',5', '5,', '10 000,5']) {
      expect(errorOf(text, RULES.capital), text).toMatch(/point for decimals/);
      expect(Number(cleanNumber(text)), text).toBeNaN();
    }
    const r = parseConfig({ initial_capital: '10,000.50', trade_value: '10000', fee_bps: '2,5', slippage_bps: '2' });
    expect(r).toMatchObject({ ok: false, field: 'fee_bps' });
  });
  it('reads the config and names the first bad field', () => {
    expect(parseConfig({ initial_capital: '10,000', trade_value: '10000', fee_bps: '5', slippage_bps: '2' })).toEqual({
      ok: true,
      config: { initial_capital: 10000, trade_value: 10000, fee_bps: 5, slippage_bps: 2 },
    });
    const bad = parseConfig({ initial_capital: '10000', trade_value: '0', fee_bps: '5', slippage_bps: '2' });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.field).toBe('trade_value');
    expect(parseConfig({ initial_capital: '1', trade_value: '1', fee_bps: '1001', slippage_bps: '0' }).ok).toBe(false);
  });
});

describe('interface size', () => {
  it('follows the short side of the screen', () => {
    expect(sizeFor({ width: 1920, height: 1080, factor: 1 })).toBe(1);
    expect(sizeFor({ width: 2560, height: 1440, factor: 1 })).toBe(1.25);
    expect(sizeFor({ width: 3200, height: 1800, factor: 1 })).toBe(1.5);
    expect(sizeFor({ width: 3840, height: 2160, factor: 1 })).toBe(1.75);
  });
  it('does not scale twice', () => {
    expect(sizeFor({ width: 3840, height: 2160, factor: 2 })).toBe(1);
    // The system text size already gives 1.25: only 1.4 more is needed, so 1.25 x 1.25 > 1.75 is too much.
    expect(sizeFor({ width: 3840, height: 2160, factor: 1 }, 1.25)).toBe(1.25);
  });
  it('keeps the minimum resolution', () => {
    expect(fitting(1.25, 2560, 1440)).toBe(1.25);
    expect(fitting(1.5, 1600, 900)).toBe(1.1);
    expect(fitting(2, 1280, 760)).toBe(1);
  });
  it('reads a stored size', () => {
    expect(parseSize('1.25')).toBe(1.25);
    expect(parseSize('1.3')).toBeUndefined();
    expect(parseSize(undefined)).toBeUndefined();
    expect(isWebKitGtk('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)')).toBe(true);
    expect(isWebKitGtk('Mozilla/5.0 (X11; Linux x86_64) Chrome/130')).toBe(false);
  });
});
