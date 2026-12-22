/**
 * Color parsing and a diverging color scale. Port of `src/heat.rs`.
 *
 * The scale is diverging. A value below zero blends the neutral color toward the loss color.
 * A value above zero blends it toward the profit color. The caller reads the three colors
 * from the CSS variables, so the scale follows the theme. The charts use `parseColor`.
 */

/** A color with 8-bit channels. */
export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const rgb = (r: number, g: number, b: number): Rgb => ({ r, g, b });

/** Returns the CSS text `rgb(r, g, b)`. */
export const css = (c: Rgb): string => `rgb(${c.r}, ${c.g}, ${c.b})`;

/** Returns the perceived brightness from 0 to 255. */
export const luma = (c: Rgb): number => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

/** Rust `f64 as u8`: saturates to 0..255 and maps NaN to 0. */
const toU8 = (value: number): number => (Number.isNaN(value) ? 0 : Math.min(255, Math.max(0, Math.trunc(value))));

/** Parses `#rgb`, `#rrggbb`, `rgb(r, g, b)` or `rgba(r, g, b, a)`. The function ignores the alpha channel. */
export function parseColor(text: string): Rgb | undefined {
  const t = text.trim();
  if (t.startsWith('#')) {
    const hex = t.slice(1);
    if (hex.length === 3) {
      if (!/^[0-9a-fA-F]{3}$/.test(hex)) return undefined;
      const [r, g, b] = [...hex].map((c) => parseInt(c, 16) * 17);
      return rgb(r, g, b);
    }
    if (hex.length === 6) {
      if (!/^[0-9a-fA-F]{6}$/.test(hex)) return undefined;
      const value = parseInt(hex, 16);
      return rgb((value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff);
    }
    return undefined;
  }
  const prefix = t.startsWith('rgba(') ? 'rgba(' : t.startsWith('rgb(') ? 'rgb(' : undefined;
  if (!prefix || !t.endsWith(')')) return undefined;
  const parts = t
    .slice(prefix.length, -1)
    .split(/[, /]/)
    .filter((part) => part !== '');
  if (parts.length < 3) return undefined;
  const channels: number[] = [];
  for (const part of parts.slice(0, 3)) {
    // Rust `str::parse::<f64>` accepts plain decimal numbers only.
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(part)) return undefined;
    channels.push(toU8(Math.round(Number(part))));
  }
  return rgb(channels[0], channels[1], channels[2]);
}

/** Blends two colors. `t` is 0 for `a` and 1 for `b`. */
export function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = Math.min(Math.max(t, 0), 1);
  const channel = (x: number, y: number) => toU8(Math.round(x + (y - x) * k));
  return rgb(channel(a.r, b.r), channel(a.g, b.g), channel(a.b, b.b));
}

/** The three colors of the scale. */
export interface Palette {
  /** Color at the most negative value. */
  negative: Rgb;
  /** Color at zero. */
  neutral: Rgb;
  /** Color at the most positive value. */
  positive: Rgb;
}

/** Maximum share of the full color that a cell gets. Keeps text readable on top of a cell. */
const MAX_STRENGTH = 0.85;

/**
 * Returns the color of `value` on a diverging scale for the data range `[min, max]`.
 *
 * When the range crosses zero, zero is the neutral point. When all values have one sign,
 * the lowest value is neutral and the extreme value gets the full color.
 */
export const diverging = (value: number, min: number, max: number, palette: Palette): Rgb =>
  divergingCapped(value, min, max, palette, MAX_STRENGTH);

/** Same as `diverging`, but the extreme value gets only `cap` of the full color (0 to 1). */
export function divergingCapped(value: number, min: number, max: number, palette: Palette, cap: number): Rgb {
  if (!Number.isFinite(value)) return palette.neutral;
  let target: Rgb;
  let t: number;
  if (min < 0 && max > 0) {
    [target, t] = value >= 0 ? [palette.positive, value / max] : [palette.negative, value / min];
  } else if (max <= 0) {
    // Only negative or zero values: the closest value to zero is neutral.
    const span = Math.abs(min - max);
    [target, t] = [palette.negative, span > 0 ? (max - value) / span : 0];
  } else {
    const span = max - min;
    [target, t] = [palette.positive, span > 0 ? (value - min) / span : 0];
  }
  const clamp01 = (x: number) => Math.min(Math.max(x, 0), 1);
  return mix(palette.neutral, target, clamp01(t) * clamp01(cap));
}
