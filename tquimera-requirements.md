# Changes that TQuimera needs in this engine

| Request | Status |
|---|---|
| 2. Broker costs: fixed spread, commission per unit, overnight swap | done |
| 1. Trading windows | done in `6936cad` |

# Request 2: broker costs (done)

Written on 2026-12-22 for commit `6936cad`.

`Config` has only `fee_bps` and `slippage_bps`. Brokers charge gold in other ways:

| Cost | Today | Problem |
|---|---|---|
| Spread | not available | It is fixed in price. In basis points it changes with the price: 0.30 USD is 2.5 bps at 1,200 and 0.67 bps at 4,500 |
| Commission per lot | not available | It is cash per ounce, not a share of the value |
| Overnight swap | not available | It depends on the nights in the trade. It changes the equity curve, so drawdown and Sharpe cannot be corrected later |
| Slippage | `slippage_bps` | no change needed |

## Required change

Four new fields in `Config`, all 0 by default, and one optional column in `Candles`:

```rust
pub spread: f64,               // full spread, in price units
pub commission_per_unit: f64,  // cash for one unit, for each fill
pub swap_long: f64,            // cash for one unit and one night; negative is a cost
pub swap_short: f64,

impl Candles {
    /// nights[t]: swap nights between candle t-1 and candle t (0, 1 or 3). nights[0] is 0.
    pub fn with_nights(self, nights: Vec<u8>) -> Result<Self, Error>;
}
```

TQuimera calculates `nights`, because the hour of the roll, daylight saving time and the triple day are rules of the
broker. The engine only adds.

1. **Spread.** The candle prices are the middle price. `slip = slippage_bps / 10000`. A buy fills at
   `market * (1 + slip) + spread / 2`. A sell fills at `market * (1 - slip) - spread / 2`. Stops and targets are touched by
   the candle prices, as today, and their base stays `open[entry_index]`.
2. **Commission.** The fee of each fill is `units * fill * fee + units * commission_per_unit`.
3. **Swap.** A position that is open at the close of `t-1` receives `units * swap * nights[t]` at the open of `t`, also if it
   exits in candle `t`. A position that enters at the open of `t` does not. `equity[t]` includes the swap up to `t`, and
   `profit` includes all of it. `Trade` gets a field `swap`.
4. **Windows.** Only the nights inside the trade count, so a window needs no special rule.
5. **Checks.** All the values are finite. Spread and commission are 0 or more. A swap that is not 0 with no `nights` column is
   an error: it must not be 0 in silence. A sell fill must stay above 0, so `spread / 2` must be less than the lowest low
   after slippage.

## Acceptance tests

- With the four values at 0, all results are the same bits as today.
- Hand-made trades, long and short: spread only, commission only, swap over 1 and 3 nights, exit in the candle of the roll,
  entry in the candle of the roll, stop and target.
- The fast engine and the reference agree on random strategies, costs, nights and windows.
- `run_detail_window` and `run_batch_windows` give the same metrics.
- A change of the candles or nights from `e` onward does not change the window `s..e`.

Change `docs/SPEC.md`, the fast engine and the reference together, and the section "Costs" of `docs/GENETIC-SEARCH.md`.

# Request 1: trading windows (done)

Written on 2026-12-22 for commit `328431c`. TQuimera development is stopped until these changes are ready.

**The strategy format needs no change.** The engine needs one change: **trading windows**.

## The problem

TQuimera scores each strategy on several consecutive periods (one year each by default), and later on the
validation part. Today the only method is to cut the candles and call `run_batch` for each piece. Each
piece then starts with no indicator values, so a strategy with a 200-candle average cannot trade in the
first 200 candles of **every** year.

Measured on XAUUSD, 2,780 strategies from `random::strategies`, 9 yearly periods, default costs.
"Cut" is the method of today. It is compared with a prototype of the windows below.

| Candles | Trades lost by the cut | Lost, longest period 200 | Year changes between profit and loss | Top 100 in common |
|---|---|---|---|---|
| 1 hour | 1.0 % | 1.8 % | 1.6 % | 83 |
| 4 hours | 3.1 % | 5.6 % | 4.2 % | 73 |
| 1 day | 19.9 % | 35.3 % | 13.6 % | 50 |

On daily candles the cut selects different strategies. The error also favors short periods.
TQuimera cannot correct this without its own simulation, and it must not have one.

## Required change

```rust
/// One result per strategy and per window: result[strategy][window].
pub fn run_batch_windows(candles: &Candles, strategies: &[Strategy], windows: &[Range<usize>],
    config: &Config, control: &Control) -> Result<Vec<Vec<Metrics>>, Error>;

/// Trades and equity of one strategy in one window.
pub fn run_detail_window(candles: &Candles, strategy: &Strategy, window: Range<usize>,
    config: &Config) -> Result<Detail, Error>;
```

`run_batch` and `run_detail` keep their signatures and their results. They are the case `0..candles.len()`.

Rules for a window `s..e`:

1. Indicators use all the candles from index 0. Each one is calculated once for all the windows.
2. Each window is a separate simulation. It starts with `initial_capital` and no position.
3. The first candle that can give a signal is `s`, so the first possible entry is the open of `s+1`.
   A cross at `s` reads candle `s-1`, if it exists. An ATR level reads the ATR of the signal candle.
4. The last candle that can give a signal is `e-2`. A position that is open at `e-1` exits at
   `close[e-1]`, reason `end_of_data`. No trade goes out of the window.
5. Metrics use only the candles of the window. In Sharpe, `n` is the window length, `d[0]` is
   `equity[s] - initial_capital`, and `per_year()` uses the times of the window.
6. In `Detail`, the trade indexes point into the full `candles`. `equity` has `e - s` values, and
   `equity[0]` is candle `s`.
7. Windows can be in any order and can overlap. A window with fewer than 2 candles, or one that ends after
   the last candle, is an error. An empty list of windows is an error.
8. `Control` works as today: `done()` counts strategies, not windows, and `cancel()` stops the batch.

## Acceptance tests

- The window `0..n` gives exactly the result of `run_batch` and of `run_detail`.
- For strategies with only `above`/`below` rules on prices and percent levels, a window gives exactly the
  result of `run_batch` on the cut candles.
- The fast engine and the reference backtester agree on random strategies and random windows, with
  borders at, before and after a multiple of 64.
- A change of the candles from `e` onward does not change the result of `s..e`.
- `run_detail_window` gives the same metrics as `run_batch_windows`.
- The results do not depend on the number of threads or on `max_indicator_bytes`.

## Notes for the implementation

- The prototype was small. `simulate` gets the window: it changes the start of the loop, `last_signal`, the end
  in `follow`, and `n` and the time span in `Account::metrics`.
- In `follow`, ignore stop, target and exit-rule bits at or after `e`. Today the last word has no candles after the
  end, but a window can end in the middle of a word.
- Speed of the prototype, 2,780 strategies x 9 years, 3 CPUs, one run: 0.64 s against 0.61 s for the cut
  (1 hour), 0.24 s against 0.34 s (4 hours).
- The prototype passed the existing engine and reference tests. It did not include windows in the reference
  backtester or the new tests above.
- Change `docs/SPEC.md`, the fast engine and the reference together. In `docs/GENETIC-SEARCH.md`, change the
  section "Fitness per sub-period", which describes the cut.

## Not required

TQuimera does not need these for its first version: session filter, maximum holding time, spread as a
parameter, values from earlier candles (lag), arithmetic between indicators.
