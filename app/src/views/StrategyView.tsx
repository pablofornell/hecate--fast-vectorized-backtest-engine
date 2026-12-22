/**
 * Strategy: one strategy of the run in full. The metrics, the price chart with its trades, the
 * equity and drawdown, the trade list (synced with the chart), the rules and the trade figures.
 */
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, Show, Switch, untrack } from 'solid-js';
import type { DataInfo, StrategyDetail, Trade } from '../api/types';
import { candleTime, count, interval, num, pct, plural, price, signed, signedPct, span } from '../lib/format';
import { FEW_TRADES, metricText, metricTone } from '../lib/metrics';
import { prettyJson } from '../lib/rules';
import { candleAt, equitySeries } from '../lib/series';
import { drawdownEpisodes, staysPositive } from '../lib/equity';
import { EXIT_REASONS, heldBars, profitBins, REASON_HELP, REASON_TEXT, sortTrades, tradeReturn, tradeStats, tradeText, type TradeSortKey } from '../lib/trades';
import * as app from '../state/app';
import { candleTimes, candleWindow, ensureCandles } from '../state/candles';
import { hint } from '../state/keys';
import { valueOf } from '../state/load';
import { matchedCount } from '../state/results';
import { EquityChart } from '../ui/charts/EquityChart';
import { ariaLabel, EquitySeries, EquityView } from '../ui/charts/equity';
import { HistogramChart } from '../ui/charts/HistogramChart';
import { PriceLink } from '../ui/charts/link';
import { Button, IconButton } from '../ui/components/Button';
import { Icon } from '../ui/components/Icons';
import { MetricStrip, type Figure } from '../ui/components/MetricStrip';
import { EmptyState, ErrorBox } from '../ui/components/Panel';
import { SkeletonText } from '../ui/components/Skeleton';
import { SplitPane } from '../ui/components/SplitPane';
import { Tabs } from '../ui/components/Tabs';
import { toast } from '../ui/components/Toast';
import { Cell, Column, minWidth, VirtualTable, type SortState } from '../ui/components/VirtualTable';
import { CandleChart } from '../ui/fvbe/CandleChart';
import { Callout } from '../ui/fvbe/Callout';
import { JsonView } from '../ui/fvbe/JsonView';
import { KeyValue } from '../ui/fvbe/KeyValue';
import { RuleTree } from '../ui/fvbe/RuleTree';
import { SideBadges, SideTag } from '../ui/fvbe/SideBadges';
import { copyText } from '../shell/clipboard';
import { IDS, setTradeStepper } from '../shell/ui';
import { scenarioTab } from '../dev/scenario';
import { ViewHeader } from './parts';

export function StrategyView() {
  return (
    <Switch>
      <Match when={app.detail().status === 'idle'}>
        <div class="flex min-h-0 flex-1 flex-col">
          <ViewHeader title="Strategy" icon="bar-chart" />
          <div class="flex flex-1 items-center justify-center">
            <EmptyState icon="bar-chart" title="No strategy open" hint="Open a strategy from the results: select a row and press Enter, or double click it.">
              <Button class="mt-3" variant="outline" icon="grid" disabled={!app.hasResults()} reason={app.hasResults() ? undefined : 'Run the backtest first.'} onClick={() => app.go('results')}>
                Go to the results
              </Button>
            </EmptyState>
          </div>
        </div>
      </Match>
      <Match when={app.detail().status === 'loading'}>
        <div class="flex min-h-0 flex-1 flex-col" aria-busy="true">
          <Header />
          <div class="grid flex-1 grid-cols-[1fr_400px] gap-3 p-3">
            <div class="skeleton rounded-md" />
            <SkeletonText label="Running the strategy again" lines={10} />
          </div>
        </div>
      </Match>
      <Match when={app.detail().status === 'error'}>
        <div class="flex min-h-0 flex-1 flex-col">
          <Header />
          <div class="max-w-[720px] p-6">
            <ErrorBox code="The strategy did not open." message={(app.detail() as { message: string }).message} />
            <div class="mt-3 flex gap-2">
              <Button variant="outline" icon="grid" onClick={() => app.go('results')}>
                Back to the results
              </Button>
              <Button variant="primary" icon="refresh" onClick={app.reloadDetail}>
                Try again
              </Button>
            </div>
          </div>
        </div>
      </Match>
      <Match when={valueOf(app.data()) && valueOf(app.detail())} keyed>
        {(d) => <Loaded detail={d} />}
      </Match>
    </Switch>
  );
}

/** The title row: back, name, sides, previous and next in the order, and the JSON actions. */
function Header(props: { detail?: StrategyDetail }) {
  const index = () => app.detailIndex();
  const copy = () => {
    const d = props.detail;
    if (!d) return;
    void copyText(prettyJson(d.strategy)).then(
      () => toast('success', `Copied the JSON of "${d.name}".`),
      () => toast('error', 'The clipboard is not available.'),
    );
  };
  return (
    <div class="flex h-12 shrink-0 items-center gap-3 border-b border-border bg-bg-1 px-3">
      <IconButton icon="chevron-left" title={`Back to the results (${hint('back')})`} onClick={() => app.go('results')} />
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <h1 class="m-0 truncate text-lg font-semibold leading-6">
            {props.detail?.name ?? (app.detail().status === 'error' ? `Strategy ${app.selectedId() ?? ''}` : 'Loading the strategy...')}
          </h1>
          <Show when={props.detail}>{(d) => <SideBadges sides={sidesOf(d())} long />}</Show>
        </div>
        <p class="m-0 text-xs text-text-1 tabular-nums">
          <Show when={props.detail} fallback={app.detail().status === 'error' ? 'It did not open' : 'Running it again with trades and equity'}>
            {(d) => `ID ${d().id}${index() !== undefined ? ` \u00b7 ${count(index()! + 1)} of ${count(matchedCount())} in the order` : ''}`}
          </Show>
        </p>
      </div>
      <div class="flex-1" />
      <div class="flex items-center gap-1">
        <Button small variant="outline" icon="chevron-left" disabled={index() === undefined || index() === 0} onClick={() => void app.step(-1)} title={`Previous strategy in the order (${hint('previous')})`}>
          Previous
        </Button>
        <Button
          small
          variant="outline"
          disabled={index() === undefined || index()! + 1 >= matchedCount()}
          onClick={() => void app.step(1)}
          title={`Next strategy in the order (${hint('next')})`}
        >
          Next
          <Icon kind="chevron-right" size={14} />
        </Button>
      </div>
      <span class="h-5 w-px bg-border" aria-hidden="true" />
      <Button small variant="ghost" icon="copy" disabled={!props.detail} onClick={copy} title={`Copy the JSON (${hint('copy-json')})`}>
        Copy JSON
      </Button>
      <Button small variant="ghost" icon="save" disabled={!props.detail} onClick={() => props.detail && void app.saveStrategiesFile([props.detail.id], `${props.detail.name.split(' ')[0]}.json`)}>
        Save
      </Button>
    </div>
  );
}

function sidesOf(d: StrategyDetail) {
  const s = d.strategy as Record<string, unknown>;
  return (['long', 'short'] as const).filter((k) => s[k] != null);
}

function Loaded(props: { detail: StrategyDetail }) {
  const d = props.detail;
  const info = valueOf(app.data())!;
  const config = app.lastSummary()?.config;
  const capital = config?.initial_capital ?? 10_000;
  const [selected, setSelected] = createSignal<number | undefined>(d.trades.length ? 0 : undefined);
  const [showToken, setShowToken] = createSignal(0);
  const [tab, setTab] = createSignal<string>(scenarioTab ?? 'trades');
  const link = new PriceLink();
  const view = new EquityView({ marks: true });

  /** Loads the candles of a trade, from its entry to its exit. */
  const loadTrade = (i: number | undefined) => {
    const t = i === undefined ? undefined : d.trades[i];
    void ensureCandles(app.dataKey(), info.candles, t?.entry_index ?? 0, t?.exit_index);
  };
  // Before the first draw, not in an effect: else the charts draw the old window first, for nothing.
  untrack(() => loadTrade(0));
  const win = () => valueOf(candleWindow());
  const times = createMemo(() => valueOf(candleTimes(info.candles)));
  /** The candle of the last click on the equity chart, until the user goes to another place. */
  const [clicked, setClicked] = createSignal<number>();
  createEffect(
    on(link.focus, (focus) => {
      const all = times();
      if (!focus || !all) return;
      // The equity chart has whole seconds.
      const candle = candleAt(all, focus[0] * 1000 + 999);
      setClicked(candle);
      void ensureCandles(app.dataKey(), info.candles, candle);
    }),
  );
  const choose = (i: number) => {
    setClicked(undefined);
    loadTrade(i);
    setSelected(i);
    setShowToken((n) => n + 1);
  };
  // N and P (the key table, state/keys.ts) move to the next and the previous trade in time.
  onCleanup(
    setTradeStepper((delta) => {
      const n = d.trades.length;
      if (!n) return false;
      const cur = selected() ?? -1;
      choose(delta > 0 ? Math.min(n - 1, cur + 1) : Math.max(0, cur - 1));
      return true;
    }),
  );

  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <Header detail={d} />
      <div class="shrink-0 border-b border-border bg-bg-1 px-4 py-2">
        <MetricStrip label="Metrics of the strategy" figures={figures(d, capital)} />
      </div>
      <Show when={d.metrics.trades < FEW_TRADES}>
        <div class="shrink-0 px-3 pt-2">
          <Callout tone="warn" title={d.metrics.trades === 0 ? 'No trades.' : `Only ${plural(d.metrics.trades, 'trade')}.`}>
            {d.metrics.trades === 0 ? 'The entry rules never passed on these candles, so the metrics are empty.' : 'So few trades say little about the strategy: the metrics can be luck.'}
          </Callout>
        </div>
      </Show>
      <SplitPane
        id="strategy-side"
        direction="horizontal"
        initial={900}
        fraction={0.64}
        minFirst={560}
        minSecond={TRADE_TABLE_WIDTH + 12}
        class="min-h-0 flex-1"
        first={
          <SplitPane
            id="strategy-charts"
            direction="vertical"
            initial={360}
            fraction={0.6}
            minFirst={180}
            minSecond={140}
            class="h-full"
            first={
              <ChartFrame title="Price and trades" sub={`${interval(info.intervalMs)} candles`}>
                <Switch>
                  <Match when={candleWindow().status === 'error'}>
                    <div class="p-3">
                      <ErrorBox code="The candles did not load." message={(candleWindow() as { message: string }).message} />
                    </div>
                  </Match>
                  <Match when={win()} keyed>
                    {(w) => (
                      <CandleChart
                        window={w}
                        trades={d.trades}
                        selected={selected()}
                        showToken={showToken()}
                        onSelect={(i) => {
                          choose(i);
                          setTab('trades');
                        }}
                        centre={clicked()}
                        onWindow={(c) => {
                          setClicked(undefined);
                          void ensureCandles(app.dataKey(), info.candles, c);
                        }}
                        link={link}
                        hasVolume={!!info.volumeColumn}
                        priceDecimals={info.priceDecimals}
                      />
                    )}
                  </Match>
                  <Match when={true}>
                    <div class="skeleton absolute inset-2" aria-label="Loading the candles" />
                  </Match>
                </Switch>
              </ChartFrame>
            }
            second={
              <ChartFrame
                title="Equity and drawdown"
                sub={`from ${num(capital, 0)} capital`}
                actions={
                  <Button small variant="ghost" onClick={() => view.fitAll()} title="Show the whole run">
                    Fit
                  </Button>
                }
              >
                <Switch fallback={<div class="skeleton absolute inset-2" />}>
                  <Match when={times()}>{(t) => <Equity detail={d} times={t()} capital={capital} view={view} link={link} />}</Match>
                  <Match when={candleTimes(info.candles).status === 'error'}>
                    <div class="p-3">
                      <ErrorBox code="The candle times did not load." message={(candleTimes(info.candles) as { message: string }).message} />
                    </div>
                  </Match>
                </Switch>
              </ChartFrame>
            }
          />
        }
        second={
          <aside class="flex h-full min-h-0 flex-col border-l border-border bg-bg-1" aria-label="Details">
            <div class="shrink-0 px-3">
              <Tabs
                id="strategy-tabs"
                label="Details"
                active={tab()}
                onChange={setTab}
                tabs={[
                  { key: 'trades', label: 'Trades', count: count(d.trades.length) },
                  { key: 'rules', label: 'Rules' },
                  { key: 'stats', label: 'Figures' },
                ]}
              />
            </div>
            <div class="min-h-0 flex-1" id={`strategy-tabs-panel-${tab()}`} role="tabpanel">
              <Switch>
                <Match when={tab() === 'trades'}>
                  <TradeList trades={d.trades} info={info} selected={selected()} onSelect={choose} />
                </Match>
                <Match when={tab() === 'rules'}>
                  <RulesTab detail={d} />
                </Match>
                <Match when={tab() === 'stats'}>
                  <StatsTab detail={d} info={info} capital={capital} onReason={(r) => {
                    const i = d.trades.findIndex((t) => t.exit_reason === r);
                    if (i >= 0) {
                      setTab('trades');
                      choose(i);
                    }
                  }} />
                </Match>
              </Switch>
            </div>
          </aside>
        }
      />
    </div>
  );
}

function figures(d: StrategyDetail, capital: number): Figure[] {
  const m = d.metrics;
  return [
    { label: 'Net profit', value: metricText('net_profit', m.net_profit, m), tone: metricTone('net_profit', m.net_profit, m), sub: `${signedPct(m.net_profit / capital, 2)} of the capital`, tip: 'Final equity minus the initial capital, after fees and slippage.' },
    { label: 'Max drawdown', value: metricText('max_drawdown', m.max_drawdown, m), sub: `${metricText('max_drawdown_pct', m.max_drawdown_pct, m)} from the peak`, tip: 'The largest fall of the equity from a peak, in cash and in percent of that peak.' },
    { label: 'Sharpe', value: metricText('sharpe', m.sharpe, m), sub: 'yearly, from candle returns', tip: 'Mean over the standard deviation of the candle returns of the equity, times the square root of the candles per year.' },
    { label: 'Profit factor', value: metricText('profit_factor', m.profit_factor, m), sub: m.profit_factor === null && m.trades > 0 ? 'no losing trade' : 'gross win / gross loss' },
    { label: 'Win rate', value: metricText('win_rate', m.win_rate, m), sub: m.trades ? `${count(Math.round((m.win_rate ?? 0) * m.trades))} winning trades` : 'no trades' },
    { label: 'Trades', value: count(m.trades), sub: m.trades < FEW_TRADES ? 'few: read with care' : 'closed trades' },
  ];
}

function ChartFrame(props: { title: string; sub?: string; actions?: import('solid-js').JSX.Element; children: import('solid-js').JSX.Element }) {
  return (
    <section class="flex h-full min-h-0 flex-col" aria-label={props.title}>
      <div class="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3">
        <h2 class="m-0 text-sm font-semibold">{props.title}</h2>
        <Show when={props.sub}>
          <span class="truncate text-xs text-text-1">{props.sub}</span>
        </Show>
        <div class="flex-1" />
        {props.actions}
      </div>
      <div class="relative min-h-0 flex-1">{props.children}</div>
    </section>
  );
}

function Equity(props: { detail: StrategyDetail; times: ArrayLike<number>; capital: number; view: EquityView; link: PriceLink }) {
  const d = props.detail;
  const t = untrack(() => props.times);
  const rows = equitySeries(t, d.equity, props.capital);
  const data = EquitySeries.fromRows(rows);
  const episodes = drawdownEpisodes(t, d.equity, props.capital);
  return (
    <Show when={!data.isEmpty()} fallback={<p class="p-3 text-sm text-text-1">No equity.</p>}>
      <EquityChart data={data} episodes={episodes} bench={[]} view={props.view} logOk={staysPositive(d.equity)} link={props.link} label={ariaLabel(data, '')} />
    </Show>
  );
}

// ---- trade list ----

interface TradeCol {
  key: TradeSortKey | 'exit' | 'entryPrice' | 'exitPrice';
  column: Column;
}

/**
 * The minimum widths fit the longest text of each column (see `tradeCells`), so at the smallest
 * window no number is cut. The pane of the trade list is never narrower than the table.
 */
const TRADE_COLUMNS: TradeCol[] = [
  { key: 'index', column: { title: '#', width: 54, align: 'right', sortable: true } },
  { key: 'side', column: { title: 'Side', width: 40, align: 'left', sortable: true } },
  { key: 'entry', column: { title: 'Entry (UTC)', width: 110, align: 'left', sortable: true } },
  { key: 'bars', column: { title: 'Bars', width: 60, align: 'right', sortable: true, tip: 'Candles that the trade held. An exit at the open does not count its candle' } },
  { key: 'profit', column: { title: 'P&L', width: 80, align: 'right', sortable: true, tip: 'Profit after fees and slippage, in cash' } },
  { key: 'return', column: { title: 'Ret %', width: 64, align: 'right', sortable: true, tip: 'Profit over the value of the entry' } },
  { key: 'reason', column: { title: 'Exit', width: 52, align: 'left', sortable: true, tip: 'Why the trade closed' } },
];
export const TRADE_TABLE_WIDTH = minWidth(TRADE_COLUMNS.map((c) => c.column));


const SHORT_REASON = { signal: 'Rule', stop: 'Stop', target: 'Target', end_of_data: 'End' } as const;

function TradeList(props: { trades: readonly Trade[]; info: DataInfo; selected?: number; onSelect: (i: number) => void }) {
  const [sort, setSort] = createSignal<SortState>(undefined);
  const order = createMemo(() => {
    const s = sort();
    return s ? sortTrades(props.trades, TRADE_COLUMNS[s[0]].key as TradeSortKey, s[1]) : undefined;
  });
  const tradeOf = (row: number) => order()?.[row] ?? row;
  const rowOf = (trade: number | undefined) => {
    if (trade === undefined) return undefined;
    const o = order();
    if (!o) return trade;
    const i = o.indexOf(trade);
    return i < 0 ? undefined : i;
  };
  const time = (ms: number) => candleTime(ms, props.info.intervalMs);
  const at = (v: number) => price(v, props.info.priceDecimals);
  const row = (r: number): Cell[] => {
    const i = tradeOf(r);
    const t = props.trades[i];
    const ret = tradeReturn(t);
    const tone = t.profit > 0 ? 'profit' : t.profit < 0 ? 'loss' : 'muted';
    return [
      { text: count(i + 1), tone: 'muted' },
      { text: t.side, tone: 'neutral', node: () => <SideTag side={t.side} /> },
      { text: time(t.entry_time), tone: 'neutral', tip: `Entry ${at(t.entry_price)} \u2192 exit ${at(t.exit_price)} at ${time(t.exit_time)}` },
      { text: tradeText.bars(heldBars(t)), tone: 'neutral', tip: plural(heldBars(t), 'candle') },
      { text: tradeText.profit(t.profit), tone, tip: signed(t.profit, 2) },
      { text: tradeText.ret(ret), tone, tip: signedPct(ret, 2) },
      { text: SHORT_REASON[t.exit_reason], tone: 'neutral', tip: REASON_HELP[t.exit_reason] },
    ];
  };
  const sel = () => rowOf(props.selected);
  const current = () => (props.selected === undefined ? undefined : props.trades[props.selected]);
  return (
    <div class="flex h-full min-h-0 flex-col">
      <Show
        when={props.trades.length > 0}
        fallback={
          <div class="flex h-full items-center justify-center p-4">
            <EmptyState icon="activity" title="No trades" hint="The entry rules never passed on these candles." />
          </div>
        }
      >
        <div class="flex min-h-0 flex-1 flex-col">
          <VirtualTable
            id={IDS.trades}
            label="Trades"
            columns={TRADE_COLUMNS.map((c) => c.column)}
            total={props.trades.length}
            row={row}
            sort={sort()}
            onSort={setSort}
            selected={sel()}
            onSelect={(r) => props.onSelect(tradeOf(r))}
            onRowClick={(r) => props.onSelect(tradeOf(r))}
            reveal={sel()}
          />
        </div>
        <Show when={current()}>
          {(t) => (
            <div class="shrink-0 border-t border-border px-3 py-2 text-xs">
              <div class="mb-1 flex items-center gap-2">
                <span class="font-semibold">{`Trade ${count(props.selected! + 1)}`}</span>
                <SideTag side={t().side} long />
                <span class="flex-1" />
                <span class={`font-semibold tabular-nums ${t().profit > 0 ? 'text-profit-text' : t().profit < 0 ? 'text-loss' : 'text-text-1'}`}>{`${signed(t().profit, 2)} (${signedPct(tradeReturn(t()), 2)})`}</span>
              </div>
              <KeyValue
                dense
                rows={[
                  { label: 'Entry', value: at(t().entry_price), sub: time(t().entry_time) },
                  { label: 'Exit', value: at(t().exit_price), sub: `${time(t().exit_time)}, ${REASON_TEXT[t().exit_reason].toLowerCase()}` },
                  { label: 'Units', value: num(t().units, 4), sub: `fees ${num(t().fees, 2)}` },
                ]}
              />
            </div>
          )}
        </Show>
      </Show>
    </div>
  );
}

// ---- rules ----

function RulesTab(props: { detail: StrategyDetail }) {
  const text = () => prettyJson(props.detail.strategy);
  const copy = () =>
    void copyText(text()).then(
      () => toast('success', 'Copied the JSON.'),
      () => toast('error', 'The clipboard is not available.'),
    );
  return (
    <div class="h-full overflow-y-auto p-3">
      <RuleTree strategy={props.detail.strategy} />
      <div class="mt-4 flex items-center gap-2">
        <span class="section-label flex-1">Engine JSON</span>
        <Button small variant="ghost" icon="copy" onClick={copy} title={`Copy the JSON (${hint('copy-json')})`}>
          Copy
        </Button>
      </div>
      <div class="mt-1.5">
        <JsonView text={text()} label={`The JSON of ${props.detail.name}`} />
      </div>
    </div>
  );
}

// ---- figures ----

function StatsTab(props: { detail: StrategyDetail; info: DataInfo; capital: number; onReason: (r: Trade['exit_reason']) => void }) {
  const d = props.detail;
  const s = tradeStats(d.trades, props.info.candles);
  const bins = profitBins(d.trades);
  const total = Math.max(d.trades.length, 1);
  const avgWin = s.wins ? s.grossWin / s.wins : 0;
  const avgLoss = s.losses ? s.grossLoss / s.losses : 0;
  return (
    <div class="flex h-full flex-col gap-4 overflow-y-auto p-3">
      <Show when={d.trades.length > 0} fallback={<EmptyState icon="activity" title="No trades" hint="There is nothing to count." />}>
        <section>
          <h3 class="section-label mb-1.5">Exit reasons</h3>
          <ul class="m-0 flex list-none flex-col gap-1 p-0">
            <For each={EXIT_REASONS}>
              {(r) => {
                const v = s.reasons[r];
                return (
                  <li>
                    <button
                      type="button"
                      class="grid w-full grid-cols-[88px_1fr_52px_44px_78px] items-center gap-2 rounded-xs px-1 py-0.5 text-left text-xs hover:bg-bg-hover disabled:hover:bg-transparent"
                      disabled={v.count === 0}
                      data-tip={`${REASON_HELP[r]}${v.count ? ' Click to see the first one.' : ''}`}
                      onClick={() => props.onReason(r)}
                    >
                      <span class="truncate">{REASON_TEXT[r]}</span>
                      <span class="h-2 overflow-hidden rounded-pill bg-glass-2">
                        <span class="block h-full rounded-pill bg-accent-2" style={{ width: `${(v.count / total) * 100}%` }} />
                      </span>
                      <span class="text-right tabular-nums">{count(v.count)}</span>
                      <span class="text-right text-text-1 tabular-nums">{pct(v.count / total, 0)}</span>
                      <span class={`text-right tabular-nums ${v.net > 0 ? 'text-profit-text' : v.net < 0 ? 'text-loss' : 'text-text-1'}`}>{v.count ? signed(v.net, 0) : '\u2013'}</span>
                    </button>
                  </li>
                );
              }}
            </For>
          </ul>
          <p class="m-0 mt-1 text-right text-2xs text-text-1">count, share, net P&L</p>
        </section>
        <section>
          <h3 class="section-label mb-1.5">Sides</h3>
          <KeyValue
            dense
            rows={(['long', 'short'] as const)
              .filter((k) => s.sides[k].trades > 0)
              .map((k) => ({
                label: k === 'long' ? '\u25b2 Long' : '\u25bc Short',
                value: `${count(s.sides[k].trades)} trades`,
                sub: `${pct(s.sides[k].wins / Math.max(s.sides[k].trades, 1), 0)} win, net ${signed(s.sides[k].net, 0)}`,
              }))}
          />
        </section>
        <section>
          <h3 class="section-label mb-1.5">Profit and loss per trade</h3>
          <Show when={bins}>
            {(b) => (
              <div class="h-36">
                <HistogramChart bins={b()} alt={`Profit of the ${count(d.trades.length)} trades in cash`} noun="trade" decimals={0} marks={[{ value: 0, label: 'break even', left: true }]} />
              </div>
            )}
          </Show>
          <KeyValue
            class="mt-2"
            dense
            rows={[
              { label: 'Wins / losses', value: `${count(s.wins)} / ${count(s.losses)}` },
              { label: 'Average win', value: signed(avgWin, 2), tone: avgWin > 0 ? 'profit' : 'neutral' },
              { label: 'Average loss', value: signed(-avgLoss, 2), tone: avgLoss > 0 ? 'loss' : 'neutral' },
              { label: 'Best / worst', value: `${signed(s.best, 2)} / ${signed(s.worst, 2)}` },
              { label: 'Fees paid', value: num(s.fees, 2), sub: `${pct(s.fees / props.capital, 2)} of the capital` },
              { label: 'Average hold', value: `${num(s.avgBars, 1)} candles`, sub: span(s.avgBars * props.info.intervalMs) },
              { label: 'Time in the market', value: pct(s.exposure, 1), tip: 'Share of the candles with an open position.' },
            ]}
          />
        </section>
      </Show>
    </div>
  );
}

