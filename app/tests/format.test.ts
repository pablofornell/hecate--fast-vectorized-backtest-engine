import { describe, expect, it } from 'vitest';
import { bigCount, bps, elapsed, interval, jobSize, num, pct, perSecond, plural, price, signed, signedPct, span } from '../src/lib/format';
import { boundText, fromInput, metricText, metricTone, toInput } from '../src/lib/metrics';
import type { Metrics } from '../src/api/types';

describe('format', () => {
  it('uses the minus sign and thousands separators', () => {
    expect(num(-1234.5, 2)).toBe('\u22121,234.50');
    expect(signed(812.4, 2)).toBe('+812.40');
    expect(signed(-812.4, 2)).toBe('\u2212812.40');
    expect(num(Number.NaN, 2)).toBe('\u2013');
    expect(num(null, 2)).toBe('\u2013');
  });
  it('writes ratios as percents', () => {
    expect(pct(0.1234)).toBe('12.34%');
    expect(signedPct(-0.05, 1)).toBe('\u22125.0%');
    expect(pct(undefined)).toBe('\u2013');
  });
  it('writes sizes and times', () => {
    expect(jobSize(10_000, 100_000)).toBe('10,000 strategies \u00d7 100,000 candles');
    expect(jobSize(1, 2)).toBe('1 strategy \u00d7 2 candles');
    expect(bigCount(1_000_000_000)).toBe('1.0 billion');
    expect(bigCount(25_800_000)).toBe('26 million');
    expect(bigCount(999)).toBe('999');
    expect(interval(3_600_000)).toBe('1 h');
    expect(interval(900_000)).toBe('15 min');
    expect(interval(86_400_000)).toBe('1 d');
    expect(elapsed(850)).toBe('850 ms');
    expect(elapsed(2_090)).toBe('2.09 s');
    expect(elapsed(65_000)).toBe('1 min 05 s');
    expect(span(3 * 86_400_000 + 4 * 3_600_000)).toBe('3 d 4 h');
    expect(perSecond(4777.4)).toBe('4,777/s');
    expect(bps(5)).toBe('5 bps (0.05%)');
    expect(plural(1, 'trade')).toBe('1 trade');
    expect(plural(2, 'trade')).toBe('2 trades');
    expect(price(101.2, 2)).toBe('101.20');
    expect(price(1.0854, 5)).toBe('1.08540');
    expect(price(0.0000001234, 10)).toBe('0.0000001234');
    expect(interval(90 * 60_000)).toBe('90 min');
    expect(interval(36 * 3_600_000)).toBe('36 h');
    expect(interval(10_000)).toBe('10 s');
  });
});

describe('metrics', () => {
  const m = (over: Partial<Metrics>): Metrics => ({
    net_profit: 0,
    max_drawdown: 0,
    max_drawdown_pct: 0,
    sharpe: 0,
    profit_factor: 1,
    win_rate: 0.5,
    trades: 40,
    ...over,
  });
  it('shows an infinite profit factor only when there are trades', () => {
    expect(metricText('profit_factor', null, m({ trades: 12 }))).toBe('\u221e');
    expect(metricText('profit_factor', null, m({ trades: 0 }))).toBe('\u2013');
    expect(metricTone('profit_factor', null, m({ trades: 12 }))).toBe('profit');
  });
  it('gives the sign a tone and keeps the drawdown positive', () => {
    expect(metricTone('net_profit', -1, m({}))).toBe('loss');
    expect(metricTone('sharpe', 1.2, m({}))).toBe('profit');
    expect(metricText('max_drawdown_pct', 0.2, m({}))).toBe('20.00%');
    expect(metricTone('trades', 12, m({}))).toBe('muted');
  });
  it('converts ratios to the percent that the user types', () => {
    expect(toInput('win_rate', 0.5)).toBe(50);
    expect(fromInput('max_drawdown_pct', 20)).toBe(0.2);
    expect(toInput('sharpe', 1.5)).toBe(1.5);
    expect(boundText('max_drawdown_pct', 0.2)).toBe('20%');
    expect(boundText('net_profit', -1000)).toBe('\u22121,000');
  });
});
