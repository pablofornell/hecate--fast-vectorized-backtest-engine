/**
 * A readable view of a strategy's JSON (docs/SPEC.md section 8): the rule tree of each side, the
 * stop and the target. The app shows strategies; it never edits them. Unknown shapes are kept as
 * raw JSON, so a newer engine format still shows.
 */
import type { Side, StrategyJson } from '../api/types';
import { num } from './format';

type Json = Record<string, unknown>;

export type Operand =
  | { kind: 'price'; field: string }
  | { kind: 'value'; value: number }
  | { kind: 'indicator'; type: string; params: Record<string, number> }
  | { kind: 'unknown'; raw: unknown };

export type Op = 'above' | 'below' | 'crosses_above' | 'crosses_below';

export type RuleNode =
  | { kind: 'all' | 'any'; children: RuleNode[] }
  | { kind: 'is'; a: Operand; op: Op | string; b: Operand }
  | { kind: 'unknown'; raw: unknown };

export type Level = { kind: 'percent'; value: number } | { kind: 'atr'; period: number; mult: number } | { kind: 'unknown'; raw: unknown };

export interface SideView {
  side: Side;
  entry: RuleNode;
  exit?: RuleNode;
  stop?: Level;
  target?: Level;
}

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

export function parseOperand(raw: unknown): Operand {
  if (!isObject(raw)) return { kind: 'unknown', raw };
  if (typeof raw.price === 'string') return { kind: 'price', field: raw.price };
  if (typeof raw.value === 'number') return { kind: 'value', value: raw.value };
  if (isObject(raw.indicator) && typeof raw.indicator.type === 'string') {
    const params: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw.indicator)) if (k !== 'type' && typeof v === 'number') params[k] = v;
    return { kind: 'indicator', type: raw.indicator.type, params };
  }
  return { kind: 'unknown', raw };
}

export function parseRule(raw: unknown): RuleNode {
  if (!isObject(raw)) return { kind: 'unknown', raw };
  for (const kind of ['all', 'any'] as const) {
    const group = raw[kind];
    if (Array.isArray(group)) return { kind, children: group.map(parseRule) };
  }
  if (Array.isArray(raw.is) && raw.is.length === 3) {
    const [a, op, b] = raw.is;
    return { kind: 'is', a: parseOperand(a), op: String(op), b: parseOperand(b) };
  }
  return { kind: 'unknown', raw };
}

export function parseLevel(raw: unknown): Level | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (isObject(raw) && raw.type === 'percent' && typeof raw.value === 'number') return { kind: 'percent', value: raw.value };
  if (isObject(raw) && raw.type === 'atr' && typeof raw.period === 'number' && typeof raw.mult === 'number')
    return { kind: 'atr', period: raw.period, mult: raw.mult };
  return { kind: 'unknown', raw };
}

/** The sides of a strategy, long first. */
export function parseStrategy(json: StrategyJson): SideView[] {
  const out: SideView[] = [];
  for (const side of ['long', 'short'] as const) {
    const raw = json[side];
    if (!isObject(raw)) continue;
    out.push({
      side,
      entry: parseRule(raw.entry),
      exit: raw.exit === undefined ? undefined : parseRule(raw.exit),
      stop: parseLevel(raw.stop),
      target: parseLevel(raw.target),
    });
  }
  return out;
}

const INDICATOR_NAMES: Record<string, string> = {
  sma: 'SMA',
  ema: 'EMA',
  rsi: 'RSI',
  atr: 'ATR',
  roc: 'ROC',
  stoch_k: 'Stochastic %K',
  bollinger_upper: 'Bollinger upper',
  bollinger_lower: 'Bollinger lower',
  macd_line: 'MACD line',
  macd_signal: 'MACD signal',
  donchian_high: 'Donchian high',
  donchian_low: 'Donchian low',
  volume_sma: 'Volume SMA',
};
/** The order of the parameters in the text, as in the engine. */
const PARAM_ORDER = ['period', 'fast', 'slow', 'signal', 'mult'];

/** A number with its own digits, at most about 8 of them: a small value must not show as zero. */
function plain(v: number): string {
  if (Number.isInteger(v)) return String(v);
  const decimals = Math.min(100, Math.max(4, 7 - Math.floor(Math.log10(Math.abs(v)))));
  return num(v, decimals).replace(/\.?0+$/, '');
}

export function operandText(o: Operand): string {
  switch (o.kind) {
    case 'price':
      return o.field[0].toUpperCase() + o.field.slice(1);
    case 'value':
      return plain(o.value);
    case 'indicator': {
      const name = INDICATOR_NAMES[o.type] ?? o.type;
      const keys = Object.keys(o.params).sort((a, b) => PARAM_ORDER.indexOf(a) - PARAM_ORDER.indexOf(b));
      return keys.length ? `${name}(${keys.map((k) => plain(o.params[k])).join(', ')})` : name;
    }
    case 'unknown':
      return JSON.stringify(o.raw);
  }
}

export const OP_TEXT: Record<Op, string> = {
  above: 'is above',
  below: 'is below',
  crosses_above: 'crosses above',
  crosses_below: 'crosses below',
};
export const opText = (op: string): string => OP_TEXT[op as Op] ?? op;
/** `true` for an event (a cross), `false` for a state. */
export const isCross = (op: string): boolean => op.startsWith('crosses');

export const GROUP_TEXT = { all: 'All of', any: 'Any of' } as const;

/** The rule as one sentence, for a screen reader and a tooltip. */
export function ruleText(node: RuleNode): string {
  switch (node.kind) {
    case 'is':
      return `${operandText(node.a)} ${opText(node.op)} ${operandText(node.b)}`;
    case 'all':
    case 'any': {
      const parts = node.children.map((c) => (c.kind === 'all' || c.kind === 'any' ? `(${ruleText(c)})` : ruleText(c)));
      return parts.join(node.kind === 'all' ? ' and ' : ' or ');
    }
    case 'unknown':
      return JSON.stringify(node.raw);
  }
}

/** Number of comparisons in a rule. */
export function leafCount(node: RuleNode): number {
  return node.kind === 'all' || node.kind === 'any' ? node.children.reduce((s, c) => s + leafCount(c), 0) : 1;
}

/**
 * The text of a stop or a target. A long stop and a short target are below the entry open; a long
 * target and a short stop are above it (SPEC section 3).
 */
export function levelText(level: Level, side: Side, role: 'stop' | 'target'): string {
  const below = (side === 'long') === (role === 'stop');
  const where = `${below ? 'below' : 'above'} the entry open`;
  switch (level.kind) {
    case 'percent':
      return `${plain(level.value)}% ${where}`;
    case 'atr':
      return `${plain(level.mult)} \u00d7 ATR(${level.period}) ${where}`;
    case 'unknown':
      return JSON.stringify(level.raw);
  }
}

/** Indent the JSON with two spaces, as a file. */
export const prettyJson = (json: unknown): string => JSON.stringify(json, null, 2);

/** Tokens of pretty JSON for colouring: key, string, number, literal or punctuation. */
export type JsonToken = { kind: 'key' | 'string' | 'number' | 'literal' | 'punct' | 'space'; text: string };

export function tokenizeJson(text: string): JsonToken[] {
  const out: JsonToken[] = [];
  const re = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|(true|false|null)|([{}[\],:])|(\s+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[1] !== undefined) {
      out.push({ kind: m[2] ? 'key' : 'string', text: m[1] });
      if (m[2]) out.push({ kind: 'punct', text: m[2] });
    } else if (m[3] !== undefined) out.push({ kind: 'number', text: m[3] });
    else if (m[4] !== undefined) out.push({ kind: 'literal', text: m[4] });
    else if (m[5] !== undefined) out.push({ kind: 'punct', text: m[5] });
    else out.push({ kind: 'space', text: m[6] });
  }
  return out;
}
