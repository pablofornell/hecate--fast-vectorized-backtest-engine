//! The fast engine and the reference give the same trades (SPEC sections 2 to 6), and a batch
//! gives the metrics of the detail, bit by bit, in the order of the input.
//!
//! Run with `--nocapture` to see how much was compared.
mod common;

use common::{
    config_of, configs, culprits, data_sets, dense_strategies, diff, json, same_metrics,
    signal_entries, Coverage, DataSet, Deviation, Scale, Size,
};
use fvbe_engine::{
    random, run_batch, run_detail, Candles, Config, Control, Detail, ExitReason, Indicator,
    Metrics, Op, Operand, PriceField, Rule, Side, Strategy,
};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

/// The numbers of all the tests, printed by the one that ends last.
static TOTAL: Mutex<Option<(Coverage, Deviation)>> = Mutex::new(None);
static FINISHED: AtomicUsize = AtomicUsize::new(0);
const TESTS: usize = 9; // the tests that call `compare_sets`
/// Dense strategies per data set in the families.
const DENSE: usize = 450;

struct Plan {
    /// Dense strategies per data set, and `random::strategies` per data set.
    dense: usize,
    ladders: usize,
}

/// What to require from the trades of a family of data sets.
#[derive(Default)]
struct Needs {
    /// Every exit reason for both sides.
    all_reasons: bool,
    both_touched: bool,
    gaps: bool,
    entry_candle: bool,
    /// Open past the target and the stop touched in the same candle: a target at the open.
    gap_over_stop: bool,
    /// Stop and target touched only by the margin of 1e-9.
    margin: bool,
}

fn batch_in_pool(
    threads: usize,
    candles: &Candles,
    strategies: &[Strategy],
    config: &Config,
) -> Vec<Metrics> {
    let pool = rayon::ThreadPoolBuilder::new()
        .num_threads(threads)
        .build()
        .expect("a thread pool");
    pool.install(|| run_batch(candles, strategies, config, &Control::default()))
        .expect("the batch runs")
}

/// Compares the fast engine with the reference on all the pairs, and the batch with the detail.
fn compare_sets(sets: &[DataSet], plan: &Plan, needs: &Needs, test: &str) {
    let mut coverage = Coverage::default();
    let mut deviation = Deviation::default();
    let mut failures: Vec<String> = Vec::new();
    let mut batches = 0u64;
    let started = std::time::Instant::now();

    for (si, set) in sets.iter().enumerate() {
        let seed = 7_000 + si as u64;
        let scale = Scale::of(&set.candles);
        let mut strategies = dense_strategies(&scale, plan.dense, seed);
        strategies.extend(random::strategies(plan.ladders, seed));
        for (ci, (config_name, config)) in configs(&set.candles).iter().enumerate() {
            let mine: Vec<Strategy> = strategies
                .iter()
                .enumerate()
                .filter(|(i, _)| config_of(*i, ci))
                .map(|(_, s)| s.clone())
                .collect();
            let mut metrics = Vec::with_capacity(mine.len());
            for strategy in &mine {
                let fast = run_detail(&set.candles, strategy, config).expect("the engine runs");
                let slow = fvbe_reference::run(&set.candles, strategy, config)
                    .expect("the reference runs");
                if let Some(why) = diff(&fast, &slow, config, &mut deviation) {
                    let rules = culprits(&set.candles, strategy);
                    failures.push(format!(
                        "MISMATCH data set {} (seed {seed}), config {config_name}\n  strategy {}\n  {why}\n  \
                         rules that disagree alone: {}",
                        set.name,
                        json(strategy),
                        if rules.is_empty() {
                            "none (the difference needs several rules or a level)".to_string()
                        } else {
                            rules.join("\n    ")
                        }
                    ));
                }
                coverage.observe(&set.candles, strategy, &slow);
                metrics.push(fast.metrics);
            }
            // The batch of the same strategies, alone and in a pool of several threads.
            for threads in [1, 4] {
                let batch = batch_in_pool(threads, &set.candles, &mine, config);
                batches += 1;
                assert_eq!(batch.len(), metrics.len(), "one result for each strategy");
                for (i, (b, d)) in batch.iter().zip(&metrics).enumerate() {
                    if !same_metrics(b, d) {
                        failures.push(format!(
                            "BATCH differs from detail: data set {} config {config_name} threads {threads}, \
                             strategy {i} {}\n  batch  {b:?}\n  detail {d:?}",
                            set.name,
                            json(&mine[i])
                        ));
                    }
                }
            }
        }
    }

    println!(
        "[{test}] {}\n  {batches} batches (1 and 4 threads) compared with the details; {} disagreements; {:.1} s\n  \
         largest deviation: {}",
        coverage.report(),
        failures.len(),
        started.elapsed().as_secs_f64(),
        deviation.report()
    );
    for f in failures.iter().take(12) {
        eprintln!("{f}");
    }

    let c = &coverage;
    let mut problems = Vec::new();
    if !failures.is_empty() {
        problems.push(format!(
            "{} disagreements (the first ones are printed above)",
            failures.len()
        ));
    }
    if needs.all_reasons {
        for (side, name) in [(0, "long"), (1, "short")] {
            for (r, reason) in ["signal", "stop", "target", "end_of_data"]
                .iter()
                .enumerate()
            {
                if c.reasons[side][r] == 0 {
                    problems.push(format!("no {name} {reason} exit"));
                }
            }
        }
    }
    for (needed, have, what) in [
        (
            needs.both_touched,
            c.both_touched,
            "no candle touched both levels",
        ),
        (
            needs.gaps,
            c.gap_stop.min(c.gap_target),
            "no gap exit through a stop and a target",
        ),
        (
            needs.entry_candle,
            c.entry_candle_exit,
            "no exit in the entry candle",
        ),
        (
            needs.gap_over_stop,
            c.gap_target_over_stop,
            "no target at the open with the stop also touched",
        ),
        (
            needs.margin,
            c.margin_stop.min(c.margin_target),
            "no stop and target touched only by the margin",
        ),
    ] {
        if needed && have == 0 {
            problems.push(what.to_string());
        }
    }

    let mut total = TOTAL.lock().unwrap_or_else(|e| e.into_inner());
    let (all, dev) = total.get_or_insert_with(Default::default);
    all.merge(c);
    dev.merge(&deviation);
    if FINISHED.fetch_add(1, Ordering::SeqCst) + 1 == TESTS {
        println!(
            "[all {TESTS} equivalence tests]\n  {}\n  largest deviation: {}",
            all.report(),
            dev.report()
        );
    }
    drop(total);
    assert!(problems.is_empty(), "[{test}] {}", problems.join("; "));
}

fn family(name: &str, dense: usize, ladders: usize, needs: Needs) {
    let plan = Plan { dense, ladders };
    compare_sets(&data_sets(name, Size::Full), &plan, &needs, name);
}

fn everything() -> Needs {
    Needs {
        all_reasons: true,
        both_touched: true,
        gaps: true,
        entry_candle: true,
        ..Needs::default()
    }
}

fn reasons() -> Needs {
    Needs {
        all_reasons: true,
        ..Needs::default()
    }
}

#[test]
fn synthetic_data() {
    family("synthetic", DENSE, 80, everything());
}

#[test]
fn big_gaps_through_stops_and_targets() {
    family("gappy", DENSE, 40, everything());
}

#[test]
fn long_flat_stretches() {
    // Flat candles have an ATR of 0: a level at the open, hit in the entry candle.
    let needs = Needs {
        all_reasons: true,
        entry_candle: true,
        margin: true,
        ..Needs::default()
    };
    family("flat", DENSE, 50, needs);
}

#[test]
fn coarse_tick_grid() {
    family("coarse", DENSE, 50, reasons());
}

#[test]
fn volatile_candles_with_both_levels_inside() {
    let needs = Needs {
        gap_over_stop: true,
        ..everything()
    };
    family("volatile", DENSE, 40, needs);
}

#[test]
fn steady_uptrend() {
    family("uptrend", DENSE, 50, reasons());
}

#[test]
fn steady_downtrend() {
    family("downtrend", DENSE, 50, reasons());
}

#[test]
fn irregular_timestamps() {
    family("irregular", DENSE, 40, reasons());
}

#[test]
fn tiny_data_shorter_than_the_warm_up() {
    // 2 to 60 candles: many strategies, because each run is cheap.
    family("tiny", 700, 150, Needs::default());
}

// ---------------------------------------------------------------------------------------------
// Rounding ties. In each case the exact value of the two sides of the comparison is the same,
// so the rule is false. The engine and the reference round the indicators in a different order
// and differ by one bit: the equality of SPEC section 1 must hide that.

fn candles_of(rows: &[[f64; 4]]) -> Candles {
    let col = |i: usize| rows.iter().map(|r| r[i]).collect::<Vec<_>>();
    Candles::new(
        (0..rows.len() as i64).map(|i| i * 3_600_000).collect(),
        col(0),
        col(1),
        col(2),
        col(3),
        vec![1.0; rows.len()],
    )
    .expect("valid candles")
}

fn flat_candles(closes: &[f64]) -> Candles {
    candles_of(&closes.iter().map(|c| [*c; 4]).collect::<Vec<_>>())
}

fn indicator(i: Indicator) -> Operand {
    Operand::Indicator(i)
}

/// The rule is false at every candle: the exact values are equal.
#[track_caller]
fn assert_a_tie_is_false(candles: &Candles, rule: Rule, why: &str) {
    let (fast, slow) = signal_entries(candles, &rule).expect("both run");
    assert!(
        fast.is_empty() && slow.is_empty(),
        "{why}\n  the rule is false at every candle, but entries (candle after the signal) are:\n  \
         engine {fast:?}\n  reference {slow:?}"
    );
}

/// RSI(3) of these closes: gain and loss are both 0.5 / 3, so it is exactly 50. The engine
/// divides first (`100 * (gain / sum)` = 50), the reference multiplies first
/// (`100 * gain / sum` = 49.99999999999999).
#[test]
fn rounding_tie_rsi_with_equal_gain_and_loss() {
    let c = flat_candles(&[101.0, 100.5, 101.0, 101.0, 101.0, 101.0]);
    let rule = Rule::Is(
        indicator(Indicator::Rsi { period: 3 }),
        Op::Below,
        Operand::Value(50.0),
    );
    assert_a_tie_is_false(&c, rule, "rsi(3) is exactly 50, so it is not below 50");
}

/// A candle that closes at its high (low 0.01, high 0.06): `stoch_k(1)` is exactly 100. The
/// engine divides first (100). The reference multiplies first: with the range
/// 0.049999999999999996, `100 * range / range` is 100.00000000000001, more than the maximum
/// of the indicator.
#[test]
fn rounding_tie_stoch_k_above_100() {
    let c = candles_of(&[[0.01; 4], [0.01, 0.06, 0.01, 0.06], [0.06; 4]]);
    let rule = Rule::Is(
        indicator(Indicator::StochK { period: 1 }),
        Op::Above,
        Operand::Value(100.0),
    );
    assert_a_tie_is_false(&c, rule, "stoch_k cannot be above 100");
}

/// The upper band of 2 closes with `mult` 1 is their maximum (mean + the deviation, which is
/// half of the difference). It is the close of the second candle: not above it. The reference
/// gets 98.48000000000002 (two passes), so it says "above"; the engine says "not above".
#[test]
fn rounding_tie_bollinger_of_two_values() {
    let c = flat_candles(&[98.07, 98.48, 98.48]);
    let rule = Rule::Is(
        indicator(Indicator::BollingerUpper {
            period: 2,
            mult: 1.0,
        }),
        Op::Above,
        Operand::Price(PriceField::Close),
    );
    assert_a_tie_is_false(&c, rule, "the upper band of 2 values is their maximum");
}

/// The mean of the closes 10.00, 10.01, 10.20 is exactly 10.07 = the open of the candle.
/// The engine sums a window in blocks (10.00 + (10.01 + 10.20) = 10.07), the reference from
/// left to right ((10.00 + 10.01) + 10.20 = 10.069999999999999).
#[test]
fn rounding_tie_sma_of_decimal_prices() {
    let c = candles_of(&[
        [10.0; 4],
        [10.2; 4],
        [10.0; 4],
        [10.01; 4],
        [10.07, 10.2, 10.07, 10.2],
        [10.2; 4],
    ]);
    let rule = Rule::Is(
        Operand::Price(PriceField::Open),
        Op::Above,
        indicator(Indicator::Sma { period: 3 }),
    );
    assert_a_tie_is_false(&c, rule, "the mean of 10.00, 10.01, 10.20 is 10.07");
}

/// The comparison itself can fail: each small change of a result is seen, and a change below
/// the tolerance is not.
#[test]
fn the_comparison_sees_what_it_should() {
    let set = &data_sets("synthetic", Size::Full)[0];
    let config = Config::default();
    let scale = Scale::of(&set.candles);
    let base = dense_strategies(&scale, 200, 3)
        .iter()
        .map(|s| run_detail(&set.candles, s, &config).expect("detail"))
        .find(|d| {
            d.trades.len() > 3
                && d.metrics.sharpe.is_some()
                && d.metrics.profit_factor.is_some()
                && d.metrics.win_rate.is_some()
        })
        .expect("a strategy with trades and every metric");
    let sees = |change: &dyn Fn(&mut Detail)| {
        let mut other = base.clone();
        change(&mut other);
        diff(&base, &other, &config, &mut Deviation::default()).is_some()
    };
    // Too small to matter: rounding noise.
    assert!(!sees(&|d| d.trades[0].profit *= 1.0 + 1e-12));
    assert!(!sees(&|d| d.equity[3] *= 1.0 + 1e-12));
    assert!(!sees(
        &|d| d.metrics.sharpe = d.metrics.sharpe.map(|s| s * (1.0 + 1e-12))
    ));
    // Large enough to matter.
    assert!(sees(&|d| d.trades[0].profit *= 1.0 + 1e-7));
    assert!(sees(&|d| d.trades[1].fees += 1e-3));
    assert!(sees(&|d| d.trades[1].units *= 1.0 + 1e-7));
    assert!(sees(&|d| d.trades[2].entry_price *= 1.0 + 1e-7));
    assert!(sees(&|d| d.trades[2].exit_price *= 1.0 + 1e-7));
    assert!(sees(&|d| d.trades[2].entry_index += 1));
    assert!(sees(&|d| d.trades[2].exit_index += 1));
    assert!(sees(&|d| d.trades[2].exit_reason = ExitReason::EndOfData));
    assert!(sees(&|d| d.trades[2].side = Side::Short));
    assert!(sees(&|d| {
        d.trades.pop();
    }));
    assert!(sees(&|d| d.equity[7] += 1e-3));
    assert!(sees(&|d| {
        d.equity.pop();
    }));
    assert!(sees(&|d| d.metrics.net_profit += 1e-3));
    assert!(sees(&|d| d.metrics.max_drawdown *= 1.0 + 1e-6));
    assert!(sees(&|d| d.metrics.max_drawdown_pct *= 1.0 + 1e-6));
    assert!(sees(
        &|d| d.metrics.sharpe = d.metrics.sharpe.map(|s| s * (1.0 + 1e-6))
    ));
    assert!(sees(&|d| d.metrics.sharpe = None));
    assert!(sees(&|d| d.metrics.profit_factor = None));
    assert!(sees(&|d| d.metrics.win_rate = None));
    assert!(sees(&|d| d.metrics.trades += 1));
}

/// Only the engine: thousands of strategies in one batch, equal to the detail one by one.
#[test]
fn a_large_batch_equals_the_details() {
    let set = &data_sets("synthetic", Size::Full)[0];
    let config = Config::default();
    let scale = Scale::of(&set.candles);
    let mut strategies = dense_strategies(&scale, 2_000, 99);
    strategies.extend(random::strategies(500, 99));
    let details: Vec<Metrics> = strategies
        .iter()
        .map(|s| {
            run_detail(&set.candles, s, &config)
                .expect("detail")
                .metrics
        })
        .collect();
    for threads in [1, 3, 8] {
        let batch = batch_in_pool(threads, &set.candles, &strategies, &config);
        assert_eq!(batch.len(), details.len());
        for (i, (b, d)) in batch.iter().zip(&details).enumerate() {
            assert!(
                same_metrics(b, d),
                "threads {threads}, strategy {i} {}\n  batch  {b:?}\n  detail {d:?}",
                json(&strategies[i])
            );
        }
    }
    let trades: u64 = details.iter().map(|m| m.trades as u64).sum();
    println!(
        "[large batch] {} strategies, {trades} trades, 1/3/8 threads bit-identical to the details",
        strategies.len()
    );
}
