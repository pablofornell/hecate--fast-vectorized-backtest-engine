import { describe, expect, it } from 'vitest';
import type { Trade } from '../src/api/types';
import { levelText, operandText, parseStrategy, ruleText, tokenizeJson, leafCount } from '../src/lib/rules';
import { profitBins, sortTrades, tradeAt, tradeStats } from '../src/lib/trades';
import { drawdownEpisodes, equityRows } from '../src/lib/equity';
import { candleMs, equitySeries } from '../src/lib/series';

const strategy = {
  name: 'S00042 EMA20 x> EMA50 +1 LS',
  long: {
    entry: { all: [{ is: [{ indicator: { type: 'ema', period: 20 } }, 'crosses_above', { indicator: { type: 'ema', period: 50 } }] }, { is: [{ indicator: { type: 'rsi', period: 14 } }, 'below', { value: 70 }] }] },
    exit: { is: [{ price: 'close' }, 'below', { indicator: { type: 'bollinger_lower', period: 20, mult: 2 } }] },
    stop: { type: 'percent', value: 2 },
    target: { type: 'atr', period: 14, mult: 3 },
  },
  short: { entry: { any: [{ is: [{ indicator: { type: 'macd_line', fast: 12, slow: 26 } }, 'crosses_below', { value: 0 }] }] } },
};

describe('rules', () => {
  it('reads both sides with their parts', () => {
    const sides = parseStrategy(strategy);
    expect(sides.map((s) => s.side)).toEqual(['long', 'short']);
    expect(ruleText(sides[0].entry)).toBe('EMA(20) crosses above EMA(50) and RSI(14) is below 70');
    expect(leafCount(sides[0].entry)).toBe(2);
    expect(ruleText(sides[0].exit!)).toBe('Close is below Bollinger lower(20, 2)');
    expect(operandText({ kind: 'indicator', type: 'macd_line', params: { slow: 26, fast: 12 } })).toBe('MACD line(12, 26)');
    expect(sides[1].exit).toBeUndefined();
  });
  it('places stops and targets on the right side of the entry', () => {
    expect(levelText({ kind: 'percent', value: 2 }, 'long', 'stop')).toBe('2% below the entry open');
    expect(levelText({ kind: 'percent', value: 2 }, 'short', 'stop')).toBe('2% above the entry open');
    expect(levelText({ kind: 'atr', period: 14, mult: 3 }, 'long', 'target')).toBe('3 \u00d7 ATR(14) above the entry open');
  });
  it('tokenizes JSON without losing text', () => {
    const text = JSON.stringify(strategy, null, 2);
    const tokens = tokenizeJson(text);
    expect(tokens.map((t) => t.text).join('')).toBe(text);
    expect(tokens.find((t) => t.text === '"name"')?.kind).toBe('key');
    expect(tokens.find((t) => t.text === '70')?.kind).toBe('number');
  });
});

const trade = (entry: number, exit: number, profit: number, over: Partial<Trade> = {}): Trade => ({
  side: 'long',
  entry_index: entry,
  exit_index: exit,
  entry_price: 100,
  exit_price: 100 + profit / 10,
  units: 10,
  fees: 1,
  profit,
  exit_reason: 'signal',
  ...over,
});

describe('trades', () => {
  const trades = [trade(10, 14, 50), trade(20, 21, -30, { side: 'short', exit_reason: 'stop' }), trade(30, 39, 10, { exit_reason: 'target' })];
  it('counts reasons, sides and exposure', () => {
    const s = tradeStats(trades, 100);
    expect(s.reasons.stop.count).toBe(1);
    expect(s.reasons.signal.net).toBe(50);
    expect(s.sides.short.trades).toBe(1);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    expect(s.best).toBe(50);
    expect(s.worst).toBe(-30);
    expect(s.exposure).toBeCloseTo((5 + 2 + 10) / 100);
  });
  it('sorts and finds trades', () => {
    expect(Array.from(sortTrades(trades, 'profit', true))).toEqual([0, 2, 1]);
    expect(tradeAt(trades, 21)).toBe(1);
    expect(tradeAt(trades, 25)).toBe(2);
    expect(tradeAt([], 25)).toBeUndefined();
    const bins = profitBins(trades, 4)!;
    expect(bins.below + bins.above + bins.counts.reduce((a, b) => a + b, 0)).toBe(3);
  });
});

describe('equity', () => {
  const times = [0, 1, 2, 3, 4, 5].map((h) => h * 3_600_000);
  const equity = [10_000, 10_500, 9_450, 10_600, 10_100, 10_200];
  it('computes the drawdown from the running peak, the capital first', () => {
    const rows = equityRows(times, equity, 10_000);
    expect(rows[2].drawdown).toBeCloseTo(9_450 / 10_500 - 1);
    expect(rows[3].drawdown).toBe(0);
    const eps = drawdownEpisodes(times, equity, 10_000);
    expect(eps[0].depth).toBeCloseTo(9_450 / 10_500 - 1);
    expect(eps[0].recovery_ns).toBe(3 * 3_600_000 * 1e6);
    expect(eps[1].recovery_ns).toBeNull();
  });
  it('groups a long curve and keeps the deepest drawdown', () => {
    const src = { from: 0, times, firstTime: 0, intervalMs: 3_600_000 };
    const rows = equitySeries(src, equity, 10_000, 3);
    expect(rows).toHaveLength(3);
    expect(Math.min(...rows.map((r) => r.group_min_drawdown ?? r.drawdown))).toBeCloseTo(9_450 / 10_500 - 1);
    for (let i = 1; i < rows.length; i++) expect(rows[i].ts_ns).toBeGreaterThan(rows[i - 1].ts_ns);
  });
  it('estimates times outside the loaded window', () => {
    const src = { from: 100, times: [5_000, 9_000], firstTime: 0, intervalMs: 10 };
    expect(candleMs(src, 100)).toBe(5_000);
    expect(candleMs(src, 97)).toBe(4_970);
    // After a gap the estimate continues from the last real time, so it stays in order.
    expect(candleMs(src, 103)).toBe(9_020);
  });
});

describe('short texts of the trade list', () => {
  it('fit the narrow columns at the smallest window', async () => {
    const { tradeText } = await import('../src/lib/trades');
    expect(tradeText.bars(20_123)).toBe('20,123');
    expect(tradeText.bars(123_456)).toBe('123k');
    expect(tradeText.bars(12_345_678)).toBe('12.3M');
    expect(tradeText.profit(1_187.08)).toBe('+1,187.08');
    expect(tradeText.profit(-123_456.7).length).toBeLessThanOrEqual(10);
    expect(tradeText.profit(99_999.996)).toBe('+100,000');
    expect(tradeText.ret(0.1187)).toBe('+11.9%');
    expect(tradeText.ret(-0.0105)).toBe('\u22121.05%');
    expect(tradeText.ret(12.3456)).toBe('+1,235%');
    expect(tradeText.ret(0.09999)).toBe('+10.0%');
    expect(tradeText.ret(0.9999)).toBe('+100%');
  });
});
