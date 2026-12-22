# Using this engine for a genetic strategy search

> Draft, written for commit `fa9b388` and updated for the trading windows, before the genetic engine exists. Update it in the same commit as
> any engine change that affects it. The general method (validation, fitness, null runs) is in the skill
> `trading-strategy-evolution`.

Hecate (`hecate--fast-vectorized-backtest-engine`, Rust crate `fvbe-engine`) is the backtester for
the search. [SPEC.md](SPEC.md) is the contract; if it differs from this file, SPEC wins. The genetic
engine is a separate crate that depends on `fvbe-engine`. Do not put search code in the backtester.

## What it already guarantees

Do not rebuild these. Run `cargo test --workspace` in its repo once to confirm them.

- Rules at t read candles 0..=t and fill at the open of t+1. Look-ahead tests include planted cheats.
- Stop before target inside a candle, for longs and shorts. Gaps past a level fill at the open.
- Warm-up values are NaN, conditions on NaN are false, and there is no `not` operator.
- Results do not depend on the number of threads. A slow reference engine confirms the fast one.
- `Candles::new` rejects invalid OHLC and non-increasing times. Time is the candle's **open** time.

## API

```rust
run_batch(&candles, &strategies, &config, &control) -> Result<Vec<Metrics>, Error> // input order
run_detail(&candles, &strategy, &config) -> Result<Detail, Error>                  // trades, equity
run_batch_windows(&candles, &strategies, &windows, &config, &control)
    -> Result<Vec<Vec<Metrics>>, Error>                                            // [strategy][window]
run_detail_window(&candles, &strategy, window, &config) -> Result<Detail, Error>
run_batch_details(&candles, &strategies, &windows, &config, &control, map)
    -> Result<Vec<T>, Error>                          // map(strategy index, one Detail per window) -> T
```

Use `run_batch` or `run_batch_windows` for fitness: they compute each distinct indicator once and share it, so periods taken
from a short fixed list are much faster than free integers. Use `run_detail` for one candidate
that needs trades or a return series. For many candidates, use `run_batch_details`: it also shares the
indicators. Its `map` must make each equity curve small, for example a daily series, because the curves of
many strategies do not fit in memory. One invalid strategy fails the whole batch, so call
`Strategy::validate` on each child first.

## Genome

The genome is `Strategy` itself: `long` and `short`, each with `entry`, optional `exit`, `stop` and
`target`. A rule is `all`, `any`, or one comparison (`above`, `below`, `crosses_above`,
`crosses_below`) between two operands. There is no arithmetic, lag, or nesting of indicators, so the
general type table of the skill (`references/representation.md`) reduces to **which operands may be compared**.

**The engine does not check this.** It runs `rsi(14) below close` and `close above 1850` without
complaint. The generator, crossover and mutation must enforce these pairs:

| Left | May be compared with |
|---|---|
| Price: open, high, low, close, SMA, EMA, Bollinger, Donchian | Another price-type operand; **never a constant** |
| `rsi`, `stoch_k` | Constant from 0 to 100, on a coarse grid |
| `roc` | Constant in percent, on a coarse grid; another `roc` |
| `macd_line` | `macd_signal` with the same fast and slow; constant 0 |
| `volume` | `volume_sma` |
| `atr` | Another `atr`; never a constant, because ATR is in price units |

- `donchian_high/low` exclude the current candle, so `close above donchian_high` is a valid breakout.
- Reject comparisons of an operand with itself, and always-true pairs such as `high above low`.
- Require a stop on every side. The validator accepts a side with only an exit rule or a target.
- Swap entries with entries and exits with exits. Swap `Rule` nodes, not raw operands.
- The engine permits 16 rule levels. Set a far lower limit: 2 to 4 comparisons per entry and 1 or 2
  per exit is a good start.
- `random::strategies(count, seed)` already compares only like with like, so it can seed generation 0.
  It can omit the stop and use volume: add a stop, and drop volume strategies if the data has none. For
  the random-search baseline, use the genetic engine's own generator, so both search the same space.
- Exclude `name` from the hash that detects duplicates, and sort the children of `all` and `any`.

## Fitness per sub-period

Call `run_batch_windows` once, with all the development candles and one index range `s..e` per sub-period.
It returns `result[strategy][window]`. The rules are in SPEC section 9. Consequences:

- An open trade closes at the end of each window, so no trade crosses a boundary. This is the purge.
- Indicators use all the candles before the window, so a strategy can trade from its start. The warm-up is
  only at the start of the full history. Start the first window after the longest warm-up (SPEC section 6,
  column "First value"), or accept fewer trades in the windows that it covers.
- Each window starts with `initial_capital`, and its metrics use only its own candles.
- Candles after a window do not change its result. Candles before it do, through the indicators: for a
  validation window, this is past data and not look-ahead.
- Do not cut the candles into one `Candles` per sub-period. Each piece then warms up again: on daily XAUUSD
  candles this lost 19.9 % of the trades, and 35.3 % for strategies with a longest period of 200.

For null runs, write `permute_bars` output to CSV with full float precision, with volume passed as
`extra`, and load it like real data.

Load only development candles into the search process. Cut the holdout into a separate file first. For the
final test, load the full history and use a window that starts at the first holdout candle.

## Reading `Metrics`

| Field | Handling |
|---|---|
| `sharpe` | Already **annualized**. `None` with no equity change: infeasible, not 0 |
| `profit_factor` | `None` for no losing trade **and** for no trades. The app and the CLI sort the first case as infinity. Do not use as fitness |
| `win_rate` | `None` with no trades |
| `max_drawdown_pct` | Relative to equity with a fixed trade value, without compounding. Can exceed 1 |
| `trades` | Check the minimum before reading anything else |

`Metrics` does not include exposure, turnover or profit concentration. Get them from `run_detail` for
candidates, or add fields to the engine under its own spec and tests.

For the skill's `scripts/validation_stats.py`, use the per-candle series
`equity[t] - equity[t-1]` (first value: `equity[0] - initial_capital`) from `run_detail`. The scale of
the series does not matter. For PSR and DSR, sum it to daily values first. Sharpe values must be
per period of that same series, over the same candles: compute the trial variance from daily series too.
(The engine's `sharpe` divided by `sqrt(candles.per_year())` is the value per candle, not per day. For a
window, use the candles per year of that window, with the formula of SPEC section 9.)

## Costs

All the costs are fields of `Config`. The formulas are in SPEC section 4.

| Field | Unit | Default |
|---|---|---|
| `fee_bps`, `slippage_bps` | basis points, **on each fill** | 5 and 2: about 14 bps per round trip |
| `spread` | full spread in price units; each fill pays half | 0 |
| `commission_per_unit` | cash for one unit, on each fill | 0 |
| `swap_long`, `swap_short` | cash for one unit and one night; negative is a cost | 0 |

- Set all of them for the instrument. For a broker with a spread and a commission, set `fee_bps` to 0. Use
  `slippage_bps` only for the slippage: do not add the spread to it.
- The candle prices must be the middle price. If the data has bid prices, add half the spread to them first.
- One unit is one unit of the price: for gold, one ounce. A commission of 7 for each side of a lot of 100
  ounces is `commission_per_unit = 0.07`.
- `spread` is fixed in price, so one `Config` is correct for a long history with a large price change, if the
  broker's spread did not change.
- The swap needs `candles.with_nights(nights)`. Calculate `nights` from the rules of the broker: the hour of the
  roll, daylight saving time and the triple day. A swap without `nights` is an error.
- A spread that makes a sell fill at 0 or less is an error.

## Not modelled

| Missing | What to do |
|---|---|
| Swap rates that change with time | One `Config` has one rate per side. Use a run per sub-period, or the worst rate |
| Spread that varies by session | Use the wide value for the whole run, or a costlier second run |
| Maximum holding time, session filter | Not available as rules. Extend the engine if they are needed |
| Extra bar of delay (robustness check) | Needs an engine change. Until then report the check as not done |
| Fills at limit prices | A target fills when touched. Slippage is still charged; also test with higher costs |
| Several instruments, position sizing, reversal | One position, fixed cash value; an opposite signal is ignored while in a trade |
| Volume missing from the data | It becomes 0, which makes volume rules always or never true. Remove them from the primitives |

If the engine is extended, change SPEC, the fast engine **and** the reference engine together, so the
equivalence tests keep their meaning.
