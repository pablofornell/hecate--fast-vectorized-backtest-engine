/**
 * The state of the app and its actions: the data set, the strategy set, the costs, the run, the
 * results query and the open strategy. The backend keeps the data; this module keeps what the user
 * sees and the order of the calls.
 */
import { batch, createRoot, createSignal, on, createEffect } from 'solid-js';
import * as api from '../api/client';
import type { Config, DataInfo, RunProgress, RunSummary, StrategyDetail, StrategySetInfo } from '../api/types';
import { count, jobSize, plural } from '../lib/format';
import { toast } from '../ui/components/Toast';
import { clearCandles, ensureTimes } from './candles';
import { configText, cleanNumber, parseConfig, type ConfigText } from './inputs';
import { hint, type View } from './keys';
import { failed, idle, loading, ready, valueOf, type Load } from './load';
import { activeCount, DEFAULT_QUERY, filterKey, queryKey, type QueryState } from './query';
import {
  clearMap,
  clearStats,
  clearTable,
  fetchRow,
  loadBaseStats,
  loadCrossStats,
  loadMap,
  matchedCount,
  matchedIds,
  resetTable,
  tableError,
  tableStatus,
} from './results';

// ---- view ----

const [view, setViewSignal] = createSignal<View>('setup');
export { view };

// ---- setup ----

export const [dataMode, setDataMode] = createSignal<'synthetic' | 'csv'>('synthetic');
export const [synthCandles, setSynthCandles] = createSignal('100,000');
export const [synthSeed, setSynthSeed] = createSignal('1');
export const [data, setData] = createSignal<Load<DataInfo>>(idle);
/** A new data set gets a new key: the candle cache and the charts follow it. */
export const [dataKey, setDataKey] = createSignal('');

export const [strategyMode, setStrategyMode] = createSignal<'random' | 'json'>('random');
export const [strategyCount, setStrategyCount] = createSignal('10,000');
export const [strategySeed, setStrategySeed] = createSignal('1');
export const [strategies, setStrategies] = createSignal<Load<StrategySetInfo>>(idle);

export const [config, setConfig] = createSignal<ConfigText>({ initial_capital: '10000', trade_value: '10000', fee_bps: '5', slippage_bps: '2' });
export const [defaults, setDefaults] = createSignal<ConfigText>();

// ---- run ----

export type RunState =
  | { status: 'idle' }
  | { status: 'running'; strategies: number; candles: number; startedAt: number; progress?: RunProgress; cancelling: boolean; rate?: number; config: Config }
  | { status: 'done'; summary: RunSummary }
  | { status: 'cancelled'; done: number; total: number; elapsedMs: number }
  | { status: 'failed'; message: string; strategies: number; candles: number };

export const [run, setRun] = createSignal<RunState>({ status: 'idle' });
/** The last finished run, while its results are valid. */
export const lastSummary = () => {
  const r = run();
  return r.status === 'done' ? r.summary : undefined;
};
export const hasResults = () => run().status === 'done';
export const running = () => run().status === 'running';

// ---- results ----

export const [query, setQuery] = createSignal<QueryState>(DEFAULT_QUERY);
/** The strategy that is selected in the table and the map. */
export const [selectedId, setSelectedId] = createSignal<number>();
/** Its display index in the table, when known. */
export const [selectedIndex, setSelectedIndex] = createSignal<number>();
export const [mapOpen, setMapOpen] = createSignal(false);

// ---- strategy ----

export const [detail, setDetail] = createSignal<Load<StrategyDetail>>(idle);
/** The display index of the open strategy in the current order, for previous and next. */
export const [detailIndex, setDetailIndex] = createSignal<number>();
let detailGeneration = 0;

export function setView(next: View) {
  setViewSignal(next);
}

/** Why a view cannot open, or `undefined` when it can. */
export function viewBlocked(v: View): string | undefined {
  if (v === 'run' && run().status === 'idle') return 'No run yet. Set up the data and the strategies, then run.';
  if (v === 'results' && !hasResults()) return 'No results yet. Run the backtest first.';
  if (v === 'strategy' && detail().status === 'idle') return 'No strategy is open. Open one from the results.';
  return undefined;
}

export function go(v: View) {
  const reason = viewBlocked(v);
  if (reason) toast('info', reason);
  else setView(v);
}

// ---- data and strategies ----

function forgetResults() {
  // An open_strategy answer that is still on its way belongs to the old results.
  detailGeneration++;
  batch(() => {
    if (run().status !== 'running') setRun({ status: 'idle' });
    clearTable();
    clearStats();
    clearMap();
    setSelectedId(undefined);
    setSelectedIndex(undefined);
    setDetail(idle);
    setDetailIndex(undefined);
  });
}

/**
 * Goes up each time the backend drops or replaces its results: new candles, new strategies, a new
 * run. Two loads can run at the same time: when one of them works, the other one must not show
 * the old results again when it fails.
 */
let resultsVersion = 0;

/** The results as the user saw them before a run or a load: to show them again if it fails. */
interface Shown {
  run: Extract<RunState, { status: 'done' }>;
  detail: Load<StrategyDetail>;
  detailIndex?: number;
  selectedId?: number;
  selectedIndex?: number;
  /** The order of the table then: an index means nothing in another order. */
  order: string;
}

/** Hides the results while a run or a load is on its way, and returns what was shown. */
function hideResults(): Shown | undefined {
  const r = run();
  const shown: Shown | undefined =
    r.status === 'done'
      ? { run: r, detail: detail(), detailIndex: detailIndex(), selectedId: selectedId(), selectedIndex: selectedIndex(), order: queryKey(query()) }
      : undefined;
  forgetResults();
  return shown;
}

/**
 * Shows the results again after a cancelled or failed run or load. The backend still has them
 * (docs/APP-API.md, "Cancel or failure"), so Results and the open strategy come back as they were.
 */
function showAgain(s: Shown) {
  const sameOrder = queryKey(query()) === s.order;
  const d = s.detail;
  batch(() => {
    setRun(s.run);
    setSelectedId(s.selectedId);
    setSelectedIndex(sameOrder ? s.selectedIndex : undefined);
    if (d.status !== 'loading') {
      setDetail(d);
      setDetailIndex(sameOrder ? s.detailIndex : undefined);
    }
  });
  resetTable(query());
  void loadBaseStats();
  void loadCrossStats(query());
  if (mapOpen()) void loadMap(query());
  // The answer of an open_strategy that was on its way was dropped: ask again.
  if (d.status === 'loading' && s.selectedId !== undefined) void loadDetail(s.selectedId, sameOrder ? s.detailIndex : undefined);
}

const BUSY_TEXT = 'Wait for the run to end, or cancel it.';

export async function makeSynthetic() {
  if (running()) return toast('warn', BUSY_TEXT);
  const n = Number(cleanNumber(synthCandles()));
  const seed = Number(cleanNumber(synthSeed()));
  if (data().status === 'loading') return toast('info', 'The candles are still loading.');
  if (!Number.isInteger(n) || n < 2 || !Number.isInteger(seed) || seed < 0) return toast('warn', 'Check the number of candles and the seed.');
  const undo = startDataLoad(`Making ${count(n)} synthetic candles`);
  try {
    applyData(await api.generateData(n, seed));
  } catch (e) {
    undo(api.errorText(e));
  }
}

export async function openCsv() {
  if (running()) return toast('warn', BUSY_TEXT);
  if (data().status === 'loading') return toast('info', 'The candles are still loading.');
  let path: string | null;
  try {
    path = await api.pickOpen('csv');
  } catch (e) {
    return toast('error', `The file dialog failed: ${api.errorText(e)}`);
  }
  if (!path) return;
  // A run or another load can start while the dialog is open (a key, the palette).
  if (running()) return toast('warn', BUSY_TEXT);
  if (data().status === 'loading') return toast('info', 'The candles are still loading.');
  const mode = dataMode();
  setDataMode('csv');
  const undo = startDataLoad(`Reading ${path}`, () => setDataMode(mode));
  try {
    applyData(await api.loadData(path));
  } catch (e) {
    undo(api.errorText(e));
  }
}

/**
 * The backend replaces its candles only when the load works. So the results hide while it loads,
 * and they come back with the old candles if it fails. Returns the function for the failure.
 */
function startDataLoad(label: string, restoreMode?: () => void) {
  const before = data();
  const runBefore = run();
  const version = resultsVersion;
  let shown: Shown | undefined;
  batch(() => {
    setData(loading(label));
    shown = hideResults();
  });
  return (message: string) => {
    if (before.status !== 'ready') return setData(failed(message));
    // The backend still has the results of before, unless another load has replaced them meanwhile.
    const same = version === resultsVersion;
    batch(() => {
      setData(before);
      restoreMode?.();
      // A cancelled or failed run before the load: nothing changed, so it shows again too.
      if (same && !shown) setRun(runBefore);
    });
    if (same && shown) showAgain(shown);
    toast('error', `The candles did not load, the old candles stay: ${message}`);
  };
}

function applyData(info: DataInfo) {
  resultsVersion++;
  batch(() => {
    setData(ready(info));
    setDataKey(`${info.source}|${info.candles}|${info.firstTime}|${Date.now()}`);
    clearCandles();
    forgetResults();
  });
}

/** As `startDataLoad`, for the strategies. */
function startStrategiesLoad(label: string, restoreMode?: () => void) {
  const before = strategies();
  const runBefore = run();
  const version = resultsVersion;
  let shown: Shown | undefined;
  batch(() => {
    setStrategies(loading(label));
    shown = hideResults();
  });
  return (message: string) => {
    if (before.status !== 'ready') return setStrategies(failed(message));
    // The backend still has the results of before, unless another load has replaced them meanwhile.
    const same = version === resultsVersion;
    batch(() => {
      setStrategies(before);
      restoreMode?.();
      // A cancelled or failed run before the load: nothing changed, so it shows again too.
      if (same && !shown) setRun(runBefore);
    });
    if (same && shown) showAgain(shown);
    toast('error', `The strategies did not load, the old strategies stay: ${message}`);
  };
}

function applyStrategies(info: StrategySetInfo) {
  resultsVersion++;
  batch(() => {
    setStrategies(ready(info));
    forgetResults();
  });
}

export async function makeStrategies() {
  if (running()) return toast('warn', BUSY_TEXT);
  const n = Number(cleanNumber(strategyCount()));
  const seed = Number(cleanNumber(strategySeed()));
  if (strategies().status === 'loading') return toast('info', 'The strategies are still loading.');
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(seed) || seed < 0) return toast('warn', 'Check the number of strategies and the seed.');
  const undo = startStrategiesLoad(`Generating ${count(n)} strategies`);
  try {
    applyStrategies(await api.generateStrategies(n, seed));
  } catch (e) {
    undo(api.errorText(e));
  }
}

export async function openStrategiesFile() {
  if (running()) return toast('warn', BUSY_TEXT);
  if (strategies().status === 'loading') return toast('info', 'The strategies are still loading.');
  let path: string | null;
  try {
    path = await api.pickOpen('json');
  } catch (e) {
    return toast('error', `The file dialog failed: ${api.errorText(e)}`);
  }
  if (!path) return;
  // A run or another load can start while the dialog is open (a key, the palette).
  if (running()) return toast('warn', BUSY_TEXT);
  if (strategies().status === 'loading') return toast('info', 'The strategies are still loading.');
  const mode = strategyMode();
  setStrategyMode('json');
  const undo = startStrategiesLoad(`Reading ${path}`, () => setStrategyMode(mode));
  try {
    applyStrategies(await api.loadStrategies(path));
  } catch (e) {
    undo(api.errorText(e));
  }
}

/** Saves strategies to a JSON file: all of them (`ids` null) or the given ones. */
export async function saveStrategiesFile(ids: number[] | null, suggested = 'strategies.json') {
  if (strategies().status !== 'ready') return toast('info', 'There are no strategies to save yet.');
  let path: string | null;
  try {
    path = await api.pickSave('json', suggested);
  } catch (e) {
    return toast('error', `The file dialog failed: ${api.errorText(e)}`);
  }
  if (!path) return;
  try {
    const saved = await api.saveStrategies(path, ids);
    toast('success', `Saved ${plural(saved, 'strategy', 'strategies')} to ${path}.`);
  } catch (e) {
    toast('error', `Saving failed: ${api.errorText(e)}`);
  }
}

/**
 * Exports the strategies that match the filters. With a filter, a search or a side, they go in the
 * sort order of the table. Without one, the export is the whole set in the order of the set: one
 * request (`ids` null) instead of one per 1,000 strategies.
 */
export async function exportFiltered() {
  if (!hasResults()) return toast('info', 'Run the backtest first: the export saves the strategies that pass the filters.');
  const q = query();
  if (activeCount(q) === 0) return saveStrategiesFile(null, 'all-strategies.json');
  try {
    const ids = await matchedIds(q);
    if (ids.length === 0) return toast('info', 'No strategy passes the filters: there is nothing to export.');
    await saveStrategiesFile(ids, 'filtered-strategies.json');
  } catch (e) {
    toast('error', `The export failed: ${api.errorText(e)}`);
  }
}

// ---- run ----

/** Why the run cannot start, or `undefined`. */
export function runBlocked(): string | undefined {
  if (running()) return 'A run is active.';
  if (data().status !== 'ready') return 'Load candles first: open a CSV file or make synthetic candles.';
  if (strategies().status !== 'ready') return 'Add strategies first: generate them or load a JSON file.';
  const c = parseConfig(config());
  if (!c.ok) return `Check the costs and the account: ${c.error}`;
  return undefined;
}

/** The text of `run_batch` when the backend already runs a batch (`core.rs`). */
const BACKEND_BUSY = /a run is (already )?active/i;

export async function startRun() {
  const blocked = runBlocked();
  if (blocked) return toast('warn', blocked);
  const parsed = parseConfig(config());
  if (!parsed.ok) return;
  const d = valueOf(data())!;
  const s = valueOf(strategies())!;
  // A cancelled or failed run keeps the results of the previous run (docs/APP-API.md).
  const before = run();
  const startedAt = performance.now();
  let shown: Shown | undefined;
  batch(() => {
    shown = hideResults();
    // The run uses this config: the setup can change while it runs.
    setRun({ status: 'running', strategies: s.count, candles: d.candles, startedAt, cancelling: false, config: parsed.config });
    setView('run');
  });
  let stop: (() => void) | undefined;
  let samples: [number, number][] = [];
  cancelPending = false;
  try {
    stop = await api.onRunProgress((p) => {
      const r = run();
      if (r.status !== 'running') return;
      // A cancel that came before the backend began the run: the run has begun now.
      if (cancelPending) {
        cancelPending = false;
        void api.cancelRun().catch((e) => toast('error', `Cancel failed: ${api.errorText(e)}`));
      }
      // Strategies per second over the last two seconds: a steady number, not the jitter of one tick.
      samples.push([p.elapsedMs, p.done]);
      samples = samples.filter(([t]) => p.elapsedMs - t <= 2_000);
      const [t0, d0] = samples[0];
      const rate = p.elapsedMs > t0 ? ((p.done - d0) / (p.elapsedMs - t0)) * 1000 : r.rate;
      setRun({ ...r, progress: p, rate });
    });
    const summary = await api.runBatch(parsed.config);
    resultsVersion++;
    batch(() => {
      setRun({ status: 'done', summary });
      setSelectedId(undefined);
      setSelectedIndex(undefined);
    });
    resetTable(query());
    void loadBaseStats();
    void loadCrossStats(query());
    if (mapOpen()) void loadMap(query());
  } catch (e) {
    const message = api.errorText(e);
    const r = run();
    if (r.status !== 'running') return;
    if (BACKEND_BUSY.test(message)) {
      // The backend still runs a batch that this page did not start, for example from before a reload.
      if (shown) showAgain(shown);
      else setRun(before);
      return toast('warn', `The backend still runs an earlier batch (for example from before a reload). Press ${hint('cancel')} to cancel it, then run again.`);
    }
    const cancelled = r.cancelling || /cancel/i.test(message);
    if (shown) {
      showAgain(shown);
      const kept = `The results of run ${shown.run.summary.runId} are still shown.`;
      if (cancelled) toast('warn', `Run cancelled after ${count(r.progress?.done ?? 0)} of ${count(r.strategies)} strategies. ${kept}`);
      else toast('error', `The run failed: ${message}. ${kept}`);
    } else if (cancelled) {
      setRun({ status: 'cancelled', done: r.progress?.done ?? 0, total: r.strategies, elapsedMs: performance.now() - startedAt });
    } else {
      setRun({ status: 'failed', message, strategies: s.count, candles: d.candles });
    }
  } finally {
    cancelPending = false;
    stop?.();
  }
}

/** A cancel was asked before the backend began the run; it goes again at the first progress event. */
let cancelPending = false;

export async function cancelRun() {
  const r = run();
  if (r.status !== 'running') {
    // After a reload of the window the backend can still run a batch that this page did not start.
    try {
      if (await api.cancelRun()) toast('warn', 'A run that was still active was cancelled.');
      else toast('info', 'No run is active.');
    } catch (e) {
      toast('error', `Cancel failed: ${api.errorText(e)}`);
    }
    return;
  }
  if (r.cancelling) return;
  setRun({ ...r, cancelling: true });
  let active = false;
  try {
    active = await api.cancelRun();
  } catch (e) {
    toast('error', `Cancel failed: ${api.errorText(e)}`);
  }
  const now = run();
  if (active || now.status !== 'running' || !now.cancelling) return;
  // `false` before the first progress event: the backend has not begun the run yet.
  if (!now.progress) cancelPending = true;
  // `false` later: the run just ended. The button must not stay at "Cancelling".
  else setRun({ ...now, cancelling: false });
}

export const jobText = () => {
  const d = valueOf(data());
  const s = valueOf(strategies());
  return d && s ? jobSize(s.count, d.candles) : undefined;
};

// ---- strategy ----

/** Opens a strategy. `index` is its place in the current order, for previous and next. */
export async function openStrategy(id: number, index?: number) {
  if (!hasResults()) return;
  // The detail goes to "loading" before the view opens, so the old strategy never shows.
  const done = loadDetail(id, index);
  batch(() => {
    if (index !== undefined) setSelectedIndex(index);
    setView('strategy');
  });
  await done;
}

/** Runs the strategy again with its trades and equity, without a change of view. */
async function loadDetail(id: number, index?: number) {
  const gen = ++detailGeneration;
  batch(() => {
    setSelectedId(id);
    setDetailIndex(index);
    setDetail(loading('Running the strategy again with trades and equity'));
  });
  // At the same time as the strategy, so the equity chart does not wait for it.
  const info = valueOf(data());
  if (info) void ensureTimes(dataKey(), info.candles);
  try {
    const d = await api.openStrategy(id);
    if (gen === detailGeneration) setDetail(ready(d));
  } catch (e) {
    if (gen === detailGeneration) setDetail(failed(api.errorText(e)));
  }
}

/** Opens the previous (-1) or the next (+1) strategy in the sort order of the table. */
export async function step(delta: 1 | -1) {
  const index = detailIndex();
  if (index === undefined) return toast('info', 'Open the strategy from the table to step through the order.');
  const target = index + delta;
  if (target < 0) return toast('info', 'This is the first strategy in the order.');
  const row = await fetchRow(target);
  if (!row) {
    // The count is known only when the table is ready: after a failed load it comes with the page.
    if (tableStatus() === 'ready' && target >= matchedCount()) return toast('info', 'This is the last strategy in the order.');
    // No row and no error: the order changed meanwhile, so the step means nothing now.
    const message = tableError();
    if (message) toast('error', `The strategy did not open: ${message}`);
    return;
  }
  void openStrategy(row.id, target);
}

export const reloadDetail = () => {
  const d = detail();
  const id = d.status === 'ready' ? d.value.id : selectedId();
  if (id !== undefined) void openStrategy(id, detailIndex());
};

// ---- the query follows the user ----

createRoot(() => {
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  let lastFilter = filterKey(query());
  // A filter change and a sort change inside one pause both count: the flag stays until the timer runs.
  let filtersPending = false;
  createEffect(
    on(
      () => queryKey(query()),
      () => {
        if (!hasResults()) return;
        const q = query();
        if (filterKey(q) !== lastFilter) filtersPending = true;
        lastFilter = filterKey(q);
        clearTimeout(searchTimer);
        // Typing in the search waits for a short pause; a click applies at once.
        searchTimer = setTimeout(() => {
          // The results can be gone by now (new data, a new run).
          if (!hasResults()) return;
          const latest = query();
          resetTable(latest);
          // The place of the open strategy in the old order means nothing in the new one.
          batch(() => {
            setSelectedIndex(undefined);
            setDetailIndex(undefined);
          });
          if (filtersPending) void loadCrossStats(latest);
          filtersPending = false;
          if (mapOpen()) void loadMap(latest);
        }, 120);
      },
      { defer: true },
    ),
  );
  createEffect(
    on(mapOpen, (open) => {
      if (open && hasResults()) void loadMap(query());
    }),
  );
});

/** Reads the defaults of the engine once at start. */
export async function loadDefaults() {
  try {
    const c = configText(await api.defaultConfig());
    batch(() => {
      setDefaults(c);
      setConfig(c);
    });
  } catch (e) {
    toast('error', `The default costs did not load: ${api.errorText(e)}`);
  }
}

export const strategiesText = (s: StrategySetInfo) =>
  `${count(s.count)} (${count(s.longOnly)} long, ${count(s.shortOnly)} short, ${count(s.both)} both)`;
