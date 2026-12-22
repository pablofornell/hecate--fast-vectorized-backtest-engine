/** Checks of the numbers in the setup forms. Thousands separators and spaces are allowed. */
import type { Config } from '../api/types';
import { check, type NumberRule } from '../ui/lib/numeric';

/** Commas between groups of three digits. `0,500` is not one: nobody writes 500 like that. */
const THOUSANDS = /^[+\-\u2212]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;

/**
 * Removes the separators that people type: `100,000`, `100 000`, `100_000`. Any other comma stays, so
 * the text is not a number: `2,5` must never become 25.
 */
export function cleanNumber(text: string): string {
  const t = text.replace(/[_\s]/g, '');
  return THOUSANDS.test(t) ? t.replaceAll(',', '') : t;
}

export function checkNumber(text: string, rule: NumberRule): { ok: true; value: number } | { ok: false; error: string } {
  const t = cleanNumber(text);
  if (t.includes(',')) return { ok: false, error: 'Use a point for decimals: 2.5. A comma only separates thousands: 10,000.' };
  return check(t, rule);
}

export const errorOf = (text: string, rule: NumberRule): string | undefined => {
  const r = checkNumber(text, rule);
  return r.ok ? undefined : r.error;
};

export const RULES = {
  candles: { min: 2, max: 5_000_000, integer: true } as NumberRule,
  seed: { min: 0, max: 4_294_967_295, integer: true } as NumberRule,
  count: { min: 1, max: 1_000_000, integer: true } as NumberRule,
  capital: { min: 0.01, max: 1e15, integer: false } as NumberRule,
  tradeValue: { min: 0.01, max: 1e15, integer: false } as NumberRule,
  bps: { min: 0, max: 1000, integer: false } as NumberRule,
};

export interface ConfigText {
  initial_capital: string;
  trade_value: string;
  fee_bps: string;
  slippage_bps: string;
}

const FIELD_RULES: Record<keyof ConfigText, NumberRule> = {
  initial_capital: RULES.capital,
  trade_value: RULES.tradeValue,
  fee_bps: RULES.bps,
  slippage_bps: RULES.bps,
};

const grouped = (v: number) => v.toLocaleString('en-US', { maximumFractionDigits: 8 });

export const configText = (c: Config): ConfigText => ({
  initial_capital: grouped(c.initial_capital),
  trade_value: grouped(c.trade_value),
  fee_bps: String(c.fee_bps),
  slippage_bps: String(c.slippage_bps),
});

/** The config, or the first error with the name of its field. */
export function parseConfig(t: ConfigText): { ok: true; config: Config } | { ok: false; field: keyof ConfigText; error: string } {
  const out: Partial<Config> = {};
  for (const field of Object.keys(FIELD_RULES) as (keyof ConfigText)[]) {
    const r = checkNumber(t[field], FIELD_RULES[field]);
    if (!r.ok) return { ok: false, field, error: r.error };
    out[field] = r.value;
  }
  return { ok: true, config: out as Config };
}

export const fieldRule = (field: keyof ConfigText): NumberRule => FIELD_RULES[field];
