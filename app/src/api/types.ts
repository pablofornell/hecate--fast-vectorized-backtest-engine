// The contract between the Tauri backend (app/src-tauri) and the frontend.
// Rust side: serde with `rename_all = "camelCase"`. Times are Unix milliseconds.
// Errors: every command rejects with a string for the user.

export type Side = 'long' | 'short';
export type ExitReason = 'signal' | 'stop' | 'target' | 'end_of_data';

/** Engine types as JSON (same shape as fvbe_engine, snake_case kept for these). */
export interface Config {
  initial_capital: number;
  trade_value: number;
  fee_bps: number;
  slippage_bps: number;
  // The app has no fields for these costs: it does not send them, and the engine uses 0.
  spread?: number;
  commission_per_unit?: number;
  swap_long?: number;
  swap_short?: number;
}
export interface Metrics {
  net_profit: number;
  max_drawdown: number;
  max_drawdown_pct: number;
  sharpe: number | null;
  profit_factor: number | null;
  win_rate: number | null;
  trades: number;
}
export interface Trade {
  side: Side;
  entry_index: number;
  exit_index: number;
  entry_price: number;
  exit_price: number;
  units: number;
  fees: number;
  /** Overnight swap in cash, in the profit. Always 0 in the app. */
  swap: number;
  profit: number;
  exit_reason: ExitReason;
  /** Open times of the entry and the exit candle, in Unix ms. */
  entry_time: number;
  exit_time: number;
  /** A stop or a target that the open filled: the position was not held in the exit candle. */
  gap_exit: boolean;
}
/** A strategy as the engine reads it (see docs/SPEC.md section 8). Shown as data, never edited here. */
export type StrategyJson = Record<string, unknown> & { name: string };

export interface DataInfo {
  source: string;            // file path, or "synthetic (seed 1)"
  candles: number;
  firstTime: number;
  lastTime: number;
  intervalMs: number;        // median time between candles
  minPrice: number;
  maxPrice: number;
  priceDecimals: number;     // decimals that show every price of the data, from 2
  volumeColumn: string | null;
  rowsReversed: boolean;
}

export interface StrategySetInfo {
  source: string;            // file path, or "random (seed 1)"
  count: number;
  longOnly: number;
  shortOnly: number;
  both: number;
  usesVolume: number;        // strategies with a rule that reads the volume
}

export interface RunProgress { runId: number; done: number; total: number; elapsedMs: number }
export interface RunSummary {
  runId: number;
  strategies: number;
  candles: number;
  elapsedMs: number;
  config: Config;
}

export type MetricKey =
  | 'net_profit' | 'max_drawdown' | 'max_drawdown_pct' | 'sharpe' | 'profit_factor' | 'win_rate' | 'trades';

/** A missing value (null) never passes a filter with a bound, and always sorts last. */
export interface RangeFilter { key: MetricKey; min?: number; max?: number }
export interface ResultQuery {
  sort: { key: MetricKey | 'name' | 'id'; descending: boolean };
  filters: RangeFilter[];
  search?: string;           // case-insensitive part of the name
  side?: 'long' | 'short' | 'both';  // strategies that have this kind of rules
  offset: number;
  limit: number;             // at most 1000
}
export interface ResultRow { id: number; name: string; sides: Side[]; metrics: Metrics }
export interface ResultPage { total: number; matched: number; offset: number; rows: ResultRow[] }

/** Distribution of a metric over the strategies that match the filters (for filter histograms). */
export interface MetricStats {
  key: MetricKey;
  min: number | null;
  max: number | null;
  missing: number;           // strategies with null
  bins: number[];            // 40 equal-width bins from min to max
}

export interface StrategyDetail {
  id: number;
  name: string;
  strategy: StrategyJson;
  metrics: Metrics;
  trades: Trade[];
  /** Equity at each candle close, one value per candle. */
  equity: number[];
}

/** Columns of candles `from..to` (to excluded). */
export interface CandleSlice {
  from: number;
  time: number[]; open: number[]; high: number[]; low: number[]; close: number[]; volume: number[];
}

/** Tauri command names and their arguments and results. Events: 'run-progress' (RunProgress). */
export interface Commands {
  load_data: { args: { path: string }; result: DataInfo };
  generate_data: { args: { candles: number; seed: number }; result: DataInfo };
  get_candles: { args: { from: number; to: number }; result: CandleSlice };          // to - from <= 200000
  /** The time of every candle in Unix ms, as the bytes of a Float64Array. */
  get_times: { args: Record<string, never>; result: ArrayBuffer };
  generate_strategies: { args: { count: number; seed: number }; result: StrategySetInfo };
  load_strategies: { args: { path: string }; result: StrategySetInfo };            // JSON array of strategies
  save_strategies: { args: { path: string; ids: number[] | null }; result: number }; // null = all; returns count
  default_config: { args: Record<string, never>; result: Config };
  run_batch: { args: { config: Config }; result: RunSummary };     // resolves when done; progress by event
  cancel_run: { args: Record<string, never>; result: boolean };     // true if a run was active
  query_results: { args: { query: ResultQuery }; result: ResultPage };
  result_stats: { args: { filters: RangeFilter[]; search?: string; side?: 'long' | 'short' | 'both' }; result: MetricStats[] };
  open_strategy: { args: { id: number }; result: StrategyDetail };
}
