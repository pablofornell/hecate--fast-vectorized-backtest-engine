/**
 * The state of the results query: sort, range filters, name search and side. Pure functions that
 * return a new state, so a signal holds it. The backend sorts and filters (docs/APP-API.md).
 */
import type { MetricKey, RangeFilter, ResultQuery } from '../api/types';
import { METRIC_ORDER, METRICS, boundText } from '../lib/metrics';

export type SortKey = ResultQuery['sort']['key'];
export type SideChoice = 'all' | 'long' | 'short' | 'both';

export interface Bounds {
  min?: number;
  max?: number;
}

export interface QueryState {
  sort: { key: SortKey; descending: boolean };
  filters: Partial<Record<MetricKey, Bounds>>;
  search: string;
  side: SideChoice;
}

export const DEFAULT_QUERY: QueryState = { sort: { key: 'sharpe', descending: true }, filters: {}, search: '', side: 'all' };

/** The direction a click on a new column starts with: the better values first. */
export function defaultDescending(key: SortKey): boolean {
  if (key === 'name' || key === 'id') return false;
  return METRICS[key].better === 'up';
}

/** A click on a column header: the same column flips, another column starts with its better values. */
export function toggleSort(q: QueryState, key: SortKey): QueryState {
  const descending = q.sort.key === key ? !q.sort.descending : defaultDescending(key);
  return { ...q, sort: { key, descending } };
}

const hasBound = (b: Bounds | undefined): b is Bounds => !!b && (b.min !== undefined || b.max !== undefined);

/** Sets the range of one metric. A missing bound is open; two missing bounds remove the filter. */
export function setRange(q: QueryState, key: MetricKey, bounds: Bounds): QueryState {
  const filters = { ...q.filters };
  let { min, max } = bounds;
  if (min !== undefined && max !== undefined && min > max) [min, max] = [max, min];
  if (min === undefined && max === undefined) delete filters[key];
  else filters[key] = { min, max };
  return { ...q, filters };
}

export const clearFilter = (q: QueryState, key: MetricKey): QueryState => setRange(q, key, {});

/** Removes the range filters, the search and the side. The sort stays. */
export const clearAll = (q: QueryState): QueryState => ({ ...q, filters: {}, search: '', side: 'all' });

/** Number of active parts of the query (filters, search, side). */
export function activeCount(q: QueryState): number {
  return METRIC_ORDER.filter((k) => hasBound(q.filters[k])).length + (q.search.trim() ? 1 : 0) + (q.side !== 'all' ? 1 : 0);
}

/** The range filters for the backend, in the order of the metrics. */
export function toFilters(q: QueryState, without?: MetricKey): RangeFilter[] {
  const out: RangeFilter[] = [];
  for (const key of METRIC_ORDER) {
    const b = q.filters[key];
    if (key === without || !hasBound(b)) continue;
    const f: RangeFilter = { key };
    if (b.min !== undefined) f.min = b.min;
    if (b.max !== undefined) f.max = b.max;
    out.push(f);
  }
  return out;
}

export const toSearch = (q: QueryState): string | undefined => (q.search.trim() ? q.search.trim() : undefined);
export const toSide = (q: QueryState): ResultQuery['side'] => (q.side === 'all' ? undefined : q.side);

export function toResultQuery(q: QueryState, offset: number, limit: number): ResultQuery {
  const out: ResultQuery = { sort: { ...q.sort }, filters: toFilters(q), offset, limit };
  const search = toSearch(q);
  const side = toSide(q);
  if (search) out.search = search;
  if (side) out.side = side;
  return out;
}

/** A key that changes when the matched rows or their order change. */
export const queryKey = (q: QueryState): string => JSON.stringify([q.sort, toFilters(q), toSearch(q) ?? '', q.side]);
/** A key that changes when the matched rows change (not their order). */
export const filterKey = (q: QueryState): string => JSON.stringify([toFilters(q), toSearch(q) ?? '', q.side]);

export interface Preset {
  id: string;
  label: string;
  key: MetricKey;
  bounds: Bounds;
  help: string;
}

/**
 * Quick filters. The backend's bounds are inclusive (`min <= value`), so the labels say `≥`.
 * "Profitable" uses one cent, so a strategy with no trades (net 0) is not in it.
 */
export const PRESETS: readonly Preset[] = [
  { id: 'sharpe', label: 'Sharpe \u2265 1', key: 'sharpe', bounds: { min: 1 }, help: 'Sharpe ratio of 1 or more' },
  { id: 'trades', label: 'Trades \u2265 30', key: 'trades', bounds: { min: 30 }, help: 'At least 30 trades: enough for a first look at the statistics' },
  { id: 'pf', label: 'PF \u2265 1.5', key: 'profit_factor', bounds: { min: 1.5 }, help: 'Profit factor of 1.5 or more. A strategy with trades and no losing trade (\u221e) counts as +\u221e and passes' },
  { id: 'profit', label: 'Profitable', key: 'net_profit', bounds: { min: 0.01 }, help: 'Net profit above 0' },
  { id: 'dd', label: 'DD \u2264 20%', key: 'max_drawdown_pct', bounds: { max: 0.2 }, help: 'Max drawdown of 20% of the peak or less' },
  { id: 'win', label: 'Win \u2265 50%', key: 'win_rate', bounds: { min: 0.5 }, help: 'Half of the trades or more with a profit' },
];

export function presetActive(q: QueryState, p: Preset): boolean {
  const b = q.filters[p.key];
  return !!b && b.min === p.bounds.min && b.max === p.bounds.max;
}

/** Turns a preset on, or off when it is on. A preset replaces the other range of its metric. */
export const togglePreset = (q: QueryState, p: Preset): QueryState => setRange(q, p.key, presetActive(q, p) ? {} : p.bounds);

/** The text of one filter: `Sharpe ≥ 1`, `Trades 30 – 500`, `Max DD % ≤ 20%`. */
export function filterText(key: MetricKey, b: Bounds): string {
  const label = METRICS[key].short;
  if (b.min !== undefined && b.max !== undefined) return `${label} ${boundText(key, b.min)} \u2013 ${boundText(key, b.max)}`;
  if (b.min !== undefined) return `${label} \u2265 ${boundText(key, b.min)}`;
  if (b.max !== undefined) return `${label} \u2264 ${boundText(key, b.max)}`;
  return label;
}

export function sortText(q: QueryState): string {
  const { key, descending } = q.sort;
  const label = key === 'name' ? 'Name' : key === 'id' ? 'Id' : METRICS[key].label;
  return `${label} ${descending ? '\u2193' : '\u2191'}`;
}
