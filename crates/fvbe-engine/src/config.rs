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
}

impl Default for Config {
    fn default() -> Self {
        Self {
            initial_capital: 10_000.0,
            trade_value: 10_000.0,
            fee_bps: 5.0,
            slippage_bps: 2.0,
        }
    }
}

impl Config {
    pub fn validate(&self) -> Result<(), Error> {
        let positive = |v: f64| v.is_finite() && v > 0.0;
        let cost = |v: f64| (0.0..=1_000.0).contains(&v);
        if !positive(self.initial_capital) || !positive(self.trade_value) {
            return Err(Error::Config(
                "the capital and the trade value must be more than 0".into(),
            ));
        }
        if !cost(self.fee_bps) || !cost(self.slippage_bps) {
            return Err(Error::Config(
                "the fee and the slippage must be from 0 to 1000 bps".into(),
            ));
        }
        Ok(())
    }
}
