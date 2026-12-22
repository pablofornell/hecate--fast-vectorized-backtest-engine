/** Small state of the shell: which overlay is open, and requests to move the focus. */
import { createSignal } from 'solid-js';

export const [paletteOpen, setPaletteOpen] = createSignal(false);
export const [helpOpen, setHelpOpen] = createSignal(false);
export const [settingsOpen, setSettingsOpen] = createSignal(false);

/** Moves the focus to an element by id, after the view has rendered. */
export function focusId(id: string) {
  requestAnimationFrame(() => {
    const el = document.getElementById(id);
    el?.focus();
    if (el instanceof HTMLInputElement) el.select();
  });
}

export const IDS = {
  search: 'results-search',
  table: 'results-table',
  filters: 'results-filters',
  runButton: 'run-button',
  trades: 'strategy-trades',
} as const;

/**
 * The open strategy view moves its trade selection with N and P. The keys go through the key table
 * (`state/keys.ts`), so the view registers how to step while it shows a strategy.
 */
type TradeStepper = (delta: 1 | -1) => boolean;
let tradeStepper: TradeStepper | undefined;
/** Registers the stepper of the view that shows now; returns the function that removes it again. */
export function setTradeStepper(stepper: TradeStepper): () => void {
  tradeStepper = stepper;
  // A new view can register before the old one is gone: remove only its own.
  return () => {
    if (tradeStepper === stepper) tradeStepper = undefined;
  };
}
/** `false` when no strategy with trades is open. */
export const stepTrade = (delta: 1 | -1): boolean => tradeStepper?.(delta) ?? false;
