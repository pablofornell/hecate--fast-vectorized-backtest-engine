use crate::indicators::{groups, Indicators};
use crate::simulate::{simulate, Discard, Sink};
use crate::{Candles, Config, Control, Detail, Error, Metrics, Strategy, Trade};
use rayon::prelude::*;

/// Tests many strategies on the same candles. The results have the order of
/// the input and do not depend on the number of threads.
pub fn run_batch(
    candles: &Candles,
    strategies: &[Strategy],
    config: &Config,
    control: &Control,
) -> Result<Vec<Metrics>, Error> {
    config.validate()?;
    strategies.iter().try_for_each(Strategy::validate)?;
    let mut results = Vec::with_capacity(strategies.len());
    for range in groups(strategies, candles.len(), control.max_indicator_bytes)? {
        let group = &strategies[range];
        let indicators = Indicators::compute(candles, group, control)?;
        let metrics = group
            .par_iter()
            .map(|strategy| {
                if control.is_cancelled() {
                    return Err(Error::Cancelled);
                }
                let metrics = simulate(candles, strategy, &indicators, config, &mut Discard);
                control.finish_one();
                Ok(metrics)
            })
            .collect::<Result<Vec<_>, _>>()?;
        results.extend(metrics);
    }
    if control.is_cancelled() {
        return Err(Error::Cancelled);
    }
    Ok(results)
}

/// The same simulation as [`run_batch`] for one strategy, with its trades and
/// its equity curve.
pub fn run_detail(
    candles: &Candles,
    strategy: &Strategy,
    config: &Config,
) -> Result<Detail, Error> {
    config.validate()?;
    strategy.validate()?;
    let strategies = std::slice::from_ref(strategy);
    groups(
        strategies,
        candles.len(),
        Control::default().max_indicator_bytes,
    )?;
    let indicators = Indicators::compute(candles, strategies, &Control::default())?;
    let mut record = Record {
        trades: Vec::new(),
        equity: Vec::with_capacity(candles.len()),
        last: config.initial_capital,
    };
    let metrics = simulate(candles, strategy, &indicators, config, &mut record);
    record.equity.resize(candles.len(), record.last);
    Ok(Detail {
        metrics,
        trades: record.trades,
        equity: record.equity,
    })
}

struct Record {
    trades: Vec<Trade>,
    equity: Vec<f64>,
    last: f64,
}

impl Sink for Record {
    fn equity(&mut self, t: usize, equity: f64) {
        // The simulation jumps over the candles without a position.
        self.equity.resize(t, self.last);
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
