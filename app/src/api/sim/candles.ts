/**
 * Synthetic candles for the browser mock. The same model as `fvbe_engine::data::synthetic`: regimes
 * of volatility and drift, gaps at the open, rare fat-tail candles and a pull back to the start
 * price, so 100,000 candles stay in a sane range.
 */
import { Rng } from './rng';

export interface Candles {
  time: Float64Array;
  open: Float64Array;
  high: Float64Array;
  low: Float64Array;
  close: Float64Array;
  volume: Float64Array;
  /** `false` for a file without a volume column: the volume is 0. */
  hasVolume: boolean;
}

/** 2020-01-01 00:00 UTC, as in the engine. */
export const START_MS = 1_577_836_800_000;
export const HOUR_MS = 3_600_000;
const START_PRICE = 100;
// The engine pulls with 3e-5. The mock pulls harder towards an anchor that wanders slowly, so the
// prices stay plausible (multi-year trends, no 100x excursions) for screenshots.
const PULL = 1e-3;
const ANCHOR_SIGMA = 0.0012;
const MIN_PRICE = 2;
const MAX_PRICE = 20_000;

const toTick = (price: number) => Math.round(price * 100) / 100;

export function synthetic(count: number, seed: number, intervalMs = HOUR_MS, startMs = START_MS, startPrice = START_PRICE): Candles {
  const n = Math.max(count, 2);
  const rng = new Rng(seed);
  const c: Candles = {
    time: new Float64Array(n),
    open: new Float64Array(n),
    high: new Float64Array(n),
    low: new Float64Array(n),
    close: new Float64Array(n),
    volume: new Float64Array(n),
    hasVolume: true,
  };
  let anchor = Math.log(startPrice);
  const [lo, hi] = [Math.log(MIN_PRICE), Math.log(MAX_PRICE)];
  const clamp = (v: number) => Math.min(Math.max(v, lo), hi);
  let x = anchor;
  let sigma = 0.004;
  let drift = 0;
  let left = 0;
  for (let i = 0; i < n; i++) {
    if (left === 0) {
      sigma = Math.min(Math.max(0.004 * Math.exp(0.7 * rng.normal()), 0.0008), 0.015);
      drift = sigma * 0.03 * rng.normal();
      left = 100 + Math.floor(-Math.log(1 - rng.next()) * 600);
    }
    left--;
    anchor += ANCHOR_SIGMA * rng.normal();
    const gap = i > 0 && rng.chance(0.08) ? sigma * 0.8 * rng.normal() : 0;
    const xo = clamp(x + gap);
    const shock = rng.normal() * (rng.chance(0.02) ? 3 : 1);
    const xc = clamp(xo + drift + sigma * shock - PULL * (xo - anchor));
    const o = toTick(Math.exp(xo));
    const cl = toTick(Math.exp(xc));
    const h = Math.max(o, cl) * Math.exp(sigma * 0.6 * Math.abs(rng.normal()));
    const l = Math.min(o, cl) * Math.exp(-sigma * 0.6 * Math.abs(rng.normal()));
    c.open[i] = o;
    c.close[i] = cl;
    c.high[i] = Math.max(toTick(h), o, cl);
    c.low[i] = Math.max(Math.min(toTick(l), o, cl), 0.01);
    const activity = sigma / 0.004;
    c.volume[i] = Math.round(1_000 * activity * (0.5 + Math.abs(shock)) * Math.exp(0.25 * rng.normal()) * 100) / 100;
    c.time[i] = startMs + i * intervalMs;
    x = xc;
  }
  return c;
}

/** Median time between two candles. */
export function medianInterval(time: Float64Array): number {
  const n = time.length;
  if (n < 2) return 0;
  // A sample is enough for a median of a regular series.
  const step = Math.max(1, Math.floor((n - 1) / 2_000));
  const gaps: number[] = [];
  for (let i = 1; i < n; i += step) gaps.push(time[i] - time[i - 1]);
  gaps.sort((a, b) => a - b);
  return gaps[gaps.length >> 1];
}

/** Candles in a year, from the real time span (as `Candles::per_year`). */
export function perYear(time: Float64Array): number {
  const n = time.length;
  const span = time[n - 1] - time[0];
  return span > 0 ? ((n - 1) * 365.25 * 86_400_000) / span : 1;
}

/** Wilder ATR of `period` (SPEC section 6). The first value is at `period - 1`. */
export function atr(c: Candles, period: number): Float64Array {
  const n = c.close.length;
  const out = new Float64Array(n).fill(Number.NaN);
  let sum = 0;
  let value = 0;
  for (let t = 0; t < n; t++) {
    const tr =
      t === 0
        ? c.high[0] - c.low[0]
        : Math.max(c.high[t] - c.low[t], Math.abs(c.high[t] - c.close[t - 1]), Math.abs(c.low[t] - c.close[t - 1]));
    if (t < period) {
      sum += tr;
      if (t === period - 1) {
        value = sum / period;
        out[t] = value;
      }
    } else {
      value = (value * (period - 1) + tr) / period;
      out[t] = value;
    }
  }
  return out;
}
