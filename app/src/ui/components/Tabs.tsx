/** Tab strip. The page shows the content that belongs to the active tab. Port of `components/tabs.rs`. */
import { For, Show } from 'solid-js';
import { nextId } from '../lib/ids';

/** One tab. */
export interface TabItem {
  /** Key of the tab (the `active` value). */
  key: string;
  label: string;
  /** Small count after the label. */
  count?: string;
}

/**
 * Returns the key of the tab that a key press selects, or `undefined` when the key does nothing.
 * `Left` and `Right` move and wrap round the ends. `Home` and `End` go to the first and the last tab.
 */
export function keyTarget(keys: readonly string[], current: string, key: string): string | undefined {
  if (keys.length === 0) return undefined;
  const last = keys.length - 1;
  const at = Math.max(keys.indexOf(current), 0);
  let index: number;
  switch (key) {
    case 'ArrowRight':
      index = (at + 1) % keys.length;
      break;
    case 'ArrowLeft':
      index = (at + last) % keys.length;
      break;
    case 'Home':
      index = 0;
      break;
    case 'End':
      index = last;
      break;
    default:
      return undefined;
  }
  return keys[index];
}

export interface TabsProps {
  tabs: readonly TabItem[];
  /** Key of the active tab. */
  active: string;
  onChange: (key: string) => void;
  /** Names the tab list for a screen reader. */
  label?: string;
  /**
   * Fixes the DOM ids: the tab of key `k` has the id `{id}-{k}` and `aria-controls`
   * `{id}-panel-{k}`. A panel that uses these ids is linked to its tab.
   */
  id?: string;
  /** Tab strip of a page: 36 px tabs, the first tab starts at the page edge, the page draws the rule. */
  roomy?: boolean;
}

/**
 * A row of tabs with an underline for the active tab. Only the active tab is in the tab order.
 * The arrow keys move between the tabs, as the ARIA guide says.
 */
export function Tabs(props: TabsProps) {
  const linked = !!props.id;
  const id = props.id || nextId('tabs');
  const tabId = (key: string) => `${id}-${key}`;
  const onKeyDown = (event: KeyboardEvent) => {
    const target = keyTarget(
      props.tabs.map((t) => t.key),
      props.active,
      event.key,
    );
    if (target === undefined) return;
    event.preventDefault();
    props.onChange(target);
    document.getElementById(tabId(target))?.focus();
  };
  return (
    <div
      class={props.roomy ? 'flex items-end gap-1 shrink-0' : 'flex items-end gap-1 border-b border-border shrink-0'}
      role="tablist"
      aria-label={props.label || undefined}
      onKeyDown={onKeyDown}
    >
      <For each={props.tabs}>
        {(tab) => {
          const selected = () => props.active === tab.key;
          const size = props.roomy ? 'h-9 first:-ml-3' : 'h-8';
          return (
            <button
              id={tabId(tab.key)}
              type="button"
              role="tab"
              aria-selected={String(selected()) as 'true' | 'false'}
              aria-controls={linked ? `${id}-panel-${tab.key}` : undefined}
              tabindex={selected() ? '0' : '-1'}
              class={
                selected()
                  ? `${size} px-3 -mb-px text-sm font-semibold text-text-0 border-b-2 border-accent whitespace-nowrap`
                  : `${size} px-3 -mb-px text-sm text-text-1 border-b-2 border-transparent hover:text-text-0 whitespace-nowrap`
              }
              onClick={() => props.onChange(tab.key)}
            >
              {tab.label}
              <Show when={tab.count !== undefined}>
                <span class="ml-1.5 text-xs text-text-1">{tab.count}</span>
              </Show>
            </button>
          );
        }}
      </For>
    </div>
  );
}
