/**
 * The trade loop of the browser mock. Entries come from the strategy's profile (random, with a small
 * edge), not from its rules; everything after the entry follows docs/SPEC.md sections 2 to 5 on the
 * real candles: fills at the open, the gap and the inside tests of the stop and the target, slippage
 * and fees, the equity at each close, and the metrics. So the detail of a strategy (trades, equity)
 * gives exactly the metrics of the table.
 */
import type { Config, ExitReason, Metrics, Side, Trade } from '../types';
import { atr, perYear, type Candles } from './candles';
import { Rng } from './rng';
import type { MockStrategy } from './strategies';

type Json = Record<string, unknown>;

/** Indicators need some candles before the first signal. */
const WARM_UP = 50;
const TOUCH = 1e-9;

export interface SimResult {
  metrics: Metrics;
  trades?: Trade[];
  equity?: Float64Array;
}

/** ATR series by period, computed once for a data set. */
export class AtrCache {
  private series = new Map<number, Float64Array>();
  constructor(private readonly candles: Candles) {}
  get(period: number): Float64Array {
    let s = this.series.get(period);
    if (!s) {
      s = atr(this.candles, period);
      this.series.set(period, s);
    }
    return s;
  }
}

const geometric = (rng: Rng, mean: number) => Math.floor(-Math.log(1 - rng.next()) * mean);

/** Distance of a stop or a target from the base price, or NaN when its ATR has no value yet. */
function distance(level: Json | undefined, base: number, signal: number, atrs: AtrCache): number | undefined {
  if (!level) return undefined;
  if (level.type === 'percent') return (base * Number(level.value)) / 100;
  return Number(level.mult) * atrs.get(Number(level.period))[signal];
}

export function simulate(c: Candles, s: MockStrategy, cfg: Config, seed: number, id: number, atrs: AtrCache, detail: boolean): SimResult {
  const n = c.close.length;
  const { open, high, low, close } = c;
  const rng = Rng.stream(seed ^ 0x5bd1e995, id);
  const slip = cfg.slippage_bps / 10_000;
  const fee = cfg.fee_bps / 10_000;
  const cap = cfg.initial_capital;
  const sides: Side[] = [];
  if (s.json.long) sides.push('long');
  if (s.json.short) sides.push('short');
  const { gap, hold, edge } = s.profile;

  let closed = 0;
  let peak = cap;
  let maxDd = 0;
  let maxDdPct = 0;
  let sumD = 0;
  let sumD2 = 0;
  let prevEq = cap;
  let count = 0;
  let wins = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let losing = 0;
  const trades: Trade[] | undefined = detail ? [] : undefined;
  const equity = detail ? new Float64Array(n) : undefined;
  let filled = 0;

  let t = WARM_UP;
  while (t < n) {
    const e = t + geometric(rng, gap);
    if (e >= n) break;
    // The look-ahead is the edge of the mock. It sees about as far as the strategy holds.
    const horizon = Math.min(e + Math.max(4, Math.min(Number.isFinite(hold) ? hold : 24, 60)), n - 1);
    const up = close[horizon] >= open[e];
    const informed = rng.chance(edge);
    let side: Side;
    if (sides.length === 2) side = informed ? (up ? 'long' : 'short') : rng.chance(0.5) ? 'long' : 'short';
    else {
      side = sides[0];
      if (informed && (side === 'long') !== up) {
        t = e + 1;
        continue;
      }
    }
    const rules = s.json[side] as Json;
    const base = open[e];
    const stopDist = distance(rules.stop as Json | undefined, base, e - 1, atrs);
    const targetDist = distance(rules.target as Json | undefined, base, e - 1, atrs);
    if (Number.isNaN(stopDist) || Number.isNaN(targetDist)) {
      t = e + 1;
      continue;
    }
    const dir = side === 'long' ? 1 : -1;
    const stop = stopDist === undefined ? undefined : base - dir * stopDist;
    const target = targetDist === undefined ? undefined : base + dir * targetDist;
    const signalAt = rules.exit !== undefined && Number.isFinite(hold) ? e + 1 + geometric(rng, hold) : Number.POSITIVE_INFINITY;
    const entryFill = base * (1 + dir * slip);
    const units = cfg.trade_value / entryFill;
    const entryFee = units * entryFill * fee;
    if (equity) equity.fill(cap + closed, filled, e);

    let x = e;
    for (; x < n; x++) {
      let reason: ExitReason | undefined;
      let market = 0;
      const o = open[x];
      if (x === signalAt) {
        reason = 'signal';
        market = o;
      } else if (dir === 1) {
        if (stop !== undefined && stop > 0 && o <= stop * (1 + TOUCH)) [reason, market] = ['stop', o];
        else if (target !== undefined && target > 0 && o >= target * (1 - TOUCH)) [reason, market] = ['target', o];
        else if (stop !== undefined && stop > 0 && low[x] <= stop * (1 + TOUCH)) [reason, market] = ['stop', stop];
        else if (target !== undefined && target > 0 && high[x] >= target * (1 - TOUCH)) [reason, market] = ['target', target];
      } else {
        if (stop !== undefined && stop > 0 && o >= stop * (1 - TOUCH)) [reason, market] = ['stop', o];
        else if (target !== undefined && target > 0 && o <= target * (1 + TOUCH)) [reason, market] = ['target', o];
        else if (stop !== undefined && stop > 0 && high[x] >= stop * (1 - TOUCH)) [reason, market] = ['stop', stop];
        else if (target !== undefined && target > 0 && low[x] <= target * (1 + TOUCH)) [reason, market] = ['target', target];
      }
      if (!reason && x === n - 1) [reason, market] = ['end_of_data', close[x]];
      let eq: number;
      if (reason) {
        const exitFill = market * (1 - dir * slip);
        const exitFee = units * exitFill * fee;
        const profit = units * (exitFill - entryFill) * dir - entryFee - exitFee;
        closed += profit;
        count++;
        if (profit > 0) {
          wins++;
          grossWin += profit;
        } else if (profit < 0) {
          losing++;
          grossLoss -= profit;
        }
        trades?.push({
          side,
          entry_index: e,
          exit_index: x,
          entry_price: entryFill,
          exit_price: exitFill,
          units,
          fees: entryFee + exitFee,
          swap: 0,
          profit,
          exit_reason: reason,
          entry_time: c.time[e],
          exit_time: c.time[x],
          gap_exit: (reason === 'stop' || reason === 'target') && market === o,
        });
        eq = cap + closed;
      } else {
        eq = cap + closed + units * (close[x] - entryFill) * dir - entryFee;
      }
      const d = eq - prevEq;
      sumD += d;
      sumD2 += d * d;
      prevEq = eq;
      if (eq > peak) peak = eq;
      const dd = peak - eq;
      if (dd > maxDd) maxDd = dd;
      if (peak > 0 && dd / peak > maxDdPct) maxDdPct = dd / peak;
      if (equity) equity[x] = eq;
      if (reason) break;
    }
    filled = x + 1;
    t = x + 1;
  }
  if (equity) equity.fill(cap + closed, filled, n);

  let sharpe: number | null = null;
  if (sumD !== 0 || sumD2 !== 0) {
    const mean = sumD / n;
    const std = Math.sqrt(Math.max(sumD2 / n - mean * mean, 0));
    sharpe = std > 0 ? (mean / std) * Math.sqrt(perYear(c.time)) : null;
  }
  const metrics: Metrics = {
    net_profit: closed,
    max_drawdown: maxDd,
    max_drawdown_pct: maxDdPct,
    sharpe,
    profit_factor: losing > 0 ? grossWin / grossLoss : null,
    win_rate: count > 0 ? wins / count : null,
    trades: count,
  };
  return { metrics, trades, equity };
}
