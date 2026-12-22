/**
 * Setup: the candles, the strategies, the costs and the account, then one Run action with the size
 * of the job. Each card has its empty, loading, error and ready state.
 */
import { createEffect, createMemo, createSignal, For, Match, on, Show, Switch } from 'solid-js';
import type { DataInfo, StrategySetInfo } from '../api/types';
import { bigCount, bps, count, date, elapsed, interval, jobSize, num, pct, perSecond, price, span } from '../lib/format';
import * as app from '../state/app';
import { candlePreview, candleWindow, ensureCandles, ensurePreview, PREVIEW_POINTS, WINDOW, type PreviewPoints } from '../state/candles';
import { cleanNumber, errorOf, fieldRule, parseConfig, RULES, type ConfigText } from '../state/inputs';
import { hint } from '../state/keys';
import { ready, valueOf, type Load } from '../state/load';
import { Button } from '../ui/components/Button';
import { Field, Segmented } from '../ui/components/Fields';
import { Icon } from '../ui/components/Icons';
import { EmptyState, ErrorBox } from '../ui/components/Panel';
import { SkeletonText } from '../ui/components/Skeleton';
import { LineChart } from '../ui/charts/LineChart';
import { Callout } from '../ui/fvbe/Callout';
import { KeyValue } from '../ui/fvbe/KeyValue';
import { Card, ViewHeader, WithKey } from './parts';
import { IDS } from '../shell/ui';

export function SetupView() {
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <ViewHeader title="Setup" icon="sliders" sub="Choose the candles and the strategies, check the costs, then run every strategy on every candle." />
      <div class="min-h-0 flex-1 overflow-auto p-3">
        <div class="mx-auto grid w-full max-w-[1760px] grid-cols-3 items-start gap-3">
        <DataCard />
        <StrategiesCard />
        <CostsCard />
        </div>
      </div>
      <RunBar />
    </div>
  );
}

// ---- data ----

function DataCard() {
  return (
    <Card
      title="Candles"
      step="1"
      icon="database"
      actions={
        <Segmented
          label="Source of the candles"
          value={app.dataMode()}
          onChange={(v) => app.setDataMode(v as 'synthetic' | 'csv')}
          options={[
            ['synthetic', 'Synthetic'],
            ['csv', 'CSV file'],
          ]}
        />
      }
    >
      <div class="flex flex-col gap-3">
        <Show
          when={app.dataMode() === 'synthetic'}
          fallback={
            <div class="flex flex-col gap-2">
              <p class="m-0 text-xs text-text-1">
                Columns <code class="text-text-0">time, open, high, low, close</code> and an optional volume. Times in seconds or milliseconds, or ISO dates. Rows
                from newest to oldest are put in order.
              </p>
              <Button variant="outline" icon="folder" onClick={() => void app.openCsv()} disabled={app.data().status === 'loading'} class="self-start">
                <WithKey label="Open CSV file" keys={hint('open-csv')} />
              </Button>
            </div>
          }
        >
          <div class="grid grid-cols-[1fr_96px_auto] items-start gap-2">
            <NumberInput label="Candles" value={app.synthCandles()} onChange={app.setSynthCandles} rule={RULES.candles} hint="1-hour candles from 2020-01-01" />
            <NumberInput label="Seed" value={app.synthSeed()} onChange={app.setSynthSeed} rule={RULES.seed} hint="Repeatable" />
            <Button variant="outline" icon="database" onClick={() => void app.makeSynthetic()} disabled={app.data().status === 'loading'} class="mt-[21px]">
              Make
            </Button>
          </div>
        </Show>
        <Switch>
          <Match when={app.data().status === 'idle'}>
            <EmptyState icon="database" title="No candles yet" hint="Make synthetic candles or open a CSV file. The strategies run on these candles." />
          </Match>
          <Match when={app.data().status === 'loading'}>
            <div class="flex flex-col gap-2">
              <p class="m-0 text-xs text-text-1">{(app.data() as { label: string }).label}...</p>
              <SkeletonText label="Loading the candles" lines={6} />
            </div>
          </Match>
          <Match when={app.data().status === 'error'}>
            <ErrorBox code="The candles did not load." message={(app.data() as { message: string }).message} />
          </Match>
          <Match when={valueOf(app.data())}>{(info) => <DataInfoCard info={info()} />}</Match>
        </Switch>
      </div>
    </Card>
  );
}

function DataInfoCard(props: { info: DataInfo }) {
  const i = () => props.info;
  return (
    <div class="flex flex-col gap-2.5" aria-label="The loaded candles">
      <div class="flex items-baseline justify-between gap-2">
        <span class="truncate text-sm font-semibold" data-tip={i().source}>
          {i().source}
        </span>
        <span class="shrink-0 text-xs text-text-1">{interval(i().intervalMs)} candles</span>
      </div>
      <Sparkline info={i()} />
      <KeyValue
        rows={[
          { label: 'Candles', value: count(i().candles) },
          { label: 'From', value: `${date(i().firstTime)} ${new Date(i().firstTime).toISOString().slice(11, 16)}` },
          { label: 'To', value: `${date(i().lastTime)} ${new Date(i().lastTime).toISOString().slice(11, 16)}`, sub: 'UTC' },
          { label: 'Span', value: span(i().lastTime - i().firstTime) },
          { label: 'Interval', value: interval(i().intervalMs), tip: 'The median time between two candles.' },
          { label: 'Price range', value: `${price(i().minPrice, i().priceDecimals)} \u2013 ${price(i().maxPrice, i().priceDecimals)}`, tip: 'Lowest low and highest high.' },
          { label: 'Volume', value: i().volumeColumn ? `column "${i().volumeColumn}"` : 'none', tone: i().volumeColumn ? 'neutral' : 'warn' },
        ]}
      />
      <Show when={i().rowsReversed}>
        <Callout title="Rows reversed.">The file goes from the newest to the oldest candle. FVBE put the rows in time order.</Callout>
      </Show>
      <Show when={!i().volumeColumn}>
        <Callout tone="warn" title="No volume.">
          The volume is 0 for every candle, so a rule on the volume can be always true or never true.
          <Show when={valueOf(app.strategies())?.usesVolume}>{(n) => ` ${count(n())} of the ${count(valueOf(app.strategies())!.count)} strategies use the volume: do not trust their results.`}</Show>
        </Callout>
      </Show>
    </div>
  );
}

/**
 * The closes of the data set as a small line. Up to 200,000 candles it uses the candle window, which
 * then holds the whole set and serves the strategy charts too. A larger set has its own sample of
 * points over the whole set, so a change of view does not load a window again.
 */
function Sparkline(props: { info: DataInfo }) {
  const large = () => props.info.candles > WINDOW;
  createEffect(
    on(app.dataKey, (key) => {
      if (!key) return;
      if (large()) void ensurePreview(key, props.info.candles);
      else void ensureCandles(key, props.info.candles, 0);
    }),
  );
  const source = createMemo((): Load<PreviewPoints> => {
    if (large()) return candlePreview();
    const w = candleWindow();
    return w.status === 'ready' ? ready({ time: w.value.slice.time, close: w.value.slice.close }) : w;
  });
  const points = createMemo(() => {
    const p = valueOf(source());
    if (!p) return [];
    const { time, close } = p;
    const step = Math.max(1, Math.floor(time.length / 600));
    const first = close[0] || 1;
    const out: [number, number][] = [];
    for (let k = 0; k < time.length; k += step) out.push([time[k] / 1000, (close[k] / first - 1) * 100]);
    return out;
  });
  return (
    <div class="relative h-24 rounded-sm border border-border bg-bg-0">
      <Switch>
        <Match when={source().status === 'loading'}>
          <div class="skeleton absolute inset-2" />
        </Match>
        <Match when={source().status === 'error'}>
          <p class="m-0 p-2 text-xs text-danger-text">{(source() as { message: string }).message}</p>
        </Match>
        <Match when={points().length > 1}>
          <LineChart points={points()} alt={`Close prices in percent from the first close${large() ? `, ${PREVIEW_POINTS} points over all candles` : ''}.`} />
          <span class="pointer-events-none absolute right-2 top-1 text-2xs text-text-1">
            {large() ? `Close, % from first (${PREVIEW_POINTS} points)` : 'Close, % from the first close'}
          </span>
        </Match>
      </Switch>
    </div>
  );
}

// ---- strategies ----

function StrategiesCard() {
  return (
    <Card
      title="Strategies"
      step="2"
      icon="layers"
      actions={
        <Segmented
          label="Source of the strategies"
          value={app.strategyMode()}
          onChange={(v) => app.setStrategyMode(v as 'random' | 'json')}
          options={[
            ['random', 'Random'],
            ['json', 'JSON file'],
          ]}
        />
      }
    >
      <div class="flex flex-col gap-3">
        <Show
          when={app.strategyMode() === 'random'}
          fallback={
            <div class="flex flex-col gap-2">
              <p class="m-0 text-xs text-text-1">A JSON array of strategies in the engine format: a name, and long and short rules with an entry, an exit, a stop and a target.</p>
              <Button variant="outline" icon="upload" onClick={() => void app.openStrategiesFile()} disabled={app.strategies().status === 'loading'} class="self-start">
                <WithKey label="Load JSON file" keys={hint('load-strategies')} />
              </Button>
            </div>
          }
        >
          <div class="grid grid-cols-[1fr_96px_auto] items-start gap-2">
            <NumberInput label="Count" value={app.strategyCount()} onChange={app.setStrategyCount} rule={RULES.count} hint="1 to 1,000,000" />
            <NumberInput label="Seed" value={app.strategySeed()} onChange={app.setStrategySeed} rule={RULES.seed} hint="Repeatable" />
            <Button variant="outline" icon="layers" onClick={() => void app.makeStrategies()} disabled={app.strategies().status === 'loading'} class="mt-[21px]">
              Generate
            </Button>
          </div>
        </Show>
        <Switch>
          <Match when={app.strategies().status === 'idle'}>
            <EmptyState icon="layers" title="No strategies yet" hint="Generate random strategies from indicators, or load your own from a JSON file." />
          </Match>
          <Match when={app.strategies().status === 'loading'}>
            <div class="flex flex-col gap-2">
              <p class="m-0 text-xs text-text-1">{(app.strategies() as { label: string }).label}...</p>
              <SkeletonText label="Loading the strategies" lines={4} />
            </div>
          </Match>
          <Match when={app.strategies().status === 'error'}>
            <ErrorBox code="The strategies did not load." message={(app.strategies() as { message: string }).message} />
          </Match>
          <Match when={valueOf(app.strategies())}>{(info) => <StrategyInfoCard info={info()} />}</Match>
        </Switch>
      </div>
    </Card>
  );
}

function StrategyInfoCard(props: { info: StrategySetInfo }) {
  const i = () => props.info;
  const parts = () => [
    { label: 'Long only', n: i().longOnly, cls: 'bg-up', mark: '\u25b2' },
    { label: 'Short only', n: i().shortOnly, cls: 'bg-down', mark: '\u25bc' },
    { label: 'Long and short', n: i().both, cls: 'bg-glass-border', mark: '\u25c6' },
  ];
  return (
    <div class="flex flex-col gap-3" aria-label="The loaded strategies">
      <div class="flex items-baseline justify-between gap-2">
        <span class="truncate text-sm font-semibold" data-tip={i().source}>
          {i().source}
        </span>
        <span class="shrink-0 text-xl font-semibold tabular-nums">{count(i().count)}</span>
      </div>
      <div>
        <div class="flex h-2.5 w-full overflow-hidden rounded-pill bg-glass-2" role="img" aria-label={parts().map((p) => `${p.label} ${count(p.n)}`).join(', ')}>
          <For each={parts()}>{(p) => <span class={`${p.cls} h-full`} style={{ width: `${(p.n / Math.max(i().count, 1)) * 100}%` }} />}</For>
        </div>
        <ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0 text-xs">
          <For each={parts()}>
            {(p) => (
              <li class="flex items-center gap-2">
                <span class={`inline-block h-2 w-2 rounded-xs ${p.cls}`} aria-hidden="true" />
                <span class="flex-1 text-text-1">
                  <span class="mr-1 text-text-1" aria-hidden="true">
                    {p.mark}
                  </span>
                  {p.label}
                </span>
                <span class="tabular-nums">{count(p.n)}</span>
                <span class="w-12 text-right tabular-nums text-text-1">{pct(p.n / Math.max(i().count, 1), 1)}</span>
              </li>
            )}
          </For>
        </ul>
      </div>
      <Button variant="outline" icon="save" class="self-start" onClick={() => void app.saveStrategiesFile(null)}>
        <WithKey label="Save all as JSON" keys={hint('save-strategies')} />
      </Button>
    </div>
  );
}

// ---- costs and account ----

const COST_FIELDS: { field: keyof ConfigText; label: string; unit: string; hint: string }[] = [
  { field: 'initial_capital', label: 'Initial capital', unit: 'cash', hint: 'Start of the equity curve and its first peak for the drawdown.' },
  { field: 'trade_value', label: 'Trade value', unit: 'cash', hint: 'Value of each entry fill. No compounding: every trade has this size.' },
  { field: 'fee_bps', label: 'Fee', unit: 'bps', hint: 'Of the value of each fill, entry and exit. 1 bps = 0.01%.' },
  { field: 'slippage_bps', label: 'Slippage', unit: 'bps', hint: 'Each fill is worse than the market price: a buy pays more, a sell gets less.' },
];

function CostsCard() {
  const parsed = () => parseConfig(app.config());
  const set = (field: keyof ConfigText, v: string) => app.setConfig({ ...app.config(), [field]: v });
  const isDefault = () => {
    const d = app.defaults();
    return !!d && COST_FIELDS.every(({ field }) => Number(cleanNumber(app.config()[field])) === Number(cleanNumber(d[field])));
  };
  return (
    <Card
      title="Costs and account"
      step="3"
      icon="gear"
      actions={
        <Button small variant="ghost" icon="refresh" disabled={isDefault()} onClick={() => app.defaults() && app.setConfig(app.defaults()!)} title="Use the defaults of the engine">
          Defaults
        </Button>
      }
    >
      <div class="flex flex-col gap-3">
        <div class="grid grid-cols-2 gap-x-3 gap-y-2">
          <For each={COST_FIELDS}>
            {(f) => <NumberInput label={f.label} unit={f.unit} value={app.config()[f.field]} onChange={(v) => set(f.field, v)} rule={fieldRule(f.field)} hint={f.hint} />}
          </For>
        </div>
        <Show when={parsed().ok ? (parsed() as { config: import('../api/types').Config }).config : undefined}>
          {(c) => {
            const roundTrip = () => 2 * (c().fee_bps + c().slippage_bps);
            return (
              <div class="rounded-sm border border-border bg-glass-2 px-3 py-2">
                <span class="section-label">What a trade costs</span>
                <KeyValue
                  class="mt-1.5"
                  dense
                  rows={[
                    { label: 'Fee per fill', value: bps(c().fee_bps), sub: `${num((c().trade_value * c().fee_bps) / 10_000, 2)} cash` },
                    { label: 'Slippage per fill', value: bps(c().slippage_bps), sub: `${num((c().trade_value * c().slippage_bps) / 10_000, 2)} cash` },
                    {
                      label: 'Round trip, about',
                      value: `${num(roundTrip(), 2)} bps`,
                      sub: `${num((c().trade_value * roundTrip()) / 10_000, 2)} cash`,
                      tip: 'Entry and exit, fee and slippage, at the trade value. A trade must move this much to break even.',
                    },
                    { label: 'Trade size', value: pct(c().trade_value / c().initial_capital, 0), sub: 'of the capital' },
                  ]}
                />
              </div>
            );
          }}
        </Show>
        <Callout>
          Fills follow the spec: an entry or exit signal at a close fills at the next open. Inside a candle the stop is checked before the target.
        </Callout>
      </div>
    </Card>
  );
}

/** A number input in a Helios field. It accepts `100,000` and shows its error after the first blur. */
function NumberInput(props: { label: string; value: string; onChange: (v: string) => void; rule: import('../ui/lib/numeric').NumberRule; hint?: string; unit?: string }) {
  const [touched, setTouched] = createSignal(false);
  const error = () => (touched() ? errorOf(props.value, props.rule) : undefined);
  return (
    <Field label={props.unit ? `${props.label} (${props.unit})` : props.label} hint={error() ? undefined : props.hint} error={error()}>
      <input
        class="field-input text-right tabular-nums"
        inputmode="decimal"
        spellcheck={false}
        autocomplete="off"
        value={props.value}
        onInput={(e) => props.onChange(e.currentTarget.value)}
        onBlur={() => setTouched(true)}
      />
    </Field>
  );
}

// ---- run ----

function RunBar() {
  const d = () => valueOf(app.data());
  const s = () => valueOf(app.strategies());
  const blocked = () => app.runBlocked();
  const steps = () => (d() && s() ? d()!.candles * s()!.count : 0);
  const estimate = () => {
    const last = app.lastSummary();
    if (!last || !steps()) return undefined;
    const rate = (last.strategies * last.candles) / Math.max(last.elapsedMs, 1);
    return elapsed(steps() / rate);
  };
  return (
    <div class="flex h-16 shrink-0 items-center gap-4 border-t border-border bg-bg-1 px-4">
      <span class="inline-flex h-9 w-9 items-center justify-center rounded-pill bg-bg-active text-accent-2">
        <Icon kind="play" size={18} />
      </span>
      <div class="min-w-0 flex-1">
        <Show
          when={d() && s()}
          fallback={<p class="m-0 text-sm text-text-1">{blocked() ?? 'Ready.'}</p>}
        >
          <p class="m-0 truncate text-md font-semibold tabular-nums">{jobSize(s()!.count, d()!.candles)}</p>
          <p class="m-0 truncate text-xs text-text-1 tabular-nums">
            {`${bigCount(steps())} candle steps`}
            <Show when={estimate()}>{(e) => ` \u00b7 about ${e()} at the speed of the last run`}</Show>
            <Show when={app.lastSummary()}>
              {(l) => ` \u00b7 last run ${perSecond((l().strategies / Math.max(l().elapsedMs, 1)) * 1000)}`}
            </Show>
            <Show when={parseConfig(app.config()).ok}>
              {` \u00b7 capital ${num(Number(cleanNumber(app.config().initial_capital)), 0)}, trade ${num(Number(cleanNumber(app.config().trade_value)), 0)}, ${app.config().fee_bps} + ${app.config().slippage_bps} bps`}
            </Show>
          </p>
        </Show>
      </div>
      <Show when={blocked() && d() && s()}>
        <span class="max-w-80 truncate text-xs text-warn-text">{blocked()}</span>
      </Show>
      <Button id={IDS.runButton} variant="primary" icon="play" class="h-9! px-4! text-md!" disabled={!!blocked()} reason={blocked()} onClick={() => void app.startRun()}>
        <WithKey label="Run backtest" keys={hint('run')} light />
      </Button>
    </div>
  );
}

