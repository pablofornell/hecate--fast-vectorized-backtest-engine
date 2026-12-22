//! Trading windows (SPEC section 9): the fast engine and the reference agree in random windows,
//! a window does not see the candles after its end, and it is the same as a cut of the candles
//! when the strategy needs no earlier candle.
//!
//! Run with `--nocapture` to see how much was compared.
mod common;

use common::{
    change_future, config_of, configs, cut, data_sets, dense_strategies, diff, json, same_metrics,
    Coverage, Deviation, Rng, Scale, Size, CONFIGS, SET_NAMES,
};
use fvbe_engine::{
    random, run_batch, run_batch_details, run_batch_windows, run_detail, run_detail_window,
    Candles, Config, Control, Detail, Level, Metrics, Op, Operand, PriceField, Rule, SideRules,
    Strategy,
};
use std::ops::Range;

/// Windows of 2 candles or more. Most borders are one before, at or one after a multiple of 64.
/// Some windows are very short, some touch the start or the end of the candles.
fn random_windows(rng: &mut Rng, n: usize, count: usize) -> Vec<Range<usize>> {
    let border = |rng: &mut Rng| match rng.below(10) {
        0 => 0,
        1 => n,
        2 | 3 => rng.below(n + 1),
        _ => (64 * rng.below(n / 64 + 1) + rng.below(3))
            .saturating_sub(1)
            .min(n),
    };
    let mut windows = Vec::new();
    while windows.len() < count {
        let a = border(rng);
        let b = if rng.chance(0.15) {
            (a + 2 + rng.below(5)).min(n)
        } else {
            border(rng)
        };
        let window = a.min(b)..a.max(b);
        if window.len() >= 2 {
            windows.push(window);
        }
    }
    windows
}

fn strategies_for(candles: &Candles, dense: usize, ladders: usize, seed: u64) -> Vec<Strategy> {
    let mut strategies = dense_strategies(&Scale::of(candles), dense, seed);
    strategies.extend(random::strategies(ladders, seed));
    strategies
}

fn batch_windows(
    candles: &Candles,
    strategies: &[Strategy],
    windows: &[Range<usize>],
    config: &Config,
) -> Vec<Vec<Metrics>> {
    run_batch_windows(candles, strategies, windows, config, &Control::default())
        .expect("the batch runs")
}

fn detail(c: &Candles, s: &Strategy, window: &Range<usize>, config: &Config) -> Detail {
    run_detail_window(c, s, window.clone(), config).expect("the engine runs")
}

/// Exact digits: equal texts are bit-identical results.
#[track_caller]
fn assert_same(a: &Detail, b: &Detail, what: &str) {
    assert!(format!("{a:?}") == format!("{b:?}"), "{what}\n{a:?}\n{b:?}");
}

#[test]
fn the_full_window_is_the_normal_run() {
    for name in SET_NAMES {
        for (i, set) in data_sets(name, Size::Full).iter().enumerate() {
            let (c, all) = (&set.candles, 0..set.candles.len());
            let strategies = strategies_for(c, 150, 40, 300 + i as u64);
            for (config_name, config) in configs(c) {
                let normal =
                    run_batch(c, &strategies, &config, &Control::default()).expect("batch");
                let windowed = batch_windows(c, &strategies, std::slice::from_ref(&all), &config);
                assert_eq!(windowed.len(), strategies.len());
                for ((s, a), b) in strategies.iter().zip(&normal).zip(&windowed) {
                    let what = format!("{} {config_name} {}", set.name, json(s));
                    assert_eq!(b.len(), 1);
                    assert!(same_metrics(a, &b[0]), "{what}\n{a:?}\n{b:?}");
                    let normal = run_detail(c, s, &config).expect("detail");
                    assert_same(&normal, &detail(c, s, &all, &config), &what);
                }
            }
        }
    }
}

/// Only `above` and `below` on prices, and percent levels: nothing needs an earlier candle.
fn strategies_without_memory(candles: &Candles, count: usize, seed: u64) -> Vec<Strategy> {
    use PriceField::*;
    let mut rng = Rng::new(seed);
    let condition = |rng: &mut Rng| {
        let op = rng.pick(&[Op::Above, Op::Below]);
        let t = rng.below(candles.len());
        let (left, right) = match rng.below(4) {
            0 => (Volume, Operand::Value(candles.volume()[t])),
            1 => (Close, Operand::Price(Open)),
            2 => (Open, Operand::Value(candles.open()[t])),
            _ => (Close, Operand::Value(candles.close()[t])),
        };
        Rule::Is(Operand::Price(left), op, right)
    };
    let rule = |rng: &mut Rng| match rng.below(3) {
        0 => condition(rng),
        1 => Rule::All(vec![condition(rng), condition(rng)]),
        _ => Rule::Any(vec![condition(rng), condition(rng)]),
    };
    let level = |rng: &mut Rng| {
        rng.chance(0.6).then(|| Level::Percent {
            value: rng.range(0.1, 6.0),
        })
    };
    let side = |rng: &mut Rng| SideRules {
        entry: rule(rng),
        exit: Some(rule(rng)),
        stop: level(rng),
        target: level(rng),
    };
    (0..count)
        .map(|i| {
            let sides = rng.below(3);
            Strategy {
                name: format!("no memory {i}"),
                long: (sides != 1).then(|| side(&mut rng)),
                short: (sides != 0).then(|| side(&mut rng)),
            }
        })
        .collect()
}

#[test]
fn without_indicators_a_window_is_a_cut() {
    let mut trades = 0;
    for (i, name) in SET_NAMES.iter().enumerate() {
        for (j, set) in data_sets(name, Size::Full).iter().enumerate() {
            let c = &set.candles;
            let mut rng = Rng::new(9_000 + (100 * i + j) as u64);
            let strategies = strategies_without_memory(c, 120, rng.next_u64());
            let windows = random_windows(&mut rng, c.len(), 12);
            let (_, config) = configs(c)[(i + j) % CONFIGS];
            let windowed = batch_windows(c, &strategies, &windows, &config);
            for (w, window) in windows.iter().enumerate() {
                let piece = cut(c, window.clone());
                let expected =
                    run_batch(&piece, &strategies, &config, &Control::default()).expect("batch");
                for (k, s) in strategies.iter().enumerate() {
                    let what = format!("{} {window:?} {}", set.name, json(s));
                    let (a, b) = (&windowed[k][w], &expected[k]);
                    assert!(same_metrics(a, b), "{what}\n{a:?}\n{b:?}");
                    let mut of_cut = run_detail(&piece, s, &config).expect("detail");
                    for trade in &mut of_cut.trades {
                        trade.entry_index += window.start;
                        trade.exit_index += window.start;
                    }
                    assert_same(&detail(c, s, window, &config), &of_cut, &what);
                    trades += b.trades as u64;
                }
            }
        }
    }
    println!("[cut] {trades} trades");
    assert!(trades > 100_000, "the test must make trades: {trades}");
}

/// The engine against the reference, and the batch against the detail.
fn compare_with_reference(names: &[&str]) {
    let mut coverage = Coverage::default();
    let mut deviation = Deviation::default();
    // Trades of a signal at the first candle and of a signal exit at the last candle.
    let (mut first, mut last) = (0u64, 0u64);
    let mut with_swap = 0u64;
    let mut inside_a_word = 0u64;
    for name in names {
        for (si, set) in data_sets(name, Size::Full).iter().enumerate() {
            let c = &set.candles;
            let mut rng = Rng::new(c.len() as u64 * 31 + si as u64);
            let strategies = strategies_for(c, 300, 60, rng.next_u64());
            for (ci, (config_name, config)) in configs(c).iter().enumerate() {
                let mine: Vec<Strategy> = (strategies.iter().enumerate())
                    .filter(|(i, _)| config_of(*i, ci))
                    .map(|(_, s)| s.clone())
                    .collect();
                // Each group of strategies gets its own windows, to see many borders.
                for group in mine.chunks(12) {
                    let windows = random_windows(&mut rng, c.len(), 5);
                    let batch = batch_windows(c, group, &windows, config);
                    for (s, metrics) in group.iter().zip(&batch) {
                        assert_eq!(metrics.len(), windows.len());
                        for (window, m) in windows.iter().zip(metrics) {
                            let what = format!("{} {window:?} {config_name} {}", set.name, json(s));
                            let fast = detail(c, s, window, config);
                            let slow = fvbe_reference::run_window(c, s, window.clone(), config)
                                .expect("the reference runs");
                            assert_eq!(fast.equity.len(), window.len(), "{what}");
                            if let Some(why) = diff(&fast, &slow, config, &mut deviation) {
                                panic!("{what}\n{why}");
                            }
                            assert!(
                                same_metrics(&fast.metrics, m),
                                "batch and detail: {what}\n{m:?}\n{:?}",
                                fast.metrics
                            );
                            for t in &fast.trades {
                                assert!(t.entry_index > window.start, "{what}\n{t:?}");
                                assert!(t.exit_index < window.end, "{what}\n{t:?}");
                                first += (t.entry_index == window.start + 1) as u64;
                                last += (t.exit_index == window.end - 1) as u64;
                                with_swap += (t.swap != 0.0) as u64;
                            }
                            inside_a_word += (window.end % 64 != 0 && window.end < c.len()) as u64;
                            coverage.observe(c, s, &slow);
                        }
                    }
                }
            }
        }
    }
    println!(
        "[windows {names:?}] {}\n  {first} entries at s+1, {last} exits at e-1, \
         {with_swap} trades with a swap, {inside_a_word} runs that end inside a word\n  largest deviation: {}",
        coverage.report(),
        deviation.report()
    );
    assert!(with_swap > 100, "{with_swap} trades with a swap");
    assert!(first > 100 && last > 100 && inside_a_word > 100);
    assert!(coverage.reasons.iter().flatten().all(|r| *r > 0));
}

#[test]
fn the_reference_agrees_synthetic_and_gappy() {
    compare_with_reference(&["synthetic", "gappy"]);
}

#[test]
fn the_reference_agrees_flat_and_coarse() {
    compare_with_reference(&["flat", "coarse"]);
}

#[test]
fn the_reference_agrees_volatile_and_irregular() {
    compare_with_reference(&["volatile", "irregular"]);
}

#[test]
fn the_reference_agrees_trends_and_tiny() {
    compare_with_reference(&["uptrend", "downtrend", "tiny"]);
}

#[test]
fn the_candles_after_the_window_change_nothing() {
    let (mut trades, mut longer_differs) = (0u64, 0u64);
    for (i, name) in ["synthetic", "gappy", "coarse", "volatile", "irregular"]
        .iter()
        .enumerate()
    {
        let set = &data_sets(name, Size::Full)[0];
        let c = &set.candles;
        let n = c.len();
        let mut rng = Rng::new(500 + i as u64);
        let strategies = strategies_for(c, 150, 30, 500 + i as u64);
        let windows = random_windows(&mut rng, n - 1, 25);
        for (w, window) in windows.into_iter().enumerate() {
            let config = configs(c)[(i + w) % CONFIGS].1;
            let changed = change_future(c, window.end - 1, rng.next_u64());
            assert_ne!(c.close()[window.end], changed.close()[window.end]);
            assert_ne!(
                c.nights().unwrap()[window.end],
                changed.nights().unwrap()[window.end]
            );
            // The same window with the changed candles in it: this must see the change.
            let longer = window.start..n;
            for s in &strategies {
                let what = format!("{name} {window:?} {}", json(s));
                let a = detail(c, s, &window, &config);
                assert_same(&a, &detail(&changed, s, &window, &config), &what);
                trades += a.trades.len() as u64;
                longer_differs += (detail(c, s, &longer, &config)
                    != detail(&changed, s, &longer, &config))
                    as u64;
            }
            let of = |c| batch_windows(c, &strategies, std::slice::from_ref(&window), &config);
            assert_eq!(format!("{:?}", of(c)), format!("{:?}", of(&changed)));
        }
    }
    println!("[future] {trades} trades, {longer_differs} longer runs see the change");
    assert!(trades > 10_000 && longer_differs > 10_000);
}

#[test]
fn threads_and_memory_change_nothing() {
    let c = &data_sets("synthetic", Size::Full)[0].candles;
    let config = Config::default();
    let strategies = strategies_for(c, 600, 200, 77);
    let windows = random_windows(&mut Rng::new(77), c.len(), 9);
    let expected = format!("{:?}", batch_windows(c, &strategies, &windows, &config));
    let column = c.len() * size_of::<f64>();
    for threads in [1, 3, 8] {
        for columns in [40, 100, 1_000_000] {
            let mut control = Control::default();
            control.max_indicator_bytes = columns * column;
            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(threads)
                .build()
                .expect("a thread pool");
            let result = pool
                .install(|| run_batch_windows(c, &strategies, &windows, &config, &control))
                .expect("the batch runs");
            assert!(
                format!("{result:?}") == expected,
                "{threads} threads, {columns} columns"
            );
            assert_eq!(control.done(), strategies.len());
        }
    }
}

/// Every config, so also the swap. Small memory limits make many groups, and the index that `map`
/// gets must still be the one of all the strategies.
#[test]
fn batch_details_are_the_single_details() {
    let (mut trades, mut with_swap) = (0u64, 0u64);
    for (i, name) in SET_NAMES.iter().enumerate() {
        let c = &data_sets(name, Size::Full)[0].candles;
        let mut rng = Rng::new(4_000 + i as u64);
        let strategies = strategies_for(c, 60, 30, rng.next_u64());
        let column = c.len() * size_of::<f64>();
        for (config_name, config) in configs(c) {
            let windows = random_windows(&mut rng, c.len(), 5);
            let expected: Vec<Vec<Detail>> = strategies
                .iter()
                .map(|s| windows.iter().map(|w| detail(c, s, w, &config)).collect())
                .collect();
            for t in expected.iter().flatten().flat_map(|d| &d.trades) {
                trades += 1;
                with_swap += (t.swap != 0.0) as u64;
            }
            for (threads, columns) in [(1, 40), (3, 40), (3, 1_000_000), (8, 100)] {
                let mut control = Control::default();
                control.max_indicator_bytes = columns * column;
                let pool = rayon::ThreadPoolBuilder::new()
                    .num_threads(threads)
                    .build()
                    .expect("a thread pool");
                let result = pool
                    .install(|| {
                        let keep = |index, details| (index, details);
                        run_batch_details(c, &strategies, &windows, &config, &control, keep)
                    })
                    .expect("the batch runs");
                assert_eq!(result.len(), strategies.len());
                assert_eq!(control.done(), strategies.len());
                for (k, (index, details)) in result.iter().enumerate() {
                    let what = format!(
                        "{name} {config_name}, {threads} threads, {columns} columns, {}",
                        json(&strategies[k])
                    );
                    assert_eq!(*index, k, "{what}");
                    assert_eq!(details.len(), windows.len(), "{what}");
                    for (a, b) in details.iter().zip(&expected[k]) {
                        assert_same(a, b, &what);
                    }
                }
            }
        }
    }
    println!("[batch details] {trades} trades, {with_swap} with a swap");
    assert!(trades > 10_000 && with_swap > 1_000);
}
