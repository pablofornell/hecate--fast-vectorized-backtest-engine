/* @refresh reload */
import { render } from 'solid-js/web';
import './app.css';
import { App } from './App';
import { startScale } from './state/scale';
import { applyTheme, theme } from './state/theme';

applyTheme(theme());
const root = document.getElementById('root')!;
// The interface size (2K and 4K screens) is set before the first view, with a time limit.
void startScale().finally(() => render(() => <App />, root));
