//! Broker costs (SPEC section 4): spread, commission and swap in hand-made trades. Each case
//! runs on the fast engine and on the reference, against numbers worked out by hand.
mod common;

use common::{configs, data_sets, dense_strategies, Scale, Size, SET_NAMES};
use fvbe_engine::{
    run_batch, run_batch_windows, run_detail, run_detail_window, Candles, Config, Control, Detail,
    Error, ExitReason, Level, Op, Operand, PriceField, Rule, Side, SideRules, Strategy,
};
use ExitReason::*;

type Prices = [f64; 4];

/// Open, high, low, close.
const FLAT: Prices = [100.0, 101.0, 99.0, 100.0];
/// The signals are in the volume.
const LONG: f64 = 1.0;
const SHORT: f64 = 2.0;
const EXIT: f64 = 3.0;

fn candles(rows: &[Prices], volume: &[f64]) -> Candles {
    let col = |i: usize| rows.iter().map(|r| r[i]).collect::<Vec<_>>();
    let time = (0..rows.len() as i64).map(|i| i * 3_600_000).collect();
    Candles::new(time, col(0), col(1), col(2), col(3), volume.to_vec()).expect("candles")
}

/// Stop 5 % and target 10 % from the entry open.
fn strategy() -> Strategy {
    let volume_is = |v: f64| {
        let volume = |op, x| Rule::Is(Operand::Price(PriceField::Volume), op, Operand::Value(x));
        Rule::All(vec![volume(Op::Above, v - 0.5), volume(Op::Below, v + 0.5)])
    };
    let side = |v| {
        Some(SideRules {
            entry: volume_is(v),
            exit: Some(volume_is(EXIT)),
            stop: Some(Level::Percent { value: 5.0 }),
            target: Some(Level::Percent { value: 10.0 }),
        })
    };
    Strategy {
        name: "costs".into(),
        long: side(LONG),
        short: side(SHORT),
    }
}

/// `trade_value` is the entry fill * 100, so each trade has 100 units.
fn config(entry_fill: f64) -> Config {
    Config {
        initial_capital: 10_000.0,
        trade_value: 100.0 * entry_fill,
        fee_bps: 0.0,
        slippage_bps: 0.0,
        ..Config::default()
    }
}

#[track_caller]
fn near(what: &str, a: f64, b: f64) {
    assert!((a - b).abs() < 1e-8, "{what}: {a} is not {b}");
}

struct Expected {
    reason: ExitReason,
    /// Entry and exit candle, entry and exit fill.
    at: (usize, usize),
    fills: (f64, f64),
    fees: f64,
    swap: f64,
    profit: f64,
    /// Equity minus the capital, for each candle.
    equity: Vec<f64>,
}

/// One trade, the same in the engine, in the batch and in the reference.
#[track_caller]
fn check(c: &Candles, config: &Config, e: &Expected) {
    let s = strategy();
    let fast = run_detail(c, &s, config).expect("the engine runs");
    let slow = fvbe_reference::run(c, &s, config).expect("the reference runs");
    let batch = run_batch(c, &[s], config, &Control::default()).expect("the batch runs");
    assert_eq!(batch, [fast.metrics]);
    for (who, d) in [("engine", &fast), ("reference", &slow)] {
        let what = |x: &str| format!("{who} {x}");
        assert_eq!(d.trades.len(), 1, "{who}: {:?}", d.trades);
        let t = d.trades[0];
        assert_eq!(t.exit_reason, e.reason, "{who}");
        assert_eq!((t.entry_index, t.exit_index), e.at, "{who}");
        near(&what("units"), t.units, 100.0);
        near(&what("entry fill"), t.entry_price, e.fills.0);
        near(&what("exit fill"), t.exit_price, e.fills.1);
        near(&what("fees"), t.fees, e.fees);
        near(&what("swap"), t.swap, e.swap);
        near(&what("profit"), t.profit, e.profit);
        near(&what("net profit"), d.metrics.net_profit, e.profit);
        assert_eq!(d.equity.len(), e.equity.len(), "{who}");
        for (i, (a, b)) in d.equity.iter().zip(&e.equity).enumerate() {
            near(&what(&format!("equity[{i}]")), *a, 10_000.0 + b);
        }
    }
}

#[test]
fn spread_only() {
    // Spread 2. The market goes from 100 to 104: a long buys at 101 and sells at 103, a short
    // sells at 99 and buys at 105. At the entry close (100) the open result is half a spread.
    let up = [104.0, 105.0, 103.0, 104.0];
    for (signal, fills, profit) in [
        (LONG, (101.0, 103.0), 200.0),
        (SHORT, (99.0, 105.0), -600.0),
    ] {
        let c = candles(&[FLAT, FLAT, up, up], &[signal, EXIT, 0.0, 0.0]);
        let config = Config {
            spread: 2.0,
            ..config(fills.0)
        };
        let expected = Expected {
            reason: Signal,
            at: (1, 2),
            fills,
            fees: 0.0,
            swap: 0.0,
            profit,
            equity: vec![0.0, -100.0, profit, profit],
        };
        check(&c, &config, &expected);
    }
}

#[test]
fn spread_after_slippage() {
    // Slippage 1 % of the market price, then half the spread: 100 -> 102 and 104 -> 101.96.
    let up = [104.0, 105.0, 103.0, 104.0];
    let c = candles(&[FLAT, FLAT, up], &[LONG, EXIT, 0.0]);
    let config = Config {
        spread: 2.0,
        slippage_bps: 100.0,
        ..config(102.0)
    };
    let expected = Expected {
        reason: Signal,
        at: (1, 2),
        fills: (102.0, 101.96),
        fees: 0.0,
        swap: 0.0,
        profit: -4.0,
        equity: vec![0.0, -200.0, -4.0],
    };
    check(&c, &config, &expected);
}

#[test]
fn commission_only() {
    // 100 units * 0.25 = 25 for each fill.
    let up = [104.0, 105.0, 103.0, 104.0];
    for (signal, gross) in [(LONG, 400.0), (SHORT, -400.0)] {
        let c = candles(&[FLAT, FLAT, up], &[signal, EXIT, 0.0]);
        let config = Config {
            commission_per_unit: 0.25,
            ..config(100.0)
        };
        let expected = Expected {
            reason: Signal,
            at: (1, 2),
            fills: (100.0, 104.0),
            fees: 50.0,
            swap: 0.0,
            profit: gross - 50.0,
            equity: vec![0.0, -25.0, gross - 50.0],
        };
        check(&c, &config, &expected);
    }
}

#[test]
fn swap_over_one_and_three_nights() {
    // Entry at 1. The roll into 2 has 1 night, the roll into 4 has 3 nights. The night of the
    // entry candle and the nights after the exit do not count. End of data does not matter here.
    for (signal, night) in [(LONG, -50.0), (SHORT, 20.0)] {
        let c = candles(&[FLAT; 7], &[signal, 0.0, 0.0, 0.0, EXIT, 0.0, 0.0])
            .with_nights(vec![0, 3, 1, 0, 3, 0, 3])
            .expect("nights");
        let config = Config {
            swap_long: -0.5,
            swap_short: 0.2,
            ..config(100.0)
        };
        let expected = Expected {
            reason: Signal,
            at: (1, 5),
            fills: (100.0, 100.0),
            fees: 0.0,
            swap: 4.0 * night,
            profit: 4.0 * night,
            equity: [0.0, 0.0, 1.0, 1.0, 4.0, 4.0, 4.0]
                .map(|n| n * night)
                .to_vec(),
        };
        check(&c, &config, &expected);
    }
}

#[test]
fn an_exit_in_the_candle_of_the_roll_gets_the_swap() {
    // Entry at 1, exit in candle 2, that has 3 nights: at the open by a signal, inside the candle
    // by the stop or the target, at the close by the end of data.
    let down = [100.0, 101.0, 94.0, 95.0];
    let up = [100.0, 111.0, 99.0, 110.0];
    for (signal, night) in [(LONG, -50.0), (SHORT, 20.0)] {
        let long = signal == LONG;
        // The price goes down: the stop of a long, nothing for the short. And the mirror.
        let (loss, win, stop, target) = if long {
            (down, up, 95.0, 110.0)
        } else {
            (up, [100.0, 101.0, 89.0, 90.0], 105.0, 90.0)
        };
        for (candle, exit, reason, fill, gross) in [
            (FLAT, EXIT, Signal, 100.0, 0.0),
            (loss, 0.0, Stop, stop, -500.0),
            (win, 0.0, Target, target, 1_000.0),
            (FLAT, 0.0, EndOfData, 100.0, 0.0),
        ] {
            let c = candles(&[FLAT, FLAT, candle], &[signal, exit, 0.0])
                .with_nights(vec![0, 0, 3])
                .expect("nights");
            let config = Config {
                swap_long: -0.5,
                swap_short: 0.2,
                ..config(100.0)
            };
            let profit = gross + 3.0 * night;
            let expected = Expected {
                reason,
                at: (1, 2),
                fills: (100.0, fill),
                fees: 0.0,
                swap: 3.0 * night,
                profit,
                equity: vec![0.0, 0.0, profit],
            };
            check(&c, &config, &expected);
        }
    }
}

#[test]
fn an_entry_in_the_candle_of_the_roll_gets_no_swap() {
    // Also when the stop closes the trade in the entry candle.
    let down = [100.0, 101.0, 94.0, 95.0];
    for (candle, at, reason, fill, profit) in [
        (FLAT, (1, 2), EndOfData, 100.0, 0.0),
        (down, (1, 1), Stop, 95.0, -500.0),
    ] {
        let c = candles(&[FLAT, candle, FLAT], &[LONG, 0.0, 0.0])
            .with_nights(vec![0, 3, 0])
            .expect("nights");
        let config = Config {
            swap_long: -0.5,
            ..config(100.0)
        };
        let expected = Expected {
            reason,
            at,
            fills: (100.0, fill),
            fees: 0.0,
            swap: 0.0,
            profit,
            equity: vec![0.0, profit, profit],
        };
        check(&c, &config, &expected);
    }
}

#[test]
fn all_costs_at_a_stop_and_a_target() {
    // Fee 1 %, spread 2, commission 0.25, swap -0.5 and 0.2 for one night. The levels come from
    // the open (100), not from the fill: long 95 and 110, short 105 and 90.
    let down = [100.0, 101.0, 94.0, 95.0];
    let far_down = [100.0, 101.0, 89.0, 90.0];
    let up = [100.0, 106.0, 99.0, 105.0];
    let far_up = [100.0, 111.0, 99.0, 110.0];
    for (signal, candle, reason, fills, swap, entry_fee, exit_fee, profit) in [
        // Buys at 101, sells at 94: -700 - 101 - 25 - 94 - 25 - 50.
        (LONG, down, Stop, (101.0, 94.0), -50.0, 126.0, 119.0, -995.0),
        // Sells at 109: 800 - 126 - 134 - 50.
        (
            LONG,
            far_up,
            Target,
            (101.0, 109.0),
            -50.0,
            126.0,
            134.0,
            490.0,
        ),
        // Sells at 99, buys at 106: -700 - 124 - 131 + 20.
        (SHORT, up, Stop, (99.0, 106.0), 20.0, 124.0, 131.0, -935.0),
        // Buys at 91: 800 - 124 - 116 + 20.
        (
            SHORT,
            far_down,
            Target,
            (99.0, 91.0),
            20.0,
            124.0,
            116.0,
            580.0,
        ),
    ] {
        let c = candles(&[FLAT, FLAT, candle, FLAT], &[signal, 0.0, 0.0, 0.0])
            .with_nights(vec![0, 0, 1, 1])
            .expect("nights");
        let config = Config {
            fee_bps: 100.0,
            spread: 2.0,
            commission_per_unit: 0.25,
            swap_long: -0.5,
            swap_short: 0.2,
            ..config(fills.0)
        };
        let expected = Expected {
            reason,
            at: (1, 2),
            fills,
            fees: entry_fee + exit_fee,
            swap,
            profit,
            equity: vec![0.0, -100.0 - entry_fee, profit, profit],
        };
        check(&c, &config, &expected);
    }
}

#[test]
fn touches_use_the_candle_prices_and_not_the_fills() {
    // The low is 95.5: the stop at 95 is not touched, although a sell at the low fills at 94.5.
    let near_stop = [100.0, 101.0, 95.5, 96.0];
    let c = candles(&[FLAT, FLAT, near_stop], &[LONG, 0.0, 0.0]);
    let config = Config {
        spread: 2.0,
        ..config(101.0)
    };
    let expected = Expected {
        reason: EndOfData,
        at: (1, 2),
        fills: (101.0, 95.0),
        fees: 0.0,
        swap: 0.0,
        profit: -600.0,
        equity: vec![0.0, -100.0, -600.0],
    };
    check(&c, &config, &expected);
}

#[test]
fn a_window_counts_only_the_nights_inside_the_trade() {
    // The window starts at 2, a candle with 3 nights: entry at 3, forced exit at 4.
    let c = candles(&[FLAT; 7], &[LONG, 0.0, LONG, 0.0, 0.0, 0.0, 0.0])
        .with_nights(vec![0, 1, 3, 1, 1, 3, 3])
        .expect("nights");
    let config = Config {
        swap_long: -0.5,
        ..config(100.0)
    };
    let s = strategy();
    let fast = run_detail_window(&c, &s, 2..5, &config).expect("the engine runs");
    let slow = fvbe_reference::run_window(&c, &s, 2..5, &config).expect("the reference runs");
    let windows = [std::ops::Range { start: 2, end: 5 }];
    let batch =
        run_batch_windows(&c, &[s], &windows, &config, &Control::default()).expect("the batch");
    assert_eq!(batch, [[fast.metrics]]);
    for d in [&fast, &slow] {
        assert_eq!(d.trades.len(), 1);
        assert_eq!((d.trades[0].entry_index, d.trades[0].exit_index), (3, 4));
        near("swap", d.trades[0].swap, -50.0);
        near("equity", d.equity[1], 10_000.0);
        near("equity", d.equity[2], 9_950.0);
    }
}

/// Exact digits: equal texts are bit-identical results.
fn text(d: &Detail) -> String {
    format!("{d:?}")
}

#[test]
fn nights_without_a_swap_change_nothing() {
    for name in SET_NAMES {
        for set in data_sets(name, Size::Small) {
            let c = &set.candles;
            let without = common::without_nights(c);
            for (config_name, config) in configs(c) {
                if config.swap_long != 0.0 || config.swap_short != 0.0 {
                    continue;
                }
                for s in dense_strategies(&Scale::of(c), 40, 8) {
                    let a = run_detail(c, &s, &config).expect("detail");
                    let b = run_detail(&without, &s, &config).expect("detail");
                    assert_eq!(text(&a), text(&b), "{} {config_name}", set.name);
                }
            }
        }
    }
}

/// The error of all the ways to run.
fn errors(c: &Candles, window: std::ops::Range<usize>, config: &Config) -> Vec<Option<Error>> {
    let (s, control) = (strategy(), Control::default());
    let strategies = std::slice::from_ref(&s);
    let windows = std::slice::from_ref(&window);
    let mut all = vec![
        run_batch_windows(c, strategies, windows, config, &control).err(),
        run_detail_window(c, &s, window.clone(), config).err(),
        fvbe_reference::run_window(c, &s, window.clone(), config).err(),
    ];
    if window == (0..c.len()) {
        all.push(run_batch(c, strategies, config, &control).err());
        all.push(run_detail(c, &s, config).err());
    }
    all
}

#[track_caller]
fn refused(c: &Candles, window: std::ops::Range<usize>, config: &Config, expected: bool) {
    for e in errors(c, window, config) {
        assert_eq!(matches!(e, Some(Error::Config(_))), expected, "{e:?}");
        assert_eq!(e.is_some(), expected, "{e:?}");
    }
}

type SetField = fn(&mut Config, f64);

#[test]
fn bad_costs_are_refused() {
    let c = candles(&[FLAT; 4], &[LONG, 0.0, 0.0, 0.0])
        .with_nights(vec![0; 4])
        .expect("nights");
    let fields: [(SetField, bool); 4] = [
        (|c, v| c.spread = v, false),
        (|c, v| c.commission_per_unit = v, false),
        (|c, v| c.swap_long = v, true),
        (|c, v| c.swap_short = v, true),
    ];
    for (set, negative_is_good) in fields {
        for (value, good) in [
            (f64::NAN, false),
            (f64::INFINITY, false),
            (f64::NEG_INFINITY, false),
            (1e16, false),
            (-0.1, negative_is_good),
            (0.1, true),
        ] {
            let mut config = Config::default();
            set(&mut config, value);
            refused(&c, 0..4, &config, !good);
        }
    }
}

#[test]
fn a_swap_without_nights_is_refused() {
    let c = candles(&[FLAT; 4], &[LONG, 0.0, 0.0, 0.0]);
    for (swap_long, swap_short) in [(-0.1, 0.0), (0.0, 0.1)] {
        let config = Config {
            swap_long,
            swap_short,
            ..Config::default()
        };
        refused(&c, 0..4, &config, true);
        let with_nights = c.clone().with_nights(vec![0; 4]).expect("nights");
        refused(&with_nights, 0..4, &config, false);
    }
}

#[test]
fn a_spread_that_makes_a_sell_free_is_refused() {
    // The lowest low is 50, in the last candle. With 10 % slippage a sell there gets 45.
    let low = [100.0, 101.0, 50.0, 100.0];
    let c = candles(&[FLAT, FLAT, FLAT, low], &[LONG, 0.0, 0.0, 0.0]);
    let with = |spread, slippage_bps| Config {
        spread,
        slippage_bps,
        ..Config::default()
    };
    refused(&c, 0..4, &with(99.9, 0.0), false);
    refused(&c, 0..4, &with(100.0, 0.0), true);
    refused(&c, 0..4, &with(89.9, 1_000.0), false);
    refused(&c, 0..4, &with(90.1, 1_000.0), true);
    // The candles after a window have no effect, also not on this check.
    refused(&c, 0..3, &with(100.0, 0.0), false);
}

#[test]
fn the_spread_check_reads_every_window_and_only_the_windows() {
    // The lowest low is in candle 2.
    let low = [100.0, 101.0, 50.0, 100.0];
    let c = candles(&[FLAT, FLAT, low, FLAT, FLAT], &[0.0; 5]);
    let config = Config {
        spread: 100.0,
        ..config(100.0)
    };
    refused(&c, 0..2, &config, false);
    refused(&c, 3..5, &config, false);
    refused(&c, 1..3, &config, true);
    let run = |windows: &[std::ops::Range<usize>]| {
        run_batch_windows(&c, &[strategy()], windows, &config, &Control::default())
    };
    assert!(run(&[0..2, 3..5]).is_ok());
    assert!(matches!(run(&[0..2, 1..3]), Err(Error::Config(_))));
}

/// The formulas from before the spread, the commission and the swap, in the same order of
/// operations: with the new values at 0, each trade must have exactly these bits.
#[test]
fn zero_values_give_the_bits_of_the_old_formulas() {
    let mut trades = 0;
    for name in SET_NAMES {
        for set in data_sets(name, Size::Small) {
            let c = &set.candles;
            for (config_name, cfg) in configs(c) {
                if cfg.spread != 0.0 {
                    continue; // the configs with the new costs
                }
                let (slip, fee) = (cfg.slippage_bps, cfg.fee_bps / 10_000.0);
                for s in dense_strategies(&Scale::of(c), 60, 9) {
                    let d = run_detail(c, &s, &cfg).expect("detail");
                    let mut net = 0.0;
                    for t in &d.trades {
                        let dir = if t.side == Side::Long { 1.0 } else { -1.0 };
                        let entry = c.open()[t.entry_index] * (1.0 + dir * slip / 10_000.0);
                        let units = cfg.trade_value / entry;
                        let entry_fee = units * entry * fee;
                        let exit_fee = units * t.exit_price * fee;
                        let gross = units * (t.exit_price - entry) * dir;
                        let mut expected = vec![
                            (t.entry_price, entry),
                            (t.units, units),
                            (t.fees, entry_fee + exit_fee),
                            (t.swap, 0.0),
                            (t.profit, gross - entry_fee - exit_fee),
                        ];
                        // The market price of the other exits is a level.
                        let market = match t.exit_reason {
                            Signal => Some(c.open()[t.exit_index]),
                            EndOfData => Some(c.close()[t.exit_index]),
                            _ => None,
                        };
                        if let Some(market) = market {
                            let exit = market * (1.0 - dir * slip / 10_000.0);
                            expected.push((t.exit_price, exit));
                        }
                        for (a, b) in expected {
                            assert_eq!(a.to_bits(), b.to_bits(), "{name} {config_name} {t:?}");
                        }
                        net += t.profit;
                        trades += 1;
                    }
                    assert_eq!(d.metrics.net_profit.to_bits(), f64::to_bits(net));
                }
            }
        }
    }
    assert!(trades > 10_000, "{trades} trades");
}
