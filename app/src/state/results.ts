/**
 * The results of the last run, as the backend serves them: pages of the sorted and filtered rows,
 * the distributions for the filter histograms, and the points of the strategy map. Every request
 * carries a generation number; an answer to an older query is dropped.
 */
import { batch, createSignal } from 'solid-js';
import * as api from '../api/client';
import type { MetricKey, MetricStats, ResultQuery, ResultRow } from '../api/types';
import { METRIC_ORDER } from '../lib/metrics';
import { toFilters, toResultQuery, toSearch, toSide, type QueryState } from './query';

/** Rows per request for the table. The backend allows up to 1000. */
export const PAGE = 250;
/** The map shows at most this many strategies: the first ones in the sort order. */
export const MAP_LIMIT = 20_000;

export type TableStatus = 'idle' | 'loading' | 'ready' | 'error';

const [status, setStatus] = createSignal<TableStatus>('idle');
const [error, setError] = createSignal<string>();
const [total, setTotal] = createSignal(0);
const [matched, setMatched] = createSignal(0);
const [version, setVersion] = createSignal(0, { equals: false });
export { status as tableStatus, error as tableError, total as totalCount, matched as matchedCount };

let pages = new Map<number, ResultRow[]>();
let pending = new Map<number, Promise<void>>();
let generation = 0;
let current: QueryState | undefined;

async function fetchPage(page: number, gen: number): Promise<void> {
  if (!current) return;
  const q = current;
  try {
    const result = await api.queryResults(toResultQuery(q, page * PAGE, PAGE));
    if (gen !== generation) return;
    batch(() => {
      pages.set(page, result.rows);
      setTotal(result.total);
      setMatched(result.matched);
      setStatus('ready');
      setError(undefined);
      setVersion(0);
    });
  } catch (e) {
    if (gen !== generation) return;
    batch(() => {
      setError(api.errorText(e));
      if (!pages.size) setStatus('error');
    });
  } finally {
    if (gen === generation) pending.delete(page);
  }
}

function loadPage(page: number): Promise<void> {
  if (pages.has(page)) return Promise.resolve();
  const inFlight = pending.get(page);
  if (inFlight) return inFlight;
  const p = fetchPage(page, generation);
  pending.set(page, p);
  return p;
}

/** Starts a new query: the rows of the old one are dropped. */
export function resetTable(q: QueryState) {
  generation++;
  current = q;
  pages = new Map();
  pending = new Map();
  batch(() => {
    setStatus('loading');
    setError(undefined);
    setVersion(0);
  });
  void loadPage(0);
}

/** Forgets the results (new data, new strategies, a new run). */
export function clearTable() {
  generation++;
  current = undefined;
  pages = new Map();
  pending = new Map();
  batch(() => {
    setStatus('idle');
    setTotal(0);
    setMatched(0);
    setError(undefined);
    setVersion(0);
  });
}

/** Most pages that one window asks for: a table never shows more rows than this. */
const MAX_WINDOW_PAGES = 8;

/** Loads the pages of the display rows `[start, end)`. */
export function ensureRows(start: number, end: number) {
  if (!current) return;
  const first = Math.floor(start / PAGE);
  for (let p = first; p * PAGE < Math.max(end, start + 1) && p < first + MAX_WINDOW_PAGES; p++) void loadPage(p);
}

/** The row at a display index, or `undefined` while it loads. Reactive. */
export function rowAt(index: number): ResultRow | undefined {
  version();
  return pages.get(Math.floor(index / PAGE))?.[index % PAGE];
}

/** The row at a display index, loaded when needed. */
export async function fetchRow(index: number): Promise<ResultRow | undefined> {
  if (index < 0) return undefined;
  await loadPage(Math.floor(index / PAGE));
  return pages.get(Math.floor(index / PAGE))?.[index % PAGE];
}

/** The display index of a strategy among the loaded rows, if it is there. */
export function indexOfLoaded(id: number): number | undefined {
  for (const [page, rows] of pages) {
    const i = rows.findIndex((r) => r.id === id);
    if (i >= 0) return page * PAGE + i;
  }
  return undefined;
}

/** The ids of all strategies that match the query, in its order (for the export). */
export async function matchedIds(q: QueryState, onProgress?: (done: number, of: number) => void): Promise<number[]> {
  const ids: number[] = [];
  let offset = 0;
  for (;;) {
    const page = await api.queryResults(toResultQuery(q, offset, 1000));
    for (const r of page.rows) ids.push(r.id);
    offset += page.rows.length;
    onProgress?.(offset, page.matched);
    if (page.rows.length === 0 || offset >= page.matched) return ids;
  }
}

// ---- stats for the filter histograms ----

const [baseStats, setBaseStats] = createSignal<Partial<Record<MetricKey, MetricStats>>>({});
const [crossStats, setCrossStats] = createSignal<Partial<Record<MetricKey, MetricStats>>>({});
const [statsError, setStatsError] = createSignal<string>();
/** Strategies of the profit factor histogram with the value +∞: the stats count them as missing. */
const [infiniteProfitFactor, setInfiniteProfitFactor] = createSignal<number>();
export { baseStats, crossStats, statsError, infiniteProfitFactor };
/** Above every finite profit factor: gross profit over gross loss does not come near it. */
const INFINITE_MIN = 1e300;
// Two counters: the base and the cross requests run at the same time and must not cancel each other.
let baseGeneration = 0;
let statsGeneration = 0;

const byKey = (list: MetricStats[]) => Object.fromEntries(list.map((s) => [s.key, s])) as Partial<Record<MetricKey, MetricStats>>;

/** The distribution of every metric over all strategies of the run. */
export async function loadBaseStats() {
  const gen = ++baseGeneration;
  try {
    const list = await api.resultStats([]);
    if (gen === baseGeneration) setBaseStats(byKey(list));
  } catch (e) {
    if (gen === baseGeneration) setStatsError(api.errorText(e));
  }
}

/**
 * The distribution of each metric over the strategies that pass the other filters. A metric is not
 * filtered by its own range, so its histogram shows where the range could go. Metrics without a
 * filter share one request.
 */
export async function loadCrossStats(q: QueryState) {
  const gen = ++statsGeneration;
  const search = toSearch(q);
  const side = toSide(q);
  const filtered = METRIC_ORDER.filter((k) => q.filters[k] && (q.filters[k]!.min !== undefined || q.filters[k]!.max !== undefined));
  // The stats bin only finite values, so a profit factor of +∞ is in `missing`. A minimum that no
  // finite profit factor reaches counts the +∞ ones (docs/APP-API.md: +∞ passes a minimum), with the
  // same filters as the profit factor histogram.
  const infinite: ResultQuery = {
    sort: { key: 'id', descending: false },
    filters: [...toFilters(q, 'profit_factor'), { key: 'profit_factor', min: INFINITE_MIN }],
    offset: 0,
    limit: 1,
  };
  if (search) infinite.search = search;
  if (side) infinite.side = side;
  // Without this count the histograms still work: a failure leaves it unknown.
  const inf = api.queryResults(infinite).then(
    (page) => page.matched,
    () => undefined,
  );
  try {
    const [all, ...own] = await Promise.all([
      api.resultStats(toFilters(q), search, side),
      ...filtered.map((k) => api.resultStats(toFilters(q, k), search, side)),
    ]);
    if (gen !== statsGeneration) return;
    const next = byKey(all);
    filtered.forEach((k, i) => {
      const s = own[i].find((x) => x.key === k);
      if (s) next[k] = s;
    });
    const infiniteCount = await inf;
    if (gen !== statsGeneration) return;
    batch(() => {
      setInfiniteProfitFactor(infiniteCount);
      setCrossStats(next);
      setStatsError(undefined);
    });
  } catch (e) {
    if (gen === statsGeneration) setStatsError(api.errorText(e));
  }
}

export function clearStats() {
  baseGeneration++;
  statsGeneration++;
  batch(() => {
    setInfiniteProfitFactor(undefined);
    setBaseStats({});
    setCrossStats({});
    setStatsError(undefined);
  });
}

// ---- points of the strategy map ----

const [mapRows, setMapRows] = createSignal<ResultRow[]>([]);
const [mapStatus, setMapStatus] = createSignal<TableStatus>('idle');
const [mapError, setMapError] = createSignal<string>();
const [mapMatched, setMapMatched] = createSignal(0);
export { mapRows, mapStatus, mapError, mapMatched };
let mapGeneration = 0;

/** Loads the first `MAP_LIMIT` matched strategies in the sort order. The first pages show early. */
export async function loadMap(q: QueryState) {
  const gen = ++mapGeneration;
  setMapStatus('loading');
  const rows: ResultRow[] = [];
  try {
    let offset = 0;
    for (;;) {
      const page = await api.queryResults(toResultQuery(q, offset, 1000));
      if (gen !== mapGeneration) return;
      rows.push(...page.rows);
      offset += page.rows.length;
      const done = page.rows.length === 0 || offset >= Math.min(page.matched, MAP_LIMIT);
      batch(() => {
        setMapMatched(page.matched);
        if (done || rows.length % 5000 === 0) setMapRows(rows.slice());
        if (done) {
          setMapStatus('ready');
          setMapError(undefined);
        }
      });
      if (done) return;
    }
  } catch (e) {
    if (gen !== mapGeneration) return;
    batch(() => {
      setMapStatus('error');
      setMapError(api.errorText(e));
    });
  }
}

export function clearMap() {
  mapGeneration++;
  batch(() => {
    setMapRows([]);
    setMapStatus('idle');
    setMapMatched(0);
    setMapError(undefined);
  });
}
