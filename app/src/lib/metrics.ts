/** What each metric means and how it is shown (docs/SPEC.md section 5). */
import type { MetricKey, Metrics } from '../api/types';
import type { Tone } from '../ui/components/tone';
import { DASH, INFINITY, count, num, pct, signed } from './format';

export interface MetricMeta {
  key: MetricKey;
  label: string;
  /** A short header for a narrow column. */
  short: string;
  /** `ratio` values are fractions (0.25) and are shown and typed as percents (25). */
  unit: 'cash' | 'ratio' | 'number' | 'count';
  /** The direction that is better. */
  better: 'up' | 'down';
  /** Decimals of the text. */
  decimals: number;
  help: string;
}

export const METRICS: Record<MetricKey, MetricMeta> = {
  net_profit: {
    key: 'net_profit',
    label: 'Net profit',
    short: 'Net profit',
    unit: 'cash',
    better: 'up',
    decimals: 2,
    help: 'Sum of the profit of all trades, after fees and slippage. In the currency of the account.',
  },
  max_drawdown: {
    key: 'max_drawdown',
    label: 'Max drawdown',
    short: 'Max DD',
    unit: 'cash',
    better: 'down',
    decimals: 2,
    help: 'Largest fall of the equity from a peak, in cash. The first peak is the initial capital.',
  },
  max_drawdown_pct: {
    key: 'max_drawdown_pct',
    label: 'Max drawdown %',
    short: 'Max DD %',
    unit: 'ratio',
    better: 'down',
    decimals: 2,
    help: 'Largest fall of the equity from a peak, as a share of that peak. It can be at another candle than the cash maximum.',
  },
  sharpe: {
    key: 'sharpe',
    label: 'Sharpe ratio',
    short: 'Sharpe',
    unit: 'number',
    better: 'up',
    decimals: 2,
    help: 'Mean of the equity changes per candle over their standard deviation, times the square root of the candles in a year. Empty when the equity never moves.',
  },
  profit_factor: {
    key: 'profit_factor',
    label: 'Profit factor',
    short: 'PF',
    unit: 'number',
    better: 'up',
    decimals: 2,
    help: 'Sum of the winning trades over the sum of the losing trades. \u221e when no trade lost.',
  },
  win_rate: {
    key: 'win_rate',
    label: 'Win rate',
    short: 'Win rate',
    unit: 'ratio',
    better: 'up',
    decimals: 1,
    help: 'Share of the trades with a profit above 0. Empty when there are no trades.',
  },
  trades: {
    key: 'trades',
    label: 'Trades',
    short: 'Trades',
    unit: 'count',
    better: 'up',
    decimals: 0,
    help: 'Number of closed trades. A result from fewer than 30 trades says little.',
  },
};

export const METRIC_ORDER: readonly MetricKey[] = ['net_profit', 'max_drawdown', 'max_drawdown_pct', 'sharpe', 'profit_factor', 'win_rate', 'trades'];

/** Fewer trades than this make a weak sample: the table shows the count in a muted tone. */
export const FEW_TRADES = 30;

/** Text of a metric value. `metrics` tells a missing profit factor with trades (∞) from one without trades. */
export function metricText(key: MetricKey, value: number | null, metrics?: Metrics): string {
  if (value === null) {
    if (key === 'profit_factor' && metrics && metrics.trades > 0) return INFINITY;
    return DASH;
  }
  switch (key) {
    case 'net_profit':
      return signed(value, 2);
    // A drawdown is a size: positive, as the user types it in a filter.
    case 'max_drawdown':
      return num(value, 2);
    case 'max_drawdown_pct':
      return pct(value, 2);
    case 'sharpe':
      return num(value, 2);
    case 'profit_factor':
      return num(value, 2);
    case 'win_rate':
      return pct(value, 1);
    case 'trades':
      return count(value);
  }
}

/** Colour role of a value. The text (its sign, ∞, the dash) carries the same meaning. */
export function metricTone(key: MetricKey, value: number | null, metrics?: Metrics): Tone {
  if (value === null) return key === 'profit_factor' && metrics && metrics.trades > 0 ? 'profit' : 'muted';
  switch (key) {
    case 'net_profit':
    case 'sharpe':
      return value > 0 ? 'profit' : value < 0 ? 'loss' : 'neutral';
    case 'profit_factor':
      return value > 1 ? 'profit' : value < 1 ? 'loss' : 'neutral';
    case 'trades':
      return value < FEW_TRADES ? 'muted' : 'neutral';
    default:
      return 'neutral';
  }
}

/** The value as the user types it in a filter: percents for ratios. */
export const toInput = (key: MetricKey, value: number): number => (METRICS[key].unit === 'ratio' ? value * 100 : value);
export const fromInput = (key: MetricKey, value: number): number => (METRICS[key].unit === 'ratio' ? value / 100 : value);

/** Unit text after a filter input. */
export const inputUnit = (key: MetricKey): string => (METRICS[key].unit === 'ratio' ? '%' : METRICS[key].unit === 'cash' ? 'cash' : '');

/** A bound of a filter as text: `1.5`, `30`, `20%`, `−1,000`. */
export function boundText(key: MetricKey, value: number): string {
  const meta = METRICS[key];
  if (meta.unit === 'ratio') return `${num(value * 100, value * 100 % 1 === 0 ? 0 : 1)}%`;
  if (meta.unit === 'count') return count(value);
  const abs = Math.abs(value);
  return num(value, abs >= 1000 || value % 1 === 0 ? 0 : 2);
}
