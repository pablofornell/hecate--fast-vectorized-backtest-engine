//! FVBE: a fast vectorized backtesting engine. The rules are in `docs/SPEC.md`.

mod candles;
mod config;
mod control;
pub mod data;
mod engine;
mod error;
mod indicators;
pub mod random;
mod result;
mod signals;
mod simulate;
mod strategy;
#[cfg(test)]
mod testing;

pub use candles::Candles;
pub use config::Config;
pub use control::Control;
pub use engine::{run_batch, run_batch_details, run_batch_windows, run_detail, run_detail_window};
pub use error::Error;
pub use result::{Detail, ExitReason, Metrics, Side, Trade};
pub use strategy::{Indicator, Level, Op, Operand, PriceField, Rule, SideRules, Strategy};
