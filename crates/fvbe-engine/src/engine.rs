use crate::indicators::{groups, Indicators};
use crate::simulate::{simulate, Discard, Sink};
use crate::{Candles, Config, Control, Detail, Error, Metrics, Strategy, Trade};
use rayon::prelude::*;
use std::ops::Range;

/// Tests many strategies on the same candles. The results have the order of
/// the input and do not depend on the number of threads.
pub fn run_batch(
    candles: &Candles,
    strategies: &[Strategy],
    config: &Config,
    control: &Control,
) -> Result<Vec<Metrics>, Error> {
    let all = 0..candles.len();
    batch(
        candles,
        strategies,
        std::slice::from_ref(&all),
        config,
        control,
        |_, strategy, indicators| {
            simulate(
                candles,
                all.clone(),
                strategy,
                indicators,
                config,
                &mut Discard,
            )
        },
    )
}

/// Tests each strategy in each window of the candles: `result[strategy][window]`.
/// The indicators use all the candles from index 0, but each window is a separate
/// simulation, with its own capital and metrics (SPEC section 9).
pub fn run_batch_windows(
    candles: &Candles,
    strategies: &[Strategy],
    windows: &[Range<usize>],
    config: &Config,
    control: &Control,
) -> Result<Vec<Vec<Metrics>>, Error> {
    check_windows(candles, windows)?;
    batch(
        candles,
        strategies,
        windows,
        config,
        control,
        |_, strategy, indicators| {
            windows
                .iter()
                .map(|w| {
                    simulate(
                        candles,
                        w.clone(),
                        strategy,
                        indicators,
                        config,
                        &mut Discard,
                    )
                })
                .collect()
        },
    )
}

/// The same simulation as [`run_detail_window`] for each strategy and window, with the
/// shared indicators of a batch. `map` gets the index of the strategy and its details, one
/// for each window in order. It runs in parallel, and only its results stay in memory: the
/// equity curves of many strategies are large. The results have the order of the strategies.
pub fn run_batch_details<T: Send>(
    candles: &Candles,
    strategies: &[Strategy],
    windows: &[Range<usize>],
    config: &Config,
    control: &Control,
    map: impl Fn(usize, Vec<Detail>) -> T + Sync,
) -> Result<Vec<T>, Error> {
    check_windows(candles, windows)?;
    batch(
        candles,
        strategies,
        windows,
        config,
        control,
        |i, strategy, indicators| {
            let details = windows
                .iter()
                .map(|w| detail(candles, w.clone(), strategy, indicators, config))
                .collect();
            map(i, details)
        },
    )
}

/// Calculates the indicators and calls `run` one time for each strategy, with its index in
/// `strategies`.
fn batch<T: Send>(
    candles: &Candles,
    strategies: &[Strategy],
    windows: &[Range<usize>],
    config: &Config,
    control: &Control,
    run: impl Fn(usize, &Strategy, &Indicators) -> T + Sync,
) -> Result<Vec<T>, Error> {
    check_config(candles, windows, config)?;
    strategies.iter().try_for_each(Strategy::validate)?;
    let mut results = Vec::with_capacity(strategies.len());
    for range in groups(strategies, candles.len(), control.max_indicator_bytes)? {
        let first = range.start;
        let group = &strategies[range];
        let indicators = Indicators::compute(candles, group, control)?;
        let group_results = group
            .par_iter()
            .enumerate()
            .map(|(i, strategy)| {
                if control.is_cancelled() {
                    return Err(Error::Cancelled);
                }
                let result = run(first + i, strategy, &indicators);
                control.finish_one();
                Ok(result)
            })
            .collect::<Result<Vec<_>, _>>()?;
        results.extend(group_results);
    }
    if control.is_cancelled() {
        return Err(Error::Cancelled);
    }
    Ok(results)
}

/// The checks of the configuration, also the ones that need the candles. Only the
/// candles of the windows count: a later candle must not change the result.
fn check_config(candles: &Candles, windows: &[Range<usize>], config: &Config) -> Result<(), Error> {
    config.validate()?;
    if (config.swap_long != 0.0 || config.swap_short != 0.0) && candles.nights().is_none() {
        return Err(Error::Config(
            "a swap needs the nights of the candles, and there are none".into(),
        ));
    }
    if config.spread > 0.0 {
        for w in windows {
            let low = candles.low()[w.clone()]
                .iter()
                .fold(f64::INFINITY, |a, &b| a.min(b));
            if config.fill(low, -1.0) <= 0.0 {
                return Err(Error::Config(format!(
                    "the spread {} is too large for the lowest price {low}: \
                     a sell would fill at 0 or less",
                    config.spread
                )));
            }
        }
    }
    Ok(())
}

fn check_windows(candles: &Candles, windows: &[Range<usize>]) -> Result<(), Error> {
    if windows.is_empty() {
        return Err(Error::Window("the list of windows is empty".into()));
    }
    windows.iter().try_for_each(|w| check_window(candles, w))
}

fn check_window(candles: &Candles, window: &Range<usize>) -> Result<(), Error> {
    let (Range { start, end }, n) = (window, candles.len());
    if window.len() < 2 {
        let reason = format!("{start}..{end}: at least 2 candles are necessary");
        return Err(Error::Window(reason));
    }
    if *end > n {
        let reason = format!("{start}..{end}: there are only {n} candles");
        return Err(Error::Window(reason));
    }
    Ok(())
}

/// The same simulation as [`run_batch`] for one strategy, with its trades and
/// its equity curve.
pub fn run_detail(
    candles: &Candles,
    strategy: &Strategy,
    config: &Config,
) -> Result<Detail, Error> {
    run_detail_window(candles, strategy, 0..candles.len(), config)
}

/// The same simulation as [`run_batch_windows`] for one strategy and one window.
/// The trade indexes point into all the `candles`; `equity[0]` is the first
/// candle of the window.
pub fn run_detail_window(
    candles: &Candles,
    strategy: &Strategy,
    window: Range<usize>,
    config: &Config,
) -> Result<Detail, Error> {
    check_window(candles, &window)?;
    check_config(candles, std::slice::from_ref(&window), config)?;
    strategy.validate()?;
    let strategies = std::slice::from_ref(strategy);
    groups(
        strategies,
        candles.len(),
        Control::default().max_indicator_bytes,
    )?;
    let indicators = Indicators::compute(candles, strategies, &Control::default())?;
    Ok(detail(candles, window, strategy, &indicators, config))
}

/// One simulation that keeps its trades and its equity curve.
fn detail(
    candles: &Candles,
    window: Range<usize>,
    strategy: &Strategy,
    indicators: &Indicators,
    config: &Config,
) -> Detail {
    let mut record = Record {
        start: window.start,
        trades: Vec::new(),
        equity: Vec::with_capacity(window.len()),
        last: config.initial_capital,
    };
    let length = window.len();
    let metrics = simulate(candles, window, strategy, indicators, config, &mut record);
    record.equity.resize(length, record.last);
    Detail {
        metrics,
        trades: record.trades,
        equity: record.equity,
    }
}

struct Record {
    /// First candle of the window.
    start: usize,
    trades: Vec<Trade>,
    equity: Vec<f64>,
    last: f64,
}

impl Sink for Record {
    fn equity(&mut self, t: usize, equity: f64) {
        // The simulation jumps over the candles without a position.
        self.equity.resize(t - self.start, self.last);
        self.equity.push(equity);
        self.last = equity;
    }
    fn trade(&mut self, trade: Trade) {
        self.trades.push(trade);
    }
}

#[cfg(test)]
#[path = "engine_tests.rs"]
mod tests;
