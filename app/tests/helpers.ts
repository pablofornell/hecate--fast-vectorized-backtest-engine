/** Small helpers for the tests that drive the state module with the mock backend. */
import { toasts } from '../src/ui/components/Toast';

/** Waits until `check` is true, or fails after `ms`. */
export async function until(check: () => boolean, ms = 15_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('the condition did not become true in time');
    await new Promise((r) => setTimeout(r, 5));
  }
}

/** The text of the last toast, or `''`. */
export const lastToast = (): string => toasts().at(-1)?.text ?? '';
