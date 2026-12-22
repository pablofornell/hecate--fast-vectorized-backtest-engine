//! The trading rules (SPEC sections 2 to 5).
use crate::indicators::Indicators;
use crate::signals::{bits_where, Signal, WORD};
use crate::{
    Candles, Config, ExitReason, Indicator, Level, Metrics, Side, SideRules, Strategy, Trade,
};
use std::ops::Range;

/// Receives what a batch does not keep. The batch and the detail run the same
/// simulation, so their results cannot be different.
pub(crate) trait Sink {
    /// Only for candles where the equity can change.
    fn equity(&mut self, t: usize, equity: f64);
    fn trade(&mut self, trade: Trade);
}

pub(crate) struct Discard;

impl Sink for Discard {
    #[inline]
    fn equity(&mut self, _: usize, _: f64) {}
    #[inline]
    fn trade(&mut self, _: Trade) {}
}

enum Distance<'a> {
    Percent(f64),
    Atr(&'a [f64], f64),
}

impl<'a> Distance<'a> {
    fn new(level: &Level, indicators: &'a Indicators) -> Self {
        match *level {
            Level::Percent { value } => Distance::Percent(value),
            Level::Atr { period, mult } => {
                Distance::Atr(indicators.column(&Indicator::Atr { period }), mult)
            }
        }
    }

    fn at(&self, base: f64, signal: usize) -> f64 {
        match self {
            Distance::Percent(value) => base * value / 100.0,
            Distance::Atr(atr, mult) => mult * atr[signal],
        }
    }
}

struct SidePlan<'a> {
    side: Side,
    entry: Signal<'a>,
    exit: Signal<'a>,
    stop: Option<Distance<'a>>,
    target: Option<Distance<'a>>,
}

/// The overnight swap of a position.
struct Swap<'a> {
    /// Cash of the whole position for one night.
    night: f64,
    /// Nights from candle 0 up to each candle.
    total: &'a [f64],
    /// Nights up to the entry candle: the position does not get them.
    before: f64,
}

impl Swap<'_> {
    /// All the swap from the entry up to and including the open of candle `t`.
    #[inline]
    fn until(&self, t: usize) -> f64 {
        self.night * (self.total[t] - self.before)
    }
}

/// An open trade.
struct Position<'a> {
    side: Side,
    /// 1 for long, -1 for short.
    direction: f64,
    entry_index: usize,
    entry_fill: f64,
    entry_fee: f64,
    units: f64,
    /// `None` when the swap of this side is 0.
    swap: Option<Swap<'a>>,
    /// Infinite when it does not exist. The same for `target`.
    stop: f64,
    target: f64,
    /// The levels with the touch margin, ready for the comparison with the
    /// low and the high: `low <= floor` or `high >= ceiling`.
    floor: f64,
    ceiling: f64,
}

/// SPEC section 2: a level 5 % below 12.60 must be touched by a low of 11.97.
const TOUCH: f64 = 1e-9;

impl<'a> SidePlan<'a> {
    fn new(
        side: Side,
        rules: &SideRules,
        candles: &'a Candles,
        indicators: &'a Indicators,
    ) -> Self {
        let distance = |level: &Option<Level>| {
            let level = level.as_ref()?;
            Some(Distance::new(level, indicators))
        };
        Self {
            side,
            entry: Signal::new(&rules.entry, candles, indicators),
            exit: match &rules.exit {
                Some(rule) => Signal::new(rule, candles, indicators),
                None => Signal::Fixed(false),
            },
            stop: distance(&rules.stop),
            target: distance(&rules.target),
        }
    }

    /// Enters at the open after the signal. `None` if a level has no ATR yet.
    fn open<'c>(
        &self,
        candles: &'c Candles,
        config: &Config,
        signal: usize,
    ) -> Option<Position<'c>> {
        let entry_index = signal + 1;
        let base = candles.open()[entry_index];
        let distance = |level: &Option<Distance>| match level {
            Some(d) => d.at(base, signal),
            None => f64::INFINITY,
        };
        let (stop, target) = (distance(&self.stop), distance(&self.target));
        if stop.is_nan() || target.is_nan() {
            return None;
        }
        let (direction, rate) = match self.side {
            Side::Long => (1.0, config.swap_long),
            Side::Short => (-1.0, config.swap_short),
        };
        let entry_fill = config.fill(base, direction);
        let units = config.trade_value / entry_fill;
        let swap = (rate != 0.0).then(|| {
            let total = candles
                .total_nights()
                .expect("check_config needs nights for a swap");
            Swap {
                night: units * rate,
                total,
                before: total[entry_index],
            }
        });
        Some(
            Position {
                side: self.side,
                direction,
                entry_index,
                entry_fill,
                entry_fee: config.fee(units, entry_fill),
                units,
                swap,
                stop: base - direction * stop,
                target: base + direction * target,
                floor: 0.0,
                ceiling: 0.0,
            }
            .with_touch(),
        )
    }
}

/// How a position ends: candle, market price and reason.
type Exit = (usize, f64, ExitReason);

impl Position<'_> {
    fn with_touch(mut self) -> Self {
        let (floor, ceiling) = match self.side {
            Side::Long => (self.stop, self.target),
            Side::Short => (self.target, self.stop),
        };
        self.floor = floor * (1.0 + TOUCH);
        self.ceiling = ceiling * (1.0 - TOUCH);
        self
    }

    /// Candles of word `w` that touch the stop or the target. A gap past a
    /// level also touches it.
    #[inline]
    fn hits(&self, candles: &Candles, w: usize) -> u64 {
        let (floor, ceiling) = (self.floor, self.ceiling);
        let mut bits = 0;
        // All prices are more than 0.
        if floor > 0.0 {
            bits |= bits_where(candles.low(), w, |low| low <= floor);
        }
        if ceiling < f64::INFINITY {
            bits |= bits_where(candles.high(), w, |high| high >= ceiling);
        }
        bits
    }

    /// The exit in a candle that touches a level. An open that touches a
    /// level fills at the open, the stop first. Inside the candle the order
    /// is unknown: the stop wins. A touch has the margin everywhere.
    fn hit(&self, candles: &Candles, t: usize) -> Exit {
        let (open, high, low) = (candles.open()[t], candles.high()[t], candles.low()[t]);
        let (floor, ceiling) = (self.floor, self.ceiling);
        let (price, reason) = match self.side {
            Side::Long if open <= floor => (open, ExitReason::Stop),
            Side::Long if open >= ceiling => (open, ExitReason::Target),
            Side::Long if low <= floor => (self.stop, ExitReason::Stop),
            Side::Long => (self.target, ExitReason::Target),
            Side::Short if open >= ceiling => (open, ExitReason::Stop),
            Side::Short if open <= floor => (open, ExitReason::Target),
            Side::Short if high >= ceiling => (self.stop, ExitReason::Stop),
            Side::Short => (self.target, ExitReason::Target),
        };
        (t, price, reason)
    }

    fn close(&self, (exit_index, market, exit_reason): Exit, config: &Config) -> Trade {
        let exit_price = config.fill(market, -self.direction);
        let exit_fee = config.fee(self.units, exit_price);
        let gross = self.units * (exit_price - self.entry_fill) * self.direction;
        let mut profit = gross - self.entry_fee - exit_fee;
        let mut swap = 0.0;
        if let Some(s) = &self.swap {
            swap = s.until(exit_index);
            profit += swap;
        }
        Trade {
            side: self.side,
            entry_index: self.entry_index,
            exit_index,
            entry_price: self.entry_fill,
            exit_price,
            units: self.units,
            fees: self.entry_fee + exit_fee,
            swap,
            profit,
            exit_reason,
        }
    }
}

/// Running totals for the metrics. Candles without a position do not change
/// the equity: they need no work.
struct Account {
    initial: f64,
    net_profit: f64,
    won: f64,
    lost: f64,
    wins: u32,
    trades: u32,
    /// Equity at the last candle seen.
    equity: f64,
    peak: f64,
    /// Lowest equity since the peak.
    trough: f64,
    max_drawdown: f64,
    max_drawdown_pct: f64,
    /// Sum of the squared equity changes.
    squares: f64,
}

impl Account {
    fn new(initial: f64) -> Self {
        Self {
            initial,
            net_profit: 0.0,
            won: 0.0,
            lost: 0.0,
            wins: 0,
            trades: 0,
            equity: initial,
            peak: initial,
            trough: initial,
            max_drawdown: 0.0,
            max_drawdown_pct: 0.0,
            squares: 0.0,
        }
    }

    #[inline(always)]
    fn observe(&mut self, equity: f64) {
        let change = equity - self.equity;
        self.squares += change * change;
        self.equity = equity;
        if equity > self.peak {
            self.end_drawdown();
            self.peak = equity;
            self.trough = equity;
        } else {
            self.trough = self.trough.min(equity);
        }
    }

    /// For one peak, both maxima are at the trough: one division per peak.
    fn end_drawdown(&mut self) {
        let drawdown = self.peak - self.trough;
        self.max_drawdown = self.max_drawdown.max(drawdown);
        self.max_drawdown_pct = self.max_drawdown_pct.max(drawdown / self.peak);
    }

    /// Values an open position at the closes of the candles `from..to`.
    #[inline]
    fn hold(&mut self, p: &Position, close: &[f64], from: usize, to: usize, sink: &mut impl Sink) {
        let closed = self.initial + self.net_profit;
        for (t, close) in (from..to).zip(&close[from..to]) {
            let open_result = p.units * (close - p.entry_fill) * p.direction - p.entry_fee;
            let mut equity = closed + open_result;
            if let Some(swap) = &p.swap {
                equity += swap.until(t);
            }
            self.observe(equity);
            sink.equity(t, equity);
        }
    }

    fn settle(&mut self, trade: Trade, sink: &mut impl Sink) {
        self.trades += 1;
        self.net_profit += trade.profit;
        if trade.profit > 0.0 {
            self.wins += 1;
            self.won += trade.profit;
        } else {
            self.lost -= trade.profit;
        }
        let equity = self.initial + self.net_profit;
        self.observe(equity);
        sink.equity(trade.exit_index, equity);
        sink.trade(trade);
    }

    fn metrics(mut self, candles: &Candles, window: &Range<usize>) -> Metrics {
        self.end_drawdown();
        let n = window.len() as f64;
        // The sum of the changes is the total change.
        let mean = (self.equity - self.initial) / n;
        let variance = self.squares / n - mean * mean;
        let ratio = |a: f64, b: f64| (b > 0.0).then(|| a / b);
        Metrics {
            net_profit: self.net_profit,
            max_drawdown: self.max_drawdown,
            max_drawdown_pct: self.max_drawdown_pct,
            sharpe: ratio(mean, variance.sqrt()).map(|s| s * candles.per_year_in(window).sqrt()),
            profit_factor: ratio(self.won, self.lost),
            win_rate: ratio(self.wins as f64, self.trades as f64),
            trades: self.trades,
        }
    }
}

/// Keeps the last word: several short trades can be in the same 64 candles.
struct LastWord<T> {
    w: usize,
    bits: T,
}

impl<T: Copy + Default> LastWord<T> {
    fn new() -> Self {
        Self {
            w: usize::MAX,
            bits: T::default(),
        }
    }

    #[inline]
    fn get(&mut self, w: usize, calculate: impl FnOnce() -> T) -> T {
        if self.w != w {
            self.w = w;
            self.bits = calculate();
        }
        self.bits
    }
}

/// Trades only in the window, which has 2 candles or more. The indicators have
/// the values of all the candles, so a cross at the first candle of the window
/// can read the candle before it.
pub(crate) fn simulate(
    candles: &Candles,
    window: Range<usize>,
    strategy: &Strategy,
    indicators: &Indicators,
    config: &Config,
    sink: &mut impl Sink,
) -> Metrics {
    let plan = |side, rules: &Option<SideRules>| {
        let rules = rules.as_ref()?;
        Some(SidePlan::new(side, rules, candles, indicators))
    };
    let long = plan(Side::Long, &strategy.long);
    let short = plan(Side::Short, &strategy.short);
    let entry = |plan: &Option<SidePlan>, w| plan.as_ref().map_or(0, |p| p.entry.word(w));

    let mut entries = LastWord::new();
    let mut long_exits = LastWord::new();
    let mut short_exits = LastWord::new();
    let mut account = Account::new(config.initial_capital);

    // A signal on the last candle has no next open in the window.
    let last_signal = window.end - 2;
    // No position at the close of `t`: look for a signal there.
    let mut t = window.start;
    while t <= last_signal {
        let w = t / WORD;
        let (longs, shorts) = entries.get(w, || (entry(&long, w), entry(&short, w)));
        // Both sides at the same time: no trade.
        let signals = (longs ^ shorts) & (!0 << (t % WORD));
        if signals == 0 {
            t = (w + 1) * WORD;
            continue;
        }
        let bit = signals.trailing_zeros() as usize;
        let signal = w * WORD + bit;
        if signal > last_signal {
            break;
        }
        let (plan, exits) = if longs >> bit & 1 == 1 {
            (&long, &mut long_exits)
        } else {
            (&short, &mut short_exits)
        };
        let Some((plan, position)) = plan
            .as_ref()
            .and_then(|p| Some((p, p.open(candles, config, signal)?)))
        else {
            t = signal + 1;
            continue;
        };
        let exit = follow(
            &position,
            &plan.exit,
            exits,
            candles,
            window.end,
            &mut account,
            sink,
        );
        t = exit.0;
        account.settle(position.close(exit, config), sink);
    }
    account.metrics(candles, &window)
}

/// Values the position candle by candle until its exit, at the latest at the
/// close of candle `end - 1`.
fn follow(
    position: &Position,
    exit_rule: &Signal,
    exits: &mut LastWord<u64>,
    candles: &Candles,
    end: usize,
    account: &mut Account,
    sink: &mut impl Sink,
) -> Exit {
    let mut t = position.entry_index;
    loop {
        let w = t / WORD;
        let start = w * WORD;
        let mut live = !0 << (t % WORD);
        if start + WORD > end {
            // The window can end inside a word: ignore the candles after it.
            live &= !0 >> (start + WORD - end);
        }
        let hit = (position.hits(candles, w) & live).trailing_zeros() as usize;
        let signal = (exits.get(w, || exit_rule.word(w)) & live).trailing_zeros() as usize;
        let exit = if hit < WORD && hit <= signal {
            // The signal of the same candle would only fill at the next open.
            position.hit(candles, start + hit)
        } else if signal < WORD && start + signal + 1 < end {
            let next = start + signal + 1;
            (next, candles.open()[next], ExitReason::Signal)
        } else if start + WORD >= end {
            (end - 1, candles.close()[end - 1], ExitReason::EndOfData)
        } else {
            account.hold(position, candles.close(), t, start + WORD, sink);
            t = start + WORD;
            continue;
        };
        account.hold(position, candles.close(), t, exit.0, sink);
        return exit;
    }
}
