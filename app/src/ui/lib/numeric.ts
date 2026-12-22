/**
 * Check of a number that the user types. Port of `src/numeric.rs`.
 *
 * A form calls `check` on each change. The message is short and tells the user what to do.
 */

/** The rule for one number field. */
export interface NumberRule {
  /** Smallest allowed value. */
  min?: number;
  /** Largest allowed value. */
  max?: number;
  /** `true` when the value must be a whole number. */
  integer: boolean;
}

/** Rule constructors (Rust: `NumberRule::ANY`, `at_least`, `whole_at_least`, `whole_between`). */
export const NumberRule = {
  ANY: { integer: false } as NumberRule,
  atLeast: (min: number): NumberRule => ({ min, integer: false }),
  wholeAtLeast: (min: number): NumberRule => ({ min, integer: true }),
  wholeBetween: (min: number, max: number): NumberRule => ({ min, max, integer: true }),
};

/** Result of a check: the value, or a message for the user. */
export type CheckResult = { ok: true; value: number } | { ok: false; error: string };

/** Writes a limit without a trailing `.0` and never in exponent form (like Rust `{}` of f64). */
function limitText(value: number): string {
  if (Number.isInteger(value) && Math.abs(value) < 1e15) return String(value);
  const text = String(value);
  if (!/e/i.test(text)) return text;
  return value.toFixed(20).replace(/\.?0+$/, '');
}

/** Rust `str::parse::<i64>()`: an optional sign and digits only. */
const INT = /^[+-]?\d+$/;
/** Rust `str::parse::<f64>()` without inf/NaN: decimal with an optional exponent. */
const FLOAT = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

/** Reads the text as a number and checks the rule. */
export function check(text: string, rule: NumberRule): CheckResult {
  const t = text.trim();
  if (t === '') return { ok: false, error: 'Enter a value.' };
  let value: number;
  if (rule.integer) {
    if (!INT.test(t)) return { ok: false, error: 'Enter a whole number.' };
    value = Number(t);
  } else {
    if (!FLOAT.test(t)) return { ok: false, error: 'Enter a number.' };
    value = Number(t);
    if (!Number.isFinite(value)) return { ok: false, error: 'Enter a number.' };
  }
  const { min, max } = rule;
  if (min !== undefined && max !== undefined && (value < min || value > max)) {
    return { ok: false, error: `Use a value from ${limitText(min)} to ${limitText(max)}.` };
  }
  if (min !== undefined && value < min) return { ok: false, error: `Use a value of ${limitText(min)} or more.` };
  if (max !== undefined && value > max) return { ok: false, error: `Use a value of ${limitText(max)} or less.` };
  return { ok: true, value };
}

/** The error message of a check, or `undefined` when the text is valid. */
export const checkError = (text: string, rule: NumberRule): string | undefined => {
  const r = check(text, rule);
  return r.ok ? undefined : r.error;
};
