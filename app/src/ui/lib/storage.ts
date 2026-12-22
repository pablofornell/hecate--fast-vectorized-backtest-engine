/**
 * Access to `localStorage`. Port of `state/storage.rs`. Keys get the prefix `fvbe.`
 * (the app used `nbui.`). Every call ignores a failure: the values are not critical.
 */
const PREFIX = 'fvbe.';

function store(): Storage | undefined {
  try {
    return globalThis.localStorage ?? undefined;
  } catch {
    return undefined;
  }
}

/** Reads a text value. Returns `undefined` when the key is missing or storage is not available. */
export function get(key: string): string | undefined {
  try {
    return store()?.getItem(PREFIX + key) ?? undefined;
  } catch {
    return undefined;
  }
}

/** Writes a text value. */
export function set(key: string, value: string): void {
  try {
    store()?.setItem(PREFIX + key, value);
  } catch {
    /* not critical */
  }
}

/** Removes a value. */
export function remove(key: string): void {
  try {
    store()?.removeItem(PREFIX + key);
  } catch {
    /* not critical */
  }
}

/** Reads a number value. */
export function getNumber(key: string): number | undefined {
  const text = get(key);
  if (text === undefined || text.trim() === '') return undefined;
  const value = Number(text);
  return Number.isNaN(value) ? undefined : value;
}

/** Writes a number value. */
export const setNumber = (key: string, value: number): void => set(key, String(value));
