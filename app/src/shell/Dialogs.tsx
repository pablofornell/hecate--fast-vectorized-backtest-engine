/** The dialogs of the shell: keyboard shortcuts, settings, and the file path prompt of the browser preview. */
import { createSignal, For, Show } from 'solid-js';
import { setBrowserPicker, type FileKind } from '../api/client';
import { BINDINGS, type Binding } from '../state/keys';
import { automaticSize, chooseSize, chosenSize, currentSize, MIN_HEIGHT, MIN_WIDTH, SIZES } from '../state/scale';
import { Button } from '../ui/components/Button';
import { Dialog } from '../ui/components/Dialog';
import { Field, Segmented, TextInput } from '../ui/components/Fields';
import { Kbd } from '../ui/fvbe/Kbd';
import { helpOpen, setHelpOpen, setSettingsOpen, settingsOpen } from './ui';

const GROUPS: Binding['group'][] = ['General', 'Setup', 'Run', 'Results', 'Strategy'];

export function HelpDialog() {
  return (
    <Dialog open={helpOpen()} onClose={() => setHelpOpen(false)} title="Keyboard shortcuts" width={760}>
      <div class="grid grid-cols-2 gap-x-6 gap-y-4">
        <For each={GROUPS}>
          {(group) => (
            <section>
              <h3 class="section-label mb-1.5">{group}</h3>
              <ul class="m-0 flex list-none flex-col p-0">
                <For each={BINDINGS.filter((b) => b.group === group)}>
                  {(b) => (
                    <li class="flex items-center justify-between gap-3 border-b border-border/50 py-1">
                      <span class="text-sm">{b.label}</span>
                      <span class="flex items-center gap-1.5">
                        <For each={b.keys}>{(k) => <Kbd keys={k} />}</For>
                      </span>
                    </li>
                  )}
                </For>
              </ul>
            </section>
          )}
        </For>
        <section>
          <h3 class="section-label mb-1.5">Tables and charts</h3>
          <ul class="m-0 flex list-none flex-col p-0 text-sm">
            <li class="flex items-center justify-between gap-3 border-b border-border/50 py-1">
              Move the selection <span class="flex gap-1"><Kbd keys="ArrowUp" /><Kbd keys="ArrowDown" /><Kbd keys="PgUp" /><Kbd keys="PgDn" /></span>
            </li>
            <li class="flex items-center justify-between gap-3 border-b border-border/50 py-1">
              Open the selected strategy <Kbd keys="Enter" />
            </li>
            <li class="flex items-center justify-between gap-3 border-b border-border/50 py-1">
              Chart: move, zoom, fit <span class="flex gap-1"><Kbd keys="ArrowLeft" /><Kbd keys="ArrowRight" /><Kbd keys="+" /><Kbd keys="-" /><Kbd keys="0" /></span>
            </li>
          </ul>
        </section>
      </div>
    </Dialog>
  );
}

export function SettingsDialog() {
  const value = () => (chosenSize() === undefined ? 'auto' : String(chosenSize()));
  return (
    <Dialog open={settingsOpen()} onClose={() => setSettingsOpen(false)} title="Settings" width={560}>
      <Field label="Interface size" group hint={`Automatic follows the screen: ${Math.round(automaticSize() * 100)}% here. Now ${Math.round(currentSize() * 100)}%. A size never makes the window smaller than ${MIN_WIDTH} \u00d7 ${MIN_HEIGHT}.`}>
        <Segmented
          value={value()}
          onChange={(v) => chooseSize(v === 'auto' ? undefined : Number(v))}
          options={[['auto', 'Automatic'], ...SIZES.map((s) => [String(s), `${Math.round(s * 100)}%`] as const)]}
        />
      </Field>
    </Dialog>
  );
}

/** In the browser preview there is no file dialog: the user types a path, the mock reads its name. */
export function PathDialog() {
  const [request, setRequest] = createSignal<{ mode: 'open' | 'save'; kind: FileKind; resolve: (p: string | null) => void }>();
  const [path, setPath] = createSignal('');
  setBrowserPicker(
    (mode, kind, suggested) =>
      new Promise((resolve) => {
        setPath(suggested);
        setRequest({ mode, kind, resolve });
      }),
  );
  const close = (value: string | null) => {
    request()?.resolve(value);
    setRequest(undefined);
  };
  const title = () => {
    const r = request();
    if (!r) return '';
    return `${r.mode === 'open' ? 'Open' : 'Save'} ${r.kind === 'csv' ? 'a candle CSV file' : 'a strategy JSON file'}`;
  };
  return (
    <Dialog
      open={!!request()}
      onClose={() => close(null)}
      title={title()}
      width={560}
      footer={
        <>
          <Button variant="outline" onClick={() => close(null)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!path().trim()} onClick={() => close(path().trim())}>
            {request()?.mode === 'save' ? 'Save' : 'Open'}
          </Button>
        </>
      }
    >
      <div class="flex flex-col gap-3">
        <Field label="Path" hint="The browser preview has no file dialog. The mock backend makes the data from the name.">
          <TextInput value={path()} onChange={setPath} mono />
        </Field>
        <Show when={request()?.kind === 'csv'}>
          <p class="text-xs text-text-1">
            Try <code class="text-text-0">eth-15m.csv</code>, <code class="text-text-0">spx-1d-desc.csv</code> (rows reversed), <code class="text-text-0">fx-novol.csv</code> (no volume) or{' '}
            <code class="text-text-0">bad.csv</code> (an error).
          </p>
        </Show>
        <Show when={request()?.kind === 'json' && request()?.mode === 'open'}>
          <p class="text-xs text-text-1">
            Any <code class="text-text-0">.json</code> name loads 1,200 strategies; a name with <code class="text-text-0">bad</code> fails.
          </p>
        </Show>
      </div>
    </Dialog>
  );
}
