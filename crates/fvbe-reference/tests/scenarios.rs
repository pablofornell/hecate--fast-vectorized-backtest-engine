//! Hand-calculated trades. The signals are written in the volume column, so that each
//! test says on which candle a rule is true:
//! 10 = long entry, 20 = short entry, 30 = long exit, 40 = short exit, 1 = nothing.
use fvbe_engine::{
    Candles, Config, Error, ExitReason, Level, Op, Operand, PriceField, Rule, Side, SideRules,
    Strategy, Trade,
};
use fvbe_reference::run;

type Row = (f64, f64, f64, f64, f64);

const QUIET: Row = (100.0, 101.0, 99.0, 100.0, 1.0);
const LONG_ENTRY: f64 = 10.0;
const SHORT_ENTRY: f64 = 20.0;
const LONG_EXIT: f64 = 30.0;
const SHORT_EXIT: f64 = 40.0;

fn row(o: f64, h: f64, l: f64, c: f64, v: f64) -> Row {
    (o, h, l, c, v)
}

fn quiet_with(v: f64) -> Row {
    (100.0, 101.0, 99.0, 100.0, v)
}

fn candles(rows: &[Row]) -> Candles {
    let col = |f: fn(&Row) -> f64| rows.iter().map(f).collect::<Vec<_>>();
    Candles::new(
        (0..rows.len() as i64).map(|i| i * 3_600_000).collect(),
        col(|r| r.0),
        col(|r| r.1),
        col(|r| r.2),
        col(|r| r.3),
        col(|r| r.4),
    )
    .unwrap()
}

fn volume_is(code: f64) -> Rule {
    Rule::All(vec![
        Rule::Is(
            Operand::Price(PriceField::Volume),
            Op::Above,
            Operand::Value(code - 5.0),
        ),
        Rule::Is(
            Operand::Price(PriceField::Volume),
            Op::Below,
            Operand::Value(code + 5.0),
        ),
    ])
}

fn volume_above(v: f64) -> Rule {
    Rule::Is(
        Operand::Price(PriceField::Volume),
        Op::Above,
        Operand::Value(v),
    )
}

fn pct(value: f64) -> Option<Level> {
    Some(Level::Percent { value })
}

fn side_rules(
    entry: Rule,
    exit: Option<Rule>,
    stop: Option<Level>,
    target: Option<Level>,
) -> SideRules {
    SideRules {
        entry,
        exit,
        stop,
        target,
    }
}

fn strategy(long: Option<SideRules>, short: Option<SideRules>) -> Strategy {
    Strategy {
        name: "test".into(),
        long,
        short,
    }
}

/// Entry code, then a 5 % stop and a 5 % target around the entry open.
fn stop_target_strategy(side: Side) -> Strategy {
    match side {
        Side::Long => strategy(
            Some(side_rules(volume_is(LONG_ENTRY), None, pct(5.0), pct(5.0))),
            None,
        ),
        Side::Short => strategy(
            None,
            Some(side_rules(volume_is(SHORT_ENTRY), None, pct(5.0), pct(5.0))),
        ),
    }
}

fn free() -> Config {
    Config {
        fee_bps: 0.0,
        slippage_bps: 0.0,
        ..Config::default()
    }
}

fn near(a: f64, b: f64) {
    assert!((a - b).abs() <= 1e-9 * b.abs().max(1.0), "{a} != {b}");
}

fn only(trades: &[Trade]) -> &Trade {
    assert_eq!(trades.len(), 1, "{trades:?}");
    &trades[0]
}

#[test]
fn long_fills_at_the_next_open_and_exits_by_signal() {
    let rows = [
        QUIET,
        quiet_with(LONG_ENTRY),                     // signal at the close of 1
        row(102.0, 103.0, 101.0, 102.0, 1.0),       // filled at 102
        row(102.0, 104.0, 101.0, 103.0, LONG_EXIT), // exit signal at the close of 3
        row(105.0, 106.0, 104.0, 105.0, 1.0),       // exit at 105
        row(105.0, 106.0, 104.0, 105.0, 1.0),
    ];
    let s = strategy(
        Some(side_rules(
            volume_is(LONG_ENTRY),
            Some(volume_is(LONG_EXIT)),
            None,
            None,
        )),
        None,
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.side, t.entry_index, t.exit_index), (Side::Long, 2, 4));
    assert_eq!(t.exit_reason, ExitReason::Signal);
    near(t.entry_price, 102.0);
    near(t.exit_price, 105.0);
    near(t.units, 10_000.0 / 102.0);
    near(t.profit, 10_000.0 / 102.0 * 3.0);
    // Equity: flat until the entry candle, then the open result, then the closed profit.
    let units = 10_000.0 / 102.0;
    let expected = [
        10_000.0,
        10_000.0,
        10_000.0,
        10_000.0 + units * 1.0,
        10_000.0 + units * 3.0,
        10_000.0 + units * 3.0,
    ];
    for (e, x) in d.equity.iter().zip(expected) {
        near(*e, x);
    }
}

#[test]
fn short_fills_at_the_next_open_and_exits_by_signal() {
    let rows = [
        QUIET,
        quiet_with(SHORT_ENTRY),
        row(102.0, 103.0, 101.0, 102.0, 1.0),
        row(102.0, 103.0, 100.0, 101.0, SHORT_EXIT),
        row(99.0, 100.0, 98.0, 99.0, 1.0),
        row(99.0, 100.0, 98.0, 99.0, 1.0),
    ];
    let s = strategy(
        None,
        Some(side_rules(
            volume_is(SHORT_ENTRY),
            Some(volume_is(SHORT_EXIT)),
            None,
            None,
        )),
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.side, t.entry_index, t.exit_index), (Side::Short, 2, 4));
    assert_eq!(t.exit_reason, ExitReason::Signal);
    near(t.profit, 10_000.0 / 102.0 * 3.0);
    let units = 10_000.0 / 102.0;
    near(d.equity[3], 10_000.0 + units * 1.0); // close 101 against a short at 102
    near(d.equity[5], 10_000.0 + units * 3.0);
}

/// Signal at 1, entry candle 2 opens at 100, so stop and target are at 95 and 105 (long)
/// or 105 and 95 (short). `exit` is the candle that follows (index 3).
fn check_exit(
    side: Side,
    entry_candle: Row,
    next: Row,
    reason: ExitReason,
    exit_index: usize,
    market: f64,
) {
    let code = if side == Side::Long {
        LONG_ENTRY
    } else {
        SHORT_ENTRY
    };
    let rows = [QUIET, quiet_with(code), entry_candle, next, QUIET];
    let d = run(&candles(&rows), &stop_target_strategy(side), &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(
        (t.entry_index, t.exit_index, t.exit_reason),
        (2, exit_index, reason)
    );
    near(t.entry_price, 100.0);
    near(t.exit_price, market);
    let dir = if side == Side::Long { 1.0 } else { -1.0 };
    near(t.profit, 100.0 * (market - 100.0) * dir); // 100 units
}

#[test]
fn long_stop_wins_when_stop_and_target_are_in_one_candle() {
    let wide = row(100.0, 106.0, 94.0, 100.0, 1.0);
    check_exit(Side::Long, QUIET, wide, ExitReason::Stop, 3, 95.0);
}

#[test]
fn long_target_is_hit_at_the_target_price() {
    let up = row(100.0, 106.0, 99.0, 105.0, 1.0);
    check_exit(Side::Long, QUIET, up, ExitReason::Target, 3, 105.0);
}

#[test]
fn long_gap_past_the_stop_exits_at_the_open() {
    let gap = row(90.0, 92.0, 89.0, 91.0, 1.0);
    check_exit(Side::Long, QUIET, gap, ExitReason::Stop, 3, 90.0);
}

#[test]
fn long_gap_past_the_target_exits_at_the_open() {
    let gap = row(110.0, 111.0, 109.0, 110.0, 1.0);
    check_exit(Side::Long, QUIET, gap, ExitReason::Target, 3, 110.0);
}

#[test]
fn long_target_at_the_open_beats_a_stop_inside_the_candle() {
    let both = row(110.0, 112.0, 94.0, 100.0, 1.0);
    check_exit(Side::Long, QUIET, both, ExitReason::Target, 3, 110.0);
}

#[test]
fn long_stop_in_the_entry_candle() {
    let entry = row(100.0, 101.0, 94.0, 99.0, 1.0);
    check_exit(Side::Long, entry, QUIET, ExitReason::Stop, 2, 95.0);
}

#[test]
fn short_stop_wins_when_stop_and_target_are_in_one_candle() {
    let wide = row(100.0, 106.0, 94.0, 100.0, 1.0);
    check_exit(Side::Short, QUIET, wide, ExitReason::Stop, 3, 105.0);
}

#[test]
fn short_target_is_hit_at_the_target_price() {
    let down = row(100.0, 101.0, 94.0, 95.0, 1.0);
    check_exit(Side::Short, QUIET, down, ExitReason::Target, 3, 95.0);
}

#[test]
fn short_gap_past_the_stop_exits_at_the_open() {
    let gap = row(110.0, 111.0, 109.0, 110.0, 1.0);
    check_exit(Side::Short, QUIET, gap, ExitReason::Stop, 3, 110.0);
}

#[test]
fn short_gap_past_the_target_exits_at_the_open() {
    let gap = row(90.0, 92.0, 89.0, 91.0, 1.0);
    check_exit(Side::Short, QUIET, gap, ExitReason::Target, 3, 90.0);
}

#[test]
fn short_target_at_the_open_beats_a_stop_inside_the_candle() {
    let both = row(90.0, 106.0, 89.0, 100.0, 1.0);
    check_exit(Side::Short, QUIET, both, ExitReason::Target, 3, 90.0);
}

#[test]
fn short_stop_in_the_entry_candle() {
    let entry = row(100.0, 106.0, 99.0, 100.0, 1.0);
    check_exit(Side::Short, entry, QUIET, ExitReason::Stop, 2, 105.0);
}

#[test]
fn stop_level_is_hit_when_the_low_equals_it() {
    let touch = row(100.0, 101.0, 95.0, 96.0, 1.0);
    check_exit(Side::Long, QUIET, touch, ExitReason::Stop, 3, 95.0);
}

#[test]
fn opposite_signal_is_ignored_and_the_last_candle_closes_the_trade() {
    let rows = [
        QUIET,
        quiet_with(LONG_ENTRY),
        QUIET,
        quiet_with(SHORT_ENTRY), // short signal while long: nothing
        QUIET,
        row(100.0, 101.0, 97.0, 98.0, 1.0),
    ];
    let s = strategy(
        Some(side_rules(volume_is(LONG_ENTRY), None, pct(50.0), None)),
        Some(side_rules(volume_is(SHORT_ENTRY), None, pct(50.0), None)),
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.side, t.entry_index, t.exit_index), (Side::Long, 2, 5));
    assert_eq!(t.exit_reason, ExitReason::EndOfData);
    near(t.exit_price, 98.0); // the close of the last candle
    near(t.profit, 100.0 * -2.0);
    near(d.equity[5], 10_000.0 - 200.0);
}

#[test]
fn long_and_short_entry_on_the_same_candle_make_no_trade() {
    let rows = [QUIET, quiet_with(10.0), QUIET, quiet_with(10.0), QUIET];
    let s = strategy(
        Some(side_rules(volume_above(5.0), None, pct(5.0), None)),
        Some(side_rules(volume_above(5.0), None, pct(5.0), None)),
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    assert!(d.trades.is_empty());
    assert!(d.equity.iter().all(|&e| e == 10_000.0));
    assert_eq!(d.metrics.sharpe, None);
}

#[test]
fn signal_on_the_last_candle_makes_no_trade() {
    let rows = [QUIET, QUIET, quiet_with(LONG_ENTRY)];
    let d = run(&candles(&rows), &stop_target_strategy(Side::Long), &free()).unwrap();
    assert!(d.trades.is_empty());
}

#[test]
fn an_exit_rule_true_before_the_entry_has_no_effect() {
    // Entry and exit are the same rule. It is true at the close of 1, so the entry is at 2.
    // The exit rule is false at the close of 2, 3 and 4: the trade runs to the end.
    let rows = [QUIET, quiet_with(10.0), QUIET, QUIET, QUIET];
    let s = strategy(
        Some(side_rules(
            volume_above(5.0),
            Some(volume_above(5.0)),
            None,
            None,
        )),
        None,
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.entry_index, t.exit_index), (2, 4));
    assert_eq!(t.exit_reason, ExitReason::EndOfData);
}

#[test]
fn a_new_entry_signal_after_a_stop_enters_at_the_next_open() {
    // The entry rule is true on 1, 2, 3 and 4. The trade is stopped in candle 3 and the
    // signal at the close of 3 gives the second entry at the open of 4.
    let rows = [
        QUIET,
        quiet_with(10.0),
        quiet_with(10.0),
        row(100.0, 101.0, 94.0, 95.0, 10.0),
        row(95.0, 96.0, 94.0, 95.0, 10.0),
    ];
    let s = strategy(
        Some(side_rules(volume_above(5.0), None, pct(5.0), None)),
        None,
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    assert_eq!(d.trades.len(), 2);
    assert_eq!(
        (
            d.trades[0].entry_index,
            d.trades[0].exit_index,
            d.trades[0].exit_reason
        ),
        (2, 3, ExitReason::Stop)
    );
    assert_eq!(
        (
            d.trades[1].entry_index,
            d.trades[1].exit_index,
            d.trades[1].exit_reason
        ),
        (4, 4, ExitReason::EndOfData)
    );
    near(d.trades[1].entry_price, 95.0);
}

#[test]
fn a_new_entry_signal_after_a_signal_exit_enters_one_candle_later() {
    // Exit signal at the close of 2 -> exit at the open of 3. The entry signal at the
    // close of 3 gives the entry at the open of 4. A signal at 2 cannot be used.
    let rows = [
        QUIET,
        quiet_with(LONG_ENTRY),
        quiet_with(LONG_EXIT),
        quiet_with(LONG_ENTRY),
        QUIET,
        QUIET,
    ];
    let s = strategy(
        Some(side_rules(
            volume_is(LONG_ENTRY),
            Some(volume_is(LONG_EXIT)),
            None,
            None,
        )),
        None,
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    assert_eq!(d.trades.len(), 2);
    assert_eq!((d.trades[0].entry_index, d.trades[0].exit_index), (2, 3));
    assert_eq!(d.trades[0].exit_reason, ExitReason::Signal);
    assert_eq!((d.trades[1].entry_index, d.trades[1].exit_index), (4, 5));
    assert_eq!(d.trades[1].exit_reason, ExitReason::EndOfData);
}

#[test]
fn long_fees_and_slippage_by_hand() {
    // Fee 10 bps, slippage 20 bps. Entry open 100, exit open 110.
    let cfg = Config {
        fee_bps: 10.0,
        slippage_bps: 20.0,
        ..Config::default()
    };
    let rows = [
        QUIET,
        quiet_with(LONG_ENTRY),
        QUIET,
        quiet_with(LONG_EXIT),
        row(110.0, 111.0, 109.0, 110.0, 1.0),
        QUIET,
    ];
    let s = strategy(
        Some(side_rules(
            volume_is(LONG_ENTRY),
            Some(volume_is(LONG_EXIT)),
            None,
            None,
        )),
        None,
    );
    let t = *only(&run(&candles(&rows), &s, &cfg).unwrap().trades);
    let entry_fill = 100.0 * 1.002; // 100.2: a buy pays more; the sell fills at 110 * 0.998 = 109.78
    let units = 10_000.0 / entry_fill;
    near(t.entry_price, 100.2);
    near(t.exit_price, 109.78);
    near(t.units, units);
    let entry_fee = 10.0; // units * 100.2 * 0.001 = trade value * 0.001
    let exit_fee = units * 109.78 * 0.001;
    near(t.fees, entry_fee + exit_fee);
    near(t.profit, units * (109.78 - 100.2) - entry_fee - exit_fee);
    near(t.profit, 935.131_736_5); // 99.8004 * 9.58 - 10 - 10.9561
}

#[test]
fn short_fees_and_slippage_by_hand_with_end_of_data() {
    // Entry open 100: a sell fills at 99.8. End of data at the close 90: a buy fills at 90.18.
    let cfg = Config {
        fee_bps: 10.0,
        slippage_bps: 20.0,
        ..Config::default()
    };
    let rows = [
        QUIET,
        quiet_with(SHORT_ENTRY),
        QUIET,
        row(100.0, 101.0, 89.0, 90.0, 1.0),
    ];
    let s = strategy(
        None,
        Some(side_rules(volume_is(SHORT_ENTRY), None, pct(50.0), None)),
    );
    let d = run(&candles(&rows), &s, &cfg).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::EndOfData);
    let units = 10_000.0 / 99.8;
    near(t.entry_price, 99.8);
    near(t.exit_price, 90.18);
    let entry_fee = 10.0;
    let exit_fee = units * 90.18 * 0.001;
    near(t.profit, units * (99.8 - 90.18) - entry_fee - exit_fee);
    // The entry candle closes at 100: open result = units * (100 - 99.8) * -1 - entry fee.
    near(d.equity[2], 10_000.0 + units * (99.8 - 100.0) - entry_fee);
    near(d.equity[3], 10_000.0 + t.profit);
}

fn atr_rows(entry_low: f64) -> [Row; 5] {
    [
        row(100.0, 101.0, 99.0, 100.0, 1.0),   // tr 2
        row(100.0, 103.0, 100.0, 102.0, 10.0), // tr 3, ATR(2) = 2.5, long signal
        QUIET,                                 // entry at 100
        row(100.0, 101.0, entry_low, 96.0, 1.0),
        QUIET,
    ]
}

fn atr_strategy(long: bool, period: u32) -> Strategy {
    let level = Some(Level::Atr { period, mult: 2.0 });
    let far = pct(50.0);
    if long {
        strategy(
            Some(side_rules(volume_is(LONG_ENTRY), None, level, far)),
            None,
        )
    } else {
        strategy(
            None,
            Some(side_rules(volume_is(SHORT_ENTRY), None, level, far)),
        )
    }
}

#[test]
fn atr_stop_of_a_long_is_two_atr_below_the_entry_open() {
    // Stop = 100 - 2 * 2.5 = 95. A low of 95 hits it, a low of 95.1 does not.
    let hit = run(&candles(&atr_rows(95.0)), &atr_strategy(true, 2), &free()).unwrap();
    let t = only(&hit.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Stop));
    near(t.exit_price, 95.0);
    let miss = run(&candles(&atr_rows(95.1)), &atr_strategy(true, 2), &free()).unwrap();
    assert_eq!(only(&miss.trades).exit_reason, ExitReason::EndOfData);
}

#[test]
fn atr_stop_of_a_short_is_two_atr_above_the_entry_open() {
    let mut rows = atr_rows(99.0);
    rows[1].4 = SHORT_ENTRY;
    rows[3] = row(100.0, 105.0, 99.0, 100.0, 1.0);
    let hit = run(&candles(&rows), &atr_strategy(false, 2), &free()).unwrap();
    let t = only(&hit.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Stop));
    near(t.exit_price, 105.0);
    rows[3] = row(100.0, 104.9, 99.0, 100.0, 1.0);
    let miss = run(&candles(&rows), &atr_strategy(false, 2), &free()).unwrap();
    assert_eq!(only(&miss.trades).exit_reason, ExitReason::EndOfData);
}

#[test]
fn no_entry_while_the_atr_of_the_level_is_not_available() {
    // ATR(5) is NaN at the signal candle 1.
    let d = run(&candles(&atr_rows(90.0)), &atr_strategy(true, 5), &free()).unwrap();
    assert!(d.trades.is_empty());
}

#[test]
fn metrics_of_a_loser_and_a_winner_by_hand() {
    let rows = [
        QUIET,
        quiet_with(10.0),                    // signal
        QUIET,                               // entry at 100: stop 95, target 110
        row(100.0, 101.0, 94.0, 95.0, 10.0), // stop at 95: -500; signal again
        row(95.0, 96.0, 94.0, 95.0, 1.0),    // entry at 95: stop 90.25, target 104.5
        row(96.0, 105.0, 96.0, 104.0, 1.0),  // target 104.5: +1000
        row(104.0, 105.0, 103.0, 104.0, 1.0),
    ];
    let s = strategy(
        Some(side_rules(volume_above(5.0), None, pct(5.0), pct(10.0))),
        None,
    );
    let d = run(&candles(&rows), &s, &free()).unwrap();
    assert_eq!(d.trades.len(), 2);
    near(d.trades[0].profit, -500.0);
    near(d.trades[1].profit, 1_000.0);
    let expected = [
        10_000.0, 10_000.0, 10_000.0, 9_500.0, 9_500.0, 10_500.0, 10_500.0,
    ];
    for (e, x) in d.equity.iter().zip(expected) {
        near(*e, x);
    }
    let m = d.metrics;
    near(m.net_profit, 500.0);
    near(m.max_drawdown, 500.0);
    near(m.max_drawdown_pct, 0.05);
    near(m.profit_factor.unwrap(), 2.0);
    near(m.win_rate.unwrap(), 0.5);
    assert_eq!(m.trades, 2);
    // d = 0 0 0 -500 0 1000 0 over 7 candles. 1 h candles: 8766 per year.
    let mean = 500.0_f64 / 7.0;
    let variance = (250_000.0_f64 + 1_000_000.0) / 7.0 - mean * mean;
    near(m.sharpe.unwrap(), mean / variance.sqrt() * 8766.0f64.sqrt());
}

#[test]
fn invalid_input_is_refused() {
    let rows = [QUIET, QUIET, QUIET];
    let c = candles(&rows);
    let bad_config = Config {
        trade_value: 0.0,
        ..Config::default()
    };
    assert!(matches!(
        run(&c, &stop_target_strategy(Side::Long), &bad_config),
        Err(Error::Config(_))
    ));
    let no_exit = strategy(Some(side_rules(volume_above(5.0), None, None, None)), None);
    assert!(matches!(
        run(&c, &no_exit, &free()),
        Err(Error::Strategy { .. })
    ));
}

/// The user's example: stop 9, target 12 around an entry open of 10 (10 % and 20 %).
/// A gap past the target fills at the open, even if the low of the candle hits the stop.
fn open_10_rows(side: Side, test: Row) -> [Row; 5] {
    let code = if side == Side::Long {
        LONG_ENTRY
    } else {
        SHORT_ENTRY
    };
    let quiet = row(10.0, 10.5, 9.5, 10.0, 1.0);
    [quiet, row(10.0, 10.5, 9.5, 10.0, code), quiet, test, quiet]
}

#[test]
fn long_gap_past_the_target_wins_over_a_low_on_the_stop() {
    let s = strategy(
        Some(side_rules(
            volume_is(LONG_ENTRY),
            None,
            pct(10.0),
            pct(20.0),
        )),
        None,
    );
    let rows = open_10_rows(Side::Long, row(13.0, 14.0, 8.0, 13.0, 1.0));
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Target));
    near(t.exit_price, 13.0);
    near(t.profit, 1_000.0 * 3.0); // 1000 units
}

#[test]
fn short_gap_past_the_target_wins_over_a_high_on_the_stop() {
    let s = strategy(
        None,
        Some(side_rules(
            volume_is(SHORT_ENTRY),
            None,
            pct(10.0),
            pct(20.0),
        )),
    );
    let rows = open_10_rows(Side::Short, row(7.0, 12.0, 6.0, 7.0, 1.0));
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Target));
    near(t.exit_price, 7.0);
    near(t.profit, 1_000.0 * 3.0);
}

#[test]
fn a_gap_past_the_stop_wins_over_the_target_check() {
    // Long: the open is under the stop, the high is over the target: stop, at the open.
    let s = strategy(
        Some(side_rules(
            volume_is(LONG_ENTRY),
            None,
            pct(10.0),
            pct(20.0),
        )),
        None,
    );
    let rows = open_10_rows(Side::Long, row(8.5, 12.5, 8.0, 12.0, 1.0));
    let d = run(&candles(&rows), &s, &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::Stop);
    near(t.exit_price, 8.5);
}

/// 5 % of 12.60 is 11.969999999999999 in the computer, and a low of 11.97 must touch it.
fn open_12_60_rows(code: f64, test: Row) -> [Row; 5] {
    let quiet = row(12.6, 12.7, 12.5, 12.6, 1.0);
    [quiet, row(12.6, 12.7, 12.5, 12.6, code), quiet, test, quiet]
}

#[test]
fn long_levels_touch_with_a_margin_for_rounding() {
    let s = stop_target_strategy(Side::Long);
    let stop = 12.6 - 12.6 * 5.0 / 100.0;
    assert!(11.97 > stop, "the case needs the rounding error");
    let run_with = |test: Row| {
        let rows = open_12_60_rows(LONG_ENTRY, test);
        run(&candles(&rows), &s, &free()).unwrap()
    };
    // Low 11.97 touches the stop, and the fill is at the level, not at the low.
    let d = run_with(row(12.5, 12.6, 11.97, 12.0, 1.0));
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Stop));
    near(t.exit_price, stop);
    // High 13.23 touches the target.
    let d = run_with(row(12.6, 13.23, 12.5, 13.0, 1.0));
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Target));
    near(t.exit_price, 12.6 + 12.6 * 5.0 / 100.0);
    // The margin is for rounding only: 0.0001 off does not touch.
    let d = run_with(row(12.5, 13.2299, 11.9701, 12.6, 1.0));
    assert_eq!(only(&d.trades).exit_reason, ExitReason::EndOfData);
}

#[test]
fn short_levels_touch_with_a_margin_for_rounding() {
    let s = stop_target_strategy(Side::Short);
    let run_with = |test: Row| {
        let rows = open_12_60_rows(SHORT_ENTRY, test);
        run(&candles(&rows), &s, &free()).unwrap()
    };
    // Low 11.97 touches the target.
    let d = run_with(row(12.5, 12.6, 11.97, 12.0, 1.0));
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Target));
    near(t.exit_price, 12.6 - 12.6 * 5.0 / 100.0);
    // High 13.23 touches the stop.
    let d = run_with(row(12.6, 13.23, 12.5, 13.0, 1.0));
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, ExitReason::Stop));
    near(t.exit_price, 12.6 + 12.6 * 5.0 / 100.0);
    let d = run_with(row(12.5, 13.2299, 11.9701, 12.6, 1.0));
    assert_eq!(only(&d.trades).exit_reason, ExitReason::EndOfData);
}

#[test]
fn macd_line_is_exactly_zero_when_the_emas_are_equal() {
    // MACD(2, 3) on 10.04 10.12 10.08 10.08 ...: both EMAs are 10.08 in mathematics.
    // `above 0` would be true for a leftover of 1e-16, so no trade may happen.
    let flat = |c: f64| row(c, c, c, c, 1.0);
    let rows = [
        flat(10.04),
        flat(10.12),
        flat(10.08),
        flat(10.08),
        flat(10.08),
        flat(10.08),
    ];
    let macd = Operand::Indicator(fvbe_engine::Indicator::MacdLine { fast: 2, slow: 3 });
    let rule = Rule::Is(macd, Op::Above, Operand::Value(0.0));
    let s = strategy(Some(side_rules(rule, None, pct(50.0), None)), None);
    let d = run(&candles(&rows), &s, &free()).unwrap();
    assert!(d.trades.is_empty(), "{:?}", d.trades);
}

/// Fee 10 bps and slippage 20 bps, entry open 100, exit at `market` by stop or target.
/// `expected` = (entry fill, exit fill, fees, profit), worked out by hand.
fn check_costs(side: Side, next: Row, reason: ExitReason, expected: (f64, f64, f64, f64)) {
    let cfg = Config {
        fee_bps: 10.0,
        slippage_bps: 20.0,
        ..Config::default()
    };
    let code = if side == Side::Long {
        LONG_ENTRY
    } else {
        SHORT_ENTRY
    };
    let rows = [QUIET, quiet_with(code), QUIET, next, QUIET];
    let d = run(&candles(&rows), &stop_target_strategy(side), &cfg).unwrap();
    let t = only(&d.trades);
    assert_eq!((t.exit_index, t.exit_reason), (3, reason));
    near(t.entry_price, expected.0);
    near(t.exit_price, expected.1);
    near(t.fees, expected.2);
    near(t.profit, expected.3);
    near(d.equity[3], 10_000.0 + expected.3);
}

#[test]
fn costs_of_a_long_stop_by_hand() {
    // Fills 100.2 and 95 * 0.998 = 94.81. Units 99.8004: gross -537.924,
    // fees 10 + 9.4621, profit -557.3862.
    let wide = row(100.0, 101.0, 94.0, 96.0, 1.0);
    check_costs(
        Side::Long,
        wide,
        ExitReason::Stop,
        (100.2, 94.81, 19.462_075_848_3, -557.386_227_545),
    );
}

#[test]
fn costs_of_a_long_target_by_hand() {
    // Fills 100.2 and 105 * 0.998 = 104.79. Gross 99.8004 * 4.59 = 458.0838,
    // fees 10 + 10.4581, profit 437.6257.
    let up = row(100.0, 106.0, 99.0, 105.0, 1.0);
    check_costs(
        Side::Long,
        up,
        ExitReason::Target,
        (100.2, 104.79, 20.458_083_832_3, 437.625_748_503),
    );
}

#[test]
fn costs_of_a_short_stop_by_hand() {
    // Fills 99.8 and 105 * 1.002 = 105.21. Units 100.2004: gross -5.41 * 100.2004 = -542.0842,
    // fees 10 + 10.5421, profit -562.6263.
    let up = row(100.0, 106.0, 99.0, 104.0, 1.0);
    check_costs(
        Side::Short,
        up,
        ExitReason::Stop,
        (99.8, 105.21, 20.542_084_168_3, -562.626_252_505),
    );
}

#[test]
fn costs_of_a_short_target_by_hand() {
    // Fills 99.8 and 95 * 1.002 = 95.19. Gross 4.61 * 100.2004 = 461.9238,
    // fees 10 + 9.5381, profit 442.3858.
    let down = row(100.0, 101.0, 94.0, 96.0, 1.0);
    check_costs(
        Side::Short,
        down,
        ExitReason::Target,
        (99.8, 95.19, 19.538_076_152_3, 442.385_771_543),
    );
}

/// The open is one ulp past a level, on the wrong side for a plain comparison: the gap
/// test has the margin of 1e-9, so it fills at the open and not at the level.
#[test]
fn an_open_one_ulp_past_a_level_is_a_gap() {
    let ulp_up = |x: f64| f64::from_bits(x.to_bits() + 1);
    let ulp_down = |x: f64| f64::from_bits(x.to_bits() - 1);
    let stop = 12.6 - 12.6 * 5.0 / 100.0; // 11.969999999999999
    let target = 12.6 + 12.6 * 5.0 / 100.0;

    // Long stop: the open is one ulp above the stop. A plain `open <= stop` is false.
    let open = ulp_up(stop);
    assert!(open > stop);
    let rows = open_12_60_rows(LONG_ENTRY, row(open, 12.6, 11.9, 12.0, 1.0));
    let d = run(&candles(&rows), &stop_target_strategy(Side::Long), &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::Stop);
    assert_eq!(t.exit_price, open); // at the open, not at the level

    // Long target: the open is one ulp below the target.
    let open = ulp_down(target);
    let rows = open_12_60_rows(LONG_ENTRY, row(open, 13.3, 12.6, 13.0, 1.0));
    let d = run(&candles(&rows), &stop_target_strategy(Side::Long), &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::Target);
    assert_eq!(t.exit_price, open);

    // Short stop: the open is one ulp below the stop. Short target: one ulp above it.
    let open = ulp_down(target);
    let rows = open_12_60_rows(SHORT_ENTRY, row(open, 13.3, 12.6, 13.0, 1.0));
    let d = run(&candles(&rows), &stop_target_strategy(Side::Short), &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::Stop);
    assert_eq!(t.exit_price, open);

    let open = ulp_up(stop);
    let rows = open_12_60_rows(SHORT_ENTRY, row(open, 12.6, 11.9, 12.0, 1.0));
    let d = run(&candles(&rows), &stop_target_strategy(Side::Short), &free()).unwrap();
    let t = only(&d.trades);
    assert_eq!(t.exit_reason, ExitReason::Target);
    assert_eq!(t.exit_price, open);
}
