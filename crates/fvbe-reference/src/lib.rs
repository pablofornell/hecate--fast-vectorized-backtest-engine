//! Simple, slow backtester. See `docs/SPEC.md`.
//!
//! It checks the fast engine, so it shares no algorithm with it: one loop over the
//! candles, one optional position, and every indicator calculated again from candle 0.
mod indicator;
mod metrics;

use fvbe_engine::{
    Candles, Config, Detail, Error, ExitReason, Indicator, Level, Op, Operand, PriceField, Rule,
    Side, SideRules, Strategy, Trade,
};
use indicator::{equal, value, History};
use std::ops::Range;

/// Run one strategy and return the metrics, the trades and the equity curve.
pub fn run(candles: &Candles, strategy: &Strategy, config: &Config) -> Result<Detail, Error> {
    run_window(candles, strategy, 0..candles.len(), config)
}

/// Run one strategy in the candles of `window` only. The indicators start at candle 0, and
/// the trade indexes point into all the candles.
pub fn run_window(
    candles: &Candles,
    strategy: &Strategy,
    window: Range<usize>,
    config: &Config,
) -> Result<Detail, Error> {
    let (first, end) = (window.start, window.end);
    if end > candles.len() || first + 2 > end {
        return Err(Error::Window(format!("{first}..{end}")));
    }
    config.validate()?;
    strategy.validate()?;
    check_costs(candles, &window, config)?;

    let mut cache = Cache::default();
    let mut position: Option<Position> = None;
    let mut decision: Option<Decision> = None; // made at the close of the previous candle
    let mut trades: Vec<Trade> = Vec::new();
    let mut equity: Vec<f64> = Vec::with_capacity(end - first);
    let mut closed_profit = 0.0;

    for t in first..end {
        let open = candles.open()[t];

        // 0. The nights since the last close. An entry at this open comes later: it gets none.
        if let Some(pos) = &mut position {
            let nights = candles.nights().map_or(0, |n| n[t]);
            pos.swap += pos.units * swap_rate(pos.side, config) * f64::from(nights);
        }

        // 1. Open: fill what was decided at the close of t-1.
        match decision.take() {
            Some(Decision::Exit) => {
                let pos = position.take().expect("an exit decision needs a position");
                let trade = close_position(&pos, t, open, ExitReason::Signal, config);
                closed_profit += trade.profit;
                trades.push(trade);
            }
            Some(Decision::Enter(side)) => {
                let rules = side_rules(strategy, side).expect("an entry needs rules");
                position = open_position(candles, rules, side, t, config, &mut cache);
            }
            None => {}
        }

        // 2. During the candle.
        if let Some(pos) = &position {
            if let Some((reason, market)) =
                level_hit(pos, open, candles.high()[t], candles.low()[t])
            {
                let trade = close_position(pos, t, market, reason, config);
                closed_profit += trade.profit;
                trades.push(trade);
                position = None;
            }
        }

        // 3. Close: decide for the next open. Entries only without a position.
        if t + 1 < end {
            decision = match &position {
                Some(pos) => side_rules(strategy, pos.side)
                    .and_then(|r| r.exit.as_ref())
                    .filter(|rule| holds(rule, candles, t, &mut cache))
                    .map(|_| Decision::Exit),
                None => entry_decision(strategy, candles, t, &mut cache),
            };
        }

        // 4. The last candle of the window closes the position.
        if t == end - 1 {
            if let Some(pos) = position.take() {
                let market = candles.close()[t];
                let trade = close_position(&pos, t, market, ExitReason::EndOfData, config);
                closed_profit += trade.profit;
                trades.push(trade);
            }
        }

        let open_result = position.as_ref().map_or(0.0, |pos| {
            pos.units * (candles.close()[t] - pos.entry_fill) * direction(pos.side) - pos.entry_fee
                + pos.swap
        });
        equity.push(config.initial_capital + closed_profit + open_result);
    }

    // Candles in a year of 365.25 days, from the times of the window.
    let span_ms = candles.time()[end - 1] as f64 - candles.time()[first] as f64;
    let per_year = (end - first - 1) as f64 * (365.25 * 86_400_000.0) / span_ms;
    let metrics = metrics::metrics(&trades, &equity, config.initial_capital, per_year);
    Ok(Detail {
        metrics,
        trades,
        equity,
    })
}

enum Decision {
    Enter(Side),
    Exit,
}

struct Position {
    side: Side,
    entry_index: usize,
    entry_fill: f64,
    units: f64,
    entry_fee: f64,
    /// Swap received (or paid, if negative) until now.
    swap: f64,
    stop: Option<f64>,
    target: Option<f64>,
}

fn direction(side: Side) -> f64 {
    match side {
        Side::Long => 1.0,
        Side::Short => -1.0,
    }
}

fn swap_rate(side: Side, config: &Config) -> f64 {
    match side {
        Side::Long => config.swap_long,
        Side::Short => config.swap_short,
    }
}

/// SPEC section 4: a buy pays more than the market, a sell gets less.
fn buy_fill(market: f64, config: &Config) -> f64 {
    let slip = config.slippage_bps / 10_000.0;
    market * (1.0 + slip) + config.spread / 2.0
}

fn sell_fill(market: f64, config: &Config) -> f64 {
    let slip = config.slippage_bps / 10_000.0;
    market * (1.0 - slip) - config.spread / 2.0
}

fn fill_fee(units: f64, fill: f64, config: &Config) -> f64 {
    let fee = config.fee_bps / 10_000.0;
    units * fill * fee + units * config.commission_per_unit
}

/// The two checks of SPEC section 4 that need the candles.
fn check_costs(candles: &Candles, window: &Range<usize>, config: &Config) -> Result<(), Error> {
    let has_swap = config.swap_long != 0.0 || config.swap_short != 0.0;
    if has_swap && candles.nights().is_none() {
        return Err(Error::Config("a swap without nights".into()));
    }
    let lows = &candles.low()[window.clone()];
    if lows.iter().any(|&low| sell_fill(low, config) <= 0.0) {
        return Err(Error::Config("the spread is larger than a price".into()));
    }
    Ok(())
}

fn side_rules(strategy: &Strategy, side: Side) -> Option<&SideRules> {
    match side {
        Side::Long => strategy.long.as_ref(),
        Side::Short => strategy.short.as_ref(),
    }
}

/// Both entries true on one candle: no trade.
fn entry_decision(
    strategy: &Strategy,
    candles: &Candles,
    t: usize,
    cache: &mut Cache,
) -> Option<Decision> {
    let mut wants =
        |side: Side| side_rules(strategy, side).is_some_and(|r| holds(&r.entry, candles, t, cache));
    match (wants(Side::Long), wants(Side::Short)) {
        (true, false) => Some(Decision::Enter(Side::Long)),
        (false, true) => Some(Decision::Enter(Side::Short)),
        _ => None,
    }
}

/// Fill the entry at the open of `t`. The signal candle is `t - 1`.
/// `None` when a level needs an ATR that does not exist yet.
fn open_position(
    candles: &Candles,
    rules: &SideRules,
    side: Side,
    t: usize,
    config: &Config,
    cache: &mut Cache,
) -> Option<Position> {
    let base = candles.open()[t];
    let dir = direction(side);
    let mut distance = |level: &Level| match *level {
        Level::Percent { value } => base * value / 100.0,
        Level::Atr { period, mult } => mult * cache.get(&Indicator::Atr { period }, candles, t - 1),
    };
    let stop_distance = rules.stop.as_ref().map(&mut distance);
    let target_distance = rules.target.as_ref().map(&mut distance);
    if stop_distance.is_some_and(f64::is_nan) || target_distance.is_some_and(f64::is_nan) {
        return None;
    }

    let entry_fill = match side {
        Side::Long => buy_fill(base, config),
        Side::Short => sell_fill(base, config),
    };
    let units = config.trade_value / entry_fill;
    Some(Position {
        side,
        entry_index: t,
        entry_fill,
        units,
        entry_fee: fill_fee(units, entry_fill, config),
        swap: 0.0,
        // A level of 0 or less is never hit: the low is always above 0.
        stop: stop_distance.map(|d| base - dir * d),
        target: target_distance.map(|d| base + dir * d),
    })
}

/// Margin of SPEC section 2 for a level that rounding puts a hair away from a price.
const TOUCH: f64 = 1e-9;

/// Stop or target hit in the candle, with the market price of the exit. First the open:
/// a level that the open already reached is filled at the open, stop first. Then inside
/// the candle, where the order of the prices is unknown, so the stop is first again, at
/// the level. Both use the margin. Levels of 0 or less never match: the prices are above 0.
fn level_hit(pos: &Position, open: f64, high: f64, low: f64) -> Option<(ExitReason, f64)> {
    let below = |level: f64, price: f64| price <= level * (1.0 + TOUCH); // price reaches level from above
    let above = |level: f64, price: f64| price >= level * (1.0 - TOUCH); // price reaches level from below
    let (stop, target) = (pos.stop, pos.target);
    match pos.side {
        Side::Long => {
            if stop.is_some_and(|s| below(s, open)) {
                return Some((ExitReason::Stop, open));
            }
            if target.is_some_and(|g| above(g, open)) {
                return Some((ExitReason::Target, open));
            }
            if let Some(s) = stop.filter(|&s| below(s, low)) {
                return Some((ExitReason::Stop, s));
            }
            let g = target.filter(|&g| above(g, high))?;
            Some((ExitReason::Target, g))
        }
        Side::Short => {
            if stop.is_some_and(|s| above(s, open)) {
                return Some((ExitReason::Stop, open));
            }
            if target.is_some_and(|g| below(g, open)) {
                return Some((ExitReason::Target, open));
            }
            if let Some(s) = stop.filter(|&s| above(s, high)) {
                return Some((ExitReason::Stop, s));
            }
            let g = target.filter(|&g| below(g, low))?;
            Some((ExitReason::Target, g))
        }
    }
}

fn close_position(
    pos: &Position,
    t: usize,
    market: f64,
    reason: ExitReason,
    config: &Config,
) -> Trade {
    let exit_fill = match pos.side {
        Side::Long => sell_fill(market, config),
        Side::Short => buy_fill(market, config),
    };
    let exit_fee = fill_fee(pos.units, exit_fill, config);
    let gross = pos.units * (exit_fill - pos.entry_fill) * direction(pos.side);
    Trade {
        side: pos.side,
        entry_index: pos.entry_index,
        exit_index: t,
        entry_price: pos.entry_fill,
        exit_price: exit_fill,
        units: pos.units,
        fees: pos.entry_fee + exit_fee,
        swap: pos.swap,
        profit: gross - pos.entry_fee - exit_fee + pos.swap,
        exit_reason: reason,
    }
}

/// Indicator values already calculated in this run, per candle.
#[derive(Default)]
struct Cache {
    entries: Vec<(Indicator, Vec<Option<f64>>)>,
}

impl Cache {
    fn get(&mut self, indicator: &Indicator, candles: &Candles, t: usize) -> f64 {
        let i = match self.entries.iter().position(|(k, _)| k == indicator) {
            Some(i) => i,
            None => {
                self.entries.push((*indicator, vec![None; candles.len()]));
                self.entries.len() - 1
            }
        };
        *self.entries[i].1[t].get_or_insert_with(|| value(indicator, &History::upto(candles, t)))
    }
}

fn operand(op: &Operand, candles: &Candles, t: usize, cache: &mut Cache) -> f64 {
    match op {
        Operand::Price(field) => match field {
            PriceField::Open => candles.open()[t],
            PriceField::High => candles.high()[t],
            PriceField::Low => candles.low()[t],
            PriceField::Close => candles.close()[t],
            PriceField::Volume => candles.volume()[t],
        },
        Operand::Value(v) => *v,
        Operand::Indicator(ind) => cache.get(ind, candles, t),
    }
}

fn above(a: f64, b: f64) -> bool {
    a > b && !equal(a, b)
}

/// A comparison with NaN is false in IEEE arithmetic, as SPEC section 1 asks.
fn holds(rule: &Rule, candles: &Candles, t: usize, cache: &mut Cache) -> bool {
    match rule {
        Rule::All(rules) => rules.iter().all(|r| holds(r, candles, t, cache)),
        Rule::Any(rules) => rules.iter().any(|r| holds(r, candles, t, cache)),
        Rule::Is(a, op, b) => {
            let (a_now, b_now) = (operand(a, candles, t, cache), operand(b, candles, t, cache));
            match op {
                Op::Above => above(a_now, b_now),
                Op::Below => above(b_now, a_now),
                Op::CrossesAbove | Op::CrossesBelow if t == 0 => false,
                Op::CrossesAbove | Op::CrossesBelow => {
                    let a_prev = operand(a, candles, t - 1, cache);
                    let b_prev = operand(b, candles, t - 1, cache);
                    if *op == Op::CrossesAbove {
                        (a_prev <= b_prev || equal(a_prev, b_prev)) && above(a_now, b_now)
                    } else {
                        (a_prev >= b_prev || equal(a_prev, b_prev)) && above(b_now, a_now)
                    }
                }
            }
        }
    }
}
