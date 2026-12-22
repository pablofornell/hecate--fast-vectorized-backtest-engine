use super::*;
use crate::testing::{candles, closes, wave};
use crate::{ExitReason, Indicator, Level, Op, Operand, PriceField, Rule, Side, SideRules};
use ExitReason::*;

/// No costs, 100 units for a price of 10.
const FREE: Config = Config {
    initial_capital: 10_000.0,
    trade_value: 1_000.0,
    fee_bps: 0.0,
    slippage_bps: 0.0,
    spread: 0.0,
    commission_per_unit: 0.0,
    swap_long: 0.0,
    swap_short: 0.0,
};
const FLAT: [f64; 4] = [10.0, 10.5, 9.5, 10.0];
const STOP: Option<Level> = Some(Level::Percent { value: 10.0 });
const TARGET: Option<Level> = Some(Level::Percent { value: 20.0 });

/// The volume tells what the rules see: 1 = long entry, 2 = short entry,
/// 3 = both, 5 = exit.
fn run(rows: &[[f64; 4]], volume: &[f64], stop: Option<Level>, target: Option<Level>) -> Detail {
    let c = candles(rows, volume);
    let s = by_volume(stop, target);
    let detail = run_detail(&c, &s, &FREE).expect("detail");
    let batch = run_batch(&c, &[s], &FREE, &Control::default()).expect("batch");
    assert_eq!(batch, [detail.metrics]);
    detail
}

fn volume(op: Op, v: f64) -> Rule {
    Rule::Is(Operand::Price(PriceField::Volume), op, Operand::Value(v))
}

fn volume_is(v: f64) -> Rule {
    Rule::All(vec![volume(Op::Above, v - 0.5), volume(Op::Below, v + 0.5)])
}

fn by_volume(stop: Option<Level>, target: Option<Level>) -> Strategy {
    let side = |v| {
        Some(SideRules {
            entry: Rule::Any(vec![volume_is(v), volume_is(3.0)]),
            exit: Some(volume_is(5.0)),
            stop,
            target,
        })
    };
    Strategy {
        name: "test".into(),
        long: side(1.0),
        short: side(2.0),
    }
}

/// Entry candle, exit candle, entry price, exit price, reason.
type Row = (usize, usize, f64, f64, ExitReason);

#[track_caller]
fn check(detail: &Detail, side: Side, expected: &[Row]) {
    let rows: Vec<Row> = detail
        .trades
        .iter()
        .map(|t| {
            assert_eq!(t.side, side);
            (
                t.entry_index,
                t.exit_index,
                t.entry_price,
                t.exit_price,
                t.exit_reason,
            )
        })
        .collect();
    assert_eq!(rows, expected);
}

/// Signal at candle 0, entry at 10 at candle 1, then the given candle.
fn second_candle(side: Side, candle: [f64; 4]) -> Detail {
    let v = if side == Side::Long { 1.0 } else { 2.0 };
    run(
        &[FLAT, FLAT, candle, FLAT],
        &[v, 0.0, 0.0, 0.0],
        STOP,
        TARGET,
    )
}

#[test]
fn signals_fill_at_the_next_open() {
    let rows = [
        FLAT,
        [11.0, 12.0, 10.0, 11.5],
        [12.0, 13.0, 11.0, 12.5],
        [14.0, 15.0, 13.0, 14.5],
        FLAT,
    ];
    let d = run(&rows, &[1.0, 0.0, 5.0, 0.0, 0.0], None, None);
    check(&d, Side::Long, &[(1, 3, 11.0, 14.0, Signal)]);
    let d = run(&rows, &[2.0, 0.0, 5.0, 0.0, 0.0], None, None);
    check(&d, Side::Short, &[(1, 3, 11.0, 14.0, Signal)]);
    assert!(d.metrics.net_profit < 0.0);
}

#[test]
fn long_stop_and_target() {
    let long = |candle, exit, reason| {
        let d = second_candle(Side::Long, candle);
        check(&d, Side::Long, &[(1, 2, 10.0, exit, reason)]);
    };
    long([10.0, 11.0, 9.0, 10.0], 9.0, Stop); // touch
    long([10.0, 12.0, 9.5, 10.0], 12.0, Target); // touch
    long([10.0, 13.0, 8.0, 10.0], 9.0, Stop); // both
    long([8.0, 8.5, 7.0, 8.0], 8.0, Stop); // gap past the stop
    long([13.0, 14.0, 12.5, 13.0], 13.0, Target); // gap past the target
                                                  // Open past the target: filled at the open, before the low of the candle.
    long([13.0, 14.0, 8.0, 13.0], 13.0, Target);
}

#[test]
fn short_stop_and_target() {
    let short = |candle, exit, reason| {
        let d = second_candle(Side::Short, candle);
        check(&d, Side::Short, &[(1, 2, 10.0, exit, reason)]);
    };
    short([10.0, 11.0, 9.0, 10.0], 11.0, Stop);
    short([10.0, 10.5, 8.0, 10.0], 8.0, Target);
    short([10.0, 13.0, 7.0, 10.0], 11.0, Stop);
    short([12.0, 12.5, 11.5, 12.0], 12.0, Stop);
    short([7.0, 7.5, 6.0, 7.0], 7.0, Target);
    short([7.0, 13.0, 6.0, 7.0], 7.0, Target);
}

#[test]
fn a_level_is_touched_with_a_margin_and_fills_at_the_level() {
    // 5 % of 12.60 is 11.969999999999999 in the computer: a low of 11.97 touches.
    let level = 12.6 - 12.6 * 5.0 / 100.0;
    assert!(level < 11.97);
    let five = Some(Level::Percent { value: 5.0 });
    let open = [12.6; 4];
    for (low, touched) in [(11.97, true), (11.9701, false)] {
        let candle = [12.6, 12.7, low, 12.0];
        for (v, stop, target, side, reason) in [
            (1.0, five, None, Side::Long, Stop),
            (2.0, None, five, Side::Short, Target),
        ] {
            let d = run(&[open, candle, open], &[v, 0.0, 0.0], stop, target);
            let expected = if touched {
                (1, 1, 12.6, level, reason)
            } else {
                (1, 2, 12.6, 12.6, EndOfData)
            };
            check(&d, side, &[expected]);
        }
    }
}

#[test]
fn an_open_one_ulp_from_a_level_is_a_gap() {
    // 5 % of 12.60: the levels are 13.23 and 11.969999999999999, 1 ulp
    // below 11.97. An open of 11.97 touches the lower level.
    let five = Some(Level::Percent { value: 5.0 });
    let lower: f64 = 12.6 - 12.6 * 5.0 / 100.0;
    assert_eq!(lower.next_up(), 11.97);
    let open = [12.6; 4];
    // Long stop: filled at the open, not at the level.
    let candle = [11.97, 12.0, 11.5, 11.8];
    let d = run(&[open, open, candle], &[1.0, 0.0, 0.0], five, None);
    check(&d, Side::Long, &[(1, 2, 12.6, 11.97, Stop)]);
    // Short target at the open, before the stop that the high touches later.
    let candle = [11.97, 13.3, 11.9, 12.0];
    let d = run(&[open, open, candle], &[2.0, 0.0, 0.0], five, five);
    check(&d, Side::Short, &[(1, 2, 12.6, 11.97, Target)]);
}

#[test]
fn stop_in_the_entry_candle() {
    let fall = [10.0, 10.0, 8.0, 8.5];
    let d = run(&[FLAT, fall, FLAT], &[1.0, 0.0, 0.0], STOP, None);
    check(&d, Side::Long, &[(1, 1, 10.0, 9.0, Stop)]);
    assert_eq!(d.equity, [10_000.0, 9_900.0, 9_900.0]);
}

#[test]
fn a_new_signal_counts_at_the_close_of_the_exit_candle() {
    // Stop at candle 1 with a signal there: entry at 2. The signal at 2 is
    // ignored, the exit signal at 3 fills at 4 and the signal at 4 enters at 5.
    let fall = [10.0, 10.0, 8.0, 8.5];
    let rows = [FLAT, fall, FLAT, FLAT, FLAT, FLAT, FLAT];
    let d = run(&rows, &[1.0, 1.0, 1.0, 5.0, 1.0, 0.0, 0.0], STOP, None);
    check(
        &d,
        Side::Long,
        &[
            (1, 1, 10.0, 9.0, Stop),
            (2, 4, 10.0, 10.0, Signal),
            (5, 6, 10.0, 10.0, EndOfData),
        ],
    );
}

#[test]
fn opposite_and_conflicting_signals() {
    let rows = [FLAT; 5];
    // The short signal during the long trade has no effect.
    let d = run(&rows, &[1.0, 2.0, 2.0, 0.0, 0.0], None, None);
    check(&d, Side::Long, &[(1, 4, 10.0, 10.0, EndOfData)]);
    // Both at candle 0: nothing. Then a short.
    let d = run(&rows, &[3.0, 2.0, 0.0, 0.0, 0.0], None, None);
    check(&d, Side::Short, &[(2, 4, 10.0, 10.0, EndOfData)]);
}

#[test]
fn an_exit_signal_fills_before_the_stop_of_the_next_candle() {
    let fall = [9.8, 10.0, 8.0, 8.5];
    let d = run(&[FLAT, FLAT, fall, FLAT], &[1.0, 5.0, 0.0, 0.0], STOP, None);
    check(&d, Side::Long, &[(1, 2, 10.0, 9.8, Signal)]);
    // In the same candle the stop comes before the close, and so before the signal.
    let d = run(&[FLAT, FLAT, fall, FLAT], &[1.0, 0.0, 5.0, 0.0], STOP, None);
    check(&d, Side::Long, &[(1, 2, 10.0, 9.0, Stop)]);
}

#[test]
fn exit_rule_before_the_entry_has_no_effect() {
    // Entry and exit rule are both always true: exit signal at the entry candle.
    let always = volume(Op::Above, -1.0);
    let s = Strategy {
        name: String::new(),
        long: Some(SideRules {
            entry: always.clone(),
            exit: Some(always),
            stop: None,
            target: None,
        }),
        short: None,
    };
    let d = run_detail(&closes(&[10.0; 6]), &s, &FREE).expect("detail");
    check(
        &d,
        Side::Long,
        &[
            (1, 2, 10.0, 10.0, Signal),
            (3, 4, 10.0, 10.0, Signal),
            (5, 5, 10.0, 10.0, EndOfData),
        ],
    );
}

#[test]
fn the_last_candle() {
    // A signal there has no next open.
    let d = run(&[FLAT; 3], &[0.0, 0.0, 1.0], None, None);
    check(&d, Side::Long, &[]);
    // An exit signal there also not: end of data at the close.
    let end = [10.0, 10.5, 9.5, 10.2];
    let d = run(&[FLAT, FLAT, end], &[1.0, 0.0, 5.0], None, None);
    check(&d, Side::Long, &[(1, 2, 10.0, 10.2, EndOfData)]);
    // Entry in the last candle.
    let d = run(&[FLAT, FLAT, end], &[0.0, 1.0, 0.0], None, None);
    check(&d, Side::Long, &[(2, 2, 10.0, 10.2, EndOfData)]);
    // The stop comes before the end of the data.
    let fall = [10.0, 10.5, 8.0, 10.2];
    let d = run(&[FLAT, FLAT, fall], &[1.0, 0.0, 0.0], STOP, None);
    check(&d, Side::Long, &[(1, 2, 10.0, 9.0, Stop)]);
}

#[test]
fn atr_levels() {
    // All true ranges are 1, so ATR(3) = 1 from candle 2. The signals at 0 and
    // 1 have no ATR: the entry is at 3, with the stop at 8.
    let atr = Some(Level::Atr {
        period: 3,
        mult: 2.0,
    });
    let fall = [10.0, 10.0, 7.0, 7.5];
    let rows = [FLAT, FLAT, FLAT, FLAT, fall, FLAT];
    let d = run(&rows, &[1.0, 1.0, 1.0, 0.0, 0.0, 0.0], atr, None);
    check(&d, Side::Long, &[(3, 4, 10.0, 8.0, Stop)]);
    let d = run(&rows, &[2.0, 2.0, 2.0, 0.0, 0.0, 0.0], None, atr);
    check(&d, Side::Short, &[(3, 4, 10.0, 8.0, Target)]);
}

#[test]
fn atr_comes_from_the_signal_candle() {
    // ATR(1): 1 at the signal, 3 in the entry candle.
    let atr = Some(Level::Atr {
        period: 1,
        mult: 1.0,
    });
    let wide = [10.0, 12.5, 9.5, 10.0];
    let low = [10.0, 10.0, 8.5, 9.0];
    let d = run(&[FLAT, wide, low], &[1.0, 0.0, 0.0], atr, None);
    check(&d, Side::Long, &[(1, 2, 10.0, 9.0, Stop)]);
}

#[test]
fn levels_that_can_never_be_hit() {
    let far = Some(Level::Atr {
        period: 1,
        mult: 1e6,
    });
    let d = run(&[FLAT; 4], &[1.0, 0.0, 0.0, 0.0], far, far);
    check(&d, Side::Long, &[(1, 3, 10.0, 10.0, EndOfData)]);
    let d = run(&[FLAT; 4], &[2.0, 0.0, 0.0, 0.0], far, far);
    check(&d, Side::Short, &[(1, 3, 10.0, 10.0, EndOfData)]);
}

#[test]
fn costs_of_stops_and_targets() {
    // Entry open 10, 1 % slippage, 2 % fee, 1000 per trade. Stop 10 %, target 20 %.
    let config = Config {
        fee_bps: 200.0,
        slippage_bps: 100.0,
        ..FREE
    };
    let rows = |candle| [FLAT, FLAT, candle, FLAT];
    let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} is not {b}");
    // Long entry buys at 10.10: 99.00990099 units, entry fee 20.
    // Stop 9 sells at 8.91: exit fee 99.0099 * 8.91 * 0.02 = 17.64356436,
    // gross 99.0099 * (8.91 - 10.10) = -117.82178218.
    // Target 12 sells at 11.88: exit fee 23.52475248, gross 176.23762376.
    // Short entry sells at 9.90: 101.01010101 units, entry fee 20.
    // Stop 11 buys at 11.11: exit fee 22.44444444, gross -122.22222222.
    // Target 8 buys at 8.08: exit fee 16.32323232, gross 183.83838384.
    let cases = [
        (
            1.0,
            [10.0, 10.5, 8.5, 9.0],
            Stop,
            10.1,
            8.91,
            37.64356436,
            -155.46534653,
        ),
        (
            1.0,
            [10.0, 12.5, 9.5, 12.0],
            Target,
            10.1,
            11.88,
            43.52475248,
            132.71287129,
        ),
        (
            2.0,
            [10.0, 11.5, 9.5, 11.0],
            Stop,
            9.9,
            11.11,
            42.44444444,
            -164.66666667,
        ),
        (
            2.0,
            [10.0, 10.5, 7.5, 8.0],
            Target,
            9.9,
            8.08,
            36.32323232,
            147.51515152,
        ),
    ];
    for (v, candle, reason, entry, exit, fees, profit) in cases {
        let c = candles(&rows(candle), &[v, 0.0, 0.0, 0.0]);
        let d = run_detail(&c, &by_volume(STOP, TARGET), &config).expect("detail");
        let t = d.trades[0];
        assert_eq!((t.entry_index, t.exit_index, t.exit_reason), (1, 2, reason));
        near(t.entry_price, entry);
        near(t.exit_price, exit);
        assert!((t.fees - fees).abs() < 1e-8, "{} is not {fees}", t.fees);
        assert!(
            (t.profit - profit).abs() < 1e-8,
            "{} is not {profit}",
            t.profit
        );
        near(d.metrics.net_profit, t.profit);
    }
}

#[test]
fn costs() {
    // 1 % slippage, 2 % fee.
    let config = Config {
        fee_bps: 200.0,
        slippage_bps: 100.0,
        ..FREE
    };
    let rows = [FLAT, FLAT, [20.0, 20.0, 20.0, 20.0], [20.0; 4]];
    let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} is not {b}");
    for (v, entry, exit, gross) in [
        (1.0, 10.1, 19.8, 9.7 / 10.1 * 1_000.0),
        (2.0, 9.9, 20.2, -10.3 / 9.9 * 1_000.0),
    ] {
        let c = candles(&rows, &[v, 5.0, 0.0, 0.0]);
        let d = run_detail(&c, &by_volume(None, None), &config).expect("detail");
        let t = d.trades[0];
        near(t.entry_price, entry);
        near(t.exit_price, exit);
        near(t.units, 1_000.0 / entry);
        let fees = 20.0 + 1_000.0 / entry * exit * 0.02;
        near(t.fees, fees);
        near(t.profit, gross - fees);
        // The entry costs are in the equity from the entry candle.
        let sign = if v == 1.0 { 1.0 } else { -1.0 };
        let open = 1_000.0 / entry * (10.0 - entry) * sign - 20.0;
        near(d.equity[0], 10_000.0);
        near(d.equity[1], 10_000.0 + open);
        near(d.equity[2], 10_000.0 + gross - fees);
        assert_eq!(d.equity[3], d.equity[2]);
    }
}

#[test]
fn metrics_by_hand() {
    // 100 units. Equity: 10000, 10100, 9900, 10200, 10200 (closed at 12), then
    // a new trade of 1000/12 units that loses 3 per unit, 250 in total.
    let rows = [
        [10.0; 4],
        [10.0, 11.0, 10.0, 11.0],
        [11.0, 11.0, 9.0, 9.0],
        [9.0, 12.0, 9.0, 12.0],
        [12.0; 4],
        [12.0, 12.0, 9.0, 9.0],
    ];
    let d = run(&rows, &[1.0, 0.0, 0.0, 5.0, 1.0, 0.0], None, None);
    let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} is not {b}");
    for (a, b) in d
        .equity
        .iter()
        .zip([10_000.0, 10_100.0, 9_900.0, 10_200.0, 10_200.0, 9_950.0])
    {
        near(*a, b);
    }
    let m = d.metrics;
    assert_eq!(m.trades, 2);
    near(m.net_profit, -50.0);
    near(m.max_drawdown, 250.0);
    near(m.max_drawdown_pct, 250.0 / 10_200.0);
    near(m.win_rate.expect("win rate"), 0.5);
    near(m.profit_factor.expect("profit factor"), 0.8);
    // Changes 0, 100, -200, 300, 0, -250.
    let mean = -50.0 / 6.0;
    let variance: f64 = (1e4 + 4e4 + 9e4 + 6.25e4) / 6.0 - mean * mean;
    near(
        m.sharpe.expect("Sharpe"),
        mean / variance.sqrt() * 365.25f64.sqrt(),
    );
}

#[test]
fn metrics_without_trades_or_changes() {
    let d = run(&[FLAT; 4], &[0.0; 4], None, None);
    let nothing = Metrics {
        net_profit: 0.0,
        max_drawdown: 0.0,
        max_drawdown_pct: 0.0,
        sharpe: None,
        profit_factor: None,
        win_rate: None,
        trades: 0,
    };
    assert_eq!(d.metrics, nothing);
    assert_eq!(d.equity, [10_000.0; 4]);
    // A trade at constant prices without costs: not a winner, no Sharpe.
    let d = run(&[FLAT; 4], &[1.0, 0.0, 0.0, 0.0], None, None);
    let one_trade = Metrics {
        trades: 1,
        win_rate: Some(0.0),
        ..nothing
    };
    assert_eq!(d.metrics, one_trade);
}

fn averages(fast: u32, slow: u32, stop: Option<Level>, target: Option<Level>) -> Strategy {
    let ema = |period| Operand::Indicator(Indicator::Ema { period });
    let side = |entry, exit| {
        Some(SideRules {
            entry: Rule::Is(ema(fast), entry, ema(slow)),
            exit: Some(Rule::Is(ema(fast), exit, ema(slow))),
            stop,
            target,
        })
    };
    Strategy {
        name: format!("{fast}/{slow}"),
        long: side(Op::CrossesAbove, Op::Below),
        short: side(Op::CrossesBelow, Op::Above),
    }
}

fn many() -> Vec<Strategy> {
    let atr = Some(Level::Atr {
        period: 14,
        mult: 1.5,
    });
    let mut all = Vec::new();
    for fast in 1..12 {
        for slow in [13, 20, 35] {
            for (stop, target) in [(None, None), (STOP, None), (atr, TARGET), (atr, atr)] {
                all.push(averages(fast, slow, stop, target));
            }
        }
    }
    all
}

/// The metrics again, directly from the definitions and the detail.
fn direct_metrics(d: &Detail, c: &Candles, config: &Config) -> Metrics {
    let (mut peak, mut dd, mut dd_pct) = (config.initial_capital, 0.0f64, 0.0f64);
    let mut last = config.initial_capital;
    let mut changes = Vec::new();
    for e in &d.equity {
        peak = peak.max(*e);
        dd = dd.max(peak - e);
        dd_pct = dd_pct.max((peak - e) / peak);
        changes.push(e - last);
        last = *e;
    }
    let n = changes.len() as f64;
    let mean = changes.iter().sum::<f64>() / n;
    let deviation = (changes.iter().map(|x| (x - mean).powi(2)).sum::<f64>() / n).sqrt();
    let profits = || d.trades.iter().map(|t| t.profit);
    let won: f64 = profits().filter(|p| *p > 0.0).sum();
    let lost: f64 = profits().filter(|p| *p < 0.0).sum();
    Metrics {
        net_profit: profits().sum(),
        max_drawdown: dd,
        max_drawdown_pct: dd_pct,
        sharpe: (deviation > 0.0).then(|| mean / deviation * c.per_year().sqrt()),
        profit_factor: (lost < 0.0).then(|| won / -lost),
        win_rate: (!d.trades.is_empty())
            .then(|| profits().filter(|p| *p > 0.0).count() as f64 / d.trades.len() as f64),
        trades: d.trades.len() as u32,
    }
}

#[test]
fn batch_is_equal_to_detail_and_to_the_definitions() {
    let config = Config::default();
    let strategies = many();
    let mut trades = 0;
    for n in [2, 63, 64, 65, 128, 129, 3_000] {
        let c = wave(n);
        let control = Control::default();
        let batch = run_batch(&c, &strategies, &config, &control).expect("batch");
        assert_eq!(control.done(), strategies.len());
        for (s, m) in strategies.iter().zip(&batch) {
            let d = run_detail(&c, s, &config).expect("detail");
            assert_eq!(d.metrics, *m);
            assert_eq!(d.equity.len(), n);
            assert_eq!(d.equity[n - 1], config.initial_capital + m.net_profit);
            let e = direct_metrics(&d, &c, &config);
            assert_eq!(e.trades, m.trades);
            assert_eq!(e.win_rate, m.win_rate);
            assert_eq!(e.sharpe.is_some(), m.sharpe.is_some());
            assert_eq!(e.profit_factor.is_some(), m.profit_factor.is_some());
            for (a, b) in [
                (e.net_profit, m.net_profit),
                (e.max_drawdown, m.max_drawdown),
                (e.max_drawdown_pct, m.max_drawdown_pct),
                (e.sharpe.unwrap_or(0.0), m.sharpe.unwrap_or(0.0)),
                (
                    e.profit_factor.unwrap_or(0.0),
                    m.profit_factor.unwrap_or(0.0),
                ),
            ] {
                assert!((a - b).abs() <= 1e-8 * a.abs().max(1.0), "{a} is not {b}");
            }
            trades += m.trades;
        }
    }
    assert!(trades > 1_000, "the test must make trades: {trades}");
}

#[test]
fn trades_over_word_borders() {
    // Entry at 1, exit signal around the borders of the 64 candle words.
    for exit in [62, 63, 64, 65, 126, 127, 128] {
        for n in [exit + 1, exit + 2, 192] {
            let x: Vec<f64> = (0..n).map(|t| 10.0 + t as f64).collect();
            let rows: Vec<_> = x.iter().map(|v| [*v; 4]).collect();
            let mut v = vec![0.0; n];
            v[0] = 1.0;
            v[exit] = 5.0;
            let d = run(&rows, &v, None, None);
            let expected = if exit + 1 < n {
                (1, exit + 1, 11.0, x[exit + 1], Signal)
            } else {
                (1, exit, 11.0, x[exit], EndOfData)
            };
            check(&d, Side::Long, &[expected]);
            for (t, e) in d.equity.iter().enumerate() {
                let price = x[t.clamp(1, expected.1)];
                let direct = 10_000.0 + 1_000.0 / 11.0 * (price - 11.0);
                assert!((e - direct).abs() < 1e-9, "t = {t}: {e} is not {direct}");
            }
        }
    }
}

#[test]
fn the_number_of_threads_changes_nothing() {
    let c = wave(1_000);
    let run = |threads| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build()
            .expect("pool")
            .install(|| run_batch(&c, &many(), &Config::default(), &Control::default()))
            .expect("batch")
    };
    assert_eq!(run(1), run(4));
}

#[test]
fn cancel() {
    let control = Control::default();
    control.cancel();
    let result = run_batch(&wave(100), &many(), &Config::default(), &control);
    assert_eq!(result, Err(Error::Cancelled));
    assert_eq!(control.done(), 0);
}

#[test]
fn memory_limit_counts_different_indicators() {
    let c = wave(100);
    // Used two times each, but there are only EMA 5, EMA 20 and ATR 14.
    let atr = Some(Level::Atr {
        period: 14,
        mult: 1.0,
    });
    let strategies = [averages(5, 20, atr, None), averages(5, 20, None, atr)];
    let needed = 3 * 100 * 8;
    let run = |limit| {
        let mut control = Control::default();
        control.max_indicator_bytes = limit;
        run_batch(&c, &strategies, &Config::default(), &control)
    };
    assert!(run(needed).is_ok());
    let limit = needed - 1;
    assert_eq!(run(limit), Err(Error::Memory { needed, limit }));
}

#[test]
fn groups_of_strategies_give_the_same_results() {
    let c = wave(300);
    let strategies = many();
    let config = Config::default();
    let all = run_batch(&c, &strategies, &config, &Control::default()).expect("batch");
    // EMA fast, EMA slow and ATR 14: room for one or two strategies at a time.
    for columns in [3, 4, 5] {
        let mut control = Control::default();
        control.max_indicator_bytes = columns * 300 * 8;
        let groups = crate::indicators::groups(&strategies, 300, control.max_indicator_bytes);
        assert!(groups.expect("groups").len() > 10);
        let grouped = run_batch(&c, &strategies, &config, &control).expect("batch");
        assert_eq!(grouped, all);
        assert_eq!(control.done(), strategies.len());
    }
    // Two columns: the strategies with an ATR level do not fit alone.
    let mut control = Control::default();
    control.max_indicator_bytes = 2 * 300 * 8 + 7;
    let result = run_batch(&c, &strategies, &config, &control);
    let (needed, limit) = (3 * 300 * 8, 2 * 300 * 8 + 7);
    assert_eq!(result, Err(Error::Memory { needed, limit }));
}

#[test]
fn cash_limits_keep_the_metrics_finite() {
    let c = wave(300);
    let run = |initial_capital, trade_value| {
        let config = Config {
            initial_capital,
            trade_value,
            ..Config::default()
        };
        run_batch(&c, &many(), &config, &Control::default())
    };
    let (low, high) = (1e-6, 1e15);
    for (capital, trade) in [(low, low), (low, high), (high, low), (high, high)] {
        let metrics = run(capital, trade).expect("the limits are valid");
        assert!(metrics.iter().any(|m| m.trades > 0));
        for m in metrics {
            assert!(m.net_profit.is_finite() && m.max_drawdown.is_finite());
            assert!(m.max_drawdown_pct.is_finite());
            let optional = [m.sharpe, m.profit_factor, m.win_rate];
            assert!(optional.into_iter().flatten().all(f64::is_finite));
        }
    }
    for bad in [
        0.0,
        -1.0,
        1e-320,
        9e-7,
        1.1e15,
        1e308,
        f64::INFINITY,
        f64::NAN,
    ] {
        assert!(matches!(run(bad, 1_000.0), Err(Error::Config(_))), "{bad}");
        assert!(matches!(run(1_000.0, bad), Err(Error::Config(_))), "{bad}");
    }
}

#[test]
fn invalid_input() {
    let c = wave(10);
    let bad_config = Config {
        trade_value: 0.0,
        ..FREE
    };
    let control = Control::default();
    let result = run_batch(&c, &many(), &bad_config, &control);
    assert!(matches!(result, Err(Error::Config(_))));
    let mut strategies = many();
    strategies[3] = averages(0, 5, None, None);
    let result = run_batch(&c, &strategies, &FREE, &control);
    assert!(matches!(result, Err(Error::Strategy { .. })));
    let result = run_detail(&c, &strategies[3], &FREE);
    assert!(matches!(result, Err(Error::Strategy { .. })));
    assert_eq!(run_batch(&c, &[], &FREE, &control), Ok(vec![]));
}

/// The trades of one window, with the signals of `by_volume`.
fn window_trades(v: &[f64], window: Range<usize>) -> Vec<(usize, usize, ExitReason)> {
    let rows: Vec<_> = (0..v.len()).map(|t| [10.0 + t as f64; 4]).collect();
    let c = candles(&rows, v);
    let s = by_volume(None, None);
    let d = run_detail_window(&c, &s, window.clone(), &FREE).expect("detail");
    let batch = run_batch_windows(
        &c,
        &[s],
        std::slice::from_ref(&window),
        &FREE,
        &Control::default(),
    );
    assert_eq!(batch, Ok(vec![vec![d.metrics]]));
    assert_eq!(d.equity.len(), window.len());
    assert_eq!(d.equity[0], FREE.initial_capital);
    assert_eq!(
        d.equity[window.len() - 1],
        FREE.initial_capital + d.metrics.net_profit
    );
    let row = |t: &Trade| (t.entry_index, t.exit_index, t.exit_reason);
    d.trades.iter().map(row).collect()
}

#[test]
fn the_borders_of_a_window() {
    for s in [1, 5, 62, 63, 64, 65] {
        for e in [s + 4, 127, 128, 129] {
            let n = 140;
            let with = |signals: &[(usize, f64)]| {
                let mut v = vec![0.0; n];
                signals.iter().for_each(|(t, x)| v[*t] = *x);
                window_trades(&v, s..e)
            };
            // The first signal is at s, the last one at e-2.
            assert_eq!(with(&[(s - 1, 1.0)]), []);
            assert_eq!(with(&[(s, 1.0)]), [(s + 1, e - 1, EndOfData)]);
            assert_eq!(with(&[(e - 2, 1.0)]), [(e - 1, e - 1, EndOfData)]);
            assert_eq!(with(&[(e - 1, 1.0)]), []);
            // The same for an exit rule.
            let exit = |t| with(&[(s, 1.0), (t, 5.0)]);
            assert_eq!(exit(e - 2), [(s + 1, e - 1, Signal)]);
            assert_eq!(exit(e - 1), [(s + 1, e - 1, EndOfData)]);
            assert_eq!(exit(e), [(s + 1, e - 1, EndOfData)]);
        }
    }
}

#[test]
fn a_level_after_the_window_is_not_touched() {
    // The stop at 9 is touched at candle 4, the target at 12 at candle 5.
    let mut rows = [FLAT; 7];
    rows[4] = [10.0, 10.5, 8.0, 10.0];
    rows[5] = [10.0, 13.0, 9.5, 10.0];
    let c = candles(&rows, &[1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]);
    let run = |stop, end| {
        let s = by_volume(stop, TARGET);
        run_detail_window(&c, &s, 0..end, &FREE).expect("detail")
    };
    check(&run(STOP, 4), Side::Long, &[(1, 3, 10.0, 10.0, EndOfData)]);
    check(&run(STOP, 5), Side::Long, &[(1, 4, 10.0, 9.0, Stop)]);
    check(&run(None, 5), Side::Long, &[(1, 4, 10.0, 10.0, EndOfData)]);
    check(&run(None, 6), Side::Long, &[(1, 5, 10.0, 12.0, Target)]);
}

#[test]
fn a_window_reads_the_candles_before_it() {
    // A cross at candle 3 reads candle 2.
    let c = closes(&[1.0, 1.0, 1.0, 3.0, 3.0, 3.0, 3.0]);
    let close = Operand::Price(PriceField::Close);
    let with = |entry, stop| Strategy {
        name: "test".into(),
        long: Some(SideRules {
            entry,
            exit: None,
            stop,
            target: Some(Level::Percent { value: 500.0 }),
        }),
        short: None,
    };
    let trades = |s: &Strategy, window| {
        let d = run_detail_window(&c, s, window, &FREE).expect("detail");
        d.trades.iter().map(|t| t.entry_index).collect::<Vec<_>>()
    };
    let cross = with(Rule::Is(close, Op::CrossesAbove, Operand::Value(2.0)), None);
    assert_eq!(trades(&cross, 3..7), [4]);
    assert!(trades(&cross, 4..7).is_empty());
    // SMA(3) and ATR(3) have a value at the first candle of the window.
    let atr = Some(Level::Atr {
        period: 3,
        mult: 1.0,
    });
    let sma = Operand::Indicator(Indicator::Sma { period: 3 });
    let warm = with(Rule::Is(close, Op::Above, sma), atr);
    assert_eq!(trades(&warm, 3..7), [4]);
    // ATR(3) at candle 3 is 2/3, not the 0 of candle 4 alone: the stop is at 3 - 2/3.
    let c = candles(
        &[
            [1.0; 4],
            [1.0; 4],
            [1.0; 4],
            [3.0; 4],
            [3.0, 3.0, 1.0, 3.0],
            [3.0; 4],
        ],
        &[1.0; 6],
    );
    let d = run_detail_window(&c, &warm, 3..6, &FREE).expect("detail");
    assert_eq!(d.trades[0].exit_reason, Stop);
    assert!((d.trades[0].exit_price - (3.0 - 2.0 / 3.0)).abs() < 1e-12);
}

#[test]
fn window_metrics_use_only_the_window() {
    // One day per candle, then one hour per candle: the year has more candles.
    let n = 200;
    let day = 86_400_000;
    let time = (0..n as i64)
        .map(|t| t.min(100) * day + (t - 100).max(0) * day / 24)
        .collect();
    let w = wave(n);
    let col = |x: &[f64]| x.to_vec();
    let c = Candles::new(
        time,
        col(w.open()),
        col(w.high()),
        col(w.low()),
        col(w.close()),
        col(w.volume()),
    )
    .expect("candles");
    let config = Config::default();
    for (window, per_year) in [(10..90, 365.25), (100..200, 24.0 * 365.25)] {
        let mut some = 0;
        for s in many() {
            let d = run_detail_window(&c, &s, window.clone(), &config).expect("detail");
            // `direct_metrics` uses the times of all its candles.
            let all = direct_metrics(&d, &c, &config).sharpe;
            let expected = all.map(|s| s * (per_year / c.per_year()).sqrt());
            match (expected, d.metrics.sharpe) {
                (Some(a), Some(b)) => {
                    assert!((a - b).abs() < 1e-8 * a.abs().max(1.0), "{a} is not {b}");
                    some += 1;
                }
                (a, b) => assert_eq!(a, b),
            }
        }
        assert!(some > 50);
    }
}

#[test]
fn windows_keep_their_order_and_can_overlap() {
    let c = wave(300);
    let (strategies, config, control) = (many(), Config::default(), Control::default());
    let windows = [150..300, 0..100, 50..200, 0..300, 50..200, 298..300];
    let batch = run_batch_windows(&c, &strategies, &windows, &config, &control).expect("batch");
    // Strategies, not windows.
    assert_eq!(control.done(), strategies.len());
    assert_eq!(batch.len(), strategies.len());
    for (s, metrics) in strategies.iter().zip(&batch) {
        assert_eq!(metrics.len(), windows.len());
        for (window, m) in windows.iter().zip(metrics) {
            let d = run_detail_window(&c, s, window.clone(), &config).expect("detail");
            assert_eq!(d.metrics, *m);
        }
    }
    let cancelled = Control::default();
    cancelled.cancel();
    let result = run_batch_windows(&c, &strategies, &windows, &config, &cancelled);
    assert_eq!(result, Err(Error::Cancelled));
    assert_eq!(cancelled.done(), 0);
}

/// `run_batch_details` gives the same errors as `run_batch_windows`, and then never calls `map`.
#[test]
#[allow(clippy::reversed_empty_ranges, clippy::single_range_in_vec_init)]
fn batch_details_checks_its_input() {
    let c = wave(100);
    let good = many();
    let mut invalid = many();
    invalid[1].long = None;
    invalid[1].short = None;
    let no_nights = Config {
        swap_long: -0.1,
        ..FREE
    };
    let wide = Config {
        spread: 1e6,
        ..FREE
    };
    let small = || {
        let mut control = Control::default();
        control.max_indicator_bytes = 8;
        control
    };
    let cancelled = || {
        let control = Control::default();
        control.cancel();
        control
    };
    let normal = Control::default;
    let check =
        |s: &[Strategy], w: &[Range<usize>], config: &Config, control: &dyn Fn() -> Control| {
            let expected = run_batch_windows(&c, s, w, config, &control()).expect_err("an error");
            let result = run_batch_details(&c, s, w, config, &control(), |_, _| panic!("map runs"));
            let result: Result<Vec<()>, Error> = result;
            assert_eq!(result, Err(expected.clone()));
            expected
        };
    for bad in [3..3, 3..4, 5..2, 90..101, 100..102, 0..usize::MAX] {
        let e = check(&good, &[0..100, bad], &FREE, &normal);
        assert!(matches!(e, Error::Window(_)), "{e:?}");
    }
    let e = check(&good, &[], &FREE, &normal);
    assert!(matches!(e, Error::Window(_)), "{e:?}");
    for config in [no_nights, wide] {
        let e = check(&good, &[0..100], &config, &normal);
        assert!(matches!(e, Error::Config(_)), "{e:?}");
    }
    check(&invalid, &[0..100], &FREE, &normal);
    let e = check(&good, &[0..100], &FREE, &small);
    assert!(matches!(e, Error::Memory { .. }), "{e:?}");
    let e = check(&good, &[0..100], &FREE, &cancelled);
    assert_eq!(e, Error::Cancelled);
    let none = run_batch_details(&c, &[], &[0..100], &FREE, &normal(), |i, _| i);
    assert_eq!(none, Ok(vec![]));
}

#[test]
#[allow(clippy::single_range_in_vec_init)]
fn cancel_batch_details_from_map() {
    let (c, control) = (wave(100), Control::default());
    let result = run_batch_details(&c, &many(), &[0..100], &FREE, &control, |_, _| {
        control.cancel()
    });
    assert_eq!(result, Err(Error::Cancelled));
}

#[test]
#[allow(clippy::reversed_empty_ranges, clippy::single_range_in_vec_init)]
fn invalid_windows() {
    let c = wave(10);
    let strategies = many();
    let batch = |strategies: &[Strategy], windows: &[Range<usize>]| {
        run_batch_windows(&c, strategies, windows, &FREE, &Control::default())
    };
    for bad in [3..3, 3..4, 5..2, 8..11, 10..12, 0..usize::MAX] {
        let result = batch(&strategies, &[0..10, bad.clone()]);
        assert!(matches!(result, Err(Error::Window(_))), "{bad:?}");
        let result = run_detail_window(&c, &strategies[0], bad.clone(), &FREE);
        assert!(matches!(result, Err(Error::Window(_))), "{bad:?}");
    }
    assert!(matches!(batch(&strategies, &[]), Err(Error::Window(_))));
    assert!(batch(&strategies, &[8..10]).is_ok());
    assert_eq!(batch(&[], &[0..10]), Ok(vec![]));
}
