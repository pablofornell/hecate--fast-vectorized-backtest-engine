use crate::Error;
use serde::{Deserialize, Serialize};

/// Account and costs. The same for all the strategies of a run.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Config {
    /// Start value of the equity curve, in cash.
    pub initial_capital: f64,
    /// Value of each trade at the entry fill, in cash. No compounding.
    pub trade_value: f64,
    /// Fee of each fill, in basis points of the value of the fill.
    pub fee_bps: f64,
    /// Each fill is worse than the market price by this many basis points.
    pub slippage_bps: f64,
    /// Full spread in price units. The candle prices are the middle: each fill
    /// is worse by half of it.
    pub spread: f64,
    /// Cash for one unit, for each fill.
    pub commission_per_unit: f64,
    /// Cash for one unit and one night of a long position. Negative is a cost.
    /// It needs [`Candles::with_nights`](crate::Candles::with_nights).
    pub swap_long: f64,
    /// The same for a short position.
    pub swap_short: f64,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            initial_capital: 10_000.0,
            trade_value: 10_000.0,
            fee_bps: 5.0,
            slippage_bps: 2.0,
            spread: 0.0,
            commission_per_unit: 0.0,
            swap_long: 0.0,
            swap_short: 0.0,
        }
    }
}

/// Limits of the capital and the trade value. Outside them the metrics can
/// overflow to infinity, and an infinite result would win any ranking.
const CASH: std::ops::RangeInclusive<f64> = 1e-6..=1e15;

impl Config {
    /// The fill price at a market price: 1 is a buy, -1 is a sell.
    #[inline]
    pub(crate) fn fill(&self, market: f64, direction: f64) -> f64 {
        market * (1.0 + direction * self.slippage_bps / 10_000.0) + direction * self.spread / 2.0
    }

    /// The fee of one fill, with the commission.
    #[inline]
    pub(crate) fn fee(&self, units: f64, fill: f64) -> f64 {
        units * fill * (self.fee_bps / 10_000.0) + units * self.commission_per_unit
    }

    pub fn validate(&self) -> Result<(), Error> {
        let cost = |v: f64| (0.0..=1_000.0).contains(&v);
        if !CASH.contains(&self.initial_capital) || !CASH.contains(&self.trade_value) {
            return Err(Error::Config(
                "the capital and the trade value must be from 0.000001 to 1e15".into(),
            ));
        }
        if !cost(self.fee_bps) || !cost(self.slippage_bps) {
            return Err(Error::Config(
                "the fee and the slippage must be from 0 to 1000 bps".into(),
            ));
        }
        // The same upper limit as the cash values, for the same reason.
        let limit = *CASH.end();
        let cash = |v: f64| (0.0..=limit).contains(&v);
        if !cash(self.spread) || !cash(self.commission_per_unit) {
            return Err(Error::Config(
                "the spread and the commission per unit must be from 0 to 1e15".into(),
            ));
        }
        let swap = |v: f64| (-limit..=limit).contains(&v);
        if !swap(self.swap_long) || !swap(self.swap_short) {
            return Err(Error::Config("the swaps must be from -1e15 to 1e15".into()));
        }
        Ok(())
    }
}
