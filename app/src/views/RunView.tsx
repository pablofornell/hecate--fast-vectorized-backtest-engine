/** Run: the progress of the batch with its speed, elapsed time, time left and cancel; then the summary. */
import { createSignal, Match, onCleanup, Show, Switch } from 'solid-js';
import { bigCount, bps, count, date, elapsed, interval, num, pct, perSecond } from '../lib/format';
import type { Config } from '../api/types';
import { valueOf } from '../state/load';
import { KeyValue } from '../ui/fvbe/KeyValue';
import * as app from '../state/app';
import { hint } from '../state/keys';
import { Button } from '../ui/components/Button';
import { Icon } from '../ui/components/Icons';
import { EmptyState, ErrorBox } from '../ui/components/Panel';
import { ProgressBar } from '../ui/components/ProgressBar';
import { StatTile } from '../ui/components/StatTile';
import { Callout } from '../ui/fvbe/Callout';
import { ViewHeader, WithKey } from './parts';

/** A clock that ticks while the run is active, so the elapsed time moves between two events. */
function useNow() {
  const [now, setNow] = createSignal(performance.now());
  const timer = setInterval(() => setNow(performance.now()), 250);
  onCleanup(() => clearInterval(timer));
  return now;
}

export function RunView() {
  return (
    <div class="flex min-h-0 flex-1 flex-col">
      <ViewHeader title="Run" icon="activity" sub={app.jobText() ?? 'Every strategy on every candle, on all cores.'} />
      <div class="flex min-h-0 flex-1 items-start justify-center overflow-auto p-6">
        <div class="w-full max-w-[960px]">
          <Switch>
            <Match when={app.run().status === 'idle'}>
              <EmptyState icon="play" title="No run yet" hint={app.runBlocked() ?? `Everything is ready: ${app.jobText()}.`}>
                <div class="mt-3 flex gap-2">
                  <Button variant="outline" icon="sliders" onClick={() => app.go('setup')}>
                    Go to the setup
                  </Button>
                  <Button variant="primary" icon="play" disabled={!!app.runBlocked()} reason={app.runBlocked()} onClick={() => void app.startRun()}>
                    <WithKey label="Run backtest" keys={hint('run')} light />
                  </Button>
                </div>
              </EmptyState>
            </Match>
            <Match when={app.run().status === 'running'}>
              <Running />
            </Match>
            <Match when={app.run().status === 'done'}>
              <Done />
            </Match>
            <Match when={app.run().status === 'cancelled'}>
              <Cancelled />
            </Match>
            <Match when={app.run().status === 'failed'}>
              <Failed />
            </Match>
          </Switch>
        </div>
      </div>
    </div>
  );
}

type Running = Extract<app.RunState, { status: 'running' }>;

function Running() {
  const now = useNow();
  const r = () => app.run() as Running;
  const done = () => r().progress?.done ?? 0;
  const total = () => r().progress?.total ?? r().strategies;
  const fraction = () => done() / Math.max(total(), 1);
  const elapsedMs = () => Math.max(now() - r().startedAt, r().progress?.elapsedMs ?? 0);
  const rate = () => r().rate;
  const left = () => {
    const v = rate();
    return v && v > 0 ? ((total() - done()) / v) * 1000 : undefined;
  };
  return (
    <section class="flex flex-col gap-5 rounded-md border border-border bg-bg-1 p-6" aria-live="polite" aria-busy="true">
      <div class="flex items-center gap-3">
        <span class="inline-flex h-9 w-9 items-center justify-center rounded-pill bg-brand-2-soft text-brand-2-text mark-live">
          <Icon kind="activity" size={18} />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="m-0 text-lg font-semibold">{r().cancelling ? 'Cancelling the run...' : 'Running the backtest'}</h2>
          <p class="m-0 text-sm text-text-1 tabular-nums">{`${count(r().strategies)} strategies \u00d7 ${count(r().candles)} candles`}</p>
        </div>
        <Button variant="danger" icon="stop" disabled={r().cancelling} reason={r().cancelling ? 'The run stops at the next strategy.' : undefined} onClick={() => void app.cancelRun()}>
          <WithKey label={r().cancelling ? 'Cancelling' : 'Cancel'} keys={hint('cancel')} light />
        </Button>
      </div>
      <div class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between tabular-nums">
          <span class="text-3xl font-semibold">{pct(fraction(), 1)}</span>
          <span class="text-sm text-text-1">{`${count(done())} of ${count(total())} strategies`}</span>
        </div>
        <ProgressBar fraction={fraction()} label="Strategies done" busy={!r().progress} class="h-2.5!" />
      </div>
      <div class="grid grid-cols-4 gap-3">
        <StatTile label="Speed" value={rate() ? perSecond(rate()!) : '\u2013'} sub={rate() ? `${bigCount(Math.round(rate()! * r().candles))} candle steps/s` : 'measuring'} />
        <StatTile label="Elapsed" value={elapsed(elapsedMs())} />
        <StatTile label="Time left" value={left() !== undefined ? elapsed(left()!) : '\u2013'} sub={left() !== undefined ? 'at the current speed' : 'measuring'} />
        <StatTile label="Done" value={count(done())} sub={`${count(Math.max(total() - done(), 0))} to go`} />
      </div>
      <JobFacts config={r().config} />
      <p class="m-0 text-xs text-text-1">The results open when the run ends. A cancel keeps no part of this run: the results of the previous run, if there is one, stay.</p>
    </section>
  );
}

function Done() {
  const s = () => (app.run() as Extract<app.RunState, { status: 'done' }>).summary;
  const perStrategy = () => s().elapsedMs / Math.max(s().strategies, 1);
  return (
    <section class="flex flex-col gap-5 rounded-md border border-border bg-bg-1 p-6">
      <div class="flex items-center gap-3">
        <span class="inline-flex h-9 w-9 items-center justify-center rounded-pill bg-bg-active text-profit-text">
          <Icon kind="check" size={18} />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="m-0 text-lg font-semibold">{`Run ${s().runId} finished`}</h2>
          <p class="m-0 text-sm text-text-1 tabular-nums">{`${count(s().strategies)} strategies \u00d7 ${count(s().candles)} candles in ${elapsed(s().elapsedMs)}`}</p>
        </div>
        <Button variant="outline" icon="play" onClick={() => void app.startRun()}>
          <WithKey label="Run again" keys={hint('run')} />
        </Button>
        <Button variant="primary" icon="grid" onClick={() => app.go('results')}>
          <WithKey label="See the results" keys={hint('go-results')} light />
        </Button>
      </div>
      <ProgressBar fraction={1} label="Strategies done" class="h-2.5!" />
      <div class="grid grid-cols-4 gap-3">
        <StatTile label="Time" value={elapsed(s().elapsedMs)} />
        <StatTile label="Speed" value={perSecond((s().strategies / Math.max(s().elapsedMs, 1)) * 1000)} sub={`${num(perStrategy(), perStrategy() < 10 ? 2 : 0)} ms per strategy`} />
        <StatTile label="Candle steps" value={bigCount(s().strategies * s().candles)} sub={`${bigCount(((s().strategies * s().candles) / Math.max(s().elapsedMs, 1)) * 1000)} per second`} />
        <StatTile label="Costs" value={`${num(s().config.fee_bps, 2)} + ${num(s().config.slippage_bps, 2)} bps`} sub={`fee ${bps(s().config.fee_bps)}, slippage per fill`} />
      </div>
      <JobFacts config={s().config} />
      <p class="m-0 text-xs text-text-1">Changing the candles or the strategies clears these results.</p>
    </section>
  );
}

function Cancelled() {
  const r = () => app.run() as Extract<app.RunState, { status: 'cancelled' }>;
  return (
    <section class="flex flex-col gap-4 rounded-md border border-border bg-bg-1 p-6">
      <div class="flex items-center gap-3">
        <span class="inline-flex h-9 w-9 items-center justify-center rounded-pill bg-glass-2 text-warn-text">
          <Icon kind="stop" size={18} />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="m-0 text-lg font-semibold">The run was cancelled</h2>
          <p class="m-0 text-sm text-text-1 tabular-nums">{`Stopped after ${count(r().done)} of ${count(r().total)} strategies, ${elapsed(r().elapsedMs)}. No results were kept, because there was no earlier finished run.`}</p>
        </div>
        <Button variant="outline" icon="sliders" onClick={() => app.go('setup')}>
          Change the setup
        </Button>
        <Button variant="primary" icon="play" disabled={!!app.runBlocked()} onClick={() => void app.startRun()}>
          <WithKey label="Run again" keys={hint('run')} light />
        </Button>
      </div>
      <ProgressBar fraction={r().done / Math.max(r().total, 1)} label="Strategies done" fill="bg-warn" class="h-2.5!" />
    </section>
  );
}

function Failed() {
  const r = () => app.run() as Extract<app.RunState, { status: 'failed' }>;
  return (
    <section class="flex flex-col gap-4 rounded-md border border-border bg-bg-1 p-6">
      <div class="flex items-center gap-3">
        <span class="inline-flex h-9 w-9 items-center justify-center rounded-pill bg-glass-2 text-danger-text">
          <Icon kind="alert" size={18} />
        </span>
        <div class="min-w-0 flex-1">
          <h2 class="m-0 text-lg font-semibold">The run failed</h2>
          <p class="m-0 text-sm text-text-1 tabular-nums">{`${count(r().strategies)} strategies \u00d7 ${count(r().candles)} candles`}</p>
        </div>
        <Button variant="outline" icon="sliders" onClick={() => app.go('setup')}>
          Change the setup
        </Button>
        <Button variant="primary" icon="refresh" disabled={!!app.runBlocked()} onClick={() => void app.startRun()}>
          Try again
        </Button>
      </div>
      <ErrorBox code="The backend stopped the run." message={r().message} />
      <Callout>Nothing changed: the candles and the strategies are still loaded.</Callout>
    </section>
  );
}

/**
 * What the run works on: the candles, the strategies and the costs of the run. The setup can change
 * the costs while a run is active, so the run keeps its own config. Loads wait for the run to end.
 */
function JobFacts(props: { config: Config }) {
  const d = () => valueOf(app.data());
  const s = () => valueOf(app.strategies());
  const c = () => props.config;
  return (
    <div class="grid grid-cols-3 gap-3 border-t border-border pt-4">
      <section class="min-w-0">
        <h3 class="section-label mb-1.5">Candles</h3>
        <Show when={d()}>
          {(x) => (
            <KeyValue
              dense
              rows={[
                { label: 'Source', value: x().source },
                { label: 'Candles', value: count(x().candles), sub: interval(x().intervalMs) },
                { label: 'From', value: date(x().firstTime), sub: `to ${date(x().lastTime)}` },
              ]}
            />
          )}
        </Show>
      </section>
      <section class="min-w-0">
        <h3 class="section-label mb-1.5">Strategies</h3>
        <Show when={s()}>
          {(x) => (
            <KeyValue
              dense
              rows={[
                { label: 'Source', value: x().source },
                { label: 'Strategies', value: count(x().count) },
                { label: '\u25b2 / \u25bc / both', value: `${count(x().longOnly)} / ${count(x().shortOnly)} / ${count(x().both)}` },
              ]}
            />
          )}
        </Show>
      </section>
      <section class="min-w-0">
        <h3 class="section-label mb-1.5">Costs and account</h3>
        <Show when={c()}>
          {(x) => (
            <KeyValue
              dense
              rows={[
                { label: 'Capital', value: num(x().initial_capital, 2) },
                { label: 'Trade value', value: num(x().trade_value, 2) },
                { label: 'Fee + slippage', value: `${num(x().fee_bps, 2)} + ${num(x().slippage_bps, 2)} bps`, sub: 'per fill' },
              ]}
            />
          )}
        </Show>
      </section>
    </div>
  );
}
