/**
 * Random strategies for the browser mock, in the JSON of the engine (docs/SPEC.md section 8). A port
 * of the shapes of `fvbe_engine::random`: fixed ladders of periods, 1 to 3 conditions, stops and
 * targets in percent or ATR, and the same kind of names (`S00042 EMA20 x> EMA50 +1 LS`).
 */
import type { StrategyJson } from '../types';
import { Rng } from './rng';

type Json = Record<string, unknown>;

const MA_PERIODS = [5, 8, 10, 14, 20, 30, 50, 100, 200];
const BAND_PERIODS = [10, 14, 20, 30, 50];
const BAND_MULTS = [1.5, 2, 2.5];
const CHANNEL_PERIODS = [10, 20, 30, 50, 100, 200];
const RSI_PERIODS = [5, 7, 9, 14, 21, 28];
const STOCH_PERIODS = [5, 9, 14, 21];
const ROC_PERIODS = [3, 5, 10, 14, 20, 30, 50];
const MACD_SETS: [number, number][] = [
  [12, 26],
  [8, 21],
  [5, 35],
  [19, 39],
];
const MACD_SIGNALS = [9, 5];
const VOLUME_PERIODS = [10, 20, 50, 100];
export const ATR_PERIODS = [7, 10, 14, 20, 30];
const STOP_PERCENTS = [1, 1.5, 2, 3, 5, 8];
const TARGET_PERCENTS = [1.5, 2, 3, 4, 6, 8, 12];
const STOP_ATR_MULTS = [1, 1.5, 2, 3];
const TARGET_ATR_MULTS = [1.5, 2, 3, 4, 6];

type Kind = 'ma_cross' | 'price_vs_ma' | 'rsi' | 'stoch' | 'roc' | 'macd' | 'bollinger' | 'donchian' | 'volume';
const KINDS: Kind[] = ['ma_cross', 'price_vs_ma', 'rsi', 'stoch', 'roc', 'macd', 'bollinger', 'donchian', 'volume'];
const KIND_WEIGHTS = [3, 3, 2, 1, 1, 2, 2, 2, 1];

const ind = (indicator: Json) => ({ indicator });
const value = (v: number) => ({ value: v });
const price = (field: string) => ({ price: field });
const is = (a: Json, op: string, b: Json) => ({ is: [a, op, b] });
const compare = (bullish: boolean, cross: boolean) =>
  bullish ? (cross ? 'crosses_above' : 'above') : cross ? 'crosses_below' : 'below';

function oscillator(rng: Rng, indicator: Json, bullish: boolean, cross: boolean, offsets: number[], low: number[], high: number[]) {
  const line = ind(indicator);
  if (rng.chance(0.5)) {
    if (cross) return is(line, compare(bullish, true), value(50));
    const offset = rng.pick(offsets);
    return bullish ? is(line, 'above', value(50 + offset)) : is(line, 'below', value(50 - offset));
  }
  if (bullish) return is(line, cross ? 'crosses_above' : 'below', value(rng.pick(low)));
  return is(line, cross ? 'crosses_below' : 'above', value(rng.pick(high)));
}

function condition(rng: Rng, kind: Kind, bullish: boolean, cross: boolean): Json {
  const op = compare(bullish, cross);
  switch (kind) {
    case 'ma_cross': {
      const a = rng.below(MA_PERIODS.length - 1);
      const b = a + 1 + rng.below(MA_PERIODS.length - 1 - a);
      const type = rng.chance(0.5) ? 'sma' : 'ema';
      return is(ind({ type, period: MA_PERIODS[a] }), op, ind({ type, period: MA_PERIODS[b] }));
    }
    case 'price_vs_ma': {
      const field = rng.chance(0.85) ? 'close' : 'open';
      const type = rng.chance(0.5) ? 'sma' : 'ema';
      return is(price(field), op, ind({ type, period: rng.pick(MA_PERIODS) }));
    }
    case 'rsi':
      return oscillator(rng, { type: 'rsi', period: rng.pick(RSI_PERIODS) }, bullish, cross, [0, 5, 10], [20, 25, 30, 35], [65, 70, 75, 80]);
    case 'stoch':
      return oscillator(rng, { type: 'stoch_k', period: rng.pick(STOCH_PERIODS) }, bullish, cross, [0, 10, 20], [10, 20, 30], [70, 80, 90]);
    case 'roc': {
      const level = cross ? 0 : rng.pick([0, 1, 2, 5]);
      return is(ind({ type: 'roc', period: rng.pick(ROC_PERIODS) }), op, value(bullish ? level : -level));
    }
    case 'macd': {
      const [fast, slow] = rng.pick(MACD_SETS);
      const line = ind({ type: 'macd_line', fast, slow });
      if (rng.chance(0.6)) return is(line, op, ind({ type: 'macd_signal', fast, slow, signal: rng.pick(MACD_SIGNALS) }));
      return is(line, op, value(0));
    }
    case 'bollinger': {
      const period = rng.pick(BAND_PERIODS);
      const mult = rng.pick(BAND_MULTS);
      const upper = ind({ type: 'bollinger_upper', period, mult });
      const lower = ind({ type: 'bollinger_lower', period, mult });
      if (rng.chance(0.5)) return is(price('close'), op, bullish ? upper : lower);
      return bullish
        ? is(price('close'), cross ? 'crosses_above' : 'below', lower)
        : is(price('close'), cross ? 'crosses_below' : 'above', upper);
    }
    case 'donchian': {
      const period = rng.pick(CHANNEL_PERIODS);
      return is(price('close'), op, ind({ type: bullish ? 'donchian_high' : 'donchian_low', period }));
    }
    case 'volume':
      return is(price('volume'), 'above', ind({ type: 'volume_sma', period: rng.pick(VOLUME_PERIODS) }));
  }
}

function conditions(rng: Rng, n: number, bullish: boolean, exit: boolean, volumeOk: boolean): Json[] {
  const used: Kind[] = [];
  const rules: Json[] = [];
  for (let i = 0; i < n; i++) {
    let kind: Kind;
    for (;;) {
      kind = KINDS[rng.weighted(KIND_WEIGHTS)];
      const allowed = kind !== 'volume' || (volumeOk && i > 0 && !exit);
      if (allowed && !used.includes(kind)) break;
    }
    used.push(kind);
    const cross = (i === 0 && rng.chance(0.5)) || (i > 0 && !volumeOk && rng.chance(0.3));
    rules.push(condition(rng, kind, bullish, cross));
  }
  return rules;
}

function entryRule(rng: Rng, bullish: boolean): Json {
  const n = 1 + rng.weighted([25, 45, 30]);
  const shape = n === 1 ? 0 : rng.weighted([70, 15, 15]);
  if (shape === 0) {
    const rules = conditions(rng, n, bullish, false, n > 1);
    return n === 1 && !rng.chance(0.33) ? rules[0] : { all: rules };
  }
  if (shape === 1) return { any: conditions(rng, n, bullish, false, false) };
  const [c0, c1, c2] = conditions(rng, 3, bullish, false, false);
  return rng.chance(0.5) ? { all: [c0, { any: [c1, c2] }] } : { any: [c0, { all: [c1, c2] }] };
}

function level(rng: Rng, weights: number[], percents: number[], mults: number[]): Json | undefined {
  switch (rng.weighted(weights)) {
    case 0:
      return undefined;
    case 1:
      return { type: 'percent', value: rng.pick(percents) };
    default:
      return { type: 'atr', period: rng.pick(ATR_PERIODS), mult: rng.pick(mults) };
  }
}

function side(rng: Rng, long: boolean): Json {
  const entry = entryRule(rng, long);
  const exit = rng.chance(0.65) ? conditions(rng, 1, !long, true, false)[0] : undefined;
  let stop = level(rng, [20, 50, 30], STOP_PERCENTS, STOP_ATR_MULTS);
  const target = level(rng, [35, 40, 25], TARGET_PERCENTS, TARGET_ATR_MULTS);
  if (!exit && !stop && !target) stop = { type: 'percent', value: rng.pick(STOP_PERCENTS) };
  const out: Json = { entry };
  if (exit) out.exit = exit;
  if (stop) out.stop = stop;
  if (target) out.target = target;
  return out;
}

const SYMBOLS: Record<string, string> = { above: '>', below: '<', crosses_above: 'x>', crosses_below: 'x<' };

/** The short label of an operand, as the engine writes it in a name. */
export function operandLabel(operand: Json): string {
  if ('price' in operand) {
    const f = String(operand.price);
    return f[0].toUpperCase() + f.slice(1);
  }
  if ('value' in operand) return String(operand.value);
  const i = operand.indicator as Json;
  const p = i.period;
  switch (i.type) {
    case 'sma':
      return `SMA${p}`;
    case 'ema':
      return `EMA${p}`;
    case 'rsi':
      return `RSI${p}`;
    case 'atr':
      return `ATR${p}`;
    case 'roc':
      return `ROC${p}`;
    case 'stoch_k':
      return `Stoch${p}`;
    case 'bollinger_upper':
      return `BBup${p}/${i.mult}`;
    case 'bollinger_lower':
      return `BBlo${p}/${i.mult}`;
    case 'macd_line':
      return `MACD${i.fast}/${i.slow}`;
    case 'macd_signal':
      return `MACDsig${i.fast}/${i.slow}/${i.signal}`;
    case 'donchian_high':
      return `DonHi${p}`;
    case 'donchian_low':
      return `DonLo${p}`;
    case 'volume_sma':
      return `VolSMA${p}`;
    default:
      return String(i.type);
  }
}

function leaves(rule: Json): Json[] {
  const group = (rule.all ?? rule.any) as Json[] | undefined;
  return group ? group.flatMap(leaves) : [rule];
}

function describe(rule: Json): string {
  const all = leaves(rule);
  const [a, op, b] = all[0].is as [Json, string, Json];
  let text = `${operandLabel(a)} ${SYMBOLS[op]} ${operandLabel(b)}`;
  if (all.length > 1) text += ` +${all.length - 1}`;
  return text;
}

/** What the mock simulation needs to know about a strategy beyond its rules. Not part of the JSON. */
export interface Profile {
  /** Mean number of candles between a flat position and the next entry. */
  gap: number;
  /** Mean number of candles until the exit rule fires (Infinity without an exit rule). */
  hold: number;
  /** Share of entries that see the next move: the edge of the strategy. */
  edge: number;
}

export interface MockStrategy {
  json: StrategyJson;
  profile: Profile;
}

/** Strategy `index` of `seed`. */
export function strategy(seed: number, index: number): MockStrategy {
  const rng = Rng.stream(seed, index);
  const kind = rng.weighted([40, 20, 40]);
  const long = kind === 0 || kind === 2 ? side(rng, true) : undefined;
  const short = kind === 1 || kind === 2 ? side(rng, false) : undefined;
  const first = (long ?? short)!;
  const suffix = kind === 0 ? 'L' : kind === 1 ? 'S' : 'LS';
  const json: StrategyJson = { name: `S${String(index).padStart(5, '0')} ${describe(first.entry as Json)} ${suffix}` };
  if (long) json.long = long;
  if (short) json.short = short;
  return { json, profile: profileFor(rng, json) };
}

/** Crosses are rare events: a rule that needs one trades less often than a rule on a state. */
function crossCount(rule: Json): number {
  return leaves(rule).filter((l) => String((l.is as unknown[])[1]).startsWith('crosses')).length;
}

export function profileFor(rng: Rng, json: StrategyJson): Profile {
  const sides = [json.long, json.short].filter(Boolean) as Json[];
  const crosses = sides.reduce((s, r) => s + crossCount(r.entry as Json), 0);
  const conditionsCount = sides.reduce((s, r) => s + leaves(r.entry as Json).length, 0) / sides.length;
  // A log-uniform spread of trade counts; every AND condition and cross makes entries rarer.
  const base = Math.exp(Math.log(12) + rng.next() * Math.log(80));
  const gap = rng.chance(0.004) ? 1e12 : base * (1 + crosses * 1.6) * (0.6 + conditionsCount * 0.5);
  const hasExit = sides.some((r) => r.exit !== undefined);
  const hold = hasExit ? Math.exp(Math.log(4) + rng.next() * Math.log(40)) : Number.POSITIVE_INFINITY;
  // Most random strategies have no edge. A few see the next move a little.
  const lucky = rng.chance(0.07);
  const edge = Math.max(0, lucky ? 0.25 + rng.next() * 0.5 : 0.03 * rng.normal() + 0.01);
  return { gap, hold, edge };
}

export function strategies(count: number, seed: number): MockStrategy[] {
  return Array.from({ length: count }, (_, i) => strategy(seed, i));
}

/** The sides that a strategy has rules for. */
export function sidesOf(json: StrategyJson): ('long' | 'short')[] {
  const out: ('long' | 'short')[] = [];
  if (json.long) out.push('long');
  if (json.short) out.push('short');
  return out;
}
