/** The top bar: the brand, the four steps of the work, and the global actions. */
import { For, Show } from 'solid-js';
import { inTauri } from '../api/client';
import { count } from '../lib/format';
import * as app from '../state/app';
import { hint, type View } from '../state/keys';
import { valueOf } from '../state/load';
import { theme, toggleTheme } from '../state/theme';
import { IconButton } from '../ui/components/Button';
import { Icon, LogoMark, type IconKind } from '../ui/components/Icons';
import { Kbd } from '../ui/fvbe/Kbd';
import { matchedCount, tableStatus } from '../state/results';
import { setHelpOpen, setPaletteOpen, setSettingsOpen } from './ui';

interface Step {
  view: View;
  label: string;
  icon: IconKind;
  key: string;
}

const STEPS: Step[] = [
  { view: 'setup', label: 'Setup', icon: 'sliders', key: hint('go-setup') },
  { view: 'run', label: 'Run', icon: 'activity', key: hint('go-run') },
  { view: 'results', label: 'Results', icon: 'grid', key: hint('go-results') },
  { view: 'strategy', label: 'Strategy', icon: 'bar-chart', key: hint('go-strategy') },
];

/** A short status after the step name: what the step holds now. */
function stepNote(view: View): { text: string; tone?: 'live' | 'warn' | 'danger' } | undefined {
  const r = app.run();
  switch (view) {
    case 'setup': {
      const ok = app.data().status === 'ready' && app.strategies().status === 'ready';
      return ok ? { text: 'ready' } : undefined;
    }
    case 'run':
      if (r.status === 'running') return { text: `${Math.floor(((r.progress?.done ?? 0) / Math.max(r.strategies, 1)) * 100)}%`, tone: 'live' };
      if (r.status === 'failed') return { text: 'failed', tone: 'danger' };
      if (r.status === 'cancelled') return { text: 'cancelled', tone: 'warn' };
      return r.status === 'done' ? { text: 'done' } : undefined;
    case 'results':
      return app.hasResults() && tableStatus() !== 'loading' ? { text: count(matchedCount()) } : undefined;
    case 'strategy': {
      const d = valueOf(app.detail());
      return d ? { text: `#${d.id}` } : undefined;
    }
  }
}

export function TopBar() {
  return (
    <header class="flex h-(--topbar-h) shrink-0 items-center gap-3 border-b border-border bg-bg-1 pl-3 pr-2">
      <div class="flex items-center gap-2 pr-2" aria-label="FVBE">
        <LogoMark size={24} />
        <span class="text-md font-semibold tracking-tight">FVBE</span>
        <span class="hidden text-xs text-text-1 min-[1440px]:inline">Fast vectorized backtests</span>
      </div>
      <nav class="flex h-full items-stretch" aria-label="Steps">
        <For each={STEPS}>
          {(step, i) => {
            const current = () => app.view() === step.view;
            const blocked = () => app.viewBlocked(step.view);
            const note = () => stepNote(step.view);
            return (
              <button
                type="button"
                class={`relative flex items-center gap-1.5 px-3 text-sm whitespace-nowrap ${
                  current() ? 'text-text-0 font-semibold' : blocked() ? 'text-text-1/60 cursor-not-allowed' : 'text-text-1 hover:text-text-0 hover:bg-bg-hover'
                }`}
                aria-current={current() ? 'page' : undefined}
                aria-disabled={blocked() ? 'true' : undefined}
                data-tip={blocked() ? blocked() : `${step.label} (${step.key})`}
                onClick={() => app.go(step.view)}
              >
                <span
                  class={`inline-flex h-4 w-4 items-center justify-center rounded-pill text-2xs font-bold ${
                    current() ? 'bg-accent text-on-accent' : 'border border-glass-border text-text-1'
                  }`}
                >
                  {i() + 1}
                </span>
                <Icon kind={step.icon} size={14} class={current() ? 'text-accent-2' : ''} />
                {step.label}
                <Show when={note()}>
                  {(n) => (
                    <span
                      class={`rounded-xs px-1 text-2xs font-semibold tabular-nums ${
                        n().tone === 'live'
                          ? 'bg-brand-2-soft text-brand-2-text mark-live'
                          : n().tone === 'danger'
                            ? 'bg-glass-2 text-danger-text'
                            : n().tone === 'warn'
                              ? 'bg-glass-2 text-warn-text'
                              : 'bg-glass-2 text-text-1'
                      }`}
                    >
                      {n().text}
                    </span>
                  )}
                </Show>
                <Show when={current()}>
                  <span class="absolute inset-x-2 bottom-0 h-0.5 rounded-pill bg-accent" aria-hidden="true" />
                </Show>
              </button>
            );
          }}
        </For>
      </nav>
      <div class="flex-1" />
      <button
        type="button"
        class="flex h-(--control-sm-h) w-64 items-center gap-2 rounded-sm border border-border bg-bg-0 px-2 text-text-1 hover:border-glass-border max-[1360px]:w-48"
        onClick={() => setPaletteOpen(true)}
        data-tip="Find any command"
      >
        <Icon kind="search" size={13} />
        <span class="flex-1 truncate text-left text-xs">Commands</span>
        <Kbd keys={hint('palette')} />
      </button>
      <div class="flex items-center">
        <IconButton icon={theme() === 'dark' ? 'sun' : 'moon'} title={`Switch to the ${theme() === 'dark' ? 'light' : 'dark'} theme (${hint('theme')})`} onClick={toggleTheme} />
        <IconButton icon="keyboard" title="Keyboard shortcuts (?)" onClick={() => setHelpOpen(true)} />
        <Show when={inTauri}>
          <IconButton icon="gear" title="Settings" onClick={() => setSettingsOpen(true)} />
        </Show>
      </div>
    </header>
  );
}
