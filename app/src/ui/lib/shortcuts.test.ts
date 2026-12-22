// Cases of the search key: `state/shortcuts.rs`, `install` and `toggle_k`.
import { describe, expect, it } from 'vitest';
import { isSearchKey, searchToggle } from './shortcuts';

const key = (init: Partial<Record<'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey', boolean>> & { key?: string }) => ({
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  key: 'k',
  ...init,
});

describe('search key', () => {
  it('Ctrl+K and Cmd+K match, in either case', () => {
    expect(isSearchKey(key({ ctrlKey: true }))).toBe(true);
    expect(isSearchKey(key({ metaKey: true }))).toBe(true);
    expect(isSearchKey(key({ ctrlKey: true, key: 'K' }))).toBe(true);
  });
  it('Shift or Alt make it another key', () => {
    expect(isSearchKey(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isSearchKey(key({ ctrlKey: true, shiftKey: true, key: 'K' }))).toBe(false);
    expect(isSearchKey(key({ metaKey: true, altKey: true }))).toBe(false);
  });
  it('needs the command key and the letter K', () => {
    expect(isSearchKey(key({}))).toBe(false);
    expect(isSearchKey(key({ ctrlKey: true, key: 'j' }))).toBe(false);
  });
});

describe('search toggle', () => {
  it('opens when nothing is open', () => {
    expect(searchToggle(false, true)).toBe('open');
  });
  it('closes an open search, even though its own modal is on the stack', () => {
    expect(searchToggle(true, false)).toBe('close');
    expect(searchToggle(true, true)).toBe('close');
  });
  it('does nothing while another modal is open', () => {
    expect(searchToggle(false, false)).toBe('none');
  });
});
