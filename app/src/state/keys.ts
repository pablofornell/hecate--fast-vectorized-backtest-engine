/**
 * The keyboard map of the app. One table drives the key handler, the command palette and the help
 * dialog, so a shortcut is never shown wrong. `Ctrl` also matches `Cmd` on a Mac.
 */
export type View = 'setup' | 'run' | 'results' | 'strategy';

export type CommandId =
  | 'palette'
  | 'help'
  | 'theme'
  | 'go-setup'
  | 'go-run'
  | 'go-results'
  | 'go-strategy'
  | 'open-csv'
  | 'synthetic'
  | 'generate'
  | 'load-strategies'
  | 'save-strategies'
  | 'run'
  | 'cancel'
  | 'export'
  | 'search'
  | 'filters'
  | 'clear-filters'
  | 'toggle-map'
  | 'table'
  | 'next'
  | 'previous'
  | 'next-trade'
  | 'previous-trade'
  | 'back'
  | 'copy-json';

export interface Binding {
  id: CommandId;
  /** One or more key chords, for example `Ctrl+Enter` or `]`. The first one is shown. */
  keys: string[];
  label: string;
  group: 'General' | 'Setup' | 'Run' | 'Results' | 'Strategy';
  /** Views in which the key works. Empty means all views. */
  views?: View[];
  /** `true` when the key also works while a text field has the focus. */
  inFields?: boolean;
}

export const BINDINGS: readonly Binding[] = [
  { id: 'palette', keys: ['Ctrl+K', 'Ctrl+Shift+P'], label: 'Command palette', group: 'General', inFields: true },
  { id: 'help', keys: ['?'], label: 'Keyboard shortcuts', group: 'General' },
  { id: 'theme', keys: ['Ctrl+Shift+L'], label: 'Switch light or dark theme', group: 'General', inFields: true },
  { id: 'go-setup', keys: ['Ctrl+1'], label: 'Go to Setup', group: 'General', inFields: true },
  { id: 'go-run', keys: ['Ctrl+2'], label: 'Go to Run', group: 'General', inFields: true },
  { id: 'go-results', keys: ['Ctrl+3'], label: 'Go to Results', group: 'General', inFields: true },
  { id: 'go-strategy', keys: ['Ctrl+4'], label: 'Go to Strategy', group: 'General', inFields: true },
  { id: 'open-csv', keys: ['Ctrl+O'], label: 'Open a candle CSV file', group: 'Setup', inFields: true },
  { id: 'synthetic', keys: ['Ctrl+Shift+D'], label: 'Make synthetic candles', group: 'Setup', inFields: true },
  { id: 'generate', keys: ['Ctrl+Shift+G'], label: 'Generate random strategies', group: 'Setup', inFields: true },
  { id: 'load-strategies', keys: ['Ctrl+Shift+O'], label: 'Load strategies from JSON', group: 'Setup', inFields: true },
  { id: 'save-strategies', keys: ['Ctrl+S'], label: 'Save all strategies to JSON', group: 'Setup', inFields: true },
  { id: 'run', keys: ['Ctrl+Enter'], label: 'Run the backtest', group: 'Run', inFields: true },
  { id: 'cancel', keys: ['Ctrl+.'], label: 'Cancel the run', group: 'Run', inFields: true },
  { id: 'export', keys: ['Ctrl+E'], label: 'Export the filtered strategies', group: 'Results', inFields: true },
  { id: 'search', keys: ['/', 'Ctrl+F'], label: 'Search by name', group: 'Results', views: ['results'], inFields: false },
  { id: 'filters', keys: ['F'], label: 'Go to the filters', group: 'Results', views: ['results'] },
  { id: 'clear-filters', keys: ['X'], label: 'Clear all filters', group: 'Results', views: ['results'] },
  { id: 'table', keys: ['T'], label: 'Go to the table', group: 'Results', views: ['results'] },
  { id: 'toggle-map', keys: ['M'], label: 'Show or hide the strategy map', group: 'Results', views: ['results'] },
  { id: 'next', keys: ['J', ']'], label: 'Next strategy in the sort order', group: 'Strategy', views: ['strategy'] },
  { id: 'previous', keys: ['K', '['], label: 'Previous strategy in the sort order', group: 'Strategy', views: ['strategy'] },
  { id: 'next-trade', keys: ['N'], label: 'Next trade in time', group: 'Strategy', views: ['strategy'] },
  { id: 'previous-trade', keys: ['P'], label: 'Previous trade in time', group: 'Strategy', views: ['strategy'] },
  { id: 'back', keys: ['Backspace', 'Escape'], label: 'Back to the results', group: 'Strategy', views: ['strategy'] },
  { id: 'copy-json', keys: ['C'], label: 'Copy the strategy JSON', group: 'Strategy', views: ['strategy'] },
];

export interface Chord {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

/** Parses `Ctrl+Shift+P`. Single letters are lower case, so `F` matches the key `f`. */
export function parseChord(text: string): Chord {
  const parts = text.split('+');
  // `Ctrl++` would split into an empty last part: the key is `+`.
  const key = parts.pop() || '+';
  const mods = new Set(parts.map((p) => p.toLowerCase()));
  return { ctrl: mods.has('ctrl'), shift: mods.has('shift'), alt: mods.has('alt'), key: key.length === 1 ? key.toLowerCase() : key };
}

export type KeyLike = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'> & { code?: string };

/** The key of an event, independent of Shift for letters and of the keyboard layout for digits. */
function eventKey(e: KeyLike): string {
  if (e.code && /^Digit\d$/.test(e.code) && (e.ctrlKey || e.metaKey)) return e.code.slice(5);
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}

export function matches(e: KeyLike, chord: Chord): boolean {
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl !== chord.ctrl || e.altKey !== chord.alt) return false;
  const key = eventKey(e);
  if (key !== chord.key) return false;
  // Shift makes `?` and `[` on many layouts: for punctuation it is part of the character.
  if (/^[a-z0-9]$/.test(key) || key.length > 1) return e.shiftKey === chord.shift;
  return true;
}

export interface Context {
  view: View;
  /** The focus is in a text field. */
  typing: boolean;
  /** A dialog or the palette is open: it keeps the keys. */
  modal: boolean;
}

/** The command of a key press, or `undefined`. */
export function resolve(e: KeyLike, ctx: Context, bindings: readonly Binding[] = BINDINGS): CommandId | undefined {
  if (ctx.modal) return undefined;
  for (const b of bindings) {
    if (b.views && !b.views.includes(ctx.view)) continue;
    if (ctx.typing && !b.inFields) continue;
    if (b.keys.some((k) => matches(e, parseChord(k)))) return b.id;
  }
  return undefined;
}

/** The text of the first chord of a command for a button or a tip, for example `Ctrl+Enter`. */
export function hint(id: CommandId, mac = false): string {
  const b = BINDINGS.find((x) => x.id === id);
  if (!b) return '';
  return mac ? b.keys[0].replace('Ctrl+', '\u2318').replace('Shift+', '\u21e7') : b.keys[0];
}
