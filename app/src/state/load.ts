/** The state of a value that comes from the backend. */
export type Load<T> =
  | { status: 'idle' }
  | { status: 'loading'; label: string }
  | { status: 'ready'; value: T }
  | { status: 'error'; message: string };

export const idle = { status: 'idle' } as const;
export const loading = (label: string): Load<never> => ({ status: 'loading', label });
export const ready = <T>(value: T): Load<T> => ({ status: 'ready', value });
export const failed = (message: string): Load<never> => ({ status: 'error', message });

export const valueOf = <T>(l: Load<T>): T | undefined => (l.status === 'ready' ? l.value : undefined);
