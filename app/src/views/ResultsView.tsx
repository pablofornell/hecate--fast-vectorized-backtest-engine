/**
 * Results: all strategies of the run in a virtual table sorted by the backend, range filters with
 * their distribution, quick filters, search, the side filter, the strategy map, and the export.
 */
import { createMemo, createSignal, For, Match, Show, Switch } from 'solid-js';
import type { MetricKey, ResultRow } from '../api/types';
import { count, pct } from '../lib/format';
import { FEW_TRADES, METRIC_ORDER, METRICS, metricText, metricTone } from '../lib/metrics';
import * as app from '../state/app';
import { hint } from '../state/keys';
import { activeCount, clearAll, filterText, PRESETS, presetActive, setRange, sortText, togglePreset, toggleSort, type SideChoice, type SortKey } from '../state/query';
import * as results from '../state/results';
import { Button, IconButton } from '../ui/components/Button';
import { contextMenu, MenuItem } from '../ui/components/ContextMenu';
import { Segmented } from '../ui/components/Fields';
import { Icon } from '../ui/components/Icons';
import { EmptyState, ErrorBox } from '../ui/components/Panel';
import { Select } from '../ui/components/Select';
import { SplitPane } from '../ui/components/SplitPane';
import { toast } from '../ui/components/Toast';
import { Cell, Column, VirtualTable } from '../ui/components/VirtualTable';
import { Kbd } from '../ui/fvbe/Kbd';
import { MetricFilter } from '../ui/fvbe/MetricFilter';
import { ScatterPlot } from '../ui/fvbe/ScatterPlot';
import { SideBadges } from '../ui/fvbe/SideBadges';
import { IDS } from '../shell/ui';
import { copyText } from '../shell/clipboard';
import { ViewHeader } from './parts';

export function ResultsView() {
  return (
    <Show when={app.hasResults()} fallback={<NoResults />}>
      <div class="flex min-h-0 flex-1 flex-col">
        <Toolbar />
        <div class="flex min-h-0 flex-1">
          <FilterPanel />
          <div class="flex min-w-0 flex-1 flex-col">
            <Show when={app.mapOpen()} fallback={<ResultsTable />}>
              <SplitPane id="results-map" direction="horizontal" initial={640} fraction={0.52} minFirst={520} minSecond={380} first={<ResultsTable />} second={<MapPanel />} class="min-h-0 flex-1" />
            </Show>
          </div>
        </div>
      </div>
    </Show>
  );
}

function NoResults() {
  const r = () => app.run();
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <ViewHeader title="Results" icon="grid" />
      <div class="flex flex-1 items-center justify-center">
        <EmptyState
          icon="grid"
          title={r().status === 'running' ? 'The run is still going' : 'No results yet'}
          hint={r().status === 'running' ? 'The results open when every strategy has run.' : 'Run the backtest: then every strategy has its metrics here, to sort and filter.'}
        >
          <div class="mt-3 flex gap-2">
            <Show when={r().status === 'running'} fallback={<Button variant="primary" icon="play" disabled={!!app.runBlocked()} reason={app.runBlocked()} onClick={() => void app.startRun()}>Run backtest</Button>}>
              <Button variant="outline" icon="activity" onClick={() => app.go('run')}>
                See the progress
              </Button>
            </Show>
          </div>
        </EmptyState>
      </div>
    </div>
  );
}

// ---- toolbar ----

const SIDES: readonly (readonly [SideChoice, string])[] = [
  ['all', 'All'],
  ['long', '\u25b2 Long'],
  ['short', '\u25bc Short'],
  ['both', 'Both'],
];
const SIDE_TIP: Record<SideChoice, string> = {
  all: 'Every strategy.',
  long: 'Strategies that have long rules (long only, and long and short).',
  short: 'Strategies that have short rules (short only, and long and short).',
  both: 'Strategies with long and short rules.',
};

function Toolbar() {
  const q = () => app.query();
  const [exporting, setExporting] = createSignal(false);
  const doExport = async () => {
    setExporting(true);
    try {
      await app.exportFiltered();
    } finally {
      setExporting(false);
    }
  };
  return (
    <div class="flex h-11 shrink-0 items-center gap-2.5 border-b border-border bg-bg-1 px-3">
      <label class="relative flex w-64 items-center max-[1400px]:w-52">
        <span class="sr-only">Search the names</span>
        <Icon kind="search" size={13} class="pointer-events-none absolute left-2 text-text-1" />
        <input
          id={IDS.search}
          class="field-input h-(--control-sm-h)! w-full pl-7! pr-8! text-sm"
          placeholder="Search names, e.g. RSI or EMA20"
          spellcheck={false}
          autocomplete="off"
          value={q().search}
          onInput={(e) => app.setQuery({ ...q(), search: e.currentTarget.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              if (q().search) app.setQuery({ ...q(), search: '' });
              else document.getElementById(IDS.table)?.focus();
              e.preventDefault();
              e.stopPropagation();
            }
            if (e.key === 'Enter' || e.key === 'ArrowDown') {
              document.getElementById(IDS.table)?.focus();
              e.preventDefault();
            }
          }}
        />
        <Kbd keys="/" class="pointer-events-none absolute right-2" />
      </label>
      <div data-tip={SIDE_TIP[q().side]}>
        <Segmented label="Sides" value={q().side} onChange={(v) => app.setQuery({ ...q(), side: v as SideChoice })} options={SIDES} />
      </div>
      <span class="h-5 w-px bg-border" aria-hidden="true" />
      <div class="flex min-w-0 items-center gap-1 overflow-hidden" role="group" aria-label="Quick filters">
        <For each={PRESETS}>
          {(p) => {
            const on = () => presetActive(q(), p);
            return (
              <button
                type="button"
                class={`inline-flex h-6 shrink-0 items-center gap-1 rounded-pill border px-2 text-xs whitespace-nowrap ${
                  on() ? 'border-accent bg-bg-active text-text-0' : 'border-border text-text-1 hover:border-glass-border hover:text-text-0'
                }`}
                aria-pressed={on()}
                data-tip={p.help}
                onClick={() => app.setQuery(togglePreset(q(), p))}
              >
                <Show when={on()}>
                  <Icon kind="check" size={11} class="text-accent-2" />
                </Show>
                {p.label}
              </button>
            );
          }}
        </For>
      </div>
      <div class="flex-1" />
      <span class="shrink-0 text-sm tabular-nums" aria-live="polite">
        <Show when={results.tableStatus() !== 'loading' || results.matchedCount() > 0} fallback={<span class="text-text-1">Counting...</span>}>
          <span class="font-semibold">{count(results.matchedCount())}</span>
          <span class="text-text-1">{` of ${count(results.totalCount())}`}</span>
          <span class="ml-1 text-xs text-text-1">{`(${pct(results.matchedCount() / Math.max(results.totalCount(), 1), 1)})`}</span>
        </Show>
      </span>
      <Button small variant={app.mapOpen() ? 'primary' : 'outline'} icon="columns" onClick={() => app.setMapOpen(!app.mapOpen())} title={`Show the strategy map (${hint('toggle-map')})`}>
        Map
      </Button>
      <Button
        small
        variant="outline"
        icon="save"
        disabled={exporting() || results.matchedCount() === 0}
        reason={results.matchedCount() === 0 ? 'No strategy matches the filters.' : undefined}
        onClick={() => void doExport()}
        title={`Save the ${count(results.matchedCount())} matching strategies as JSON (${hint('export')})`}
      >
        {exporting() ? 'Exporting...' : 'Export'}
      </Button>
    </div>
  );
}


// ---- filters ----

function FilterPanel() {
  const q = () => app.query();
  const active = () => activeCount(q());
  return (
    <aside id={IDS.filters} tabindex="-1" class="flex w-[264px] shrink-0 flex-col border-r border-border bg-bg-1 outline-none min-[1800px]:w-[300px]" aria-label="Filters">
      <div class="flex h-(--panel-head-h) shrink-0 items-center gap-2 border-b border-border px-3">
        <Icon kind="sliders" size={14} class="text-text-1" />
        <h2 class="m-0 flex-1 text-sm font-semibold">
          Filters
          <Show when={active() > 0}>
            <span class="ml-1.5 rounded-pill bg-accent px-1.5 text-2xs text-on-accent tabular-nums">{active()}</span>
          </Show>
        </h2>
        <Button small variant="ghost" disabled={active() === 0 && !q().search && q().side === 'all'} onClick={() => app.setQuery(clearAll(q()))} title={`Clear the filters, the search and the side (${hint('clear-filters')})`}>
          Clear all
        </Button>
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <Show when={results.statsError()}>
          {(m) => (
            <div class="mt-2">
              <ErrorBox code="The distributions did not load." message={m()} />
            </div>
          )}
        </Show>
        <For each={METRIC_ORDER}>
          {(key) => (
            <MetricFilter
              metric={key}
              base={results.baseStats()[key]}
              cross={results.crossStats()[key] ?? results.baseStats()[key]}
              bounds={q().filters[key]}
              loading={!results.baseStats()[key] && !results.statsError()}
              infinite={key === 'profit_factor' ? results.infiniteProfitFactor() : undefined}
              onChange={(b) => app.setQuery(setRange(q(), key, b))}
            />
          )}
        </For>
        <p class="m-0 mt-2 text-2xs leading-4 text-text-1">
          Drag on a distribution to choose a range, or type the bounds. A double click clears it. Light bars: every strategy. Strong bars: the strategies that pass the other filters.
        </p>
      </div>
    </aside>
  );
}

// ---- table ----

interface Col {
  key: SortKey | 'rank' | 'sides';
  column: Column;
}

const COLUMNS: Col[] = [
  { key: 'rank', column: { title: '#', width: 44, align: 'right', sortable: false, tip: 'Place in the current order' } },
  { key: 'id', column: { title: 'ID', width: 52, align: 'right', sortable: true, tip: 'Index of the strategy in the set' } },
  { key: 'name', column: { title: 'Name', width: 196, align: 'left', sortable: true } },
  { key: 'sides', column: { title: 'Sides', width: 72, align: 'left', sortable: false, tip: '\u25b2 L long rules, \u25bc S short rules' } },
  ...METRIC_ORDER.map((k): Col => ({
    key: k,
    column: { title: METRICS[k].short, width: k === 'net_profit' ? 100 : k === 'trades' ? 60 : k === 'profit_factor' ? 60 : 80, align: 'right', sortable: true, tip: METRICS[k].help },
  })),
];

function cells(row: ResultRow, index: number): Cell[] {
  const m = row.metrics;
  return COLUMNS.map(({ key }): Cell => {
    switch (key) {
      case 'rank':
        return { text: count(index + 1), tone: 'muted' };
      case 'id':
        return { text: String(row.id), tone: 'muted' };
      case 'name':
        return { text: row.name, tone: 'neutral', tip: row.name };
      case 'sides':
        return { text: row.sides.join(' and '), tone: 'neutral', node: () => <SideBadges sides={row.sides} /> };
      default: {
        const k = key as MetricKey;
        const text = metricText(k, m[k], m);
        const tip = k === 'trades' && m.trades < FEW_TRADES && m.trades > 0 ? `Only ${m.trades} trades: the metrics say little.` : k === 'profit_factor' && m.profit_factor === null && m.trades > 0 ? 'No losing trade: the profit factor has no limit.' : undefined;
        return { text, tone: metricTone(k, m[k], m), tip };
      }
    }
  });
}

function ResultsTable() {
  const q = () => app.query();
  const sort = createMemo(() => {
    const i = COLUMNS.findIndex((c) => c.key === q().sort.key);
    return i < 0 ? undefined : ([i, q().sort.descending] as [number, boolean]);
  });
  const selected = () => {
    const i = app.selectedIndex();
    return i !== undefined && i < results.matchedCount() ? i : undefined;
  };
  const select = (i: number) => {
    const row = results.rowAt(i);
    app.setSelectedIndex(i);
    if (row) app.setSelectedId(row.id);
  };
  const open = (i: number) => {
    const row = results.rowAt(i);
    if (row) void app.openStrategy(row.id, i);
  };
  const menu = (i: number, event: MouseEvent) => {
    const row = results.rowAt(i);
    if (!row) return;
    select(i);
    contextMenu.open(event, [
      MenuItem.new('Open the strategy', () => open(i)).icon('bar-chart'),
      MenuItem.new('Copy the name', () => void copyText(row.name).then(() => toast('success', 'Copied the name.'))).icon('copy'),
      MenuItem.separator(),
      MenuItem.new('Save this strategy as JSON', () => void app.saveStrategiesFile([row.id], `${row.name.split(' ')[0]}.json`)).icon('save'),
      MenuItem.new(`Search names like "${row.name.split(' ')[1] ?? row.name}"`, () => app.setQuery({ ...q(), search: row.name.split(' ')[1] ?? row.name })).icon('search'),
    ]);
  };
  return (
    <section class="flex h-full min-h-0 min-w-0 flex-1 flex-col" aria-label="Strategies">
      <Switch>
        <Match when={results.tableStatus() === 'error'}>
          <div class="p-4">
            <ErrorBox code="The results did not load." message={results.tableError() ?? ''} />
            <Button class="mt-3" variant="outline" icon="refresh" onClick={() => results.resetTable(q())}>
              Try again
            </Button>
          </div>
        </Match>
        <Match when={true}>
          <div class="flex min-h-0 flex-1 flex-col">
            <VirtualTable
              id={IDS.table}
              label="Strategies of the run"
              columns={COLUMNS.map((c) => c.column)}
              total={results.matchedCount()}
              loading={results.tableStatus() === 'loading' && results.matchedCount() === 0}
              row={(i) => {
                const r = results.rowAt(i);
                return r ? cells(r, i) : undefined;
              }}
              sort={sort()}
              onSort={() => {}}
              onHeaderClick={(i) => {
                const key = COLUMNS[i].key;
                if (key !== 'rank' && key !== 'sides') app.setQuery(toggleSort(q(), key));
              }}
              onRange={([a, b]) => results.ensureRows(a, b)}
              selected={selected()}
              onSelect={select}
              onRowClick={select}
              onRowActivate={open}
              onRowContext={menu}
              reveal={selected()}
              empty={
                <div class="flex flex-col items-center gap-2 py-10 text-center">
                  <Icon kind="search" size={20} class="text-text-1" />
                  <p class="m-0 text-sm font-semibold">No strategy matches</p>
                  <p class="m-0 max-w-96 text-xs text-text-1">{describeFilters()}</p>
                  <Button small variant="outline" onClick={() => app.setQuery(clearAll(q()))}>
                    Clear all filters
                  </Button>
                </div>
              }
            />
          </div>
        </Match>
      </Switch>
      <div class="flex h-7 shrink-0 items-center gap-3 border-t border-border bg-bg-1 px-3 text-2xs text-text-1 tabular-nums">
        <span class="truncate">{`Order: ${sortText(q())}. Strategies without a value come last.`}</span>
        <div class="flex-1" />
        <span class="hidden items-center gap-1 min-[1440px]:inline-flex">
          <Kbd keys="Enter" /> open
        </span>
        <span class="hidden items-center gap-1 min-[1440px]:inline-flex">
          <Kbd keys="ArrowUp" />
          <Kbd keys="ArrowDown" /> move
        </span>
        <Show when={results.tableError() && results.tableStatus() !== 'error'}>
          <span class="text-danger-text">{`Some rows did not load: ${results.tableError()}`}</span>
        </Show>
      </div>
    </section>
  );
}

function describeFilters(): string {
  const q = app.query();
  const parts = Object.entries(q.filters).map(([k, b]) => filterText(k as MetricKey, b!));
  if (q.search.trim()) parts.push(`name has "${q.search.trim()}"`);
  if (q.side !== 'all') parts.push(SIDE_TIP[q.side].toLowerCase().replace(/\.$/, ''));
  return parts.length ? `The filters: ${parts.join(' \u00b7 ')}.` : 'Change the filters.';
}

// ---- map ----

const AXES = METRIC_ORDER.map((k) => [k, METRICS[k].label] as const);

function MapPanel() {
  const [xKey, setX] = createSignal<MetricKey>('max_drawdown_pct');
  const [yKey, setY] = createSignal<MetricKey>('sharpe');
  const [front, setFront] = createSignal(true);
  const [full, setFull] = createSignal(false);
  const q = () => app.query();
  return (
    <section class="flex h-full min-h-0 flex-col border-l border-border bg-bg-1" aria-label="Strategy map">
      <div class="flex h-(--panel-head-h) shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 class="m-0 text-sm font-semibold">Map</h2>
        <Select ariaLabel="Up" value={yKey()} onChange={(v) => setY(v as MetricKey)} options={AXES} class="w-36" />
        <span class="text-xs text-text-1">by</span>
        <Select ariaLabel="Across" value={xKey()} onChange={(v) => setX(v as MetricKey)} options={AXES} class="w-36" />
        <IconButton
          icon="refresh"
          title="Swap the axes"
          onClick={() => {
            const x = xKey();
            setX(yKey());
            setY(x);
          }}
        />
        <div class="flex-1" />
        <IconButton icon="close" title={`Close the map (${hint('toggle-map')})`} onClick={() => app.setMapOpen(false)} />
      </div>
      <div class="flex h-7 shrink-0 items-center gap-3 border-b border-border px-3 text-2xs text-text-1">
        <label class="flex items-center gap-1.5 whitespace-nowrap" data-tip="The strategies that no other beats on both axes.">
          <input type="checkbox" checked={front()} onChange={(e) => setFront(e.currentTarget.checked)} class="accent-(--accent)" />
          <span class="inline-block h-0.5 w-3 bg-accent-2" aria-hidden="true" />
          Best edge
        </label>
        <label class="flex items-center gap-1.5 whitespace-nowrap" data-tip="Show every point. Off: the axes leave out the most extreme 1%.">
          <input type="checkbox" checked={full()} onChange={(e) => setFull(e.currentTarget.checked)} class="accent-(--accent)" />
          Full range
        </label>
        <div class="flex-1" />
        <span class="inline-flex items-center gap-1 whitespace-nowrap">
          <span class="inline-block h-2 w-2 rounded-pill bg-profit" aria-hidden="true" /> profit
        </span>
        <span class="inline-flex items-center gap-1 whitespace-nowrap">
          <span class="inline-block h-1.5 w-1.5 bg-loss" aria-hidden="true" /> loss
        </span>
      </div>
      <div class="relative min-h-0 flex-1">
        <Switch>
          <Match when={results.mapStatus() === 'error'}>
            <div class="p-4">
              <ErrorBox code="The map did not load." message={results.mapError() ?? ''} />
            </div>
          </Match>
          <Match when={results.mapStatus() === 'loading' && results.mapRows().length === 0}>
            <div class="skeleton absolute inset-4" aria-label="Loading the map" />
          </Match>
          <Match when={results.mapRows().length === 0}>
            <div class="flex h-full items-center justify-center">
              <EmptyState icon="columns" title="No points" hint="No strategy matches the filters." />
            </div>
          </Match>
          <Match when={true}>
            <ScatterPlot
              rows={results.mapRows()}
              xKey={xKey()}
              yKey={yKey()}
              xBounds={q().filters[xKey()]}
              yBounds={q().filters[yKey()]}
              selectedId={app.selectedId()}
              showFront={front()}
              fullRange={full()}
              onSelect={(id) => {
                app.setSelectedId(id);
                const i = results.indexOfLoaded(id);
                app.setSelectedIndex(i);
              }}
              onOpen={(id) => void app.openStrategy(id, results.indexOfLoaded(id))}
              onBrush={(x, y) => app.setQuery(setRange(setRange(q(), xKey(), x), yKey(), y))}
            />
          </Match>
        </Switch>
      </div>
      <div class="flex h-7 shrink-0 items-center gap-3 border-t border-border px-3 text-2xs text-text-1 tabular-nums">
        <div class="flex-1" />
        <span class="truncate">
          {results.mapMatched() > results.mapRows().length
            ? `The first ${count(results.mapRows().length)} of ${count(results.mapMatched())} in the order`
            : `${count(results.mapRows().length)} strategies`}
          {' \u00b7 drag a box to filter, double click to open'}
        </span>
      </div>
    </section>
  );
}

