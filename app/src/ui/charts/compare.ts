/** Pure logic of the comparison chart: the series palette and the curve points. Port of `charts/compare.rs`. */

/**
 * CSS variables for the series colors, in order. The legend uses the same list.
 *
 * These are the rainbow tokens of the Kairos Fibonacci tool. The list skips `--rainbow-1` and
 * `--rainbow-7` (gray) and `--rainbow-9` (a repeat of `--rainbow-2`), so each color is distinct.
 * Green (`--rainbow-4`) and red (`--rainbow-2`) come last, because they also mean profit and loss.
 */
export const PALETTE_VARS = [
  '--rainbow-8',
  '--rainbow-3',
  '--rainbow-10',
  '--rainbow-6',
  '--rainbow-11',
  '--rainbow-5',
  '--rainbow-4',
  '--rainbow-2',
] as const;

export type PaletteVar = (typeof PALETTE_VARS)[number];

/** Returns the CSS variable name for the series with this index. The list wraps around. */
export const seriesVar = (index: number): PaletteVar => PALETTE_VARS[index % PALETTE_VARS.length];

/** Returns a stable CSS variable name for a key, for example a strategy name. The same key always gives the same color. */
export function tagVar(key: string): PaletteVar {
  // FNV-1a hash over the UTF-8 bytes, 64 bits: simple and the same on each machine.
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(key)) {
    hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return seriesVar(Number(hash % BigInt(PALETTE_VARS.length)));
}

/** One curve: label and points `[seconds, equity]`. */
export interface Curve {
  /** Name of the run. */
  label: string;
  /** Points in time order. */
  points: readonly (readonly [number, number])[];
}

/** One chart point: time in seconds and value. */
export interface Point {
  time: number;
  value: number;
}

/** Converts a curve to chart points. With `normalize`, the value is the return in percent. */
export function curvePoints(curve: Curve, normalize: boolean): Point[] {
  const base = curve.points.length > 0 ? curve.points[0][1] : 1;
  const out: Point[] = [];
  for (const [time, value] of curve.points) {
    if (out.length > 0 && out[out.length - 1].time >= time) continue;
    out.push({ time, value: normalize && base !== 0 ? (value / base - 1) * 100 : value });
  }
  return out;
}
