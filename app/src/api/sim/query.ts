/**
 * Sort, filter and stats of the stored metrics, as docs/APP-API.md says the backend does them:
 * `null` sorts last in both directions, ties go by id, a `null` never passes a bounded filter.
 */
import type { MetricKey, MetricStats, RangeFilter, ResultQuery, ResultRow } from '../types';

export const METRIC_KEYS: readonly MetricKey[] = ['net_profit', 'max_drawdown', 'max_drawdown_pct', 'sharpe', 'profit_factor', 'win_rate', 'trades'];
export const STATS_BINS = 40;
export const MAX_LIMIT = 1000;

type Side = ResultQuery['side'];

/**
 * The metric as it is sorted and filtered. A profit factor of `null` with trades means no losing
 * trade, the best case: it counts as +Infinity (it passes a minimum and fails a maximum).
 * With no trades it stays `null`. The row itself keeps `null`.
 */
export function rankValue(row: ResultRow, key: MetricKey): number | null {
  const v = row.metrics[key];
  if (v === null && key === 'profit_factor' && row.metrics.trades > 0) return Infinity;
  return v;
}

export function matches(row: ResultRow, filters: readonly RangeFilter[], search?: string, side?: Side): boolean {
  if (side === 'long' && !row.sides.includes('long')) return false;
  if (side === 'short' && !row.sides.includes('short')) return false;
  if (side === 'both' && row.sides.length !== 2) return false;
  if (search && !row.name.toLowerCase().includes(search.toLowerCase())) return false;
  for (const f of filters) {
    if (f.min === undefined && f.max === undefined) continue;
    const v = rankValue(row, f.key);
    if (v === null) return false;
    if (f.min !== undefined && v < f.min) return false;
    if (f.max !== undefined && v > f.max) return false;
  }
  return true;
}

export function compareRows(a: ResultRow, b: ResultRow, key: ResultQuery['sort']['key'], descending: boolean): number {
  if (key === 'id') return descending ? b.id - a.id : a.id - b.id;
  if (key === 'name') {
    const la = a.name.toLowerCase();
    const lb = b.name.toLowerCase();
    const c = la < lb ? -1 : la > lb ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
    return (descending ? -c : c) || a.id - b.id;
  }
  const va = rankValue(a, key);
  const vb = rankValue(b, key);
  if (va === null || vb === null) {
    if (va === vb) return a.id - b.id;
    return va === null ? 1 : -1;
  }
  const c = va === vb ? 0 : va < vb ? -1 : 1;
  return (descending ? -c : c) || a.id - b.id;
}

export function runQuery(rows: readonly ResultRow[], q: ResultQuery) {
  if (q.limit > MAX_LIMIT) throw new Error(`the limit ${q.limit} is more than ${MAX_LIMIT}`);
  const hits = rows.filter((r) => matches(r, q.filters, q.search, q.side));
  hits.sort((a, b) => compareRows(a, b, q.sort.key, q.sort.descending));
  // As the backend: the offset comes back as given, also past the end (then with no rows).
  return { total: rows.length, matched: hits.length, offset: q.offset, rows: hits.slice(q.offset, q.offset + q.limit) };
}

export function stats(rows: readonly ResultRow[], filters: readonly RangeFilter[], search?: string, side?: Side): MetricStats[] {
  const hits = rows.filter((r) => matches(r, filters, search, side));
  return METRIC_KEYS.map((key) => {
    let min = Infinity;
    let max = -Infinity;
    let missing = 0;
    for (const r of hits) {
      const v = r.metrics[key];
      if (v === null) missing++;
      else {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    const bins = new Array<number>(STATS_BINS).fill(0);
    if (min > max) return { key, min: null, max: null, missing, bins };
    const width = (max - min) / STATS_BINS;
    for (const r of hits) {
      const v = r.metrics[key];
      if (v === null) continue;
      const i = width > 0 ? Math.min(STATS_BINS - 1, Math.floor((v - min) / width)) : STATS_BINS / 2;
      bins[i]++;
    }
    return { key, min, max, missing, bins };
  });
}
