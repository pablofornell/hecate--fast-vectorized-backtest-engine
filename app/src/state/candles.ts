/**
 * The candles of the data set for the charts, from `get_candles`. A data set of up to 200,000 candles
 * loads once and stays for every strategy. A larger one loads a window of 200,000 candles around the
 * place that the user looks at. The small close line of the setup has its own few candles
 * (`ensurePreview`), so a change of view never moves the window of the strategy charts.
 */
import { createSignal } from 'solid-js';
import * as api from '../api/client';
import type { CandleSlice } from '../api/types';
import { failed, loading, ready, type Load } from './load';

/** The most candles of one `get_candles` call, and of one window. */
export const WINDOW = 200_000;
/** Candles between a place that the user looks at and an inner edge of the window. */
const MARGIN = 2_000;

export interface CandleWindow {
  /** Index of the first candle of the window in the data set. */
  from: number;
  /** Number of candles of the data set. */
  total: number;
  slice: CandleSlice;
}

const [win, setWin] = createSignal<Load<CandleWindow>>({ status: 'idle' });
export const candleWindow = win;
let key = '';
let generation = 0;
/** The window that loads now. */
let loadingRange: [number, number] = [0, 0];

/** The window `[from, to)` that holds `center` for a data set of `total` candles. */
export function windowAround(center: number, total: number, size = WINDOW): [number, number] {
  if (total <= size) return [0, total];
  const from = Math.min(Math.max(0, Math.round(center - size / 2)), total - size);
  return [from, from + size];
}

/**
 * Makes sure that the window holds the candles `first` to `last`, for example the entry and the exit
 * of a trade. A trade that is longer than a window shows from its entry. `dataKey` changes with the
 * data set.
 */
export async function ensureCandles(dataKey: string, total: number, first: number, last = first): Promise<void> {
  const until = Math.min(last, first + WINDOW - 2 * MARGIN - 1);
  // Near an inner edge of the window a new window is worth it; at the ends of the data it is not.
  const holds = (from: number, to: number) => (from === 0 || first >= from + MARGIN) && (to >= total || until < to - MARGIN);
  const now = win();
  if (key === dataKey) {
    if (now.status === 'ready' && holds(now.value.from, now.value.from + now.value.slice.time.length)) return;
    if (now.status === 'loading' && holds(...loadingRange)) return;
  }
  key = dataKey;
  const [from, to] = windowAround((first + until) / 2, total);
  loadingRange = [from, to];
  const gen = ++generation;
  setWin(loading(total > WINDOW ? `Loading candles ${from.toLocaleString('en-US')} to ${to.toLocaleString('en-US')}` : 'Loading the candles'));
  try {
    const slice = await api.getCandles(from, to);
    if (gen === generation) setWin(ready({ from: slice.from, total, slice }));
  } catch (e) {
    if (gen === generation) setWin(failed(api.errorText(e)));
  }
}

/** Points of the close line of the setup for a data set above `WINDOW` candles. */
export const PREVIEW_POINTS = 400;

/** The candle indexes of `n` points spread evenly over `total` candles, first and last included. */
export function previewIndexes(total: number, n = PREVIEW_POINTS): number[] {
  if (total <= n) return Array.from({ length: total }, (_, i) => i);
  return Array.from({ length: n }, (_, k) => Math.round((k * (total - 1)) / (n - 1)));
}

/** `[time, close]` of a few candles over the whole data set. */
export type PreviewPoints = { time: number[]; close: number[] };
const [preview, setPreview] = createSignal<Load<PreviewPoints>>({ status: 'idle' });
export const candlePreview = preview;
let previewKey = '';
let previewGeneration = 0;

/**
 * Loads the close line of a large data set once: one candle per point, so a few KB instead of the
 * 200,000 candles (about 15 MB of JSON) of a window. `get_candles` has no step, so each point is
 * its own small request.
 */
export async function ensurePreview(dataKey: string, total: number): Promise<void> {
  if (previewKey === dataKey && preview().status !== 'error') return;
  previewKey = dataKey;
  const gen = ++previewGeneration;
  setPreview(loading('Loading the close line'));
  try {
    const slices = await Promise.all(previewIndexes(total).map((i) => api.getCandles(i, i + 1)));
    if (gen !== previewGeneration) return;
    setPreview(ready({ time: slices.map((c) => c.time[0]), close: slices.map((c) => c.close[0]) }));
  } catch (e) {
    if (gen === previewGeneration) setPreview(failed(api.errorText(e)));
  }
}

const [allTimes, setAllTimes] = createSignal<Load<Float64Array>>({ status: 'idle' });
let timesKey = '';
let timesGeneration = 0;

/**
 * Loads the time of every candle, once for a data set. The equity curve covers all the candles, and
 * only their real times are right after a weekend or a session break. A data set that fits in one
 * window needs no request: the window has the times.
 */
export async function ensureTimes(dataKey: string, total: number): Promise<void> {
  if (total <= WINDOW || (timesKey === dataKey && allTimes().status !== 'error')) return;
  timesKey = dataKey;
  const gen = ++timesGeneration;
  setAllTimes(loading('Loading the candle times'));
  try {
    const times = await api.getTimes();
    if (gen === timesGeneration) setAllTimes(ready(times));
  } catch (e) {
    if (gen === timesGeneration) setAllTimes(failed(api.errorText(e)));
  }
}

/** The time of every candle of a data set of `total` candles, in ms. */
export function candleTimes(total: number): Load<ArrayLike<number>> {
  if (total > WINDOW) return allTimes();
  const w = win();
  return w.status === 'ready' ? ready(w.value.slice.time) : w;
}

export function clearCandles() {
  timesGeneration++;
  timesKey = '';
  setAllTimes({ status: 'idle' });
  generation++;
  key = '';
  setWin({ status: 'idle' });
  previewGeneration++;
  previewKey = '';
  setPreview({ status: 'idle' });
}
