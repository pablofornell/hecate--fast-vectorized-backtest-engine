import { describe, expect, it } from 'vitest';
import { activeCount, clearAll, DEFAULT_QUERY, filterKey, filterText, PRESETS, presetActive, queryKey, setRange, toFilters, toggleSort, togglePreset, toResultQuery } from '../src/state/query';

describe('query state', () => {
  it('sorts a new column in its better direction, then flips', () => {
    const q1 = toggleSort(DEFAULT_QUERY, 'max_drawdown_pct');
    expect(q1.sort).toEqual({ key: 'max_drawdown_pct', descending: false });
    expect(toggleSort(q1, 'max_drawdown_pct').sort.descending).toBe(true);
    expect(toggleSort(DEFAULT_QUERY, 'net_profit').sort.descending).toBe(true);
    expect(toggleSort(DEFAULT_QUERY, 'sharpe').sort.descending).toBe(false);
  });
  it('keeps ranges in order and drops empty ones', () => {
    const q = setRange(DEFAULT_QUERY, 'trades', { min: 500, max: 30 });
    expect(q.filters.trades).toEqual({ min: 30, max: 500 });
    expect(activeCount(q)).toBe(1);
    expect(setRange(q, 'trades', {}).filters.trades).toBeUndefined();
  });
  it('builds the backend query, with one filter left out for the cross histograms', () => {
    let q = setRange(DEFAULT_QUERY, 'sharpe', { min: 1 });
    q = setRange(q, 'trades', { min: 30 });
    q = { ...q, search: '  rsi ', side: 'long' };
    const r = toResultQuery(q, 250, 250);
    expect(r).toMatchObject({ offset: 250, limit: 250, search: 'rsi', side: 'long' });
    expect(r.filters).toHaveLength(2);
    expect(toFilters(q, 'sharpe')).toEqual([{ key: 'trades', min: 30 }]);
    expect(toResultQuery({ ...q, side: 'all', search: '' }, 0, 10).side).toBeUndefined();
  });
  it('tells a sort change from a filter change', () => {
    const q = setRange(DEFAULT_QUERY, 'sharpe', { min: 1 });
    const sorted = toggleSort(q, 'trades');
    expect(queryKey(sorted)).not.toBe(queryKey(q));
    expect(filterKey(sorted)).toBe(filterKey(q));
  });
  it('turns presets on and off', () => {
    const p = PRESETS.find((x) => x.id === 'dd')!;
    const on = togglePreset(DEFAULT_QUERY, p);
    expect(presetActive(on, p)).toBe(true);
    expect(filterText('max_drawdown_pct', on.filters.max_drawdown_pct!)).toBe('Max DD % \u2264 20%');
    expect(presetActive(togglePreset(on, p), p)).toBe(false);
    expect(activeCount(clearAll(on))).toBe(0);
  });
});
