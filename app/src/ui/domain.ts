/**
 * Domain types that the components use, ported from the Rust crate `backtester-core`
 * (`crates/backtester-core/src/domain`). Only the shapes are ported: the library has no backend.
 *
 * Differences from the Rust types:
 * - `Timestamp` is a number of milliseconds since the Unix epoch, UTC (Rust: `chrono::DateTime<Utc>`).
 * - Identifier newtypes (`RunId`, `StrategyId`, ...) are plain strings, as in the JSON.
 * - `u64` counts are `number`.
 * - Enums that cross the API keep their serde `snake_case` names as string literals.
 */

/** A point in time: milliseconds since the Unix epoch, UTC. */
export type Timestamp = number;

/** Nanoseconds in one second. */
export const NANOS_PER_SECOND = 1_000_000_000;

/** Any JSON value (Rust: `serde_json::Value`). */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

// ---- runs ----

/**
 * Status of a run.
 *
 * Allowed transitions: `queued -> starting -> running -> completed | failed | cancelling -> cancelled`.
 */
export type RunStatus = 'queued' | 'starting' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled';

/** All run statuses in lifecycle order. */
export const RUN_STATUSES: readonly RunStatus[] = [
  'queued',
  'starting',
  'running',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
];

/** Returns `true` when the run can no longer change. */
export const isTerminal = (status: RunStatus): boolean =>
  status === 'completed' || status === 'failed' || status === 'cancelled';

/** Returns `true` when a sidecar process serves the run. */
export const isActive = (status: RunStatus): boolean =>
  status === 'starting' || status === 'running' || status === 'cancelling';

/** Error that crosses the API boundary. `code` is the snake_case error code. */
export interface ApiError {
  code: string;
  message: string;
}

/** Summary statistics of a completed run. Ratios are fractions (0.1 = 10%). */
export interface RunSummary {
  currency: string;
  starting_balance: number;
  ending_balance: number;
  total_pnl: number;
  total_return: number;
  /** Largest peak-to-trough fall of the equity as a ratio. Zero or negative. */
  max_drawdown: number;
  sharpe_ratio: number | null;
  sortino_ratio: number | null;
  profit_factor: number | null;
  win_rate: number | null;
  expectancy: number | null;
  total_orders: number;
  total_fills: number;
  total_positions: number;
  bars_processed: number;
  unrealized_pnl?: number;
  annualization_days?: number | null;
  stats_version?: number | null;
  /** All statistics of the Nautilus portfolio analyzer, by name. */
  stats?: Record<string, number | null>;
}

/** Categories of a run: strategy id, instrument id and timeframe label (`null` when unknown). */
export interface RunCategories {
  strategy: string;
  instrument: string;
  timeframe: string | null;
}

/** A strategy with the parameter values of one run. */
export interface StrategyRef {
  id: string;
  params: Record<string, JsonValue>;
}

/** Venue and account of a run. Only the fields that the UI reads are typed. */
export interface VenueConfig {
  name: string;
  oms_type?: string;
  account_type?: string;
  base_currency?: string | null;
  starting_balances?: string[];
  default_leverage?: number;
  maker_fee?: number;
  taker_fee?: number;
}

/** Configuration of one run. */
export interface BacktestConfig {
  venue: VenueConfig;
  instrument_id: string;
  bar_type: string;
  start_at: Timestamp;
  end_at: Timestamp;
  strategy: StrategyRef;
  annualization_days?: number;
}

/** Stored description of one run. */
export interface RunRecord {
  id: string;
  name: string;
  status: RunStatus;
  config: BacktestConfig;
  categories: RunCategories;
  created_at: Timestamp;
  started_at: Timestamp | null;
  finished_at: Timestamp | null;
  error: ApiError | null;
  summary: RunSummary | null;
  sweep_id: string | null;
  /** Progress from 0 to 1. */
  progress: number;
}

/** Stage of a run inside the sidecar. */
export type RunStage = 'loading' | 'running' | 'finalizing';

/** Live progress of a run. */
export interface RunProgress {
  stage: RunStage;
  /** Ratio from 0 to 1. */
  fraction: number;
  /** Current simulated time. */
  sim_at: Timestamp | null;
  bars_processed: number;
  order_count: number;
  position_count: number;
}

// ---- imports ----

/** Stage of a CSV import. */
export type ImportStage = 'reading' | 'writing' | 'done' | 'failed' | 'cancelled';

/** Result of a finished CSV import. */
export interface ImportResult {
  instrument_id: string;
  bar_type: string;
  rows_read: number;
  rows_written: number;
  /** Rows skipped because they were invalid or duplicated. */
  rows_skipped: number;
}

/** State of one CSV import job. */
export interface ImportState {
  stage: ImportStage;
  rows_read: number;
  rows_written: number;
  /** Ratio from 0 to 1 of the current stage. `null` while it is not known. */
  fraction: number | null;
  message: string | null;
  result: ImportResult | null;
  error: ApiError | null;
}

// ---- strategies ----

/** Kind of a strategy parameter. Selects the UI input and the JSON value type. */
export type ParamKind = 'int' | 'float' | 'bool' | 'str' | 'decimal' | 'instrument_id' | 'bar_type' | 'json';

/** One field of a strategy config class. */
export interface ParamSpec {
  name: string;
  kind: ParamKind;
  /** Default value. `null` when the field has no default or the default is null. */
  default: JsonValue | null;
  required: boolean;
  description: string | null;
  /** `true` when the run configuration fills the value. The UI hides such fields. */
  auto_filled: boolean;
}

/** Origin of a strategy. */
export type StrategySource = 'builtin' | 'folder';

/** A strategy class that the sidecar found. */
export interface StrategyInfo {
  id: string;
  name: string;
  module: string;
  source: StrategySource;
  file: string | null;
  description: string | null;
  params: ParamSpec[];
}

/** A module that failed to import during discovery. */
export interface StrategyIssue {
  module: string;
  message: string;
}

/** Result of strategy discovery. */
export interface StrategyList {
  strategies: StrategyInfo[];
  issues: StrategyIssue[];
}

// ---- results ----

/** One page of rows of a large result file. */
export interface RowsPage<T> {
  /** Total number of rows in the file. */
  total: number;
  /** Index of the first row in this page. */
  offset: number;
  rows: T[];
}

// ---- settings ----

/** Colour theme of the UI. */
export type Theme = 'dark' | 'light';

// ---- chart data (backtester-core `domain/results.rs`, `domain/analytics.rs`, `api/mod.rs`) ----
//
// Times of the artifact rows stay in nanoseconds since the epoch (`ts_ns`), as in the JSON. A
// JavaScript number holds a whole second in nanoseconds exactly up to the year 2116, so the bar
// and bucket arithmetic of the charts is exact; a fill time keeps about 256 ns of precision.

/** Side of an order, fill or position entry. */
export type Side = 'buy' | 'sell';

/** Row of `equity.json`. */
export interface EquityPoint {
  ts_ns: number;
  /** Account balance in the summary currency. */
  balance: number;
  /** Balance plus unrealized profit and loss. */
  equity: number;
  /** `equity / running_peak_equity - 1`. Zero or negative. */
  drawdown: number;
  /**
   * Lowest `drawdown` of all samples that the row stands for, when it is below `drawdown`
   * (a row of a downsampled curve). Old files do not have the field.
   */
  group_min_drawdown?: number | null;
}

/** Returns the lowest drawdown that an equity row stands for. */
export const equityDepth = (p: EquityPoint): number =>
  p.group_min_drawdown == null ? p.drawdown : Math.min(p.group_min_drawdown, p.drawdown);

/** Largest number of bars that one window read returns, whatever the bar limit is. */
export const MAX_WINDOW_BARS = 50_000;

/** Row of `bars.json`. `ts_ns` is the open time of the bar: the chart uses it as the candle time. */
export interface BarRow {
  ts_ns: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Zero when the source has no volume. */
  volume: number;
  /** Number of run bars that the row holds (above 1 for a merged row). */
  count?: number | null;
  /** Length of the UTC time bucket of a row that the sidecar merged on a time grid, in ns. */
  bucket_ns?: number | null;
}

/** Trade marker for the chart. The service derives it from the fills. */
export interface TradeMarker {
  /** Time of the fill. */
  ts_ns: number;
  side: Side;
  price: number;
  quantity: number;
  /** Client order id. */
  order_id: string;
}

/** Price bars and trade markers of a run (result of `get_chart_data`). */
export interface ChartData {
  /** Price bars, at most the bar limit. */
  bars: BarRow[];
  /** One marker per fill. */
  markers: TradeMarker[];
  /** Length of one bar of the run in ns. `null` when the bars have no fixed time length. */
  bar_ns: number | null;
  /** Number of run bars in one row of `bars`. 1 when the sidecar did not merge the bars. */
  merge: number;
  /** Length of one stored row in ns. `null` when `bar_ns` is `null`. */
  row_ns: number | null;
  /** `true` when the rows sit on the UTC grid of `row_ns`. */
  on_grid: boolean;
  /** Number of bars that the engine processed. 0 when the run has no summary. */
  bars_total: number;
}

/**
 * Request of `get_chart_window`: a time range of the bars of a run. The times are the open times of
 * the bars, inclusive. The service limits the range to the range of the run.
 */
export interface ChartWindowRequest {
  run_id: string;
  from_at: Timestamp;
  to_at: Timestamp;
}

/** Result of `get_chart_window`: the bars of the run as the catalog holds them. */
export interface ChartWindow {
  /** The first bars of the range, in ascending order of `ts_ns`. At most the bar limit. */
  bars: BarRow[];
  /** `true` when the range holds more bars after the last one in `bars`. */
  truncated: boolean;
}

/** Point of a time series. */
export interface SeriesPoint {
  ts_ns: number;
  value: number;
}

/** One drawdown: from a peak, over the trough, to the recovery. */
export interface DrawdownEpisode {
  /** Time of the last row at the peak before the trough. */
  start_ns: number;
  /** Time of the lowest row. */
  trough_ns: number;
  /** Time of the first row at the peak again. `null` while the drawdown goes on. */
  recovery_ns: number | null;
  /** Lowest drawdown of the episode, between -1 and zero. */
  depth: number;
  /** `recovery - start`, or `last row - start` while the drawdown goes on. */
  duration_ns: number;
}

/**
 * Histogram of the profit and loss of the closed positions. The bins have equal width between
 * `low` and `high`; the two outer counts hold the positions beyond these limits.
 */
export interface PnlHistogram {
  low: number;
  high: number;
  bin_width: number;
  below: number;
  counts: number[];
  above: number;
}
