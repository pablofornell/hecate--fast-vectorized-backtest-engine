/**
 * Keyboard helpers. The part of `state/shortcuts.rs` that the components use; the app-wide key
 * handler (page navigation, theme toggle) is app logic and is not ported.
 */

/** Returns the name of the command key: `Ctrl`, or `⌘` on a Mac. */
export function commandKey(): string {
  const agent = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  return agent.includes('Mac') ? '⌘' : 'Ctrl';
}

/**
 * Returns `true` when the key goes to a text field, so it is typing, not a shortcut. The select of
 * the design system is a button with the role `combobox`: a letter on it picks an option.
 */
export function isTyping(event: KeyboardEvent): boolean {
  const el = event.target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable ||
    el.getAttribute('role') === 'combobox'
  );
}

/** What `Ctrl+K` does to the search of the view. */
export type SearchToggle = 'open' | 'close' | 'none';

/**
 * Returns `true` for the search key: `Ctrl+K` or `Cmd+K` with no `Shift` and no `Alt`. Port of the
 * test in `install`; `Ctrl+Shift+K` is not the search key.
 */
export function isSearchKey(event: Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey' | 'key'>): boolean {
  return (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'k';
}

/**
 * Decides what the search key does. Port of `toggle_k`: an open search closes (the modal of the
 * search itself does not count as another modal); with no search open, the key does nothing while
 * another modal is open, because that modal keeps the keys; otherwise it opens the search.
 *
 * @param searchOpen The search of the view is open.
 * @param modalStackEmpty `modalStack.isEmpty()`.
 */
export function searchToggle(searchOpen: boolean, modalStackEmpty: boolean): SearchToggle {
  if (searchOpen) return 'close';
  return modalStackEmpty ? 'open' : 'none';
}
