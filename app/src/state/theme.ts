/** Dark or light theme on `<html data-theme>`. The choice is stored per computer. */
import { createSignal } from 'solid-js';
import type { Theme } from '../ui/domain';
import * as storage from '../ui/lib/storage';

const stored = storage.get('theme');
const initial: Theme = stored === 'light' || stored === 'dark' ? stored : 'dark';
const [theme, setThemeSignal] = createSignal<Theme>(initial);
export { theme };

export function applyTheme(next: Theme) {
  document.documentElement.setAttribute('data-theme', next);
  storage.set('theme', next);
  setThemeSignal(next);
}

export const toggleTheme = () => applyTheme(theme() === 'dark' ? 'light' : 'dark');
