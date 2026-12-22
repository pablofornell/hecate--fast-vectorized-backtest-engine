/** Figures of the trade list of one strategy: exit reasons, sides, wins and losses, exposure. */
import type { ExitReason, Side, Trade } from '../api/types';
import { count, num, signed, signedPct } from './format';
import type { Bins } from '../ui/charts/histogram';

export const EXIT_REASONS: readonly ExitReason[] = ['signal', 'stop', 'target', 'end_of_data'];
export const REASON_TEXT: Record<ExitReason, string> = {
  signal: 'Exit rule',
  stop: 'Stop',
  target: 'Target',
  end_of_data: 'End of data',
};
export const REASON_HELP: Record<ExitReason, string> = {
  signal: 'The exit rule was true at the close; the trade closed at the next open.',
  stop: 'The price touched the stop, or opened past it.',
  target: 'The price touched the target, or opened past it.',
  end_of_data: 'The position was still open at the last candle and closed at its close.',
};

export interface SideStats {
  trades: number;
  wins: number;
  net: number;
}

export interface TradeStats {
  reasons: Record<ExitReason, { count: number; net: number }>;
  sides: Record<Side, SideStats>;
  wins: number;
  losses: number;
  grossWin: number;
  grossLoss: number;
  best: number;
  worst: number;
  fees: number;
  /** Mean number of candles that a trade held (see `heldBars`). */
  avgBars: number;
  /** Share of the candles with an open position. */
  exposure: number;
}

/**
 * The candles that a trade held. It holds the exit candle when the exit is inside that candle or at
 * its close, but not when it is at the open: an exit rule, or a gap past the stop or the target.
 */
export const heldBars = (t: Trade): number => t.exit_index - t.entry_index + (t.exit_reason === 'signal' || t.gap_exit ? 0 : 1);

export function tradeStats(trades: readonly Trade[], candles: number): TradeStats {
  const reasons = Object.fromEntries(EXIT_REASONS.map((r) => [r, { count: 0, net: 0 }])) as TradeStats['reasons'];
  const sides: TradeStats['sides'] = { long: { trades: 0, wins: 0, net: 0 }, short: { trades: 0, wins: 0, net: 0 } };
  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let best = -Infinity;
  let worst = Infinity;
  let fees = 0;
  let bars = 0;
  for (const t of trades) {
    const r = reasons[t.exit_reason];
    if (r) {
      r.count++;
      r.net += t.profit;
    }
    const s = sides[t.side];
    s.trades++;
    s.net += t.profit;
    if (t.profit > 0) {
      wins++;
      s.wins++;
      grossWin += t.profit;
    } else if (t.profit < 0) {
      losses++;
      grossLoss -= t.profit;
    }
    best = Math.max(best, t.profit);
    worst = Math.min(worst, t.profit);
    fees += t.fees;
    bars += heldBars(t);
  }
  const n = trades.length;
  return {
    reasons,
    sides,
    wins,
    losses,
    grossWin,
    grossLoss,
    best: n ? best : 0,
    worst: n ? worst : 0,
    fees,
    avgBars: n ? bars / n : 0,
    exposure: candles > 0 ? bars / candles : 0,
  };
}

/** Return of a trade on its entry value, as a ratio. */
export const tradeReturn = (t: Trade): number => t.profit / (t.units * t.entry_price);

export type TradeSortKey = 'index' | 'side' | 'entry' | 'bars' | 'profit' | 'return' | 'reason';

/** The display order of the trades: indexes into `trades`. Ties keep the time order. */
export function sortTrades(trades: readonly Trade[], key: TradeSortKey, descending: boolean): Uint32Array {
  const order = Uint32Array.from(trades.keys());
  if (key === 'index' || key === 'entry') {
    if (descending) order.reverse();
    return order;
  }
  const value = (t: Trade): number | string => {
    switch (key) {
      case 'side':
        return t.side;
      case 'bars':
        return heldBars(t);
      case 'profit':
        return t.profit;
      case 'return':
        return tradeReturn(t);
      case 'reason':
        return EXIT_REASONS.indexOf(t.exit_reason);
    }
  };
  const values = trades.map(value);
  order.sort((a, b) => {
    const [x, y] = [values[a], values[b]];
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (descending ? -c : c) || a - b;
  });
  return order;
}

/** The trade that holds a candle, or the nearest trade after it. `undefined` when there are no trades. */
export function tradeAt(trades: readonly Trade[], candle: number): number | undefined {
  if (trades.length === 0) return undefined;
  let lo = 0;
  let hi = trades.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (trades[mid].exit_index < candle) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(lo, trades.length - 1);
}

/**
 * Bins of the trade profits for the Helios histogram. The range is the 2nd to the 98th percentile,
 * so one outlier does not flatten the rest; the outliers go to the two outer bins.
 */
export function profitBins(trades: readonly Trade[], bins = 24): Bins | undefined {
  if (trades.length === 0) return undefined;
  const values = trades.map((t) => t.profit).sort((a, b) => a - b);
  const at = (p: number) => values[Math.min(values.length - 1, Math.max(0, Math.round(p * (values.length - 1))))];
  let low = at(0.02);
  let high = at(0.98);
  if (!(high > low)) {
    low = values[0] - 1;
    high = values[values.length - 1] + 1;
  }
  const width = (high - low) / bins;
  const counts = new Array<number>(bins).fill(0);
  let below = 0;
  let above = 0;
  for (const v of values) {
    if (v < low) below++;
    else if (v >= high) {
      if (v === high) counts[bins - 1]++;
      else above++;
    } else counts[Math.min(bins - 1, Math.floor((v - low) / width))]++;
  }
  return { low, width, below, counts, above };
}

/**
 * Short texts for the narrow trade columns: at most 6 characters for the bars, 10 for the profit
 * and 7 for the return. The tip of the row and the trade panel give the full values. The limits
 * apply to the rounded value, so 99,999.996 does not become an 11 character "+100,000.00".
 */
export const tradeText = {
  bars: (n: number) => (n < 100_000 ? count(n) : n < 999_500 ? `${num(n / 1000, 0)}k` : `${num(n / 1e6, 1)}M`),
  profit: (v: number) => signed(v, Math.abs(Math.round(v * 100) / 100) < 100_000 ? 2 : 0),
  ret: (r: number) => {
    const p = Math.abs(r) * 100;
    return signedPct(r, Math.round(p * 100) / 100 < 10 ? 2 : Math.round(p * 10) / 10 < 100 ? 1 : 0);
  },
};
