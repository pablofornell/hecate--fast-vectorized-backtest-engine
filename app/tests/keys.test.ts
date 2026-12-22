import { describe, expect, it } from 'vitest';
import { hint, parseChord, resolve, type KeyLike } from '../src/state/keys';

const key = (k: string, mods: Partial<KeyLike> = {}): KeyLike => ({ key: k, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods });
const at = (view: 'setup' | 'run' | 'results' | 'strategy', typing = false, modal = false) => ({ view, typing, modal });

describe('keys', () => {
  it('parses chords', () => {
    expect(parseChord('Ctrl+Shift+P')).toEqual({ ctrl: true, shift: true, alt: false, key: 'p' });
    expect(parseChord('Ctrl++')).toMatchObject({ ctrl: true, key: '+' });
  });
  it('runs the global keys in every view, also in text fields', () => {
    expect(resolve(key('Enter', { ctrlKey: true }), at('setup', true))).toBe('run');
    expect(resolve(key('.', { ctrlKey: true }), at('run'))).toBe('cancel');
    expect(resolve(key('k', { metaKey: true }), at('results', true))).toBe('palette');
    expect(resolve(key('3', { ctrlKey: true, code: 'Digit3' }), at('strategy'))).toBe('go-results');
    // A layout where Ctrl+3 gives another character still has the code Digit3.
    expect(resolve(key('"', { ctrlKey: true, code: 'Digit3' }), at('setup'))).toBe('go-results');
  });
  it('keeps single letters out of text fields and to their view', () => {
    expect(resolve(key('/'), at('results'))).toBe('search');
    expect(resolve(key('/'), at('results', true))).toBeUndefined();
    expect(resolve(key('m'), at('results'))).toBe('toggle-map');
    expect(resolve(key('m'), at('setup'))).toBeUndefined();
    expect(resolve(key('j'), at('strategy'))).toBe('next');
    expect(resolve(key(']'), at('strategy'))).toBe('next');
    expect(resolve(key('Escape'), at('strategy'))).toBe('back');
    expect(resolve(key('Escape'), at('results'))).toBeUndefined();
    expect(resolve(key('n'), at('strategy'))).toBe('next-trade');
    expect(resolve(key('p'), at('strategy'))).toBe('previous-trade');
    expect(resolve(key('n'), at('results'))).toBeUndefined();
    expect(resolve(key('p'), at('strategy', true))).toBeUndefined();
  });
  it('lets Shift make punctuation but not letters', () => {
    expect(resolve(key('?', { shiftKey: true }), at('results'))).toBe('help');
    expect(resolve(key('M', { shiftKey: true }), at('results'))).toBeUndefined();
    expect(resolve(key('O', { ctrlKey: true, shiftKey: true }), at('setup'))).toBe('load-strategies');
    expect(resolve(key('o', { ctrlKey: true }), at('setup'))).toBe('open-csv');
  });
  it('gives no key to the page while a dialog is open', () => {
    expect(resolve(key('Enter', { ctrlKey: true }), at('setup', false, true))).toBeUndefined();
  });
  it('shows the first chord', () => {
    expect(hint('run')).toBe('Ctrl+Enter');
    expect(hint('run', true)).toBe('\u2318Enter');
  });
});
