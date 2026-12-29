//! The smallest search program around the engine: propose, test, select, then check on unseen
//! candles. `docs/INTEGRATION.md` explains each step. A real search engine replaces `propose` and
//! `score`; the calls to the engine can stay as they are.
//!
//! `cargo run --release -p fvbe-engine --example search_loop -- best.json`
use fvbe_engine::{
    data, random, run_batch_details, run_batch_windows, Config, Control, Metrics, Strategy,
};
use std::ops::Range;

const ROUNDS: u64 = 5;
const PER_ROUND: usize = 1_000;
const KEEP: usize = 10;

/// The proposal of one round. Here: random strategies, with no use of the earlier results.
fn propose(round: u64) -> Vec<Strategy> {
    random::strategies(PER_ROUND, round)
}

/// One number for the results in all the windows, higher is better. `None` refuses the strategy.
/// Here: the worst Sharpe, with some trades in each window.
fn score(windows: &[Metrics]) -> Option<f64> {
    windows
        .iter()
        .map(|m| m.sharpe.filter(|_| m.trades >= 10))
        .try_fold(f64::INFINITY, |worst, sharpe| Some(worst.min(sharpe?)))
}

/// The equity curve is large: keep the last value of each UTC day. `time` is the candle times of
/// the window.
fn daily(time: &[i64], equity: &[f64]) -> Vec<f64> {
    const DAY_MS: i64 = 86_400_000;
    let day = |i: usize| time[i].div_euclid(DAY_MS);
    (0..equity.len())
        .filter(|&i| i + 1 == equity.len() || day(i) != day(i + 1))
        .map(|i| equity[i])
        .collect()
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let candles = data::synthetic(30_000, 1);
    let config = Config::default();
    // The search sees only the first candles. The windows are index ranges, so the indicators of
    // the last one are warm at its start.
    let search: [Range<usize>; 3] = [0..8_000, 8_000..16_000, 16_000..24_000];
    let unseen = 24_000..candles.len();

    let mut best: Vec<(f64, Strategy)> = Vec::new();
    for round in 0..ROUNDS {
        let mut proposed = propose(round);
        // One invalid strategy is an error for the whole batch.
        proposed.retain(|s| s.validate().is_ok());
        // A new Control for each batch: its counter and its cancel flag do not go back.
        let results =
            run_batch_windows(&candles, &proposed, &search, &config, &Control::default())?;
        best.extend(
            proposed
                .into_iter()
                .zip(&results)
                .filter_map(|(strategy, windows)| Some((score(windows)?, strategy))),
        );
        best.sort_by(|a, b| b.0.total_cmp(&a.0));
        // The same rules can come back in a later round, with the same score. The name is no rule.
        let mut seen: Vec<Strategy> = Vec::new();
        best.retain(|(_, s)| {
            let new = !seen.iter().any(|o| o.long == s.long && o.short == s.short);
            if new && seen.len() < KEEP {
                seen.push(s.clone());
            }
            new
        });
        best.truncate(KEEP);
        let top = best.first().map_or(f64::NAN, |b| b.0);
        println!("round {round}: best score {top:.2}");
    }

    let (scores, strategies): (Vec<f64>, Vec<Strategy>) = best.into_iter().unzip();
    let details = run_batch_details(
        &candles,
        &strategies,
        std::slice::from_ref(&unseen),
        &config,
        &Control::default(),
        |_index, details| {
            (
                details[0].metrics,
                daily(&candles.time()[unseen.clone()], &details[0].equity),
            )
        },
    )?;
    for ((strategy, score), (metrics, equity)) in strategies.iter().zip(scores).zip(&details) {
        println!(
            "{:<44} score {score:>5.2} | unseen: net {:>9.2}, {:>3} trades, {} daily values",
            strategy.name,
            metrics.net_profit,
            metrics.trades,
            equity.len()
        );
    }

    // The desktop app and `fvbe run` open this file.
    if let Some(path) = std::env::args().nth(1) {
        std::fs::write(&path, serde_json::to_string_pretty(&strategies)?)?;
        println!("wrote {path}");
    }
    Ok(())
}
