# App contract

The Tauri app has a thin backend (`app/src-tauri`, Rust) and a SolidJS frontend (`app/src`).
The commands and types are in `app/src/api/types.ts`. That file is the contract.

## Backend rules

- The backend keeps one data set, one strategy set and the metrics of the last run in memory
  (`tauri::State` with a `Mutex`/`RwLock`). Loading new data or strategies clears the results.
- `run_batch` runs `fvbe_engine::run_batch` in a blocking thread (`tauri::async_runtime::spawn_blocking`),
  sends `run-progress` about 10 times a second, and resolves when done. Only one run at a time:
  a second call while a run is active rejects. `cancel_run` uses `Control::cancel`.
- `query_results` sorts and filters the stored metrics in Rust (10,000 rows take microseconds).
  `null` sorts last in both directions. Ties: by id.
- `open_strategy` calls `fvbe_engine::run_detail` with the config of the last run. Nothing else keeps
  equity curves.
- Errors are strings for people, from `fvbe_engine::Error`'s `Display` or the file error.
- The file dialogs are in the frontend (`@tauri-apps/plugin-dialog`), so the commands get paths.

## Frontend rules

- `app/src/api/client.ts` has one function per command. It uses Tauri `invoke` when the app runs in
  Tauri, and `app/src/api/mock.ts` in a normal browser. The mock is a small JS simulation with the
  same types, so the UI can be designed, tested and screenshotted in a browser without the backend.

## Decided details

These details were open after the first version of the app. The backend (`core.rs`) and the mock
(`app/src/api/sim/query.ts`) both follow them, and tests on both sides check them.

- **Filter bounds** are inclusive: `min <= value <= max`. A missing value (`null`) never passes a
  bounded filter.
- **Profit factor without a loss.** The engine gives `null` for a strategy with trades and no losing
  trade. This is the best case, so sort and filter use `+infinity` for it: it sorts first in a
  descending sort, passes a minimum and fails a maximum. A strategy with no trades keeps `null`.
  The row JSON keeps `null` in both cases; the UI shows `∞` when `trades > 0`.
- **Side filter:** `long` matches every strategy with long rules (long only and both sides),
  `short` the same for short rules, `both` only the strategies with both.
- **Name sort:** without case, then by exact name, then by id.
- **Ratios:** `max_drawdown_pct` and `win_rate` are ratios from 0 to 1, as SPEC section 5 says.
  The UI shows them as percent.
- **Cancel or failure:** a cancelled or failed run keeps no partial results. The results of the
  previous run stay, and `query_results` serves them.
  The UI then shows the previous run again (Results and Strategy stay open) and tells the user in a
  toast. The mock does the same.
- **Histograms:** 40 bins from the minimum to the maximum of the finite values. When all values are
  equal, they go in bin 20. The bins are not clipped, so one very large value (for example a profit
  factor of 300) puts most strategies in the first bins; the typed bounds still work.
- **Trades:** `open_strategy` gives each trade the open times of its entry and exit candles, because
  the frontend has only a window of the candles of a large data set. `gap_exit` is true when a stop or
  a target filled at the open (SPEC section 2). An exit at the open, by a gap or by a signal, does not
  count its candle in "Bars", "Average hold" and "Time in the market".
- **Times:** `get_times` gives the time of every candle as raw bytes (f64, little-endian), not as JSON.
  The equity chart needs them for a data set above 200,000 candles. The frontend asks once for each
  data set, at the same time as the first `open_strategy`.
- **Price decimals:** `priceDecimals` is the number of decimals that shows every price of the data, at
  least 2. For prices with calculation noise the limit is about 8 digits of the lowest price.
- **Zoom:** the window zoom for large screens needs the capability
  `core:webview:allow-set-webview-zoom`.
