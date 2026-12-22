/**
 * One typed function per backend command (docs/APP-API.md). In the Tauri app the calls go through
 * `invoke` and `listen`; in a normal browser they go to the mock, so the UI also works there.
 */
import type { Commands, Config, MetricKey, RangeFilter, ResultQuery, RunProgress } from './types';

/** `true` inside the Tauri webview. */
export const inTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

/** The text of a rejected command. The backend rejects with a string for the user. */
export function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error);
}

async function call<K extends keyof Commands>(name: K, args: Commands[K]['args']): Promise<Commands[K]['result']> {
  if (inTauri) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<Commands[K]['result']>(name, args as Record<string, unknown>);
  }
  const mock = await import('./mock');
  return mock.handle(name, args);
}

export const loadData = (path: string) => call('load_data', { path });
export const generateData = (candles: number, seed: number) => call('generate_data', { candles, seed });
export const getCandles = (from: number, to: number) => call('get_candles', { from, to });
/**
 * The times from raw bytes. Tauri gives an `ArrayBuffer`, but a plain array of the bytes when its
 * `ipc:` protocol does not work and it uses messages.
 */
export const timesFrom = (raw: ArrayBuffer | number[]): Float64Array => new Float64Array(Array.isArray(raw) ? new Uint8Array(raw).buffer : raw);
export const getTimes = async () => timesFrom(await call('get_times', {}));
export const generateStrategies = (count: number, seed: number) => call('generate_strategies', { count, seed });
export const loadStrategies = (path: string) => call('load_strategies', { path });
export const saveStrategies = (path: string, ids: number[] | null) => call('save_strategies', { path, ids });
export const defaultConfig = () => call('default_config', {});
export const runBatch = (config: Config) => call('run_batch', { config });
export const cancelRun = () => call('cancel_run', {});
export const queryResults = (query: ResultQuery) => call('query_results', { query });
export const resultStats = (filters: RangeFilter[], search?: string, side?: ResultQuery['side']) =>
  call('result_stats', { filters, search, side });
export const openStrategy = (id: number) => call('open_strategy', { id });

/** Subscribes to the `run-progress` event. Resolves to the unsubscribe function. */
export async function onRunProgress(handler: (progress: RunProgress) => void): Promise<() => void> {
  if (inTauri) {
    const { listen } = await import('@tauri-apps/api/event');
    return listen<RunProgress>('run-progress', (event) => handler(event.payload));
  }
  const mock = await import('./mock');
  return mock.listenProgress(handler);
}

export type FileKind = 'csv' | 'json';

/** Asks for a file path. In the browser, a host (the app) can answer with its own small dialog. */
let browserPicker: ((mode: 'open' | 'save', kind: FileKind, suggested: string) => Promise<string | null>) | undefined;
export function setBrowserPicker(picker: typeof browserPicker) {
  browserPicker = picker;
}

const FILTERS: Record<FileKind, { name: string; extensions: string[] }> = {
  csv: { name: 'Candles (CSV)', extensions: ['csv'] },
  json: { name: 'Strategies (JSON)', extensions: ['json'] },
};

export async function pickOpen(kind: FileKind): Promise<string | null> {
  if (inTauri) {
    const { open } = await import('@tauri-apps/plugin-dialog');
    const path = await open({ multiple: false, directory: false, filters: [FILTERS[kind]] });
    return typeof path === 'string' ? path : null;
  }
  return browserPicker ? browserPicker('open', kind, kind === 'csv' ? '/data/BTCUSD-1h.csv' : '/data/strategies.json') : null;
}

export async function pickSave(kind: FileKind, suggested: string): Promise<string | null> {
  if (inTauri) {
    const { save } = await import('@tauri-apps/plugin-dialog');
    return (await save({ defaultPath: suggested, filters: [FILTERS[kind]] })) ?? null;
  }
  return browserPicker ? browserPicker('save', kind, `/data/${suggested}`) : null;
}

export type { MetricKey };
