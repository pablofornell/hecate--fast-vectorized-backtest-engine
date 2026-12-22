# Requirements from TQuimera

## Request 3: details of many strategies with shared indicators (speed, no change in results)

**Problem.** TQuimera needs the equity of each good candidate in each training period, to refuse near copies. It calls
`run_detail_window` one time for each strategy and window. Each call calculates all the indicators of the strategy again on all
the candles, and reserves new memory for them. With 6 windows, the same work is done 6 times or more.

**Measured** on the build node (3 CPUs, 1-hour gold, 36,870 candles, 6 windows, 20,000 tested strategies, 4,187 candidates):

| | Time for the details | Complete evolution run |
|---|---|---|
| Now, `run_detail_window` in a loop | 18.0 s | 28 s |
| Prototype with shared indicators | 1.2 s | 11 s |

The result files were identical byte for byte. For comparison, `run_batch_windows` for all 20,000 strategies takes 3.1 s.

**Proposed function**

```rust
/// The same simulation as `run_detail_window` for each strategy and window, with the shared indicators of a batch.
/// `map` gets the index of the strategy and its details, one for each window in order. It runs in parallel. Only
/// its results stay in memory. The results are in the order of the strategies.
pub fn run_batch_details<T: Send>(
    candles: &Candles,
    strategies: &[Strategy],
    windows: &[Range<usize>],
    config: &Config,
    control: &Control,
    map: impl Fn(usize, Vec<Detail>) -> T + Sync,
) -> Result<Vec<T>, Error>;
```

**Why `map`:** the equity curves are large. With 1-minute candles, 200 strategies need about 3.5 GB for them. TQuimera changes
each one to a short daily series, so the curves do not have to stay in memory.

**Hint:** the private function `batch` in `engine.rs` already does the groups, the memory limit, the shared indicators and the
parallel loop. The prototype only calls `simulate` with a `Record` for each window inside it; `run_detail_window` can use the same code.

**Acceptance**

1. For random strategies, windows and costs (also swap), each `Detail` is equal, bit for bit, to `run_detail_window`.
2. The same checks and errors as `run_batch_windows`: windows, configuration, memory limit, cancel.
3. The result does not depend on the number of threads or of groups (test it with a small `max_indicator_bytes`).
4. The existing functions give the same results as before.
