//! No strategy can see the future (SPEC section 1: a rule at `t` uses only candles `0..=t`).
//!
//! The checker takes any runner `Fn(&Candles, &Strategy, &Config) -> Detail`. It cuts the
//! history at candle `k` and runs the same strategy four ways:
//!
//! 1. on the original candles,
//! 2. on candles that are the same up to `k` and very different after it (future change),
//! 3. on the candles `0..=k` only (truncation),
//! 4. on candles that keep everything up to `k` and the open of `k + 1`, and change the rest
//!    of `k + 1` (high, low, close, volume) and all later candles (fill-candle change).
//!
//! What was decided at or before `k` must be bit-identical in all of them. An entry at `k + 1`
//! is decided at `k` and filled at `open[k + 1]`: in run 4 it must have the same price and
//! units, and its stop and target must be the levels that SPEC section 3 gives from the
//! candles `0..=k` and `open[k + 1]` (calculated again in this file, from the past only).
//! The tests run the checker on the fast engine and on the reference, and then prove that it
//! can fail: five cheating runners that look ahead must be rejected.
//!
//! Run with `--nocapture` to see how much was compared.
mod common;

use common::{
    atr_series, change_fill_candle, change_future, configs, data_sets, dense_strategies, json,
    keep_nights, truncate, Rng, Scale, Size,
};
use fvbe_engine::{
    random, run_detail, Candles, Config, Detail, ExitReason, Level, Side, Strategy, Trade,
};
use std::fmt::Debug;

/// Dense strategies per data set for the engine and for the (slow) reference.
const ENGINE: usize = 1000;
const REFERENCE: usize = 400;

type Runner<'a> = &'a dyn Fn(&Candles, &Strategy, &Config) -> Detail;

fn engine(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    run_detail(c, s, cfg).expect("the engine runs")
}

fn reference(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    fvbe_reference::run(c, s, cfg).expect("the reference runs")
}

// ---------------------------------------------------------------------------------------------
// The checker

#[derive(Clone, Default)]
struct Tally {
    /// Strategy on data set, with its cuts.
    cases: u64,
    future_checks: u64,
    truncation_checks: u64,
    /// Trades that were closed at or before the cut and compared whole.
    closed_trades: u64,
    /// Trades open at the cut whose entry was compared.
    open_at_cut: u64,
    /// An entry at `k + 1`, decided at `k`: present in both runs.
    entries_after_cut: u64,
    /// A signal exit at `k + 1`, decided at `k`: present in both runs.
    exits_after_cut: u64,
    /// Truncated runs that closed a position at `k` with `end_of_data`.
    end_of_data_effects: u64,
    /// Fill-candle changes, and the entries at `k + 1` whose levels were checked (in both runs);
    /// of these, the ones whose levels showed in a stop or a target exit.
    fill_checks: u64,
    levels_checked: u64,
    levels_seen_in_exit: u64,
    runs: u64,
}

impl Tally {
    fn merge(&mut self, o: &Tally) {
        self.cases += o.cases;
        self.future_checks += o.future_checks;
        self.truncation_checks += o.truncation_checks;
        self.closed_trades += o.closed_trades;
        self.open_at_cut += o.open_at_cut;
        self.entries_after_cut += o.entries_after_cut;
        self.exits_after_cut += o.exits_after_cut;
        self.end_of_data_effects += o.end_of_data_effects;
        self.fill_checks += o.fill_checks;
        self.levels_checked += o.levels_checked;
        self.levels_seen_in_exit += o.levels_seen_in_exit;
        self.runs += o.runs;
    }

    fn report(&self) -> String {
        format!(
            "{} cases, {} runs: {} future changes, {} truncations; {} closed trades compared whole, \
             {} open at the cut (entry compared), {} entries and {} signal exits at k+1, \
             {} end_of_data effects; {} fill-candle changes, {} entry levels checked ({} in an exit)",
            self.cases,
            self.runs,
            self.future_checks,
            self.truncation_checks,
            self.closed_trades,
            self.open_at_cut,
            self.entries_after_cut,
            self.exits_after_cut,
            self.end_of_data_effects,
            self.fill_checks,
            self.levels_checked,
            self.levels_seen_in_exit
        )
    }
}

/// The text of a value with exact digits: equal texts are bit-identical numbers.
fn text<T: Debug>(x: &T) -> String {
    format!("{x:?}")
}

/// Trades closed at or before `k`. A truncated run closes its open position at `k` with
/// `end_of_data`: that one has no counterpart, so it is left out when `truncated`.
fn closed(d: &Detail, k: usize, truncated: bool) -> Vec<String> {
    d.trades
        .iter()
        .filter(|t| t.exit_index <= k)
        .filter(|t| !(truncated && t.exit_index == k && t.exit_reason == ExitReason::EndOfData))
        .map(text)
        .collect()
}

/// What an entry at or before `k` is made of: it depends on candles `0..=k` and the open of its
/// own candle only.
fn entries(d: &Detail, k: usize) -> Vec<String> {
    d.trades
        .iter()
        .filter(|t| t.entry_index <= k)
        .map(|t| {
            format!(
                "{:?} at {} price {:016x} units {:016x}",
                t.side,
                t.entry_index,
                t.entry_price.to_bits(),
                t.units.to_bits()
            )
        })
        .collect()
}

fn equal<T: PartialEq + Debug>(what: &str, a: T, b: T) -> Result<(), String> {
    if a == b {
        Ok(())
    } else {
        Err(format!("{what}:\n    original {a:?}\n    changed  {b:?}"))
    }
}

/// Lists of trades or entries: the first element that is not the same.
fn same_list(what: &str, a: Vec<String>, b: Vec<String>) -> Result<(), String> {
    if a == b {
        return Ok(());
    }
    let at = (0..a.len().max(b.len()))
        .find(|&i| a.get(i) != b.get(i))
        .expect("the lists differ");
    let show = |x: &Vec<String>| x.get(at).cloned().unwrap_or_else(|| "(none)".into());
    Err(format!(
        "{what}: {} against {} elements, the first difference is at {at}:\n    original {}\n    changed  {}",
        a.len(),
        b.len(),
        show(&a),
        show(&b)
    ))
}

fn equity_equal(a: &[f64], b: &[f64], upto: usize) -> Result<(), String> {
    for t in 0..upto {
        if a[t].to_bits() != b[t].to_bits() {
            return Err(format!("equity[{t}]: {:?} against {:?}", a[t], b[t]));
        }
    }
    Ok(())
}

fn entry_after(d: &Detail, k: usize) -> Option<Side> {
    d.trades
        .iter()
        .find(|t| t.entry_index == k + 1)
        .map(|t| t.side)
}

/// A signal exit at `k + 1` is decided at `k`.
fn signal_exit_after(d: &Detail, k: usize) -> Option<(Side, usize)> {
    d.trades
        .iter()
        .find(|t| t.exit_index == k + 1 && t.exit_reason == ExitReason::Signal)
        .map(|t| (t.side, t.entry_index))
}

/// `a` is the run on the original candles, `b` the run with a different future after `k`.
fn check_future(a: &Detail, b: &Detail, k: usize, t: &mut Tally) -> Result<(), String> {
    t.future_checks += 1;
    equal(
        "trades closed at or before k",
        closed(a, k, false),
        closed(b, k, false),
    )?;
    same_list("entries at or before k", entries(a, k), entries(b, k))?;
    equity_equal(&a.equity, &b.equity, k + 1)?;
    // Decided at the close of k, filled at the open of k + 1 (a candle that is different).
    equal("entry at k+1", entry_after(a, k), entry_after(b, k))?;
    equal(
        "signal exit at k+1",
        signal_exit_after(a, k),
        signal_exit_after(b, k),
    )?;
    t.closed_trades += closed(a, k, false).len() as u64;
    t.open_at_cut += (entries(a, k).len() - closed(a, k, false).len()) as u64;
    t.entries_after_cut += entry_after(a, k).is_some() as u64;
    t.exits_after_cut += signal_exit_after(a, k).is_some() as u64;
    Ok(())
}

/// The first candle from `from` where a stop or a target is hit, with the market price of the
/// exit (SPEC section 2, step 2). Written again here, from the SPEC, so that the check does not
/// depend on the code that it checks.
fn first_hit(
    c: &Candles,
    side: Side,
    stop: Option<f64>,
    target: Option<f64>,
    from: usize,
) -> Option<(usize, f64, ExitReason)> {
    const MARGIN: f64 = 1e-9;
    let long = side == Side::Long;
    for t in from..c.len() {
        let (open, high, low) = (c.open()[t], c.high()[t], c.low()[t]);
        // 2.1 The open is past a level: filled at the open, the stop first.
        if stop.is_some_and(|s| if long { open <= s } else { open >= s }) {
            return Some((t, open, ExitReason::Stop));
        }
        if target.is_some_and(|g| if long { open >= g } else { open <= g }) {
            return Some((t, open, ExitReason::Target));
        }
        // 2.2 Inside the candle: the stop first, with the margin.
        if let Some(s) = stop {
            if if long {
                low <= s * (1.0 + MARGIN)
            } else {
                high >= s * (1.0 - MARGIN)
            } {
                return Some((t, s, ExitReason::Stop));
            }
        }
        if let Some(g) = target {
            if if long {
                high >= g * (1.0 - MARGIN)
            } else {
                low <= g * (1.0 + MARGIN)
            } {
                return Some((t, g, ExitReason::Target));
            }
        }
    }
    None
}

/// The stop and the target of an entry at `k + 1` (SPEC section 3), calculated from the candles
/// `0..=k` and the open of `k + 1`. NaN when the ATR does not exist yet.
fn levels_from_the_past(
    candles: &Candles,
    strategy: &Strategy,
    side: Side,
    k: usize,
) -> (Option<f64>, Option<f64>) {
    let rules = match side {
        Side::Long => &strategy.long,
        Side::Short => &strategy.short,
    };
    let rules = rules.as_ref().expect("a trade has rules");
    let past = truncate(candles, k);
    let base = candles.open()[k + 1];
    let dir = if side == Side::Long { 1.0 } else { -1.0 };
    let distance = |level: Option<Level>| {
        level.map(|l| match l {
            Level::Percent { value } => base * value / 100.0,
            Level::Atr { period, mult } => mult * atr_series(&past, period as usize)[k],
        })
    };
    (
        distance(rules.stop).map(|d| base - dir * d),
        distance(rules.target).map(|d| base + dir * d),
    )
}

/// An entry at `k + 1` in a run on `candles`: its exit must be the one that the levels from the
/// past give. Returns whether the levels showed in a stop or a target exit.
fn check_entry_levels(
    candles: &Candles,
    strategy: &Strategy,
    config: &Config,
    trade: &Trade,
    k: usize,
) -> Result<bool, String> {
    let (stop, target) = levels_from_the_past(candles, strategy, trade.side, k);
    let show =
        || format!("levels from the past: stop {stop:?}, target {target:?}; trade {trade:?}");
    if stop.is_some_and(f64::is_nan) || target.is_some_and(f64::is_nan) {
        return Err(format!(
            "an entry with a level that has no ATR at k: {}",
            show()
        ));
    }
    let hit = first_hit(candles, trade.side, stop, target, k + 1);
    let dir = if trade.side == Side::Long { 1.0 } else { -1.0 };
    match trade.exit_reason {
        ExitReason::Stop | ExitReason::Target => {
            let Some((at, market, reason)) = hit else {
                return Err(format!("exit by a level that is never hit: {}", show()));
            };
            if at != trade.exit_index || reason != trade.exit_reason {
                return Err(format!("the first hit is {reason:?} at {at}: {}", show()));
            }
            let fill =
                market * (1.0 - dir * config.slippage_bps / 10_000.0) - dir * config.spread / 2.0;
            if (fill - trade.exit_price).abs() > 1e-9 * fill.abs() {
                return Err(format!("exit price should be {fill}: {}", show()));
            }
            Ok(true)
        }
        // A signal exit is filled at the open, before the candle can touch a level.
        ExitReason::Signal => match hit {
            Some((at, ..)) if at < trade.exit_index => Err(format!(
                "a level is hit at {at}, before the signal exit: {}",
                show()
            )),
            _ => Ok(false),
        },
        ExitReason::EndOfData => match hit {
            Some((at, ..)) => Err(format!(
                "a level is hit at {at}, but the trade is open: {}",
                show()
            )),
            None => Ok(false),
        },
    }
}

fn entry_at(d: &Detail, k: usize) -> Option<&Trade> {
    d.trades.iter().find(|t| t.entry_index == k + 1)
}

/// `a` is the run on the original candles, `b` the run on candles that keep `open[k + 1]` and
/// change the rest of `k + 1` and the future.
#[allow(clippy::too_many_arguments)]
fn check_fill_candle(
    a: &Detail,
    b: &Detail,
    original: &Candles,
    changed: &Candles,
    strategy: &Strategy,
    config: &Config,
    k: usize,
    t: &mut Tally,
) -> Result<(), String> {
    t.fill_checks += 1;
    check_future(a, b, k, t)?;
    // The fill: the open of k + 1 did not change, so price and units must not either.
    if let (Some(x), Some(y)) = (entry_at(a, k), entry_at(b, k)) {
        equal(
            "entry price and units at k+1",
            (x.entry_price.to_bits(), x.units.to_bits()),
            (y.entry_price.to_bits(), y.units.to_bits()),
        )?;
    }
    for (d, candles, which) in [(a, original, "original"), (b, changed, "changed")] {
        if let Some(trade) = entry_at(d, k) {
            let seen = check_entry_levels(candles, strategy, config, trade, k)
                .map_err(|e| format!("{which} run: {e}"))?;
            t.levels_checked += 1;
            t.levels_seen_in_exit += seen as u64;
        }
    }
    Ok(())
}

/// `full` is the run on all the candles, `cut` the run on the candles `0..=k`.
fn check_truncation(full: &Detail, cut: &Detail, k: usize, t: &mut Tally) -> Result<(), String> {
    t.truncation_checks += 1;
    same_list(
        "trades closed at or before k",
        closed(full, k, false),
        closed(cut, k, true),
    )?;
    same_list("entries at or before k", entries(full, k), entries(cut, k))?;
    let end_of_data = cut
        .trades
        .iter()
        .any(|t| t.exit_index == k && t.exit_reason == ExitReason::EndOfData);
    // At k the cut run has sold its open position: that is the end_of_data effect.
    equity_equal(&full.equity, &cut.equity, k + usize::from(!end_of_data))?;
    t.end_of_data_effects += end_of_data as u64;
    t.closed_trades += closed(full, k, false).len() as u64;
    Ok(())
}

/// Cuts that matter: random ones, and the ones next to the entries and exits of the run.
fn cuts(base: &Detail, n: usize, rng: &mut Rng) -> Vec<usize> {
    if n < 3 {
        return Vec::new();
    }
    let valid = |k: i64| (1..=(n - 2) as i64).contains(&k).then_some(k as usize);
    let mut ks = vec![valid(1 + rng.below(n - 2) as i64)];
    if !base.trades.is_empty() {
        let tr = base.trades[rng.below(base.trades.len())];
        ks.push(valid(tr.entry_index as i64 - 1));
        ks.push(valid(tr.exit_index as i64 - 1));
        let tr = base.trades[rng.below(base.trades.len())];
        ks.push(valid(tr.exit_index as i64));
    } else {
        ks.push(valid(1 + rng.below(n - 2) as i64));
    }
    let mut ks: Vec<usize> = ks.into_iter().flatten().collect();
    ks.sort_unstable();
    ks.dedup();
    ks
}

/// The first violation of one strategy on one data set, with the cut that shows it.
fn check_case(
    run: Runner,
    candles: &Candles,
    strategy: &Strategy,
    config: &Config,
    seed: u64,
    tally: &mut Tally,
) -> Result<(), String> {
    check_case_with(run, candles, strategy, config, seed, tally, true)
}

/// `fill_candle`: also run the fill-candle change (4). Without it, only 1 to 3.
fn check_case_with(
    run: Runner,
    candles: &Candles,
    strategy: &Strategy,
    config: &Config,
    seed: u64,
    tally: &mut Tally,
    fill_candle: bool,
) -> Result<(), String> {
    let base = run(candles, strategy, config);
    let mut rng = Rng::new(seed);
    tally.cases += 1;
    tally.runs += 1;
    for k in cuts(&base, candles.len(), &mut rng) {
        let changed = change_future(candles, k, seed ^ k as u64);
        let b = run(&changed, strategy, config);
        let cut = run(&truncate(candles, k), strategy, config);
        tally.runs += 2;
        check_future(&base, &b, k, tally)
            .map_err(|e| format!("future change after k = {k}: {e}"))?;
        check_truncation(&base, &cut, k, tally)
            .map_err(|e| format!("truncation at k = {k}: {e}"))?;
        if fill_candle {
            let fill = change_fill_candle(candles, k, seed ^ ((k as u64) << 8));
            let f = run(&fill, strategy, config);
            tally.runs += 1;
            check_fill_candle(&base, &f, candles, &fill, strategy, config, k, tally)
                .map_err(|e| format!("fill-candle change after k = {k}: {e}"))?;
        }
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------------
// The honest runners, set by set

struct Plan {
    dense: usize,
    ladders: usize,
}

/// Runs the checker on all the strategies of the sets. Returns the tally and the violations.
fn check_sets(
    name: &str,
    runner: &str,
    run: Runner,
    sets: &[common::DataSet],
    plan: &Plan,
) -> Tally {
    let mut tally = Tally::default();
    let mut violations = Vec::new();
    let started = std::time::Instant::now();
    for (si, set) in sets.iter().enumerate() {
        let seed = 11_000 + si as u64;
        let cfgs = configs(&set.candles);
        let scale = Scale::of(&set.candles);
        let mut strategies = dense_strategies(&scale, plan.dense, seed);
        strategies.extend(random::strategies(plan.ladders, seed));
        for (i, strategy) in strategies.iter().enumerate() {
            let (config_name, config) = &cfgs[i % cfgs.len()];
            if let Err(why) = check_case(
                run,
                &set.candles,
                strategy,
                config,
                seed * 10_007 + i as u64,
                &mut tally,
            ) {
                violations.push(format!(
                    "LOOKAHEAD in {runner}: data set {} (seed {seed}), config {config_name}\n  strategy {}\n  {why}",
                    set.name,
                    json(strategy)
                ));
            }
        }
    }
    println!(
        "[{name} / {runner}] {}; {:.1} s",
        tally.report(),
        started.elapsed().as_secs_f64()
    );
    for v in violations.iter().take(5) {
        eprintln!("{v}");
    }
    assert!(
        violations.is_empty(),
        "[{name} / {runner}] {} violations (the first ones are printed above)",
        violations.len()
    );
    tally
}

/// The fast engine on the full data sets, the reference on smaller ones: it is slow.
fn family(name: &str, engine_dense: usize, reference_dense: usize) {
    let t = check_sets(
        name,
        "engine",
        &engine,
        &data_sets(name, Size::Full),
        &Plan {
            dense: engine_dense,
            ladders: engine_dense / 4,
        },
    );
    let r = check_sets(
        name,
        "reference",
        &reference,
        &data_sets(name, Size::Small),
        &Plan {
            dense: reference_dense,
            ladders: reference_dense / 4,
        },
    );
    if name != "tiny" {
        for (who, t) in [("engine", &t), ("reference", &r)] {
            assert!(
                t.entries_after_cut > 0,
                "[{name} / {who}] no entry at k+1 was compared"
            );
            assert!(
                t.exits_after_cut > 0,
                "[{name} / {who}] no signal exit at k+1 was compared"
            );
            assert!(
                t.end_of_data_effects > 0,
                "[{name} / {who}] no end_of_data effect was seen"
            );
            assert!(
                t.open_at_cut > 0,
                "[{name} / {who}] no trade was open at a cut"
            );
        }
    }
    let mut all = t;
    all.merge(&r);
    println!("[{name}] together: {}", all.report());
}

#[test]
fn no_lookahead_synthetic() {
    family("synthetic", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_gappy() {
    family("gappy", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_flat() {
    family("flat", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_coarse() {
    family("coarse", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_volatile() {
    family("volatile", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_uptrend() {
    family("uptrend", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_downtrend() {
    family("downtrend", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_irregular() {
    family("irregular", ENGINE, REFERENCE);
}

#[test]
fn no_lookahead_tiny() {
    // 13 sets of 2 to 60 candles: cheap runs, so many more strategies.
    family("tiny", 600, 600);
}

// ---------------------------------------------------------------------------------------------
// The checker rejects runners that cheat

/// A copy of the candles with the closes moved one candle to the past: the close of `t` is the
/// close of `t + 1`. The high and the low are widened so that the candle stays valid.
fn closes_from_the_future(c: &Candles) -> Candles {
    let n = c.len();
    let close: Vec<f64> = (0..n).map(|t| c.close()[(t + 1).min(n - 1)]).collect();
    let high = (0..n).map(|t| c.high()[t].max(close[t])).collect();
    let low = (0..n).map(|t| c.low()[t].min(close[t])).collect();
    let changed = Candles::new(
        c.time().to_vec(),
        c.open().to_vec(),
        high,
        low,
        close,
        c.volume().to_vec(),
    )
    .expect("valid candles");
    keep_nights(changed, c)
}

/// A copy where the high and the low of each candle are those of the next one: a rule that
/// decides at the close of `t` sees the range of the candle where it will be filled.
fn range_of_the_fill_candle(c: &Candles) -> Candles {
    let n = c.len();
    let next = |t: usize| (t + 1).min(n - 1);
    let high = (0..n)
        .map(|t| c.high()[next(t)].max(c.open()[t]).max(c.close()[t]))
        .collect();
    let low = (0..n)
        .map(|t| c.low()[next(t)].min(c.open()[t]).min(c.close()[t]))
        .collect();
    let changed = Candles::new(
        c.time().to_vec(),
        c.open().to_vec(),
        high,
        low,
        c.close().to_vec(),
        c.volume().to_vec(),
    )
    .expect("valid candles");
    keep_nights(changed, c)
}

fn cheat_closes(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    engine(&closes_from_the_future(c), s, cfg)
}

fn cheat_fill_range(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    engine(&range_of_the_fill_candle(c), s, cfg)
}

/// Enters only the trades that win: it knows how they end.
fn cheat_oracle(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    let mut d = engine(c, s, cfg);
    d.trades.retain(|t| t.profit > 0.0);
    d
}

/// The trade again, with other fill prices (SPEC section 4).
fn refill(t: &Trade, entry_fill: f64, exit_fill: f64, cfg: &Config) -> Trade {
    let dir = if t.side == Side::Long { 1.0 } else { -1.0 };
    let fee = cfg.fee_bps / 10_000.0;
    let units = cfg.trade_value / entry_fill;
    let fees = units * (entry_fill * fee + exit_fill * fee + 2.0 * cfg.commission_per_unit);
    let swap = t.swap / t.units * units;
    Trade {
        entry_price: entry_fill,
        exit_price: exit_fill,
        units,
        fees,
        swap,
        profit: units * (exit_fill - entry_fill) * dir - fees + swap,
        ..*t
    }
}

/// Buys at the low and sells short at the high of the entry candle: the best price of a candle
/// that is not known when the entry is decided.
fn cheat_fill_at_the_extreme(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    let slip = cfg.slippage_bps / 10_000.0;
    let mut d = engine(c, s, cfg);
    for t in &mut d.trades {
        let e = t.entry_index;
        let entry_fill = match t.side {
            Side::Long => c.low()[e] * (1.0 + slip) + cfg.spread / 2.0,
            Side::Short => c.high()[e] * (1.0 - slip) - cfg.spread / 2.0,
        };
        *t = refill(t, entry_fill, t.exit_price, cfg);
    }
    d
}

/// Takes the ATR of a stop or a target from the entry candle, not from the signal candle: the
/// exit of such a trade is filled at the wrong level.
fn cheat_atr_of_the_entry_candle(c: &Candles, s: &Strategy, cfg: &Config) -> Detail {
    let slip = cfg.slippage_bps / 10_000.0;
    let mut d = engine(c, s, cfg);
    for t in &mut d.trades {
        let rules = match t.side {
            Side::Long => &s.long,
            Side::Short => &s.short,
        };
        let rules = rules.as_ref().expect("a trade has rules");
        let (level, stop) = match t.exit_reason {
            ExitReason::Stop => (rules.stop, true),
            ExitReason::Target => (rules.target, false),
            _ => continue,
        };
        let Some(Level::Atr { period, mult }) = level else {
            continue;
        };
        let dir = if t.side == Side::Long { 1.0 } else { -1.0 };
        let (base, x) = (c.open()[t.entry_index], t.exit_index);
        // A gap exit is filled at the open: the level does not matter.
        let market = (t.exit_price + dir * cfg.spread / 2.0) / (1.0 - dir * slip);
        if (market - c.open()[x]).abs() <= 1e-9 * market {
            continue;
        }
        let distance = mult * atr_series(c, period as usize)[t.entry_index];
        let level = if stop {
            base - dir * distance
        } else {
            base + dir * distance
        };
        if level.is_finite() && level > 0.0 {
            let fill = level * (1.0 - dir * slip) - dir * cfg.spread / 2.0;
            *t = refill(t, t.entry_price, fill, cfg);
        }
    }
    d
}

#[test]
fn the_checker_rejects_runners_that_look_ahead() {
    // The share of the cases that the checker must reject: the first three look ahead in every
    // decision, the last two only in the trades that enter at the cut.
    let cheats: [(&str, Runner, u64); 5] = [
        ("closes shifted one candle to the past", &cheat_closes, 50),
        ("high and low of the fill candle", &cheat_fill_range, 50),
        ("keeps only the winning trades", &cheat_oracle, 50),
        (
            "fills at the low/high of the entry candle",
            &cheat_fill_at_the_extreme,
            50,
        ),
        (
            "ATR of the entry candle",
            &cheat_atr_of_the_entry_candle,
            25,
        ),
    ];
    let mut rejected = [0u64; 5];
    // Rejected by the checks 1 to 3 alone, without the fill-candle change.
    let mut rejected_without_fill = [0u64; 5];
    let mut first_rejection: [Option<String>; 5] = Default::default();
    let mut cases = 0u64;
    let mut honest = Tally::default();
    for name in ["synthetic", "gappy", "volatile", "coarse"] {
        for set in data_sets(name, Size::Small) {
            let cfgs = configs(&set.candles);
            let scale = Scale::of(&set.candles);
            let strategies = dense_strategies(&scale, 150, 5_000);
            for (i, strategy) in strategies.iter().enumerate() {
                let (_, config) = &cfgs[i % cfgs.len()];
                let seed = 77 + i as u64;
                // The same cases pass with the honest engine: the rejections are not an accident
                // of the data.
                check_case(&engine, &set.candles, strategy, config, seed, &mut honest)
                    .unwrap_or_else(|e| panic!("the honest engine failed: {e}"));
                cases += 1;
                for (c, (_, cheat, _)) in cheats.iter().enumerate() {
                    let mut scratch = Tally::default();
                    if let Err(why) =
                        check_case(*cheat, &set.candles, strategy, config, seed, &mut scratch)
                    {
                        rejected[c] += 1;
                        first_rejection[c]
                            .get_or_insert(format!("{} / {}: {why}", set.name, strategy.name));
                    }
                    let without = check_case_with(
                        *cheat,
                        &set.candles,
                        strategy,
                        config,
                        seed,
                        &mut scratch,
                        false,
                    );
                    rejected_without_fill[c] += without.is_err() as u64;
                }
            }
        }
    }
    println!("[cheats] {cases} cases; the honest engine passed all of them");
    for (c, (name, ..)) in cheats.iter().enumerate() {
        println!(
            "  rejected {:3} of {cases} ({} without the fill-candle change): {name}\n    e.g. {}",
            rejected[c],
            rejected_without_fill[c],
            first_rejection[c]
                .as_deref()
                .unwrap_or("-")
                .replace('\n', "\n    ")
        );
    }
    for (c, (name, _, percent)) in cheats.iter().enumerate() {
        assert!(
            rejected[c] * 100 >= cases * percent,
            "the checker rejected the cheat \"{name}\" in only {} of {cases} cases",
            rejected[c]
        );
    }
    // The two new cheats are invisible to the changes of the future alone.
    for c in [3, 4] {
        assert!(
            rejected[c] > rejected_without_fill[c],
            "the fill-candle change adds nothing against \"{}\"",
            cheats[c].0
        );
    }
}
