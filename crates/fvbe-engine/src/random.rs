//! Random strategies for tests and benchmarks.
use crate::{Indicator, Level, Op, Operand, PriceField, Rule, SideRules, Strategy};

/// SplitMix64. Small and fast; no `rand` crate on purpose.
pub(crate) struct Rng(u64);

fn mix(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

const GAMMA: u64 = 0x9E37_79B9_7F4A_7C15;

impl Rng {
    pub(crate) fn new(seed: u64) -> Self {
        Self(seed)
    }

    /// Stream `index` of `seed`. Plain `seed + index` would give shifted copies of one sequence.
    fn stream(seed: u64, index: u64) -> Self {
        Self(mix(seed ^ mix(index.wrapping_add(GAMMA))))
    }

    pub(crate) fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(GAMMA);
        mix(self.0)
    }

    /// Uniform in [0, 1).
    pub(crate) fn f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Uniform in 0..n.
    pub(crate) fn below(&mut self, n: usize) -> usize {
        ((self.next_u64() as u128 * n as u128) >> 64) as usize
    }

    pub(crate) fn chance(&mut self, p: f64) -> bool {
        self.f64() < p
    }

    fn pick<T: Copy>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())]
    }

    /// Index with probability proportional to its weight.
    fn weighted(&mut self, weights: &[u32]) -> usize {
        let total: u32 = weights.iter().sum();
        let mut x = self.below(total as usize) as u32;
        for (i, w) in weights.iter().enumerate() {
            if x < *w {
                return i;
            }
            x -= w;
        }
        unreachable!("the weights sum to the total")
    }

    /// Standard normal (Box-Muller).
    pub(crate) fn normal(&mut self) -> f64 {
        let u1 = 1.0 - self.f64(); // in (0, 1]: ln is finite
        let u2 = self.f64();
        (-2.0 * u1.ln()).sqrt() * (std::f64::consts::TAU * u2).cos()
    }
}

// Fixed ladders: 10,000 strategies must share a few dozen indicators, not 10,000.
const MA_PERIODS: [u32; 9] = [5, 8, 10, 14, 20, 30, 50, 100, 200];
const BAND_PERIODS: [u32; 5] = [10, 14, 20, 30, 50];
const BAND_MULTS: [f64; 3] = [1.5, 2.0, 2.5];
const CHANNEL_PERIODS: [u32; 6] = [10, 20, 30, 50, 100, 200];
const RSI_PERIODS: [u32; 6] = [5, 7, 9, 14, 21, 28];
const STOCH_PERIODS: [u32; 4] = [5, 9, 14, 21];
const ROC_PERIODS: [u32; 7] = [3, 5, 10, 14, 20, 30, 50];
const MACD_SETS: [(u32, u32); 4] = [(12, 26), (8, 21), (5, 35), (19, 39)];
const MACD_SIGNALS: [u32; 2] = [9, 5];
const VOLUME_PERIODS: [u32; 4] = [10, 20, 50, 100];
const ATR_PERIODS: [u32; 5] = [7, 10, 14, 20, 30];

const STOP_PERCENTS: [f64; 6] = [1.0, 1.5, 2.0, 3.0, 5.0, 8.0];
const TARGET_PERCENTS: [f64; 7] = [1.5, 2.0, 3.0, 4.0, 6.0, 8.0, 12.0];
const STOP_ATR_MULTS: [f64; 4] = [1.0, 1.5, 2.0, 3.0];
const TARGET_ATR_MULTS: [f64; 5] = [1.5, 2.0, 3.0, 4.0, 6.0];

/// `count` valid strategies, always the same for the same `seed`. Strategy `i` depends only on
/// `(seed, i)`, so the first `k` of a larger batch equal the batch of `k`.
pub fn strategies(count: usize, seed: u64) -> Vec<Strategy> {
    (0..count)
        .map(|i| strategy(&mut Rng::stream(seed, i as u64), i))
        .collect()
}

fn strategy(rng: &mut Rng, index: usize) -> Strategy {
    let (long, short, suffix) = match rng.weighted(&[40, 20, 40]) {
        0 => (Some(side(rng, true)), None, "L"),
        1 => (None, Some(side(rng, false)), "S"),
        _ => (Some(side(rng, true)), Some(side(rng, false)), "LS"),
    };
    let first = long.as_ref().or(short.as_ref()).expect("one side exists");
    Strategy {
        name: format!("S{index:05} {} {suffix}", describe(&first.entry)),
        long,
        short,
    }
}

fn side(rng: &mut Rng, long: bool) -> SideRules {
    let entry = entry_rule(rng, long);
    let exit = rng
        .chance(0.65)
        .then(|| conditions(rng, 1, !long, true, false).remove(0));
    let mut stop = match rng.weighted(&[20, 50, 30]) {
        0 => None,
        1 => Some(Level::Percent {
            value: rng.pick(&STOP_PERCENTS),
        }),
        _ => Some(Level::Atr {
            period: rng.pick(&ATR_PERIODS),
            mult: rng.pick(&STOP_ATR_MULTS),
        }),
    };
    let target = match rng.weighted(&[35, 40, 25]) {
        0 => None,
        1 => Some(Level::Percent {
            value: rng.pick(&TARGET_PERCENTS),
        }),
        _ => Some(Level::Atr {
            period: rng.pick(&ATR_PERIODS),
            mult: rng.pick(&TARGET_ATR_MULTS),
        }),
    };
    // A side needs a way out.
    if exit.is_none() && stop.is_none() && target.is_none() {
        stop = Some(Level::Percent {
            value: rng.pick(&STOP_PERCENTS),
        });
    }
    SideRules {
        entry,
        exit,
        stop,
        target,
    }
}

/// 1 to 3 conditions: mostly `all`, sometimes `any`, sometimes one group inside the other.
/// Only one condition may be a cross when they are ANDed: crosses are rare, and two at the
/// same candle would almost never trade.
fn entry_rule(rng: &mut Rng, bullish: bool) -> Rule {
    let n = 1 + rng.weighted(&[25, 45, 30]);
    let shape = if n == 1 {
        0
    } else {
        rng.weighted(&[70, 15, 15])
    };
    match shape {
        0 => {
            let rules = conditions(rng, n, bullish, false, n > 1);
            if n == 1 && !rng.chance(0.33) {
                rules.into_iter().next().expect("one condition")
            } else {
                Rule::All(rules)
            }
        }
        1 => Rule::Any(conditions(rng, n, bullish, false, false)),
        _ => {
            // Three conditions: `c0 and (c1 or c2)` or `c0 or (c1 and c2)`.
            let mut c = conditions(rng, 3, bullish, false, false).into_iter();
            let (c0, c1, c2) = (c.next().unwrap(), c.next().unwrap(), c.next().unwrap());
            if rng.chance(0.5) {
                Rule::All(vec![c0, Rule::Any(vec![c1, c2])])
            } else {
                Rule::Any(vec![c0, Rule::All(vec![c1, c2])])
            }
        }
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    MaCross,
    PriceVsMa,
    Rsi,
    Stoch,
    Roc,
    Macd,
    Bollinger,
    Donchian,
    Volume,
}

const KINDS: [Kind; 9] = [
    Kind::MaCross,
    Kind::PriceVsMa,
    Kind::Rsi,
    Kind::Stoch,
    Kind::Roc,
    Kind::Macd,
    Kind::Bollinger,
    Kind::Donchian,
    Kind::Volume,
];
const KIND_WEIGHTS: [u32; 9] = [3, 3, 2, 1, 1, 2, 2, 2, 1];

/// `n` conditions of different kinds, so they cannot contradict each other. A volume filter
/// has no direction, so it is only allowed as a later part of an AND (`volume_ok`).
/// `exit`: a rule to close a position, never a volume filter.
fn conditions(rng: &mut Rng, n: usize, bullish: bool, exit: bool, volume_ok: bool) -> Vec<Rule> {
    let mut used: Vec<Kind> = Vec::with_capacity(n);
    let mut rules = Vec::with_capacity(n);
    for i in 0..n {
        let kind = loop {
            let k = KINDS[rng.weighted(&KIND_WEIGHTS)];
            let allowed = k != Kind::Volume || (volume_ok && i > 0 && !exit);
            if allowed && !used.contains(&k) {
                break k;
            }
        };
        used.push(kind);
        // A single condition or the first one may cross; the others look at the state.
        let cross = (i == 0 && rng.chance(0.5)) || (i > 0 && !volume_ok && rng.chance(0.3));
        rules.push(condition(rng, kind, bullish, cross));
    }
    rules
}

/// `a` is above `b` when bullish. `cross` selects the event instead of the state.
fn compare(bullish: bool, cross: bool) -> Op {
    match (bullish, cross) {
        (true, true) => Op::CrossesAbove,
        (true, false) => Op::Above,
        (false, true) => Op::CrossesBelow,
        (false, false) => Op::Below,
    }
}

fn ind(i: Indicator) -> Operand {
    Operand::Indicator(i)
}

fn is(a: Operand, op: Op, b: Operand) -> Rule {
    Rule::Is(a, op, b)
}

/// Only like with like: price with price, an oscillator with a level of its range.
fn condition(rng: &mut Rng, kind: Kind, bullish: bool, cross: bool) -> Rule {
    let op = compare(bullish, cross);
    match kind {
        Kind::MaCross => {
            let a = rng.below(MA_PERIODS.len() - 1);
            let b = a + 1 + rng.below(MA_PERIODS.len() - 1 - a);
            let (fast, slow) = (MA_PERIODS[a], MA_PERIODS[b]);
            if rng.chance(0.5) {
                is(
                    ind(Indicator::Sma { period: fast }),
                    op,
                    ind(Indicator::Sma { period: slow }),
                )
            } else {
                is(
                    ind(Indicator::Ema { period: fast }),
                    op,
                    ind(Indicator::Ema { period: slow }),
                )
            }
        }
        Kind::PriceVsMa => {
            let field = if rng.chance(0.85) {
                PriceField::Close
            } else {
                PriceField::Open
            };
            let period = rng.pick(&MA_PERIODS);
            let ma = if rng.chance(0.5) {
                Indicator::Sma { period }
            } else {
                Indicator::Ema { period }
            };
            is(Operand::Price(field), op, ind(ma))
        }
        Kind::Rsi => {
            let period = rng.pick(&RSI_PERIODS);
            oscillator(
                rng,
                Indicator::Rsi { period },
                bullish,
                cross,
                &[0.0, 5.0, 10.0],
                &[20.0, 25.0, 30.0, 35.0],
                &[65.0, 70.0, 75.0, 80.0],
            )
        }
        Kind::Stoch => {
            let period = rng.pick(&STOCH_PERIODS);
            oscillator(
                rng,
                Indicator::StochK { period },
                bullish,
                cross,
                &[0.0, 10.0, 20.0],
                &[10.0, 20.0, 30.0],
                &[70.0, 80.0, 90.0],
            )
        }
        Kind::Roc => {
            let period = rng.pick(&ROC_PERIODS);
            // ROC is in percent. Crossing zero is the usual signal.
            let level = if cross {
                0.0
            } else {
                rng.pick(&[0.0, 1.0, 2.0, 5.0])
            };
            let level = if bullish { level } else { -level };
            is(ind(Indicator::Roc { period }), op, Operand::Value(level))
        }
        Kind::Macd => {
            let (fast, slow) = rng.pick(&MACD_SETS);
            let line = ind(Indicator::MacdLine { fast, slow });
            if rng.chance(0.6) {
                let signal = rng.pick(&MACD_SIGNALS);
                is(line, op, ind(Indicator::MacdSignal { fast, slow, signal }))
            } else {
                is(line, op, Operand::Value(0.0))
            }
        }
        Kind::Bollinger => {
            let period = rng.pick(&BAND_PERIODS);
            let mult = rng.pick(&BAND_MULTS);
            let close = Operand::Price(PriceField::Close);
            let upper = ind(Indicator::BollingerUpper { period, mult });
            let lower = ind(Indicator::BollingerLower { period, mult });
            match (rng.chance(0.5), bullish) {
                // Breakout: follow the move out of the band.
                (true, true) => is(close, op, upper),
                (true, false) => is(close, op, lower),
                // Mean reversion: a bullish signal is a price back above the lower band.
                (false, true) => is(
                    close,
                    if cross { Op::CrossesAbove } else { Op::Below },
                    lower,
                ),
                (false, false) => is(
                    close,
                    if cross { Op::CrossesBelow } else { Op::Above },
                    upper,
                ),
            }
        }
        Kind::Donchian => {
            let period = rng.pick(&CHANNEL_PERIODS);
            let close = Operand::Price(PriceField::Close);
            // The channel excludes the current candle: a close beyond it is a breakout.
            if bullish {
                is(close, op, ind(Indicator::DonchianHigh { period }))
            } else {
                is(close, op, ind(Indicator::DonchianLow { period }))
            }
        }
        Kind::Volume => is(
            Operand::Price(PriceField::Volume),
            Op::Above,
            ind(Indicator::VolumeSma {
                period: rng.pick(&VOLUME_PERIODS),
            }),
        ),
    }
}

/// Momentum (a level around `mid`, or the cross of `mid`) or reversal (leaving the low or the
/// high zone). `mid` is 50 for the 0 to 100 oscillators.
fn oscillator(
    rng: &mut Rng,
    indicator: Indicator,
    bullish: bool,
    cross: bool,
    momentum_offsets: &[f64],
    low: &[f64],
    high: &[f64],
) -> Rule {
    const MID: f64 = 50.0;
    let line = ind(indicator);
    if rng.chance(0.5) {
        if cross {
            is(line, compare(bullish, true), Operand::Value(MID))
        } else {
            let offset = rng.pick(momentum_offsets);
            if bullish {
                is(line, Op::Above, Operand::Value(MID + offset))
            } else {
                is(line, Op::Below, Operand::Value(MID - offset))
            }
        }
    } else if bullish {
        let op = if cross { Op::CrossesAbove } else { Op::Below };
        is(line, op, Operand::Value(rng.pick(low)))
    } else {
        let op = if cross { Op::CrossesBelow } else { Op::Above };
        is(line, op, Operand::Value(rng.pick(high)))
    }
}

/// Short text of the first condition, for the name.
fn describe(rule: &Rule) -> String {
    fn first(rule: &Rule) -> &Rule {
        match rule {
            Rule::All(r) | Rule::Any(r) => first(&r[0]),
            other => other,
        }
    }
    fn leaves(rule: &Rule) -> usize {
        match rule {
            Rule::All(r) | Rule::Any(r) => r.iter().map(leaves).sum(),
            Rule::Is(..) => 1,
        }
    }
    let Rule::Is(a, op, b) = first(rule) else {
        unreachable!("`first` returns a comparison")
    };
    let symbol = match op {
        Op::Above => ">",
        Op::Below => "<",
        Op::CrossesAbove => "x>",
        Op::CrossesBelow => "x<",
    };
    let mut text = format!("{} {symbol} {}", label(a), label(b));
    let n = leaves(rule);
    if n > 1 {
        text.push_str(&format!(" +{}", n - 1));
    }
    text
}

fn label(operand: &Operand) -> String {
    match operand {
        Operand::Price(PriceField::Open) => "Open".into(),
        Operand::Price(PriceField::High) => "High".into(),
        Operand::Price(PriceField::Low) => "Low".into(),
        Operand::Price(PriceField::Close) => "Close".into(),
        Operand::Price(PriceField::Volume) => "Volume".into(),
        Operand::Value(v) => format!("{v}"),
        Operand::Indicator(i) => match *i {
            Indicator::Sma { period } => format!("SMA{period}"),
            Indicator::Ema { period } => format!("EMA{period}"),
            Indicator::Rsi { period } => format!("RSI{period}"),
            Indicator::Atr { period } => format!("ATR{period}"),
            Indicator::Roc { period } => format!("ROC{period}"),
            Indicator::StochK { period } => format!("Stoch{period}"),
            Indicator::BollingerUpper { period, mult } => format!("BBup{period}/{mult}"),
            Indicator::BollingerLower { period, mult } => format!("BBlo{period}/{mult}"),
            Indicator::MacdLine { fast, slow } => format!("MACD{fast}/{slow}"),
            Indicator::MacdSignal { fast, slow, signal } => {
                format!("MACDsig{fast}/{slow}/{signal}")
            }
            Indicator::DonchianHigh { period } => format!("DonHi{period}"),
            Indicator::DonchianLow { period } => format!("DonLo{period}"),
            Indicator::VolumeSma { period } => format!("VolSMA{period}"),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::mem::discriminant;

    fn sides(s: &Strategy) -> impl Iterator<Item = &SideRules> {
        s.long.iter().chain(s.short.iter())
    }

    fn walk<'a>(rule: &'a Rule, f: &mut impl FnMut(&'a Rule)) {
        f(rule);
        if let Rule::All(r) | Rule::Any(r) = rule {
            r.iter().for_each(|r| walk(r, f));
        }
    }

    /// Every comparison, every ATR level and every ATR operand of the batch.
    fn comparisons(batch: &[Strategy]) -> Vec<(Operand, Op, Operand)> {
        let mut out = Vec::new();
        for s in batch {
            for side in sides(s) {
                for rule in std::iter::once(&side.entry).chain(side.exit.iter()) {
                    walk(rule, &mut |r| {
                        if let Rule::Is(a, op, b) = r {
                            out.push((*a, *op, *b));
                        }
                    });
                }
            }
        }
        out
    }

    fn all_indicators(batch: &[Strategy]) -> Vec<Indicator> {
        let mut out = Vec::new();
        for (a, _, b) in comparisons(batch) {
            for o in [a, b] {
                if let Operand::Indicator(i) = o {
                    out.push(i);
                }
            }
        }
        for s in batch {
            for side in sides(s) {
                for l in side.stop.iter().chain(side.target.iter()) {
                    if let Level::Atr { period, .. } = *l {
                        out.push(Indicator::Atr { period });
                    }
                }
            }
        }
        out
    }

    #[test]
    fn rng_is_deterministic_and_in_range() {
        let (mut a, mut b) = (Rng::new(7), Rng::new(7));
        for _ in 0..100 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
        let mut r = Rng::new(1);
        let mut counts = [0usize; 5];
        for _ in 0..10_000 {
            let x = r.f64();
            assert!((0.0..1.0).contains(&x));
            counts[r.below(5)] += 1;
        }
        assert!(counts.iter().all(|&c| (1_700..2_300).contains(&c)));
        let mean = (0..20_000).map(|_| r.normal()).sum::<f64>() / 20_000.0;
        assert!(mean.abs() < 0.05, "mean {mean}");
    }

    #[test]
    fn same_seed_same_strategies() {
        assert_eq!(strategies(200, 5), strategies(200, 5));
        assert_ne!(strategies(200, 5), strategies(200, 6));
        assert!(strategies(0, 5).is_empty());
    }

    #[test]
    fn a_batch_starts_like_a_smaller_batch() {
        let big = strategies(1_000, 9);
        for k in [1, 7, 100, 999] {
            assert_eq!(strategies(k, 9)[..], big[..k]);
        }
    }

    #[test]
    fn all_are_valid_and_survive_json() {
        for s in strategies(3_000, 11) {
            s.validate().unwrap_or_else(|e| panic!("{e}"));
            let json = serde_json::to_string(&s).unwrap();
            let back: Strategy = serde_json::from_str(&json).unwrap();
            assert_eq!(back, s, "{json}");
        }
    }

    #[test]
    fn names_are_unique_and_readable() {
        let batch = strategies(5_000, 2);
        let names: HashSet<_> = batch.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names.len(), batch.len());
        assert!(batch[42].name.starts_with("S00042 "), "{}", batch[42].name);
        assert!(batch
            .iter()
            .all(|s| s.name.ends_with(" L") || s.name.ends_with(" S") || s.name.ends_with(" LS")));
        eprintln!("{} | {} | {}", batch[0].name, batch[1].name, batch[2].name);
    }

    #[test]
    fn few_different_indicators() {
        let batch = strategies(10_000, 3);
        let distinct: HashSet<_> = all_indicators(&batch)
            .iter()
            .map(|i| format!("{i:?}"))
            .collect();
        assert!(distinct.len() <= 250, "{} indicators", distinct.len());
        assert!(
            distinct.len() >= 50,
            "{} indicators: too little variety",
            distinct.len()
        );
    }

    #[test]
    fn everything_occurs_in_1000() {
        let batch = strategies(1_000, 1);
        let types: HashSet<_> = all_indicators(&batch).iter().map(discriminant).collect();
        assert_eq!(types.len(), 13, "indicator types");
        let cmps = comparisons(&batch);
        let ops: HashSet<_> = cmps.iter().map(|c| c.1).collect();
        assert_eq!(ops.len(), 4, "operators");
        let levels: HashSet<_> = batch
            .iter()
            .flat_map(sides)
            .flat_map(|s| s.stop.iter().chain(s.target.iter()))
            .map(discriminant)
            .collect();
        assert_eq!(levels.len(), 2, "level types");

        let count = |f: &dyn Fn(&Strategy) -> bool| batch.iter().filter(|s| f(s)).count();
        assert!(count(&|s| s.long.is_some() && s.short.is_none()) > 100);
        assert!(count(&|s| s.long.is_none() && s.short.is_some()) > 50);
        assert!(count(&|s| s.long.is_some() && s.short.is_some()) > 100);
        let side_count =
            |f: &dyn Fn(&SideRules) -> bool| batch.iter().flat_map(sides).filter(|s| f(s)).count();
        assert!(side_count(&|s| s.exit.is_some()) > 200);
        assert!(side_count(&|s| s.exit.is_none()) > 100);
        assert!(side_count(&|s| s.stop.is_some() && s.target.is_some()) > 100);
        assert!(side_count(&|s| s.stop.is_none() && s.target.is_some()) > 20);
        assert!(side_count(&|s| s.stop.is_some() && s.target.is_none()) > 100);

        let (mut all, mut any, mut nested, mut bare) = (0, 0, 0, 0);
        for s in batch.iter().flat_map(sides) {
            match &s.entry {
                Rule::All(r) if r.iter().any(|x| !matches!(x, Rule::Is(..))) => nested += 1,
                Rule::Any(r) if r.iter().any(|x| !matches!(x, Rule::Is(..))) => nested += 1,
                Rule::All(_) => all += 1,
                Rule::Any(_) => any += 1,
                Rule::Is(..) => bare += 1,
            }
        }
        assert!(
            all > any && any > 20 && nested > 20 && bare > 20,
            "{all} {any} {nested} {bare}"
        );
    }

    #[test]
    fn entries_have_one_to_three_conditions() {
        for s in strategies(2_000, 4) {
            for side in sides(&s) {
                let mut leaves = 0;
                walk(&side.entry, &mut |r| {
                    leaves += matches!(r, Rule::Is(..)) as usize
                });
                assert!((1..=3).contains(&leaves), "{} has {leaves}", s.name);
                let mut exit_leaves = 0;
                if let Some(e) = &side.exit {
                    walk(e, &mut |r| {
                        exit_leaves += matches!(r, Rule::Is(..)) as usize
                    });
                    assert_eq!(exit_leaves, 1);
                }
            }
        }
    }

    #[derive(Debug, PartialEq)]
    enum Scale {
        Price,
        Volume,
        Oscillator,
        Roc,
        Macd,
        Constant(f64),
    }

    fn scale(o: &Operand) -> Scale {
        match o {
            Operand::Price(PriceField::Volume) => Scale::Volume,
            Operand::Price(_) => Scale::Price,
            Operand::Value(v) => Scale::Constant(*v),
            Operand::Indicator(i) => match i {
                Indicator::Sma { .. }
                | Indicator::Ema { .. }
                | Indicator::BollingerUpper { .. }
                | Indicator::BollingerLower { .. }
                | Indicator::DonchianHigh { .. }
                | Indicator::DonchianLow { .. } => Scale::Price,
                Indicator::VolumeSma { .. } => Scale::Volume,
                Indicator::Rsi { .. } | Indicator::StochK { .. } => Scale::Oscillator,
                Indicator::Roc { .. } => Scale::Roc,
                Indicator::MacdLine { .. } | Indicator::MacdSignal { .. } => Scale::Macd,
                Indicator::Atr { .. } => panic!("ATR is only for stop levels"),
            },
        }
    }

    #[test]
    fn only_like_is_compared_with_like() {
        for (a, _, b) in comparisons(&strategies(5_000, 8)) {
            match (scale(&a), scale(&b)) {
                (Scale::Price, Scale::Price) | (Scale::Volume, Scale::Volume) => {}
                (Scale::Oscillator, Scale::Constant(v)) => assert!((0.0..=100.0).contains(&v)),
                (Scale::Roc, Scale::Constant(v)) => assert!(v.abs() <= 5.0),
                (Scale::Macd, Scale::Constant(v)) => assert_eq!(v, 0.0),
                (Scale::Macd, Scale::Macd) => {
                    let (
                        Operand::Indicator(Indicator::MacdLine { fast, slow }),
                        Operand::Indicator(Indicator::MacdSignal {
                            fast: f2, slow: s2, ..
                        }),
                    ) = (a, b)
                    else {
                        panic!("MACD line against its signal: {a:?} {b:?}")
                    };
                    assert_eq!((fast, slow), (f2, s2));
                }
                (x, y) => panic!("bad pair {x:?} {y:?}"),
            }
            // A moving average cross uses a fast and a slow period of the same kind.
            match (a, b) {
                (
                    Operand::Indicator(Indicator::Sma { period: p }),
                    Operand::Indicator(Indicator::Sma { period: q }),
                )
                | (
                    Operand::Indicator(Indicator::Ema { period: p }),
                    Operand::Indicator(Indicator::Ema { period: q }),
                ) => assert!(p < q),
                _ => {}
            }
        }
    }
}
