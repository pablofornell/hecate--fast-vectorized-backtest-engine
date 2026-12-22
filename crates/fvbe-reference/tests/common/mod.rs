//! Shared by the two proof tests: seeded data makers, dense test strategies, the configs and
//! the comparison of two results.
//!
//! The data and the strategies come from this file and not from `fvbe_engine::random`, so that
//! a change of that generator cannot change what the proof tests cover.
#![allow(dead_code)] // each test crate uses a different part

use fvbe_engine::{
    data, Candles, Config, Detail, ExitReason, Indicator, Level, Metrics, Op, Operand, PriceField,
    Rule, Side, SideRules, Strategy, Trade,
};
use std::collections::HashMap;
use std::ops::Range;

// ---------------------------------------------------------------------------------------------
// Random numbers

/// SplitMix64: small, seeded, the same on every machine.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.wrapping_mul(0x2545_F491_4F6C_DD1D) ^ 0x9E37_79B9_7F4A_7C15)
    }
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// In `[0, 1)`.
    pub fn f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        lo + (hi - lo) * self.f64()
    }
    /// In `[0, n)`.
    pub fn below(&mut self, n: usize) -> usize {
        (self.next_u64() % n as u64) as usize
    }
    /// In `[lo, hi]`.
    pub fn between(&mut self, lo: u32, hi: u32) -> u32 {
        lo + self.below((hi - lo + 1) as usize) as u32
    }
    pub fn chance(&mut self, p: f64) -> bool {
        self.f64() < p
    }
    pub fn normal(&mut self) -> f64 {
        let (u, v) = (1.0 - self.f64(), self.f64());
        (-2.0 * u.ln()).sqrt() * (std::f64::consts::TAU * v).cos()
    }
    pub fn pick<T: Copy>(&mut self, xs: &[T]) -> T {
        xs[self.below(xs.len())]
    }
    pub fn weighted(&mut self, weights: &[u32]) -> usize {
        let mut x = self.below(weights.iter().sum::<u32>() as usize) as u32;
        for (i, w) in weights.iter().enumerate() {
            if x < *w {
                return i;
            }
            x -= w;
        }
        unreachable!()
    }
}

// ---------------------------------------------------------------------------------------------
// Data

const HOUR_MS: i64 = 3_600_000;
const START_MS: i64 = 1_577_836_800_000;

/// A random walk with the features that the tests need. All fields are in log returns.
#[derive(Clone)]
pub struct Spec {
    pub n: usize,
    pub base: f64,
    pub sigma: f64,
    pub drift: f64,
    /// Pull of the log price back to `base`, per candle.
    pub revert: f64,
    pub gap_p: f64,
    pub gap_sigma: f64,
    pub wick: f64,
    /// Prices are multiples of this. 0 for no grid.
    pub tick: f64,
    pub range: (f64, f64),
    /// Chance per candle to start a flat stretch, and its longest length.
    pub flat_p: f64,
    pub flat_max: usize,
    /// Random time steps instead of one hour.
    pub irregular: bool,
}

impl Spec {
    fn new(n: usize) -> Self {
        Self {
            n,
            base: 100.0,
            sigma: 0.004,
            drift: 0.0,
            revert: 0.002,
            gap_p: 0.0,
            gap_sigma: 0.0,
            wick: 0.003,
            tick: 0.0,
            range: (5.0, 2_000.0),
            flat_p: 0.0,
            flat_max: 0,
            irregular: false,
        }
    }
}

/// Time, open, high, low, close, volume.
type Row = (i64, f64, f64, f64, f64, f64);

pub fn build(spec: &Spec, seed: u64) -> Candles {
    let mut rng = Rng::new(seed);
    let snap = |x: f64| {
        let x = if spec.tick > 0.0 {
            (x / spec.tick).round() * spec.tick
        } else {
            x
        };
        x.clamp(spec.range.0, spec.range.1)
    };
    let mut price = snap(spec.base);
    let mut flat_left = 0usize;
    let mut time = START_MS + rng.below(1_000_000) as i64 * 1_000;
    let cols: Vec<_> = (0..spec.n)
        .map(|i| {
            if i > 0 {
                time += if spec.irregular {
                    // From a second to three days, evenly on a log scale.
                    (rng.range(1_000f64.ln(), 259_200_000f64.ln()).exp()) as i64 + 1
                } else {
                    HOUR_MS
                };
            }
            if flat_left == 0 && rng.chance(spec.flat_p) {
                flat_left = 10 + rng.below(spec.flat_max.max(1));
            }
            if flat_left > 0 {
                flat_left -= 1;
                return (time, price, price, price, price, 100.0);
            }
            let gap = if rng.chance(spec.gap_p) {
                spec.gap_sigma * rng.normal()
            } else {
                0.0
            };
            let o = snap(price * gap.exp());
            let pull = spec.revert * (o / spec.base).ln();
            let c = snap(o * (spec.drift + spec.sigma * rng.normal() - pull).exp());
            let h = snap(o.max(c) * (spec.wick * rng.normal().abs()).exp()).max(o.max(c));
            let l = snap(o.min(c) * (-spec.wick * rng.normal().abs()).exp()).min(o.min(c));
            let z = rng.normal().abs();
            let volume = if rng.chance(0.02) {
                0.0
            } else {
                (rng.range(0.2, 2.0) * 1_000.0 * (1.0 + 4.0 * z)).round()
            };
            price = c;
            (time, o, h, l, c, volume)
        })
        .collect();
    let col = |f: fn(&Row) -> f64| cols.iter().map(f).collect();
    Candles::new(
        cols.iter().map(|r| r.0).collect(),
        col(|r| r.1),
        col(|r| r.2),
        col(|r| r.3),
        col(|r| r.4),
        col(|r| r.5),
    )
    .expect("the maker makes valid candles")
}

pub const SET_NAMES: [&str; 9] = [
    "synthetic",
    "gappy",
    "flat",
    "coarse",
    "volatile",
    "uptrend",
    "downtrend",
    "irregular",
    "tiny",
];

#[derive(Clone, Copy, PartialEq)]
pub enum Size {
    Full,
    /// A third of the candles (300 at least): for the slow lookahead runs.
    Small,
}

pub struct DataSet {
    pub name: String,
    pub candles: Candles,
}

fn spec_of(kind: &str, n: usize) -> Spec {
    let mut s = Spec::new(n);
    match kind {
        // Big gaps in a third of the candles: stops and targets are crossed by the open.
        "gappy" => {
            s.gap_p = 0.3;
            s.gap_sigma = 0.02;
        }
        "flat" => {
            s.sigma = 0.003;
            s.flat_p = 0.03;
            s.flat_max = 150;
        }
        // A grid of 0.5 in a narrow range: the SMA is often equal to a close.
        "coarse" => {
            s.sigma = 0.003;
            s.wick = 0.002;
            s.base = 101.0;
            s.tick = 0.5;
            s.range = (98.0, 104.0);
            s.revert = 0.0;
        }
        // The range of a candle is often larger than the distance of a stop and a target.
        "volatile" => {
            s.sigma = 0.03;
            s.wick = 0.02;
            // Many big gaps: the open is often past a level and the candle goes back through
            // the other one.
            s.gap_p = 0.35;
            s.gap_sigma = 0.03;
        }
        "uptrend" => {
            s.sigma = 0.002;
            s.wick = 0.001;
            s.drift = 0.0012;
            s.revert = 0.0;
        }
        "downtrend" => {
            s.sigma = 0.002;
            s.wick = 0.001;
            s.drift = -0.0008;
            s.revert = 0.0;
        }
        "irregular" => {
            s.irregular = true;
            s.gap_p = 0.05;
            s.gap_sigma = 0.01;
        }
        other => panic!("no maker for {other}"),
    }
    s
}

fn sized(n: usize, size: Size) -> usize {
    match size {
        Size::Full => n,
        Size::Small => (n / 3).max(300),
    }
}

/// Nights for `n` candles: 0 for most of them, else 1, sometimes 3.
fn random_nights(n: usize, seed: u64) -> Vec<u8> {
    let mut rng = Rng::new(seed ^ 0x4E16);
    let mut nights: Vec<u8> = (0..n)
        .map(|_| [0, 1, 3][rng.weighted(&[70, 24, 6])])
        .collect();
    nights[0] = 0;
    nights
}

/// `to` with the nights of `from`: for a copy of the candles with other prices.
pub fn keep_nights(to: Candles, from: &Candles) -> Candles {
    match from.nights() {
        Some(nights) => to.with_nights(nights.to_vec()).expect("valid nights"),
        None => to,
    }
}

pub fn without_nights(c: &Candles) -> Candles {
    let col = |x: &[f64]| x.to_vec();
    Candles::new(
        c.time().to_vec(),
        col(c.open()),
        col(c.high()),
        col(c.low()),
        col(c.close()),
        col(c.volume()),
    )
    .expect("valid candles")
}

/// The data sets of a family, all with swap nights. A config without a swap ignores them.
pub fn data_sets(name: &str, size: Size) -> Vec<DataSet> {
    let mut sets = price_sets(name, size);
    for (i, set) in sets.iter_mut().enumerate() {
        let n = set.candles.len();
        let nights = random_nights(n, (n * 100 + i) as u64);
        set.candles = set.candles.clone().with_nights(nights).expect("nights");
    }
    sets
}

/// `tiny` is a group of 2 to 60 candles, the others are one set.
fn price_sets(name: &str, size: Size) -> Vec<DataSet> {
    let one = |candles| {
        vec![DataSet {
            name: name.to_string(),
            candles,
        }]
    };
    let seed = 1_000 + SET_NAMES.iter().position(|n| *n == name).unwrap() as u64;
    match name {
        "synthetic" => one(data::synthetic(sized(1_500, size), seed)),
        "gappy" => one(build(&spec_of(name, sized(1_200, size)), seed)),
        "flat" => one(build(&spec_of(name, sized(1_500, size)), seed)),
        "coarse" => one(build(&spec_of(name, sized(2_000, size)), seed)),
        "volatile" => one(build(&spec_of(name, sized(1_000, size)), seed)),
        "uptrend" => one(build(&spec_of(name, sized(1_500, size)), seed)),
        "downtrend" => one(build(&spec_of(name, sized(1_500, size)), seed)),
        "irregular" => one(build(&spec_of(name, sized(900, size)), seed)),
        "tiny" => {
            let kinds = [
                "gappy",
                "volatile",
                "coarse",
                "flat",
                "uptrend",
                "irregular",
            ];
            [2, 3, 4, 5, 6, 8, 10, 13, 17, 22, 30, 45, 60]
                .iter()
                .enumerate()
                .map(|(i, &n)| {
                    let seed = seed * 100 + i as u64;
                    let candles = if i % 7 == 6 {
                        data::synthetic(n, seed)
                    } else {
                        build(&spec_of(kinds[i % kinds.len()], n), seed)
                    };
                    DataSet {
                        name: format!("tiny-{n}"),
                        candles,
                    }
                })
                .collect()
        }
        other => panic!("no data set {other}"),
    }
}

/// Valid candles after the first `k + 1` ones that are nothing like the original: other
/// level, other volatility, other volume, other nights. The times of the original are kept.
pub fn change_future(candles: &Candles, k: usize, seed: u64) -> Candles {
    let n = candles.len();
    let mut rng = Rng::new(seed);
    let factor = if rng.chance(0.5) {
        rng.range(0.3, 0.6)
    } else {
        rng.range(1.7, 3.3)
    };
    let mut spec = Spec::new(n - k - 1);
    spec.n = spec.n.max(2);
    spec.base = candles.close()[k] * factor;
    spec.range = (spec.base / 50.0, spec.base * 50.0);
    spec.sigma = rng.range(0.005, 0.04);
    spec.wick = spec.sigma * 0.7;
    spec.gap_p = 0.3;
    spec.gap_sigma = 0.03;
    spec.drift = rng.range(-0.01, 0.01);
    let tail = build(&spec, seed ^ 0xABCD);
    let volume_factor = rng.range(0.1, 10.0);
    let mut cols = [
        candles.open()[..=k].to_vec(),
        candles.high()[..=k].to_vec(),
        candles.low()[..=k].to_vec(),
        candles.close()[..=k].to_vec(),
        candles.volume()[..=k].to_vec(),
    ];
    let new = [
        tail.open(),
        tail.high(),
        tail.low(),
        tail.close(),
        tail.volume(),
    ];
    for (i, col) in cols.iter_mut().enumerate() {
        let volume = i == 4;
        col.extend(
            new[i][..n - k - 1]
                .iter()
                .map(|v| if volume { v * volume_factor } else { *v }),
        );
    }
    let [open, high, low, close, volume] = cols;
    let changed = Candles::new(candles.time().to_vec(), open, high, low, close, volume)
        .expect("the changed future is valid");
    let Some(nights) = candles.nights() else {
        return changed;
    };
    let mut nights = nights.to_vec();
    for x in &mut nights[k + 1..] {
        // Always another number.
        *x = (*x + 1 + rng.below(3) as u8) % 4;
    }
    changed.with_nights(nights).expect("valid nights")
}

/// Like `change_future`, but the open of candle `k + 1` stays: only its high, low, close and
/// volume change (and everything after it). The open is the fill price of an entry decided at `k`,
/// so everything that an entry at `k + 1` depends on must be the same.
pub fn change_fill_candle(candles: &Candles, k: usize, seed: u64) -> Candles {
    let changed = change_future(candles, k, seed);
    let mut rng = Rng::new(seed ^ 0x5151);
    let at = k + 1;
    let open = candles.open()[at];
    let mut cols = [
        changed.open().to_vec(),
        changed.high().to_vec(),
        changed.low().to_vec(),
        changed.close().to_vec(),
        changed.volume().to_vec(),
    ];
    // A range of up to 20 % on each side, and a close inside it.
    let high = open * (1.0 + rng.range(0.0, 0.2));
    let low = open * (1.0 - rng.range(0.0, 0.2));
    cols[0][at] = open;
    cols[1][at] = high;
    cols[2][at] = low;
    cols[3][at] = rng.range(low, high);
    cols[4][at] = rng.range(0.0, 5_000.0).round();
    let [o, h, l, c, v] = cols;
    let filled =
        Candles::new(candles.time().to_vec(), o, h, l, c, v).expect("the changed candle is valid");
    keep_nights(filled, &changed)
}

pub fn truncate(candles: &Candles, k: usize) -> Candles {
    cut(candles, 0..k + 1)
}

/// Only the candles of the window, as a history of its own.
pub fn cut(candles: &Candles, window: Range<usize>) -> Candles {
    let col = |x: &[f64]| x[window.clone()].to_vec();
    let piece = Candles::new(
        candles.time()[window.clone()].to_vec(),
        col(candles.open()),
        col(candles.high()),
        col(candles.low()),
        col(candles.close()),
        col(candles.volume()),
    )
    .expect("2 candles or more of a valid history are valid");
    let Some(nights) = candles.nights() else {
        return piece;
    };
    let mut nights = nights[window].to_vec();
    nights[0] = 0; // no candle of the piece is before it
    piece.with_nights(nights).expect("valid nights")
}

// ---------------------------------------------------------------------------------------------
// Configs

pub const CONFIGS: usize = 7;

/// The costs in cash for one unit are fractions of the lowest price, so that they fit the data.
/// `change_future` can make lower prices, but not low enough to reject the spread.
pub fn configs(candles: &Candles) -> [(&'static str, Config); CONFIGS] {
    let lowest = candles.low().iter().fold(f64::INFINITY, |a, b| a.min(*b));
    let cfg = |initial_capital, trade_value, fee_bps, slippage_bps| Config {
        initial_capital,
        trade_value,
        fee_bps,
        slippage_bps,
        ..Config::default()
    };
    [
        ("zero-cost", cfg(10_000.0, 10_000.0, 0.0, 0.0)),
        ("default", Config::default()),
        ("high-cost", cfg(10_000.0, 10_000.0, 50.0, 30.0)),
        ("small-trades", cfg(50_000.0, 7_500.0, 10.0, 5.0)),
        // The trade is larger than the account: the equity can be negative.
        ("big-trades", cfg(2_000.0, 30_000.0, 5.0, 2.0)),
        (
            "spread-commission",
            Config {
                spread: 0.004 * lowest,
                commission_per_unit: 0.0005 * lowest,
                ..cfg(10_000.0, 10_000.0, 0.0, 0.0)
            },
        ),
        // All the costs together. The long side pays the swap, the short side gets it.
        (
            "broker",
            Config {
                spread: 0.001 * lowest,
                commission_per_unit: 0.0002 * lowest,
                swap_long: -0.002 * lowest,
                swap_short: 0.001 * lowest,
                ..cfg(10_000.0, 10_000.0, 1.0, 2.0)
            },
        ),
    ]
}

/// Each strategy is run with two of the configs, so all configs get the same share.
pub fn config_of(strategy_index: usize, config_index: usize) -> bool {
    strategy_index % CONFIGS == config_index || (strategy_index + 1) % CONFIGS == config_index
}

// ---------------------------------------------------------------------------------------------
// Dense strategies: short periods, tight levels, every operator and operand.

/// Typical levels of a data set, so that the constants of a rule are met by the data.
pub struct Scale {
    price: f64,
    range: f64,
    volume: f64,
}

impl Scale {
    pub fn of(candles: &Candles) -> Self {
        let median = |mut v: Vec<f64>| {
            v.sort_by(f64::total_cmp);
            v[v.len() / 2]
        };
        let price = median(candles.close().to_vec());
        let range = median(
            candles
                .high()
                .iter()
                .zip(candles.low())
                .map(|(h, l)| h - l)
                .collect(),
        );
        Self {
            price,
            range: if range > 0.0 { range } else { price * 0.002 },
            volume: median(candles.volume().to_vec()).max(1.0),
        }
    }
}

#[derive(Clone, Copy)]
enum Class {
    Price,
    Oscillator,
    Roc,
    Macd,
    Atr,
    Volume,
}

fn period(rng: &mut Rng) -> u32 {
    rng.between(1, 10)
}

fn indicator(rng: &mut Rng, class: Class) -> Operand {
    use Indicator::*;
    let p = period(rng);
    let mult = rng.pick(&[0.5, 1.0, 1.5, 2.0, 3.0]);
    let fast = rng.between(1, 8);
    let slow = rng.between(fast + 1, 10);
    Operand::Indicator(match class {
        Class::Price => match rng.below(6) {
            0 => Sma { period: p },
            1 => Ema { period: p },
            2 => BollingerUpper { period: p, mult },
            3 => BollingerLower { period: p, mult },
            4 => DonchianHigh { period: p },
            _ => DonchianLow { period: p },
        },
        Class::Oscillator => {
            if rng.chance(0.5) {
                Rsi { period: p }
            } else {
                StochK { period: p }
            }
        }
        Class::Roc => Roc { period: p },
        Class::Macd => {
            if rng.chance(0.5) {
                MacdLine { fast, slow }
            } else {
                MacdSignal {
                    fast,
                    slow,
                    signal: period(rng),
                }
            }
        }
        Class::Atr => Atr { period: p },
        Class::Volume => VolumeSma { period: p },
    })
}

fn operand(rng: &mut Rng, class: Class) -> Operand {
    match class {
        Class::Price if rng.chance(0.4) => Operand::Price(rng.pick(&[
            PriceField::Open,
            PriceField::High,
            PriceField::Low,
            PriceField::Close,
        ])),
        Class::Volume if rng.chance(0.4) => Operand::Price(PriceField::Volume),
        _ => indicator(rng, class),
    }
}

fn constant(rng: &mut Rng, class: Class, scale: &Scale) -> Operand {
    Operand::Value(match class {
        Class::Price => scale.price * rng.range(0.97, 1.03),
        Class::Oscillator => rng.range(10.0, 90.0).round(),
        Class::Roc => rng.range(-2.0, 2.0),
        Class::Macd => {
            if rng.chance(0.4) {
                0.0
            } else {
                scale.range * rng.range(-0.5, 0.5)
            }
        }
        Class::Atr => scale.range * rng.range(0.5, 2.0),
        Class::Volume => scale.volume * rng.range(0.5, 1.5),
    })
}

fn condition(rng: &mut Rng, scale: &Scale) -> Rule {
    let op =
        [Op::Above, Op::Below, Op::CrossesAbove, Op::CrossesBelow][rng.weighted(&[30, 30, 20, 20])];
    match rng.below(100) {
        // Two constants: a rule that is always the same.
        0 => {
            return Rule::Is(
                Operand::Value(rng.range(-1.0, 1.0)),
                op,
                Operand::Value(rng.range(-1.0, 1.0)),
            )
        }
        // The same operand on both sides: nothing is above, nothing crosses.
        1..=3 => {
            let a = operand(rng, Class::Price);
            return Rule::Is(a, op, a);
        }
        _ => {}
    }
    let class = [
        Class::Price,
        Class::Oscillator,
        Class::Roc,
        Class::Macd,
        Class::Atr,
        Class::Volume,
    ][rng.weighted(&[45, 15, 8, 10, 8, 10])];
    let (a, b) = (operand(rng, class), operand(rng, class));
    let constant_side = rng.chance(0.35);
    if constant_side {
        let b = constant(rng, class, scale);
        // A constant on the left is read as the mirror.
        if rng.chance(0.2) {
            Rule::Is(b, op, a)
        } else {
            Rule::Is(a, op, b)
        }
    } else {
        Rule::Is(a, op, b)
    }
}

fn rule(rng: &mut Rng, scale: &Scale, depth: usize) -> Rule {
    if depth > 0 && rng.chance(0.5) {
        let rules = (0..rng.between(2, 3))
            .map(|_| rule(rng, scale, depth - 1))
            .collect();
        if rng.chance(0.5) {
            Rule::All(rules)
        } else {
            Rule::Any(rules)
        }
    } else {
        condition(rng, scale)
    }
}

fn level(rng: &mut Rng) -> Level {
    if rng.chance(0.55) {
        Level::Percent {
            value: (rng.range(0.05, 3.0) * 100.0).round() / 100.0,
        }
    } else {
        // A few large multiples: the level falls below 0 and can never be hit.
        let top = if rng.chance(0.04) { 40.0 } else { 3.0 };
        Level::Atr {
            period: period(rng),
            mult: (rng.range(0.2, top) * 10.0).round() / 10.0,
        }
    }
}

fn side(rng: &mut Rng, scale: &Scale) -> SideRules {
    let exit = rng.chance(0.55).then(|| rule(rng, scale, 1));
    let mut stop = rng.chance(0.65).then(|| level(rng));
    let target = rng.chance(0.55).then(|| level(rng));
    if exit.is_none() && stop.is_none() && target.is_none() {
        stop = Some(level(rng));
    }
    SideRules {
        entry: rule(rng, scale, 2),
        exit,
        stop,
        target,
    }
}

/// `count` valid strategies. Strategy `i` depends only on `(seed, i)`.
pub fn dense_strategies(scale: &Scale, count: usize, seed: u64) -> Vec<Strategy> {
    (0..count)
        .map(|i| {
            let mut rng = Rng::new(seed.wrapping_mul(1_000_003).wrapping_add(i as u64));
            let (long, short) = match rng.weighted(&[25, 20, 55]) {
                0 => (Some(side(&mut rng, scale)), None),
                1 => (None, Some(side(&mut rng, scale))),
                _ => (Some(side(&mut rng, scale)), Some(side(&mut rng, scale))),
            };
            let strategy = Strategy {
                name: format!("dense-{seed}-{i}"),
                long,
                short,
            };
            strategy.validate().expect("a dense strategy is valid");
            strategy
        })
        .collect()
}

pub fn json(strategy: &Strategy) -> String {
    serde_json::to_string(strategy).expect("a strategy is JSON")
}

// ---------------------------------------------------------------------------------------------
// Closeness of two results

/// The largest deviations seen, per quantity, in units of the tolerance's relative part.
#[derive(Clone, Default)]
pub struct Deviation(pub HashMap<&'static str, f64>);

const REL: f64 = 1e-9;

impl Deviation {
    /// `|a - b| / max(|a|, |b|, floor)`: the floor is the absolute scale below which only the
    /// absolute difference counts.
    fn close(&mut self, name: &'static str, a: f64, b: f64, floor: f64, rel: f64) -> bool {
        let e = self.0.entry(name).or_insert(0.0);
        if a == b {
            return true;
        }
        let d = (a - b).abs() / a.abs().max(b.abs()).max(floor);
        if d.is_nan() {
            *e = f64::INFINITY;
            return false;
        }
        *e = e.max(d);
        d <= rel
    }

    fn optional(
        &mut self,
        name: &'static str,
        a: Option<f64>,
        b: Option<f64>,
        floor: f64,
        rel: f64,
    ) -> Result<(), String> {
        match (a, b) {
            (None, None) => Ok(()),
            (Some(a), Some(b)) if self.close(name, a, b, floor, rel) => Ok(()),
            _ => Err(format!("{name}: fast {a:?}, reference {b:?}")),
        }
    }

    pub fn merge(&mut self, other: &Deviation) {
        for (k, v) in &other.0 {
            let e = self.0.entry(k).or_insert(0.0);
            *e = e.max(*v);
        }
    }

    pub fn report(&self) -> String {
        let mut keys: Vec<_> = self.0.iter().collect();
        keys.sort_by_key(|(k, _)| **k);
        keys.iter()
            .map(|(k, v)| format!("{k} {v:.1e}"))
            .collect::<Vec<_>>()
            .join(", ")
    }
}

/// `None` when the two results agree, else a text with the first difference.
pub fn diff(fast: &Detail, slow: &Detail, config: &Config, dev: &mut Deviation) -> Option<String> {
    let tv = config.trade_value;
    if fast.trades.len() != slow.trades.len() {
        let at = fast
            .trades
            .iter()
            .zip(&slow.trades)
            .position(|(a, b)| a != b)
            .unwrap_or(fast.trades.len().min(slow.trades.len()));
        return Some(format!(
            "trade count: fast {}, reference {}; first difference at trade {at}: fast {:?}, reference {:?}",
            fast.trades.len(),
            slow.trades.len(),
            fast.trades.get(at),
            slow.trades.get(at)
        ));
    }
    for (i, (f, s)) in fast.trades.iter().zip(&slow.trades).enumerate() {
        if let Some(why) = diff_trade(f, s, tv, dev) {
            return Some(format!(
                "trade {i}: {why}\n  fast      {f:?}\n  reference {s:?}"
            ));
        }
    }
    if fast.equity.len() != slow.equity.len() {
        return Some(format!(
            "equity length: fast {}, reference {}",
            fast.equity.len(),
            slow.equity.len()
        ));
    }
    for (t, (f, s)) in fast.equity.iter().zip(&slow.equity).enumerate() {
        if !dev.close("equity", *f, *s, 0.1 * config.initial_capital, REL) {
            return Some(format!("equity[{t}]: fast {f}, reference {s}"));
        }
    }
    diff_metrics(&fast.metrics, &slow.metrics, config, dev).map(|why| format!("metrics: {why}"))
}

fn diff_trade(f: &Trade, s: &Trade, trade_value: f64, dev: &mut Deviation) -> Option<String> {
    if f.side != s.side
        || f.entry_index != s.entry_index
        || f.exit_index != s.exit_index
        || f.exit_reason != s.exit_reason
    {
        return Some("side, index or reason".into());
    }
    // Profits are small differences of large numbers: their floor is 1e-10 of the trade value.
    let checks = [
        ("entry_price", f.entry_price, s.entry_price, 0.0),
        ("exit_price", f.exit_price, s.exit_price, 0.0),
        ("units", f.units, s.units, 0.0),
        ("fees", f.fees, s.fees, 1e-4 * trade_value),
        ("swap", f.swap, s.swap, 1e-4 * trade_value),
        ("profit", f.profit, s.profit, 0.1 * trade_value),
    ];
    for (name, a, b, floor) in checks {
        if !dev.close(name, a, b, floor, REL) {
            return Some(format!("{name} {a} against {b}"));
        }
    }
    None
}

fn diff_metrics(f: &Metrics, s: &Metrics, config: &Config, dev: &mut Deviation) -> Option<String> {
    let money = 0.1 * config.trade_value;
    let capital = 0.1 * config.initial_capital;
    let mut errors = Vec::new();
    let mut check = |name, a: f64, b: f64, floor, rel| {
        if !dev.close(name, a, b, floor, rel) {
            errors.push(format!("{name}: fast {a}, reference {b}"));
        }
    };
    check("net_profit", f.net_profit, s.net_profit, money, REL);
    check("max_drawdown", f.max_drawdown, s.max_drawdown, capital, REL);
    check(
        "max_drawdown_pct",
        f.max_drawdown_pct,
        s.max_drawdown_pct,
        1e-3,
        REL,
    );
    if f.trades != s.trades {
        errors.push(format!("trades: fast {}, reference {}", f.trades, s.trades));
    }
    // The engine takes the variance from the sum of squares, the reference from the deviations.
    for (name, a, b, floor, rel) in [
        ("sharpe", f.sharpe, s.sharpe, 1.0, REL),
        ("profit_factor", f.profit_factor, s.profit_factor, 1e-3, REL),
        ("win_rate", f.win_rate, s.win_rate, 1.0, 1e-12),
    ] {
        if let Err(e) = dev.optional(name, a, b, floor, rel) {
            errors.push(e);
        }
    }
    (!errors.is_empty()).then(|| errors.join("; "))
}

/// The candles after which `rule` is true, for the engine and for the reference. The rule is
/// the entry of a long side with a stop at the entry price: it is hit in the entry candle, so
/// each true signal makes one trade in the candle after it, and a position never hides the
/// next signal.
pub fn signal_entries(candles: &Candles, rule: &Rule) -> Option<(Vec<usize>, Vec<usize>)> {
    let probe = Strategy {
        name: "probe".into(),
        long: Some(SideRules {
            entry: rule.clone(),
            exit: None,
            // So small that the stop is the entry price itself.
            stop: Some(Level::Percent { value: 1e-300 }),
            target: None,
        }),
        short: None,
    };
    let config = Config::default();
    let entries = |d: Detail| d.trades.iter().map(|t| t.entry_index).collect::<Vec<_>>();
    let fast = fvbe_engine::run_detail(candles, &probe, &config).ok()?;
    let slow = fvbe_reference::run(candles, &probe, &config).ok()?;
    Some((entries(fast), entries(slow)))
}

/// The rules that disagree when they stand alone: the reduction of a mismatch.
pub fn culprits(candles: &Candles, strategy: &Strategy) -> Vec<String> {
    fn leaves(rule: &Rule, out: &mut Vec<Rule>) {
        match rule {
            Rule::All(rules) | Rule::Any(rules) => rules.iter().for_each(|r| leaves(r, out)),
            leaf => out.push(leaf.clone()),
        }
    }
    let mut found = Vec::new();
    for side in [&strategy.long, &strategy.short].into_iter().flatten() {
        let mut all = Vec::new();
        for rule in std::iter::once(&side.entry).chain(&side.exit) {
            leaves(rule, &mut all);
        }
        for leaf in all {
            let Some((fast, slow)) = signal_entries(candles, &leaf) else {
                continue;
            };
            let first = fast
                .iter()
                .chain(&slow)
                .filter(|e| fast.contains(e) != slow.contains(e))
                .min();
            if let Some(&first) = first {
                found.push(format!(
                    "{} (candle {}: engine says {}, reference says {})",
                    serde_json::to_string(&leaf).expect("a rule is JSON"),
                    first - 1,
                    fast.contains(&first),
                    slow.contains(&first)
                ));
            }
        }
    }
    found.dedup();
    found
}

/// The fields as text with exact digits: two equal texts are bit-identical numbers.
pub fn same_metrics(a: &Metrics, b: &Metrics) -> bool {
    format!("{a:?}") == format!("{b:?}")
}

// ---------------------------------------------------------------------------------------------
// Coverage of the compared trades

#[derive(Clone, Default)]
pub struct Coverage {
    pub pairs: u64,
    pub trades: u64,
    /// Indexed `[side][reason]`: long/short, signal/stop/target/end_of_data.
    pub reasons: [[u64; 4]; 2],
    /// No gap, and the candle touched the stop and the target: the stop must win.
    pub both_touched: u64,
    /// The open is past the target and the low (high) is also past the stop: the target is
    /// filled at the open (SPEC section 2.2.1).
    pub gap_target_over_stop: u64,
    /// The stop (target) is touched only because of the margin of 1e-9: the exact comparison
    /// says no.
    pub margin_stop: u64,
    pub margin_target: u64,
    /// The exit price is the open, because the open is past the level.
    pub gap_stop: u64,
    pub gap_target: u64,
    /// Stop or target in the candle of the entry.
    pub entry_candle_exit: u64,
    /// A level of 0 or less that is never hit.
    pub level_below_zero: u64,
    pub sharpe_none: u64,
    pub no_trades: u64,
}

pub fn atr_series(candles: &Candles, p: usize) -> Vec<f64> {
    let (h, l, c) = (candles.high(), candles.low(), candles.close());
    let tr = |i: usize| {
        let range = h[i] - l[i];
        if i == 0 {
            range
        } else {
            range
                .max((h[i] - c[i - 1]).abs())
                .max((l[i] - c[i - 1]).abs())
        }
    };
    let mut out = vec![f64::NAN; candles.len()];
    if candles.len() < p {
        return out;
    }
    let mut atr = (0..p).map(tr).sum::<f64>() / p as f64;
    out[p - 1] = atr;
    for (i, slot) in out.iter_mut().enumerate().skip(p) {
        atr = (atr * (p as f64 - 1.0) + tr(i)) / p as f64;
        *slot = atr;
    }
    out
}

fn reason_index(r: ExitReason) -> usize {
    match r {
        ExitReason::Signal => 0,
        ExitReason::Stop => 1,
        ExitReason::Target => 2,
        ExitReason::EndOfData => 3,
    }
}

impl Coverage {
    pub fn merge(&mut self, o: &Coverage) {
        self.pairs += o.pairs;
        self.trades += o.trades;
        for s in 0..2 {
            for r in 0..4 {
                self.reasons[s][r] += o.reasons[s][r];
            }
        }
        self.both_touched += o.both_touched;
        self.gap_target_over_stop += o.gap_target_over_stop;
        self.margin_stop += o.margin_stop;
        self.margin_target += o.margin_target;
        self.gap_stop += o.gap_stop;
        self.gap_target += o.gap_target;
        self.entry_candle_exit += o.entry_candle_exit;
        self.level_below_zero += o.level_below_zero;
        self.sharpe_none += o.sharpe_none;
        self.no_trades += o.no_trades;
    }

    /// Counts what the trades of one run show. The levels are calculated again here, from the
    /// SPEC, so that the counts do not depend on the engine.
    pub fn observe(&mut self, candles: &Candles, strategy: &Strategy, detail: &Detail) {
        self.pairs += 1;
        self.trades += detail.trades.len() as u64;
        self.sharpe_none += detail.metrics.sharpe.is_none() as u64;
        self.no_trades += detail.trades.is_empty() as u64;
        let mut atr: HashMap<u32, Vec<f64>> = HashMap::new();
        for trade in &detail.trades {
            let long = trade.side == Side::Long;
            self.reasons[!long as usize][reason_index(trade.exit_reason)] += 1;
            let rules = if long {
                &strategy.long
            } else {
                &strategy.short
            };
            let rules = rules.as_ref().expect("a trade has rules");
            let base = candles.open()[trade.entry_index];
            let dir = if long { 1.0 } else { -1.0 };
            let mut level = |l: &Option<Level>| {
                l.map(|l| match l {
                    Level::Percent { value } => base * value / 100.0,
                    Level::Atr { period, mult } => {
                        let a = atr
                            .entry(period)
                            .or_insert_with(|| atr_series(candles, period as usize));
                        mult * a[trade.entry_index - 1]
                    }
                })
            };
            let stop = level(&rules.stop).map(|d| base - dir * d);
            let target = level(&rules.target).map(|d| base + dir * d);
            if stop.is_some_and(|s| s <= 0.0) || target.is_some_and(|t| t <= 0.0) {
                self.level_below_zero += 1;
            }
            let t = trade.exit_index;
            let (open, high, low) = (candles.open()[t], candles.high()[t], candles.low()[t]);
            const MARGIN: f64 = 1e-9;
            // Per side: is the stop (target) touched inside the candle, exactly and with the margin?
            let touch_stop = |margin: f64| {
                stop.is_some_and(|s| {
                    if long {
                        low <= s * (1.0 + margin)
                    } else {
                        high >= s * (1.0 - margin)
                    }
                })
            };
            let touch_target = |margin: f64| {
                target.is_some_and(|g| {
                    if long {
                        high >= g * (1.0 - margin)
                    } else {
                        low <= g * (1.0 + margin)
                    }
                })
            };
            let gap_stop = stop.is_some_and(|s| if long { open <= s } else { open >= s });
            let gap_target = target.is_some_and(|g| if long { open >= g } else { open <= g });
            // At the entry candle the open is the base: a gap there only means a level at 0.
            let entry_candle = t == trade.entry_index;
            match trade.exit_reason {
                ExitReason::Stop => {
                    if gap_stop {
                        self.gap_stop += !entry_candle as u64;
                    } else {
                        self.both_touched += touch_target(MARGIN) as u64;
                        self.margin_stop += !touch_stop(0.0) as u64;
                    }
                }
                ExitReason::Target => {
                    if gap_target {
                        self.gap_target += !entry_candle as u64;
                        self.gap_target_over_stop += (touch_stop(MARGIN) && !entry_candle) as u64;
                    } else {
                        self.margin_target += !touch_target(0.0) as u64;
                    }
                }
                _ => {}
            }
            if matches!(trade.exit_reason, ExitReason::Stop | ExitReason::Target) && entry_candle {
                self.entry_candle_exit += 1;
            }
        }
    }

    pub fn report(&self) -> String {
        let r = |s: usize| {
            format!(
                "signal {} stop {} target {} end_of_data {}",
                self.reasons[s][0], self.reasons[s][1], self.reasons[s][2], self.reasons[s][3]
            )
        };
        format!(
            "{} runs, {} trades ({} runs without trades, {} with sharpe None)\n  long: {}\n  short: {}\n  \
             stop+target in one candle {}, gap stop {}, gap target {} (stop also touched {}), \
             touch only by the margin: stop {}, target {}; exit in the entry candle {}, \
             level below 0 {}",
            self.pairs,
            self.trades,
            self.no_trades,
            self.sharpe_none,
            r(0),
            r(1),
            self.both_touched,
            self.gap_stop,
            self.gap_target,
            self.gap_target_over_stop,
            self.margin_stop,
            self.margin_target,
            self.entry_candle_exit,
            self.level_below_zero
        )
    }
}
