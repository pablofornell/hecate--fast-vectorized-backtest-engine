# Connect a search engine

This file is for the person or agent that connects a program that makes strategies (a genetic algorithm, a
grid, any optimizer) to the backtester. No search engine is connected now, and the backtester makes no
assumption about one. The trading rules are in [SPEC.md](SPEC.md): if it differs from this file, SPEC wins.

## Start here

1. Run `cargo test --workspace`. It proves the backtester on your machine.
2. Run the example, a full search loop in one file:

   ```sh
   cargo run --release -p fvbe-engine --example search_loop -- best.json
   ```

3. Copy [`search_loop.rs`](../crates/fvbe-engine/examples/search_loop.rs) into your crate. Replace
   `propose` and `score` with your engine.

**The boundary:** the search engine is a separate crate that depends on `fvbe-engine`. The search makes
`Strategy` values and reads `Metrics` or `Detail`. The backtester does not know who made a strategy, so do
not put search code in it.

```toml
[dependencies]
fvbe-engine = { path = "../fast-vectorized-backtest-engine/crates/fvbe-engine" }
# or: fvbe-engine = { git = "https://github.com/EvoStrategy/fast-vectorized-backtest-engine" }

# The example writes JSON. `float_roundtrip` reads each number back exactly.
serde_json = { version = "1", features = ["float_roundtrip"] }

# Cargo does not take these settings from a dependency.
[profile.release]
lto = "fat"
codegen-units = 1
```

Also copy `.cargo/config.toml` into your repository. It sets the CPU target (`x86-64-v3`). Cargo reads that
file only from the folder where you build and its parents. Without it the engine works, but it can be
slower than in the benchmark.

**A program that is not in Rust** can use files: write a JSON array of strategies, then use
`fvbe run --data candles.csv --strategies strategies.json`. The command prints a table for people. It has no
JSON output and no windows, so for a real search a small Rust program around the library is better.

## What a strategy is

A `Strategy` has a `name` and the rules of `long`, `short` or both. Each side has:

- `entry`: a rule. Necessary.
- `exit`: a rule. Optional.
- `stop` and `target`: a distance in percent or in ATR. Optional.

A rule is `all` of some rules, `any` of some rules, or one comparison (`is`) of two operands with `above`,
`below`, `crosses_above` or `crosses_below`. An operand is a price, a constant or an indicator.

- The Rust types: [`strategy.rs`](../crates/fvbe-engine/src/strategy.rs).
- The JSON format, with an example: SPEC section 8. A file is an array of these objects.
- The indicators and their formulas: SPEC section 6.

```rust
use fvbe_engine::{Indicator, Level, Op, Operand, Rule, SideRules, Strategy};

let ema = |period| Operand::Indicator(Indicator::Ema { period });
let strategy = Strategy {
    name: "EMA cross".into(),
    long: Some(SideRules {
        entry: Rule::Is(ema(20), Op::CrossesAbove, ema(50)),
        exit: Some(Rule::Is(ema(20), Op::CrossesBelow, ema(50))),
        stop: Some(Level::Atr { period: 14, mult: 2.0 }),
        target: None,
    }),
    short: None,
};
strategy.validate()?;
```

## Which function to call

| Need | Function | Result |
|---|---|---|
| Score many strategies on all the candles | `run_batch` | `[strategy]` → `Metrics` |
| Score many strategies on several periods | `run_batch_windows` | `[strategy][window]` → `Metrics` |
| Trades and equity of many strategies | `run_batch_details` | `[strategy]` → the value that your `map` returns |
| Trades and equity of one strategy | `run_detail`, `run_detail_window` | `Detail` |

The signatures are in SPEC section 7. For all the batch functions:

- The results have the order of the input. They do not depend on the number of threads.
- **One invalid strategy is an error for the whole batch.** Call `Strategy::validate` on each one first.
- Each distinct indicator is calculated once for the batch. Periods from a short fixed list are much faster
  than free integers. One large batch is faster than many small ones.
- Use a new `Control` for each batch. `done()` gives the progress and `cancel()` stops the batch from another
  thread. Neither goes back to its start value.
- They use the current rayon thread pool. To limit the threads, call them inside `ThreadPool::install`.
- `run_batch_details` runs `map` in parallel. Make each equity curve small in `map`, for example one value for
  each day: the curves of many strategies do not fit in memory.

## What the backtester guarantees

Do not build these again. The tests prove them.

- A rule at candle `t` reads candles `0..=t` and fills at the open of `t+1`. There is no look-ahead.
- If the stop and the target are in the same candle, the stop is first. A gap past a level fills at the open.
- An indicator in its warm-up is NaN, and a condition on NaN is false. For this reason there is no `not`.
- `Candles::new` refuses invalid prices and times that do not increase. The time is the **open** time.
- A slow reference engine, with no shared code, gives the same results as the fast engine.

## What the search must check

`Strategy::validate` checks the structure: periods, levels, empty groups, a maximum of 16 rule levels, and at
least one way out for each side. It does **not** check if a comparison makes sense. The engine runs
`rsi(14) below close` without an error. These comparisons make sense:

| Left | Compare with |
|---|---|
| Open, high, low, close, SMA, EMA, Bollinger, Donchian | Another one of this row. Not a constant: the price level changes with time |
| `rsi`, `stoch_k` | A constant from 0 to 100 |
| `roc` | A constant in percent, or another `roc` |
| `macd_line` | `macd_signal` with the same fast and slow periods, or the constant 0 |
| `volume` | `volume_sma` |
| `atr` | Another `atr`. Not a constant: it is in price units |

- `donchian_high` and `donchian_low` do not include the current candle, so `close above donchian_high` is a
  valid breakout.
- The engine also accepts comparisons that are always true or never true, for example `high above low`.
- A side with only an exit rule or a target is valid, so a stop is not mandatory.
- If the data has no volume, it is 0 and volume rules mean nothing. `Strategy::uses_volume` finds them.
- `name` does not change a result. Ignore it when you look for duplicates.
- `random::strategies(count, seed)` makes valid strategies that obey the table. Use it as a first set or as a
  baseline. Some of them have no stop, and some use the volume.

## Periods and unseen data

Give all the candles and one index range `s..e` for each period. The full rules are in SPEC section 9.

- Each window is a separate simulation with its own capital. An open trade closes at the end of its window, so
  no trade is in two windows.
- The indicators use the candles before the window, so a strategy can trade from the start of the window. Only
  the start of the full history has a warm-up (SPEC section 6, column "First value").
- Candles after a window do not change its result.
- Do not cut the candles into one `Candles` for each period: each piece has a new warm-up. On daily gold
  candles this lost 19.9 % of the trades.
- For a final test, keep the last candles out of the search and use them one time, as the example does.

## Read the results

| Field of `Metrics` | Note |
|---|---|
| `sharpe` | Annualized. `None` if the equity does not change: this is not 0 |
| `profit_factor` | `None` with no losing trade, **also** with no trades. Look at `trades` to know which. The app and the CLI rank the first case as infinity |
| `win_rate` | From 0 to 1. `None` with no trades |
| `max_drawdown_pct` | A ratio: 0.2 is 20 %. It can be more than 1, because the trade value is fixed |
| `trades` | Check a minimum before you use the other fields |

For any other measure (exposure, daily returns, correlation between strategies), use the trades and the equity
of `Detail`. `equity[0]` is the first candle of the window. The trade indexes point into all the candles.

## Costs

All the costs are in `Config`. The formulas are in SPEC section 4.

| Field | Unit | Default |
|---|---|---|
| `fee_bps`, `slippage_bps` | Basis points, on **each** fill | 5 and 2: about 14 for a full trade |
| `spread` | Full spread in price units. Each fill pays half | 0 |
| `commission_per_unit` | Cash for one unit, on each fill | 0 |
| `swap_long`, `swap_short` | Cash for one unit and one night. Negative is a cost | 0 |

- Set them for your instrument. For a broker with a spread and a commission, set `fee_bps` to 0. Do not add
  the spread to `slippage_bps`.
- The candle prices must be the middle price. If the data has bid prices, add half the spread first.
- One unit is one unit of the price. For gold it is one ounce: a commission of 7 for each fill of a lot of 100
  ounces is `commission_per_unit = 0.07`.
- A spread that makes a sell fill at 0 or less is an error for the whole call.
- A swap needs `candles.with_nights(nights)`. Calculate `nights` from the rules of the broker: the hour of the
  roll, daylight saving time and the triple day.

## See the results in the app

Write the strategies as a JSON array, as the example does. The desktop app opens this file in **Setup**. Use
the same candles and costs as the search. The app tests all the candles as one period and has no fields for the
spread, the commission and the swap, so its numbers can differ from the numbers of your windows.

## Not modelled

- Several instruments, position sizing, a reversal of an open position, partial fills.
- Limit orders in a queue: a target fills when the price touches it. Test also with higher costs.
- Swap rates or a spread that change with time. Use the worst value, or one run for each period.
- A maximum holding time, a session filter, an extra candle of delay, values of earlier candles (lag),
  arithmetic between indicators.

To add a trading rule, change SPEC, the fast engine **and** the reference engine together. If you do not, the
equivalence tests lose their meaning. Correct this file in the same commit.
