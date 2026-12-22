/**
 * Start states for the browser preview, for screenshots and manual checks: `?scenario=results` and so
 * on (see `SCENARIOS`). Only with the mock backend; the desktop app always starts empty.
 * `?theme=light|dark`, `?candles=`, `?strategies=` and `?fail=<command>` (see `api/mock.ts`) help too.
 */
import { inTauri, setBrowserPicker } from '../api/client';
import * as app from '../state/app';
import { DEFAULT_QUERY, PRESETS, setRange, togglePreset } from '../state/query';
import { fetchRow } from '../state/results';
import { applyTheme } from '../state/theme';

export const SCENARIOS = ['empty', 'ready', 'data-error', 'strategy-error', 'running', 'cancelled', 'run-failed', 'results', 'filtered', 'no-match', 'map', 'strategy', 'strategy-rules', 'strategy-stats', 'strategy-error-open'] as const;

const params = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
export const scenario = params.get('scenario') ?? 'empty';
/** A tab that a scenario opens in the strategy view. */
export const scenarioTab = scenario === 'strategy-rules' ? 'rules' : scenario === 'strategy-stats' ? 'stats' : undefined;

export async function startScenario() {
  if (inTauri) return;
  const theme = params.get('theme');
  if (theme === 'light' || theme === 'dark') applyTheme(theme);
  if (params.has('candles')) app.setSynthCandles(params.get('candles')!);
  if (params.has('strategies')) app.setStrategyCount(params.get('strategies')!);
  if (scenario === 'empty') return;
  if (scenario === 'data-error') {
    app.setDataMode('csv');
    setBrowserPicker(async () => '/data/bad.csv');
    await app.openCsv();
    return;
  }
  await app.makeSynthetic();
  if (scenario === 'strategy-error') {
    app.setStrategyMode('json');
    setBrowserPicker(async () => '/data/bad-strategies.json');
    await app.openStrategiesFile();
    return;
  }
  await app.makeStrategies();
  if (scenario === 'ready') return;
  if (scenario === 'cancelled') {
    setTimeout(() => void app.cancelRun(), 900);
  }
  const done = app.startRun();
  if (scenario === 'running' || scenario === 'cancelled' || scenario === 'run-failed') return;
  await done;
  app.setView('results');
  if (scenario === 'filtered') {
    let q = DEFAULT_QUERY;
    for (const id of ['trades', 'profit']) q = togglePreset(q, PRESETS.find((p) => p.id === id)!);
    app.setQuery(setRange(q, 'max_drawdown_pct', { max: 0.35 }));
  }
  if (scenario === 'no-match') app.setQuery(setRange(togglePreset(DEFAULT_QUERY, PRESETS[0]), 'trades', { max: 0 }));
  if (scenario === 'map') app.setMapOpen(true);
  if (scenario.startsWith('strategy')) {
    const row = await fetchRow(0);
    if (row) await app.openStrategy(row.id, 0);
  }
}
