/**
 * The backend in a normal browser: the same commands, types and errors as `app/src-tauri`, so the UI
 * can be designed, tested and screenshotted without Tauri. It keeps one data set, one strategy set and
 * the metrics of the last run, like the backend (docs/APP-API.md). The trades and the equity of a
 * strategy are simulated on the candles (see `sim/simulate.ts`).
 *
 * URL options for screenshots and tests: `?latency=<ms>` (default 60), `?runms=<ms>` stretches a run.
 */
import type { Commands, Config, DataInfo, ResultRow, RunProgress, StrategyJson, StrategySetInfo } from './types';
import { medianInterval, synthetic, type Candles } from './sim/candles';
import { runQuery, stats } from './sim/query';
import { hashText, Rng } from './sim/rng';
import { AtrCache, simulate } from './sim/simulate';
import { profileFor, sidesOf, strategies as randomStrategies, type MockStrategy } from './sim/strategies';

type Name = keyof Commands;
type Args<K extends Name> = Commands[K]['args'];
type Result<K extends Name> = Commands[K]['result'];

const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
let LATENCY = Number(params.get('latency') ?? 60);
let RUN_MS = Number(params.get('runms') ?? 0);
/** `?fail=<command>` makes that command fail with a message as the backend would give it. */
let FAIL = params.get('fail');

/** For tests in Node, where there is no URL: the same options as the URL gives. */
export function configureMock(options: { latency?: number; runMs?: number; fail?: Name | null }) {
  if (options.latency !== undefined) LATENCY = options.latency;
  if (options.runMs !== undefined) RUN_MS = options.runMs;
  if (options.fail !== undefined) FAIL = options.fail;
}
const FAIL_TEXT: Partial<Record<Name, string>> = {
  run_batch: 'the indicators need 9,216 MiB, the limit is 4,096 MiB: use fewer different indicators or fewer candles',
  open_strategy: 'invalid strategy "S00042 EMA20 x> EMA50 LS": the rules have more than 16 levels',
  query_results: 'no results: run the strategies first',
  get_candles: 'the candles are gone: load the data again',
  result_stats: 'no results: run the strategies first',
};

const DEFAULT_CONFIG: Config = { initial_capital: 10_000, trade_value: 10_000, fee_bps: 5, slippage_bps: 2 };

interface DataSet {
  info: DataInfo;
  candles: Candles;
  atrs: AtrCache;
}
interface StrategySet {
  info: StrategySetInfo;
  items: MockStrategy[];
  seed: number;
}
interface Results {
  runId: number;
  config: Config;
  rows: ResultRow[];
  seed: number;
}

const state: {
  data?: DataSet;
  strategies?: StrategySet;
  results?: Results;
  running?: { cancel: boolean };
  runId: number;
} = { runId: 0 };

type Listener = (payload: RunProgress) => void;
const listeners = new Set<Listener>();

/** Subscribes to `run-progress`. Returns the unsubscribe function. */
export function listenProgress(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const delay = (factor = 1) => sleep(LATENCY * factor * (0.6 + Math.random() * 0.8));

function dataInfo(source: string, c: Candles, rowsReversed: boolean): DataInfo {
  let minPrice = Infinity;
  let maxPrice = -Infinity;
  for (let i = 0; i < c.low.length; i++) {
    if (c.low[i] < minPrice) minPrice = c.low[i];
    if (c.high[i] > maxPrice) maxPrice = c.high[i];
  }
  return {
    source,
    candles: c.close.length,
    firstTime: c.time[0],
    lastTime: c.time[c.time.length - 1],
    intervalMs: medianInterval(c.time),
    minPrice,
    maxPrice,
    // The synthetic prices have ticks of 0.01.
    priceDecimals: 2,
    volumeColumn: c.hasVolume ? 'volume' : null,
    rowsReversed,
  };
}

function setData(source: string, c: Candles, reversed: boolean): DataInfo {
  const info = dataInfo(source, c, reversed);
  state.data = { info, candles: c, atrs: new AtrCache(c) };
  state.results = undefined;
  return info;
}

function setInfo(source: string, items: MockStrategy[], seed: number): StrategySetInfo {
  let longOnly = 0;
  let shortOnly = 0;
  let both = 0;
  for (const s of items) {
    const sides = sidesOf(s.json);
    if (sides.length === 2) both++;
    else if (sides[0] === 'long') longOnly++;
    else shortOnly++;
  }
  const usesVolume = items.filter((s) => /"price":"volume"|"type":"volume_sma"/.test(JSON.stringify(s.json))).length;
  const info = { source, count: items.length, longOnly, shortOnly, both, usesVolume };
  state.strategies = { info, items, seed };
  state.results = undefined;
  return info;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;

/** The mock reads no files: a path gives a data set made from its name. Names with "bad" fail. */
async function loadData({ path }: Args<'load_data'>): Promise<Result<'load_data'>> {
  await delay(6);
  const name = fileName(path).toLowerCase();
  if (!name.endsWith('.csv')) throw `cannot read ${path}: the file is not a CSV file`;
  if (name.includes('bad')) throw 'invalid candles: line 1,204: the high 101.20 is below the low 101.55';
  if (name.includes('missing')) throw `cannot open ${path}: No such file or directory (os error 2)`;
  const seed = hashText(path);
  const minute = name.includes('15m') ? 15 : name.includes('1d') ? 1_440 : 60;
  const count = name.includes('1d') ? 4_000 : name.includes('15m') ? 140_000 : 52_560;
  const c = synthetic(count, seed, minute * 60_000, Date.UTC(2019, 0, 1), 400 + (seed % 3_000));
  if (name.includes('novol')) {
    c.volume.fill(0);
    c.hasVolume = false;
  }
  return setData(path, c, name.includes('desc') || name.includes('reversed'));
}

async function generateData({ candles, seed }: Args<'generate_data'>): Promise<Result<'generate_data'>> {
  if (!Number.isInteger(candles) || candles < 2) throw 'invalid candles: at least 2 candles are needed';
  if (candles > 5_000_000) throw 'invalid candles: at most 5,000,000 synthetic candles';
  await delay(2);
  return setData(`synthetic (seed ${seed})`, synthetic(candles, seed), false);
}

async function getCandles({ from, to }: Args<'get_candles'>): Promise<Result<'get_candles'>> {
  const d = state.data;
  if (!d) throw 'no data: load a CSV file or make synthetic candles first';
  if (to - from > 200_000) throw `too many candles at once: ${to - from}, the limit is 200,000`;
  const a = Math.max(0, Math.min(from, d.info.candles));
  const b = Math.max(a, Math.min(to, d.info.candles));
  await delay(Math.max(1, (b - a) / 40_000));
  const c = d.candles;
  const slice = (x: Float64Array) => Array.from(x.subarray(a, b));
  return { from: a, time: slice(c.time), open: slice(c.open), high: slice(c.high), low: slice(c.low), close: slice(c.close), volume: slice(c.volume) };
}

async function getTimes(): Promise<Result<'get_times'>> {
  if (!state.data) throw 'no data: load a CSV file or make synthetic candles first';
  await delay();
  return Float64Array.from(state.data.candles.time).buffer;
}

async function generateStrategies({ count, seed }: Args<'generate_strategies'>): Promise<Result<'generate_strategies'>> {
  if (!Number.isInteger(count) || count < 1) throw 'the count must be at least 1';
  if (count > 1_000_000) throw 'the count must be at most 1,000,000';
  await delay(2);
  return setInfo(`random (seed ${seed})`, randomStrategies(count, seed), seed);
}

async function loadStrategies({ path }: Args<'load_strategies'>): Promise<Result<'load_strategies'>> {
  await delay(4);
  const name = fileName(path).toLowerCase();
  if (!name.endsWith('.json')) throw `cannot read ${path}: expected a JSON array of strategies`;
  if (name.includes('bad')) throw 'invalid strategy "Breakout 20": a side needs an exit rule, a stop or a target';
  const seed = hashText(path);
  const items = randomStrategies(1_200, seed).map((s, i) => {
    const json: StrategyJson = { ...s.json, name: s.json.name.replace(/^S\d+/, `${fileName(path).replace(/\.json$/i, '')} #${i + 1}`) };
    return { json, profile: profileFor(new Rng(hashText(json.name)), json) };
  });
  return setInfo(path, items, seed);
}

async function saveStrategies({ path, ids }: Args<'save_strategies'>): Promise<Result<'save_strategies'>> {
  const set = state.strategies;
  if (!set) throw 'no strategies: generate or load strategies first';
  await delay(3);
  if (fileName(path).toLowerCase().includes('readonly')) throw `cannot write ${path}: Permission denied (os error 13)`;
  if (ids) for (const id of ids) if (id < 0 || id >= set.items.length) throw `no strategy with the id ${id}`;
  return ids ? ids.length : set.items.length;
}

function validate(c: Config) {
  const positive = (v: number) => Number.isFinite(v) && v > 0;
  const cost = (v: number) => v >= 0 && v <= 1000;
  if (!positive(c.initial_capital) || !positive(c.trade_value)) throw 'invalid configuration: the capital and the trade value must be more than 0';
  if (!cost(c.fee_bps) || !cost(c.slippage_bps)) throw 'invalid configuration: the fee and the slippage must be from 0 to 1000 bps';
}

async function runBatch({ config }: Args<'run_batch'>): Promise<Result<'run_batch'>> {
  if (state.running) throw 'a run is already active';
  const data = state.data;
  const set = state.strategies;
  if (!data) throw 'no data: load a CSV file or make synthetic candles first';
  if (!set) throw 'no strategies: generate or load strategies first';
  validate(config);
  const runId = ++state.runId;
  const control = { cancel: false };
  state.running = control;
  // As the backend: a cancelled or failed run keeps the results of the previous run.
  const total = set.items.length;
  const start = performance.now();
  const rows: ResultRow[] = new Array(total);
  let lastEvent = -Infinity;
  const emit = (done: number) => {
    const payload = { runId, done, total, elapsedMs: Math.round(performance.now() - start) };
    for (const l of listeners) l(payload);
  };
  try {
    emit(0);
    let i = 0;
    while (i < total) {
      if (control.cancel) throw 'the run was cancelled';
      const frame = performance.now();
      while (i < total && performance.now() - frame < 14) {
        const s = set.items[i];
        const { metrics } = simulate(data.candles, s, config, set.seed, i, data.atrs, false);
        rows[i] = { id: i, name: s.json.name, sides: sidesOf(s.json), metrics };
        i++;
      }
      // Give the page a frame. `runms` stretches a run, so the progress view can be seen and screenshotted.
      await sleep(0);
      if (RUN_MS > 0) {
        const target = (RUN_MS * i) / total;
        while (!control.cancel && performance.now() - start < target) await sleep(30);
      }
      if (performance.now() - lastEvent >= 100) {
        lastEvent = performance.now();
        emit(i);
      }
    }
    // A cancel during the last stretch of `runms` also stops the run.
    if (control.cancel) throw 'the run was cancelled';
    emit(total);
    state.results = { runId, config: { ...config }, rows, seed: set.seed };
    return { runId, strategies: total, candles: data.info.candles, elapsedMs: Math.round(performance.now() - start), config: { ...config } };
  } finally {
    state.running = undefined;
  }
}

async function cancelRun(): Promise<boolean> {
  if (!state.running) return false;
  state.running.cancel = true;
  return true;
}

// Before the first run the backend gives an empty page and empty stats, not an error (core.rs).
async function queryResults({ query }: Args<'query_results'>): Promise<Result<'query_results'>> {
  const rows = state.results?.rows ?? [];
  await delay(0.5);
  try {
    return runQuery(rows, query);
  } catch (error) {
    throw error instanceof Error ? error.message : String(error);
  }
}

async function resultStats({ filters, search, side }: Args<'result_stats'>): Promise<Result<'result_stats'>> {
  const rows = state.results?.rows ?? [];
  await delay(0.5);
  return stats(rows, filters, search, side);
}

async function openStrategy({ id }: Args<'open_strategy'>): Promise<Result<'open_strategy'>> {
  const r = state.results;
  if (!r) throw 'there are no results: run the batch first';
  const data = state.data!;
  const s = state.strategies?.items[id];
  if (!s) throw `no strategy with the id ${id}`;
  await delay(3);
  const sim = simulate(data.candles, s, r.config, r.seed, id, data.atrs, true);
  return { id, name: s.json.name, strategy: s.json, metrics: sim.metrics, trades: sim.trades!, equity: Array.from(sim.equity!) };
}

const HANDLERS: { [K in Name]: (args: Args<K>) => Promise<Result<K>> } = {
  load_data: loadData,
  generate_data: generateData,
  get_candles: getCandles,
  get_times: getTimes,
  generate_strategies: generateStrategies,
  load_strategies: loadStrategies,
  save_strategies: saveStrategies,
  default_config: async () => {
    await delay(0.3);
    return { ...DEFAULT_CONFIG };
  },
  run_batch: runBatch,
  cancel_run: cancelRun,
  query_results: queryResults,
  result_stats: resultStats,
  open_strategy: openStrategy,
};

/** Runs one command. A rejection is a string for the user, as from Tauri. */
export async function handle<K extends Name>(name: K, args: Args<K>): Promise<Result<K>> {
  if (FAIL === name) {
    await delay(2);
    throw FAIL_TEXT[name] ?? `${name} failed`;
  }
  return HANDLERS[name](args);
}
