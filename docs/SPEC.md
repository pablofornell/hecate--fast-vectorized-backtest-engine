# FVBE specification

This file is the contract. The fast engine and the reference backtester both follow it.
Sections 1 to 5 describe a run on all `n` candles. Section 9 says what changes in a trading window.
The data types are in `crates/fvbe-engine/src`.

## 1. Signals

- `n` candles, index `t` from 0 to `n-1`. A rule at `t` uses only candles `0..=t`.
- An indicator with no value yet (warm-up) is NaN. A condition with a NaN operand is false.
- Two values are **equal** if `|a - b| <= 5e-10 * (|a| + |b|)`. In this section, `>`, `<`, `>=` and `<=`
  all use this equality: `a > b` means "more, and not equal". Reason: a moving average can be equal to a
  price in mathematics and differ in the last bit in the computer. This must not make a signal.
  Stops and targets use their own margin (section 2).
- Limit: the equality is relative to the two values. Near 0 it is very small, so a value that is 0 in
  mathematics must be calculated as exactly 0 (see `macd_line`).
- `a above b`: `a[t] > b[t]`. `a below b`: `a[t] < b[t]`.
- `a crosses_above b`: `a[t-1] <= b[t-1]` and `a[t] > b[t]`. `crosses_below`: `a[t-1] >= b[t-1]` and
  `a[t] < b[t]`. All four values must exist. At `t = 0` it is false.
- `all` = AND of its rules. `any` = OR of its rules.

## 2. Order of events in candle `t`

0. **Swap.** A position that is open at the close of `t-1` gets the swap of the nights between `t-1` and
   `t` (section 4), before any exit in candle `t`.
1. **Open.** An entry or exit decided at the close of `t-1` is filled at `open[t]`.
   - Position open and its exit rule was true at `t-1`: exit at the open, reason `signal`.
   - No position at the close of `t-1` and one entry rule was true at `t-1`: enter at the open.
2. **During the candle** (also in the entry candle), if a position is open. The user confirmed this order:
   1. **Open past a level** (a gap). Long: `open <= stop` → stop at `open`; else `open >= target` → target
      at `open`. Short: `open >= stop` → stop at `open`; else `open <= target` → target at `open`.
      At the open the order is known: an order that the open fills is filled first.
   2. **Inside the candle** the order of the prices is unknown, so the stop is first.
      Long: stop if `low <= stop`, at `stop`; else target if `high >= target`, at `target`.
      Short: stop if `high >= stop`, at `stop`; else target if `low <= target`, at `target`.
   - "Touch" uses a margin of `1e-9` for rounding: a long stop is touched if `low <= stop * (1 + 1e-9)`, a
     long target if `high >= target * (1 - 1e-9)`; the short levels are the mirror. Reason: a level such as
     5 % below 12.60 is 11.97 in mathematics, but 11.969999999999999 in the computer, and a low of 11.97
     must touch it. The same margin applies to the gap test at the open (`open <= stop * (1 + 1e-9)` for a
     long stop, and so on). The fill price is still the level (or the open, in a gap).
3. **Close.** The rules are evaluated for the next open.
4. If `t = n-1` and a position is open: exit at `close[t]`, reason `end_of_data`.

Consequences:

- An entry signal counts only if there is no position at the close of its candle. After a `signal`
  exit at the open of `t`, the earliest new signal is at the close of `t`, and the entry is at `t+1`.
  After a stop or target in candle `t`, the same applies.
- An exit rule that is true at `t-1` when the position does not exist yet has no effect: the first
  candle whose close can give an exit signal is the entry candle.
- Long and short entry true on the same candle: no trade.
- A signal at `t = n-1` has no next open: no trade.

## 3. Stop and target levels

- Base = `open[entry_index]` (market price, no slippage and no spread).
- Distance: `percent` = `base * value / 100`. `atr` = `mult * ATR(period)` at the signal candle
  (`entry_index - 1`).
- If a level uses an ATR that is NaN at the signal candle, the entry does not occur.
- Long: `stop = base - distance`, `target = base + distance`. Short: the mirror.
- The levels are fixed for the life of the trade. A level of 0 or less can never be hit.

## 4. Fills and costs

- `slip = slippage_bps / 10000`, `fee = fee_bps / 10000`.
- The candle prices are the middle price. `spread` is the full spread, in price units.
- A buy (long entry, short exit) fills at `market * (1 + slip) + spread / 2`. A sell fills at
  `market * (1 - slip) - spread / 2`. This applies to all exits, also targets and `end_of_data`.
  Stops and targets are touched by the candle prices, without the spread.
- `initial_capital` and `trade_value` must be from `1e-6` to `1e15`. Outside these limits the metrics can
  overflow to infinity, so the engine gives a configuration error.
- `units = trade_value / entry_fill`.
- Fee of each fill = `units * fill * fee + units * commission_per_unit`.
- **Swap.** `nights[t]` is the number of swap nights between candle `t-1` and candle `t`, usually 0, 1 or 3.
  The caller calculates it (`Candles::with_nights`), because the hour of the roll and the triple day are rules
  of the broker. `nights[0]` must be 0. The rate is `swap_long` or `swap_short`: cash for one unit and one
  night, negative is a cost.
  - A position that is open at the close of `t-1` gets `units * rate * nights[t]` at the open of `t`, also if
    it exits in candle `t`. A position that enters at the open of `t` does not.
  - `swap` of a trade = `units * rate * (nights[entry_index+1] + ... + nights[exit_index])`.
- `gross = units * (exit_fill - entry_fill)` for long, negated for short.
- `profit = gross - entry_fee - exit_fee + swap`.
- Checks, each one a configuration error:
  - `spread` and `commission_per_unit` are from 0 to `1e15`. The swaps are from `-1e15` to `1e15`.
  - A swap that is not 0 needs the `nights` of the candles.
  - A sell fill must be more than 0: `spread / 2 < lowest low * (1 - slip)`. The lowest low is the one of the
    candles of the run (in a window, only the candles of the window). One bad window is an error for the whole call.

## 5. Equity and metrics

- `equity[t]` at the close of `t` = `initial_capital` + profit of closed trades + open result.
  Open result = `units * (close[t] - entry_fill) * direction - entry_fee` + the swap up to `t`.
- `net_profit` = sum of `profit`.
- Drawdown: the peak starts at `initial_capital`. `max_drawdown` = max of `peak - equity[t]`.
  `max_drawdown_pct` = max of `(peak - equity[t]) / peak`. The two maxima can be at different candles.
- Sharpe: `d[0] = equity[0] - initial_capital`, `d[t] = equity[t] - equity[t-1]`, over all `n` candles.
  `mean / population_std * sqrt(candles.per_year())`. The capital is constant, so it cancels out.
  `None` if all `d` are 0.
- `profit_factor` = sum of positive profits / absolute sum of negative profits. `None` if no trade
  has a negative profit.
- `win_rate` = trades with `profit > 0` / trades. `None` if there are no trades.

## 6. Indicators

`p` = period. "First value" is the first index that is not NaN.

| Indicator | Formula | First value |
|---|---|---|
| `sma` | mean of `close[t-p+1..=t]` | `p-1` |
| `volume_sma` | mean of `volume[t-p+1..=t]` | `p-1` |
| `ema` | seed at `p-1` = SMA of the first `p` closes, then `e = e_prev + k*(close - e_prev)`, `k = 2/(p+1)` | `p-1` |
| `rsi` | Wilder. Seed = mean gain and mean loss of the first `p` changes (`close[1]-close[0]` ...), then `avg = (avg*(p-1) + x)/p`. `100*gain/(gain+loss)`; 50 if both are 0 | `p` |
| `atr` | Wilder. `tr[0] = high-low`; then `max(high-low, abs(high-prev_close), abs(low-prev_close))`. Seed = mean of `tr[0..p]`, then `(atr*(p-1) + tr)/p` | `p-1` |
| `roc` | `100*(close[t]/close[t-p] - 1)` | `p` |
| `stoch_k` | `100*(close - LL)/(HH - LL)`, `HH`/`LL` = highest high / lowest low of `t-p+1..=t`; 50 if `HH == LL` | `p-1` |
| `bollinger_upper/lower` | `SMA(p) +/- mult * population std` of the closes of the window | `p-1` |
| `macd_line` | `EMA(fast) - EMA(slow)`; exactly 0 when the two EMAs are equal by the rule of section 1 | `slow-1` |
| `macd_signal` | EMA(`signal`) of the MACD line; seed = mean of its first `signal` values | `slow+signal-2` |
| `donchian_high/low` | highest high / lowest low of `t-p..t`, the current candle is **not** included | `p` |

Numeric equality, so that flat prices give no false signals from rounding:

- When all the closes of a window are equal, `sma` and both Bollinger bands (std = 0) are exactly that
  value.
- `ema`: the seed follows the `sma` rule. After the seed, always the plain formula, with no equality test:
  a close that is exactly equal to the EMA then leaves it unchanged by itself. With `p = 1`, the EMA is
  exactly its input. The EMA of `macd_signal` follows the same rule.

## 7. Public engine API

```rust
pub fn run_batch(candles: &Candles, strategies: &[Strategy], config: &Config, control: &Control)
    -> Result<Vec<Metrics>, Error>;        // same order as the input
pub fn run_detail(candles: &Candles, strategy: &Strategy, config: &Config) -> Result<Detail, Error>;

// One result per strategy and per window: result[strategy][window]. Each indicator is calculated once for
// all the windows. `Control::done()` counts strategies, not windows.
pub fn run_batch_windows(candles: &Candles, strategies: &[Strategy], windows: &[Range<usize>],
    config: &Config, control: &Control) -> Result<Vec<Vec<Metrics>>, Error>;
pub fn run_detail_window(candles: &Candles, strategy: &Strategy, window: Range<usize>, config: &Config)
    -> Result<Detail, Error>;

// The Detail of run_detail_window for each strategy and window, with the shared indicators, the checks and the
// Control of run_batch_windows. `map` gets the index of the strategy and its details, one for each window in
// order. It runs in parallel. Only its results stay in memory; they are in the order of the strategies.
pub fn run_batch_details<T: Send>(candles: &Candles, strategies: &[Strategy], windows: &[Range<usize>],
    config: &Config, control: &Control, map: impl Fn(usize, Vec<Detail>) -> T + Sync) -> Result<Vec<T>, Error>;

// Optional column for the swap. An error if the length is not the number of candles or nights[0] is not 0.
impl Candles { pub fn with_nights(self, nights: Vec<u8>) -> Result<Self, Error>; }

pub struct Control { /* done: AtomicUsize, cancel: AtomicBool, max_indicator_bytes */ }
// A batch whose indicators need more than max_indicator_bytes runs in groups of strategies, one group after
// the other. Only one strategy that needs more than the limit alone gives Error::Memory.
// Control::default(), .done(), .cancel(); shared by reference between threads.

pub mod random  { pub fn strategies(count: usize, seed: u64) -> Vec<Strategy>; }
pub mod data    { pub fn synthetic(count: usize, seed: u64) -> Candles;
                  pub fn read_csv(reader: impl std::io::Read) -> Result<Candles, Error>;
                  pub fn write_csv(candles: &Candles, writer: impl std::io::Write) -> std::io::Result<()>; }
```

## 8. Strategy example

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

## 9. Trading windows

A window `s..e` is the candles `s` to `e-1`. A run on all the candles is the window `0..n`.

- **Indicators** use all the candles from index 0, not from `s`. A window that starts late has no warm-up.
- Each window is a separate simulation. It starts with `initial_capital` and no position.
- The first candle that can give a signal is `s`, so the first possible entry is `open[s+1]`. A cross at `s`
  reads candle `s-1`, if it exists. An ATR level reads the ATR of the signal candle.
- The last candle that can give a signal is `e-2`. In sections 2 and 5, `e-1` takes the place of `n-1`: a
  position that is open at `e-1` exits at `close[e-1]`, reason `end_of_data`. No trade goes out of the window,
  and the candles and nights from `e` onward have no effect.
- The metrics use only the candles of the window. In Sharpe, `n` is the window length `e - s`,
  `d[0] = equity[s] - initial_capital`, and the candles per year come from the times of the window:
  `(e - s - 1) * year / (time[e-1] - time[s])`.
- In `Detail`, the trade indexes point into all the candles. `equity` has `e - s` values, and `equity[0]` is
  candle `s`.
- Windows can be in any order and can overlap. A window with fewer than 2 candles, a window with `e > n`, and
  an empty list of windows are errors (`Error::Window`).
