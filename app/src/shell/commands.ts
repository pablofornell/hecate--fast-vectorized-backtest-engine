/**
 * Every action of the app as a command: the key handler, the palette and the buttons all run these.
 * The titles and the keys come from `state/keys.ts`.
 */
import type { PaletteCommand } from '../ui/components/CommandPalette';
import type { IconKind } from '../ui/components/Icons';
import { toast } from '../ui/components/Toast';
import * as app from '../state/app';
import { BINDINGS, type CommandId } from '../state/keys';
import { clearAll, PRESETS, togglePreset, presetActive } from '../state/query';
import { chooseSize, chosenSize, scaleAvailable, SIZES } from '../state/scale';
import { theme, toggleTheme } from '../state/theme';
import { focusId, IDS, setHelpOpen, setPaletteOpen, setSettingsOpen, stepTrade } from './ui';
import { copyText } from './clipboard';
import { prettyJson } from '../lib/rules';
import { valueOf } from '../state/load';

const ICONS: Partial<Record<CommandId, IconKind>> = {
  palette: 'command',
  help: 'keyboard',
  'go-setup': 'sliders',
  'go-run': 'activity',
  'go-results': 'grid',
  'go-strategy': 'bar-chart',
  'open-csv': 'folder',
  synthetic: 'database',
  generate: 'layers',
  'load-strategies': 'upload',
  'save-strategies': 'save',
  run: 'play',
  cancel: 'stop',
  export: 'save',
  search: 'search',
  filters: 'sliders',
  'clear-filters': 'close',
  'toggle-map': 'columns',
  table: 'grid',
  next: 'chevron-right',
  previous: 'chevron-left',
  'next-trade': 'chevron-down',
  'previous-trade': 'chevron-up',
  back: 'arrow-up',
  'copy-json': 'copy',
};

export function runCommand(id: CommandId) {
  switch (id) {
    case 'palette':
      return setPaletteOpen(true);
    case 'help':
      return setHelpOpen(true);
    case 'theme':
      return toggleTheme();
    case 'go-setup':
      return app.go('setup');
    case 'go-run':
      return app.go('run');
    case 'go-results':
      return app.go('results');
    case 'go-strategy':
      return app.go('strategy');
    case 'open-csv':
      app.setView('setup');
      return void app.openCsv();
    case 'synthetic':
      app.setView('setup');
      app.setDataMode('synthetic');
      return void app.makeSynthetic();
    case 'generate':
      app.setView('setup');
      app.setStrategyMode('random');
      return void app.makeStrategies();
    case 'load-strategies':
      app.setView('setup');
      return void app.openStrategiesFile();
    case 'save-strategies':
      return void app.saveStrategiesFile(null);
    case 'run':
      return void app.startRun();
    case 'cancel':
      return void app.cancelRun();
    case 'export':
      return void app.exportFiltered();
    case 'search':
      if (app.view() !== 'results') app.go('results');
      return focusId(IDS.search);
    case 'filters':
      return focusId(IDS.filters);
    case 'table':
      return focusId(IDS.table);
    case 'clear-filters':
      return app.setQuery(clearAll(app.query()));
    case 'toggle-map':
      return app.setMapOpen(!app.mapOpen());
    case 'next':
      return void app.step(1);
    case 'previous':
      return void app.step(-1);
    case 'next-trade':
    case 'previous-trade':
      if (!stepTrade(id === 'next-trade' ? 1 : -1)) toast('info', 'Open a strategy with trades first.');
      return;
    case 'back':
      if (app.view() === 'strategy') app.go('results');
      return;
    case 'copy-json': {
      const d = valueOf(app.detail());
      if (!d) return toast('info', 'Open a strategy first.');
      return void copyText(prettyJson(d.strategy)).then(
        () => toast('success', `Copied the JSON of "${d.name}".`),
        () => toast('error', 'The clipboard is not available.'),
      );
    }
  }
}

/** The palette list: every command with its key, the quick filters and the interface sizes. */
export function paletteCommands(): PaletteCommand[] {
  const out: PaletteCommand[] = BINDINGS.filter((b) => b.id !== 'palette').map((b) => ({
    title: b.id === 'theme' ? `Switch to the ${theme() === 'dark' ? 'light' : 'dark'} theme` : b.label,
    group: b.group,
    hint: b.keys[0],
    action: { type: 'custom', id: b.id },
    icon: b.id === 'theme' ? (theme() === 'dark' ? 'sun' : 'moon') : (ICONS[b.id] ?? 'command'),
  }));
  for (const p of PRESETS) {
    out.push({
      title: `${presetActive(app.query(), p) ? 'Remove' : 'Apply'} filter: ${p.label}`,
      group: 'Filters',
      hint: '',
      action: { type: 'custom', id: `preset:${p.id}` },
      icon: 'sliders',
    });
  }
  if (scaleAvailable()) {
    out.push({ title: 'Interface size: automatic', group: 'Settings', hint: chosenSize() === undefined ? 'on' : '', action: { type: 'custom', id: 'size:auto' }, icon: 'gear' });
    for (const s of SIZES)
      out.push({
        title: `Interface size: ${Math.round(s * 100)}%`,
        group: 'Settings',
        hint: chosenSize() === s ? 'on' : '',
        action: { type: 'custom', id: `size:${s}` },
        icon: 'gear',
      });
    out.push({ title: 'Settings', group: 'Settings', hint: '', action: { type: 'custom', id: 'settings' }, icon: 'gear' });
  }
  return out;
}

export function runPalette(command: PaletteCommand) {
  const id = command.action.id;
  if (id.startsWith('preset:')) {
    const p = PRESETS.find((x) => `preset:${x.id}` === id);
    if (!p) return;
    if (!app.hasResults()) return toast('info', 'Run the backtest first: the filters apply to its results.');
    app.setView('results');
    return app.setQuery(togglePreset(app.query(), p));
  }
  if (id.startsWith('size:')) return chooseSize(id === 'size:auto' ? undefined : Number(id.slice(5)));
  if (id === 'settings') return setSettingsOpen(true);
  runCommand(id as CommandId);
}
