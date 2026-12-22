use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Side {
    Long,
    Short,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExitReason {
    Signal,
    Stop,
    Target,
    EndOfData,
}

/// One closed trade. Indexes point to the candle of the fill, always in all the
/// candles, also when the run is a window.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Trade {
    pub side: Side,
    pub entry_index: usize,
    pub exit_index: usize,
    /// Fill prices: slippage and half the spread are included.
    pub entry_price: f64,
    pub exit_price: f64,
    pub units: f64,
    /// Entry fee plus exit fee, in cash. The commission is included.
    pub fees: f64,
    /// Overnight swap of the whole trade, in cash. Negative is a cost.
    pub swap: f64,
    /// Net result in cash: slippage, spread, fees and swap are included.
    pub profit: f64,
    pub exit_reason: ExitReason,
}

/// The summary of one strategy. This is all that a batch keeps.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Metrics {
    pub net_profit: f64,
    /// Largest fall of the equity from its peak, in cash (0 or more).
    pub max_drawdown: f64,
    /// Largest fall from the peak as a fraction of that peak (0 or more).
    pub max_drawdown_pct: f64,
    /// Annualized. `None` when the equity never changes.
    pub sharpe: Option<f64>,
    /// `None` when there is no losing trade.
    pub profit_factor: Option<f64>,
    /// Fraction from 0 to 1. `None` when there are no trades.
    pub win_rate: Option<f64>,
    pub trades: u32,
}

/// The full result of one strategy, calculated only on request.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Detail {
    pub metrics: Metrics,
    pub trades: Vec<Trade>,
    /// Equity at the close of each candle of the run. For a window, the first
    /// value is the first candle of the window.
    pub equity: Vec<f64>,
}
