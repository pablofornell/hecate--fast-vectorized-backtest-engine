/** The status bar: what is loaded, the last run, and where the data comes from. */
import { Show } from 'solid-js';
import { inTauri } from '../api/client';
import { count, elapsed, interval, perSecond } from '../lib/format';
import * as app from '../state/app';
import { valueOf } from '../state/load';
import { currentSize, scaleAvailable } from '../state/scale';

function Sep() {
  return <span class="h-3 w-px bg-border" aria-hidden="true" />;
}

export function StatusBar() {
  const d = () => valueOf(app.data());
  const s = () => valueOf(app.strategies());
  return (
    <footer class="flex h-(--statusbar-h) shrink-0 items-center gap-2.5 border-t border-border bg-bg-1 px-3 text-2xs text-text-1 tabular-nums" aria-label="Status">
      <span class="truncate">
        <Show when={d()} fallback="No candles">
          {(x) => `${count(x().candles)} candles \u00b7 ${interval(x().intervalMs)}`}
        </Show>
      </span>
      <Sep />
      <span class="truncate">
        <Show when={s()} fallback="No strategies">
          {(x) => `${count(x().count)} strategies`}
        </Show>
      </span>
      <Sep />
      <span class="truncate">
        {(() => {
          const r = app.run();
          if (r.status === 'running') return `Running: ${count(r.progress?.done ?? 0)} of ${count(r.strategies)}`;
          if (r.status === 'done') return `Run ${r.summary.runId}: ${elapsed(r.summary.elapsedMs)}, ${perSecond((r.summary.strategies / Math.max(r.summary.elapsedMs, 1)) * 1000)}`;
          if (r.status === 'failed') return 'Last run failed';
          if (r.status === 'cancelled') return 'Last run cancelled';
          return 'No run';
        })()}
      </span>
      <div class="flex-1" />
      <span>Times in UTC</span>
      <Show when={scaleAvailable()}>
        <Sep />
        <span data-tip="Interface size. Change it in the settings.">{`${Math.round(currentSize() * 100)}%`}</span>
      </Show>
      <Show when={!inTauri}>
        <Sep />
        <span class="rounded-xs bg-glass-2 px-1 text-warn-text" data-tip="This is the browser preview: the backend is a JavaScript simulation with synthetic data.">
          Browser preview: mock backend
        </span>
      </Show>
    </footer>
  );
}
