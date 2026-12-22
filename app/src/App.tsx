/** The window: top bar, the view of the current step, status bar, and the page hosts of Helios. */
import { Match, onCleanup, onMount, Switch } from 'solid-js';
import { isTyping } from './ui/lib/shortcuts';
import * as modalStack from './ui/components/modalStack';
import { CommandPalette } from './ui/components/CommandPalette';
import { ContextMenuHost } from './ui/components/ContextMenu';
import { ToastHost } from './ui/components/Toast';
import { TooltipHost } from './ui/components/Tooltip';
import { paletteCommands, runCommand, runPalette } from './shell/commands';
import { HelpDialog, PathDialog, SettingsDialog } from './shell/Dialogs';
import { StatusBar } from './shell/StatusBar';
import { TopBar } from './shell/TopBar';
import { paletteOpen, setPaletteOpen } from './shell/ui';
import * as app from './state/app';
import { resolve } from './state/keys';
import { SetupView } from './views/SetupView';
import { RunView } from './views/RunView';
import { ResultsView } from './views/ResultsView';
import { StrategyView } from './views/StrategyView';
import { startScenario } from './dev/scenario';

export function App() {
  onMount(() => {
    void app.loadDefaults().then(startScenario);
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const id = resolve(event, { view: app.view(), typing: isTyping(event), modal: paletteOpen() || !modalStack.isEmpty() });
      if (!id) return;
      event.preventDefault();
      runCommand(id);
    };
    window.addEventListener('keydown', onKey);
    onCleanup(() => window.removeEventListener('keydown', onKey));
  });
  return (
    <div class="app-root flex h-full flex-col bg-bg-0 text-text-0">
      <TopBar />
      <main class="relative flex min-h-0 flex-1 flex-col">
        <Switch>
          <Match when={app.view() === 'setup'}>
            <SetupView />
          </Match>
          <Match when={app.view() === 'run'}>
            <RunView />
          </Match>
          <Match when={app.view() === 'results'}>
            <ResultsView />
          </Match>
          <Match when={app.view() === 'strategy'}>
            <StrategyView />
          </Match>
        </Switch>
      </main>
      <StatusBar />
      <CommandPalette
        open={paletteOpen()}
        onClose={() => setPaletteOpen(false)}
        commands={paletteOpen() ? paletteCommands() : []}
        onRun={runPalette}
        placeholder="Type a command: run, open, filter, theme..."
      />
      <HelpDialog />
      <SettingsDialog />
      <PathDialog />
      <TooltipHost />
      <ToastHost />
      <ContextMenuHost />
    </div>
  );
}
