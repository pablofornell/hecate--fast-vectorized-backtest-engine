# FVBE: fast vectorized backtest engine

FVBE tests thousands of trading strategies on OHLCV candles in a few seconds. It has two parts:

- **The engine** (`crates/fvbe-engine`): a Rust library that runs on all CPU cores. It does not need
  the app.
- **The desktop app** (`app/`): a Tauri 2 app to load data, generate strategies, run them, and
  then sort, filter and open the results.

Strategies are data (JSON), not code, so a program can make them. To connect a search engine (for example
a genetic algorithm), start with [docs/INTEGRATION.md](docs/INTEGRATION.md).

## What it does

- **Trading model:**
  - One instrument and one position at a time, long or short.
  - Each trade uses the same cash value.
  - A signal on a candle fills at the open of the next candle.
  - Costs: fee and slippage in basis points, a fixed spread, a commission per unit and an overnight swap.
  - Stop loss and take profit (percent or ATR). If the stop and the target are in the same candle,
    the stop is first. A gap past a level fills at the open.
  - An opposite signal while a trade is open has no effect.
  - A trade that is open at the end closes at the last close.
  - All the rules, with the exact order of events, are in [docs/SPEC.md](docs/SPEC.md).
- **Indicators:** SMA, EMA, RSI, ATR, ROC, Stochastic %K, Bollinger bands, MACD line and signal,
  Donchian high and low, volume SMA. Rules combine them with `above`, `below`, `crosses_above`,
  `crosses_below`, `all` and `any`.
- **Trading windows:** one run can test each strategy on many periods, for example one per year. The
  indicators use all the earlier candles, so only the start of the full history has a warm-up.
- **Metrics:** net profit, max drawdown (cash and ratio), Sharpe (yearly, from candle returns), profit
  factor, win rate, number of trades.
- **Speed:**
  - Each distinct indicator is calculated once for all strategies.
  - Rules become bit masks, 64 candles per word.
  - The simulation jumps from signal to signal.
  - A batch keeps only the metrics. The trades and the equity curve are calculated again only when
    you open a strategy.

## Measured speed

The target was 10,000 strategies × 100,000 candles in less than 5 s on an 8-core CPU. The machine was
an AMD Ryzen 7 4800H (8 cores, 16 threads), and other programs were busy during the runs.

| Where | 10,000 × 100,000 | Peak memory |
|---|---|---|
| Engine, `fvbe bench`, 16 threads, median of 5 runs | **2.09 s** (4,777 strategies/s) | 113 MiB |
| Engine, 8 threads, median of 5 runs | 2.19 s | 101 MiB |
| Desktop app, release build, 6 runs (time shown in the status bar) | 2.44 to 2.59 s | 331 MiB for the app process, 1.2 GiB with the WebKit processes |

One thread needs about 1.15 ms for one strategy on 100,000 candles. In the app, 10,000 strategies on
300,000 candles took 8.85 s. The full benchmark is in
[docs/BENCHMARK.md](docs/BENCHMARK.md).

## How correctness is proved

Correctness was proved before speed was measured.

- **Reference backtester** (`crates/fvbe-reference`): a slow, simple implementation. It shares no
  code with the fast engine, only the types. It does one loop per candle, in the order SPEC gives.
- **Equivalence tests** (`crates/fvbe-reference/tests/equivalence.rs`): the fast engine and the
  reference give the same trades and metrics. The tests cover more than 30,000 random strategies and
  more than 870,000 trades.
- **Look-ahead tests** (`tests/lookahead.rs`): each strategy runs again on data where all candles
  after a point are changed. The trades before that point must not change. Five intentionally
  wrong runners (they read future data) make the test fail. This proves that the test can find a
  look-ahead.
- **Window tests** (`tests/windows.rs`): the fast engine and the reference agree in random trading
  windows. The candles after a window do not change its result. A strategy without indicators gives
  the same result in a window and on the cut candles.
- **Cost tests** (`tests/costs.rs`): hand-made trades with a spread, a commission and a swap, on both
  engines.
- **Scenario tests** (`tests/scenarios.rs`): hand-made cases for each rule, for example a gap past
  the stop, the stop and the target in one candle, fees, an open trade at the end.

## Repository layout

| Path | Contents |
|---|---|
| `crates/fvbe-engine` | The library: candles, strategies, indicators, signals, simulation, metrics, CSV, random strategies, synthetic data |
| `crates/fvbe-reference` | The slow reference backtester and the proof tests |
| `crates/fvbe-cli` | The `fvbe` command-line tool |
| `app/src-tauri` | The Tauri backend: 13 commands around the engine |
| `app/src` | The SolidJS frontend, built on the Helios components (see `app/src/ui/SOURCE.md`) |
| `docs/SPEC.md` | The trading rules and formulas: the contract of both backtesters |
| `docs/INTEGRATION.md` | How to connect a program that makes strategies, with a complete example |
| `docs/APP-API.md` | The contract between the app backend and the frontend |
| `docs/BENCHMARK.md` | Measured speed |

## Requirements

- Rust 1.88 or newer, stable (edition 2021). The desktop app needs 1.94 or newer.
- An x86-64 CPU with AVX2 (`x86-64-v3`). `.cargo/config.toml` sets this target. For an older CPU,
  remove that file.
- For the app: Node 20 or newer, pnpm, and the Tauri 2 system packages. On Debian or Ubuntu this is
  `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `librsvg2-dev` and `build-essential`. See the
  [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

## Use the command-line tool

```sh
cargo build --release -p fvbe-cli

# Time the engine (default 10,000 strategies x 100,000 candles, 5 runs).
./target/release/fvbe bench --runs 5

# Make data and strategies, then run them and show the 20 best by Sharpe.
./target/release/fvbe generate-data --out candles.csv --candles 100000 --seed 1
./target/release/fvbe generate-strategies --out strategies.json --count 10000 --seed 1
./target/release/fvbe run --data candles.csv --strategies strategies.json --sort sharpe --top 20
```

Use `fvbe <command> --help` to see all options. `run --config file.json` sets the costs and the
account. The JSON can have any of `initial_capital`, `trade_value`, `fee_bps`, `slippage_bps`, `spread` and
`commission_per_unit`. The defaults are 10,000, 10,000, 5, 2, 0 and 0. The two cash values must be from
0.000001 to 1e15. The overnight swap is only in the library, because a CSV file has no swap nights.
The desktop app has no fields for the spread, the commission and the swap.

**CSV input:**
- The columns are `time,open,high,low,close` and an optional `volume`.
- The time can be Unix seconds, milliseconds, microseconds or nanoseconds, an ISO date, or a
  compact date: `20240131`, `2024013122` (with the hour), or with the minutes and the seconds too.
  One file must use one format.
- The rows can be oldest first or newest first.
- A bad row stops the load with its line number. This includes a row that ends before one of these
  columns, and a quote that is not closed. A field cannot contain a line break.
- An empty `volume` cell is 0. If a file has no volume, `fvbe run` and the app give a warning when
  strategies use the volume.

## Use the library

```rust
use fvbe_engine::{
    data, random, run_batch, run_batch_details, run_batch_windows, run_detail, run_detail_window,
    Config, Control,
};

let candles = data::synthetic(100_000, 1);
let strategies = random::strategies(10_000, 1);
let config = Config::default();
let control = Control::default(); // progress: control.done(); stop: control.cancel()

let metrics = run_batch(&candles, &strategies, &config, &control)?; // one Metrics per strategy
let detail = run_detail(&candles, &strategies[0], &config)?;        // trades and equity curve

// Each strategy in two periods: by_window[strategy][window]. Each period is a separate simulation.
let windows = [0..50_000, 50_000..100_000];
let by_window = run_batch_windows(&candles, &strategies, &windows, &config, &control)?;
let second = run_detail_window(&candles, &strategies[0], 50_000..100_000, &config)?;

// Trades and equity of many strategies, much faster than run_detail_window in a loop. The curves are
// large: keep only what you need from them. Here: the last equity of each window.
let last = run_batch_details(&candles, &strategies, &windows, &config, &control, |_index, details| {
    details.iter().map(|d| d.equity[d.equity.len() - 1]).collect::<Vec<_>>()
})?;
# Ok::<(), fvbe_engine::Error>(())
```

A complete search loop is in
[`search_loop.rs`](crates/fvbe-engine/examples/search_loop.rs). Run it with
`cargo run --release -p fvbe-engine --example search_loop`.

A strategy in JSON:

```json
{
  "name": "Trend with ATR stop",
  "long": {
    "entry": { "all": [
      { "is": [ { "indicator": { "type": "ema", "period": 20 } }, "crosses_above",
                { "indicator": { "type": "ema", "period": 50 } } ] },
      { "is": [ { "indicator": { "type": "rsi", "period": 14 } }, "below", { "value": 70 } ] }
    ] },
    "exit": { "is": [ { "price": "close" }, "below", { "indicator": { "type": "ema", "period": 50 } } ] },
    "stop": { "type": "atr", "period": 14, "mult": 2 },
    "target": { "type": "percent", "value": 4 }
  }
}
```

The full grammar is in [docs/SPEC.md](docs/SPEC.md), section 8. Use `fvbe generate-strategies` to
see more examples.

## Use the desktop app

Build and start the app:

```sh
cd app
pnpm install
pnpm build                        # builds the frontend into app/dist
cd src-tauri
cargo build --release --features tauri/custom-protocol
./target/release/fvbe-app
```

The `tauri/custom-protocol` feature puts the frontend into the binary, so the binary runs alone.
For development, run `pnpm dev` in `app/` and `cargo run` in `app/src-tauri`.

**The workflow:**
1. **Setup:** open a CSV file or make synthetic candles. Then generate random strategies or load a
   JSON file. Set the costs and the account.
2. **Run:** start the batch with Ctrl+Enter. The view shows progress, speed and the time left.
   Ctrl+. cancels. A cancelled run keeps the results of the previous run.
3. **Results:** a virtual table of all strategies.
   - Sort on any column.
   - Filter each metric with a histogram: drag on it or type the bounds.
   - Use the quick filters (for example "PF ≥ 1.5"), the name search and the side filter.
   - The map shows the strategies as points, with the Pareto front.
   - Ctrl+E exports the strategies that pass the filters.
4. **Strategy:** open a row with Enter or a double click. The view shows:
   - the candles with the trade markers;
   - the equity and drawdown curves;
   - the trade list;
   - the rules as a tree, and the JSON.
   N and P step through the trades, and Previous and Next step through the strategies.

Ctrl+K opens the command palette. The help dialog shows all shortcuts. The app has a dark and a light
theme. The minimum window size is 1280×760.

**Browser preview:** `pnpm dev` in `app/`, opened in a normal browser, uses a mock backend with the
same contract. A badge in the status bar shows this. The preview is for design and tests only: its
numbers do not come from the engine.

## Tests

```sh
cargo test --workspace                        # engine, reference and proof tests, CLI
cargo clippy --workspace --all-targets -- -D warnings
(cd app/src-tauri && cargo test)              # app backend
(cd app && pnpm typecheck && pnpm test)       # frontend
```

The last full check passed with these results:

| Part | Tests |
|---|---|
| Engine | 87 |
| Command-line tool | 28 |
| Reference backtester and proof tests | 18 unit, 15 equivalence, 10 look-ahead, 39 scenario, 9 window and 15 cost tests |
| App backend | 30, and 2 ignored timing tests |
| Frontend | 271 |

Clippy and rustfmt gave no warnings.

## Known limits

- There is no order book, no partial fill and no latency. The model has one instrument and one
  position, and the trade size is a fixed cash value. A loss can be larger than the capital, and then
  the drawdown ratio can be more than 100 %.
- CPU only. The data layout (one column per field, flat indicator buffers, bit masks) is ready for a
  GPU, but no GPU code exists.
- A profit factor with trades and no loss has no value in the engine. The app sorts and filters it as
  infinity.
- The synthetic data is a hard test: its volatility regimes and its wide price range give extreme
  results for some strategies.
- Not included: a search engine (see [docs/INTEGRATION.md](docs/INTEGRATION.md)), GPU, live trading.
