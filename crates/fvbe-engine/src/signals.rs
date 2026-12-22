//! Rules as bitmaps: one `u64` holds the answers for 64 candles.
use crate::indicators::Indicators;
use crate::{Candles, Op, Operand, PriceField, Rule};

pub(crate) const WORD: usize = 64;

#[derive(Clone, Copy)]
pub(crate) enum Input<'a> {
    Column(&'a [f64]),
    Value(f64),
}

/// A rule with its columns resolved. A word is calculated only when the
/// simulation asks for it, so exit rules cost nothing while there is no trade.
pub(crate) enum Signal<'a> {
    All(Vec<Signal<'a>>),
    Any(Vec<Signal<'a>>),
    Compare(&'a [f64], Op, Input<'a>),
    Fixed(bool),
}

impl<'a> Signal<'a> {
    pub fn new(rule: &Rule, candles: &'a Candles, indicators: &'a Indicators) -> Self {
        let group = |rules: &[Rule]| {
            rules
                .iter()
                .map(|r| Signal::new(r, candles, indicators))
                .collect()
        };
        let input = |operand: &Operand| match operand {
            Operand::Value(v) => Input::Value(*v),
            Operand::Indicator(i) => Input::Column(indicators.column(i)),
            Operand::Price(field) => Input::Column(match field {
                PriceField::Open => candles.open(),
                PriceField::High => candles.high(),
                PriceField::Low => candles.low(),
                PriceField::Close => candles.close(),
                PriceField::Volume => candles.volume(),
            }),
        };
        match rule {
            Rule::All(rules) => Signal::All(group(rules)),
            Rule::Any(rules) => Signal::Any(group(rules)),
            Rule::Is(a, op, b) => match (input(a), input(b)) {
                (Input::Column(a), b) => Signal::Compare(a, *op, b),
                (a, Input::Column(b)) => Signal::Compare(b, mirror(*op), a),
                (Input::Value(a), Input::Value(b)) => Signal::Fixed(match op {
                    Op::Above => more(a, b),
                    Op::Below => more(b, a),
                    Op::CrossesAbove | Op::CrossesBelow => false,
                }),
            },
        }
    }

    /// Bit `i` is the rule at candle `64 * w + i`. The bits after the last
    /// candle have no meaning.
    pub fn word(&self, w: usize) -> u64 {
        match self {
            Signal::Fixed(value) => {
                if *value {
                    !0
                } else {
                    0
                }
            }
            Signal::All(signals) => {
                let mut bits = !0;
                for s in signals {
                    bits &= s.word(w);
                    if bits == 0 {
                        break;
                    }
                }
                bits
            }
            Signal::Any(signals) => {
                let mut bits = 0;
                for s in signals {
                    bits |= s.word(w);
                    if bits == !0 {
                        break;
                    }
                }
                bits
            }
            Signal::Compare(a, op, b) => match op {
                Op::Above => compare(a, *b, w, more),
                Op::Below => compare(a, *b, w, |a, b| more(b, a)),
                Op::CrossesAbove => cross(a, *b, w, more, not_more),
                Op::CrossesBelow => cross(a, *b, w, |a, b| more(b, a), |a, b| not_more(b, a)),
            },
        }
    }
}

/// Values that differ only by rounding are equal (SPEC section 1).
const EQUAL: f64 = 5e-10;

#[inline]
fn more(a: f64, b: f64) -> bool {
    a - b > EQUAL * (a.abs() + b.abs())
}

#[inline]
pub(crate) fn equal(a: f64, b: f64) -> bool {
    (a - b).abs() <= EQUAL * (a.abs() + b.abs())
}

/// Not the opposite of [`more`]: with a NaN both are false.
#[inline]
fn not_more(a: f64, b: f64) -> bool {
    a - b <= EQUAL * (a.abs() + b.abs())
}

fn mirror(op: Op) -> Op {
    match op {
        Op::Above => Op::Below,
        Op::Below => Op::Above,
        Op::CrossesAbove => Op::CrossesBelow,
        Op::CrossesBelow => Op::CrossesAbove,
    }
}

/// `before` is not the opposite of `now`: with a NaN both are false.
#[inline]
fn cross(
    a: &[f64],
    b: Input,
    w: usize,
    now: impl Fn(f64, f64) -> bool,
    before: impl Fn(f64, f64) -> bool,
) -> u64 {
    let now = compare(a, b, w, now);
    if now == 0 {
        return 0;
    }
    let from_previous_word = w > 0 && {
        let t = w * WORD - 1;
        let b = match b {
            Input::Column(b) => b[t],
            Input::Value(b) => b,
        };
        before(a[t], b)
    };
    now & (compare(a, b, w, before) << 1 | from_previous_word as u64)
}

#[inline]
fn compare(a: &[f64], b: Input, w: usize, test: impl Fn(f64, f64) -> bool) -> u64 {
    match b {
        Input::Value(b) => bits_where(a, w, |v| test(v, b)),
        Input::Column(b) => match (full_word(a, w), full_word(b, w)) {
            (Some(a), Some(b)) => pack(std::array::from_fn(|i| test(a[i], b[i]) as u8)),
            _ => last_word(a[w * WORD..].iter().zip(&b[w * WORD..]), |(a, b)| {
                test(*a, *b)
            }),
        },
    }
}

/// The candles of word `w` whose value passes the test.
#[inline]
pub(crate) fn bits_where(x: &[f64], w: usize, test: impl Fn(f64) -> bool) -> u64 {
    match full_word(x, w) {
        Some(x) => pack(std::array::from_fn(|i| test(x[i]) as u8)),
        None => last_word(x[w * WORD..].iter(), |v| test(*v)),
    }
}

#[inline]
fn full_word(x: &[f64], w: usize) -> Option<&[f64; WORD]> {
    x[w * WORD..].first_chunk()
}

fn last_word<T>(values: impl Iterator<Item = T>, test: impl Fn(T) -> bool) -> u64 {
    values
        .enumerate()
        .fold(0, |bits, (i, v)| bits | (test(v) as u64) << i)
}

/// 64 bytes of 0 or 1 to 64 bits. The multiplication moves the low bit of each
/// of 8 bytes into the top byte. LLVM makes good SIMD code of bytes, not of bits.
#[inline]
fn pack(flags: [u8; WORD]) -> u64 {
    let mut bits = 0;
    for (i, eight) in flags.as_chunks::<8>().0.iter().enumerate() {
        let byte = u64::from_le_bytes(*eight).wrapping_mul(0x0102_0408_1020_4080) >> 56;
        bits |= byte << (8 * i);
    }
    bits
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::{closes, wave};
    use crate::{Control, Indicator, SideRules, Strategy};

    /// The rule at each candle.
    fn evaluate(candles: &Candles, rule: &Rule) -> Vec<bool> {
        let strategy = Strategy {
            name: String::new(),
            long: Some(SideRules {
                entry: rule.clone(),
                exit: None,
                stop: None,
                target: None,
            }),
            short: None,
        };
        let indicators =
            Indicators::compute(candles, &[strategy], &Control::default()).expect("indicators");
        let signal = Signal::new(rule, candles, &indicators);
        (0..candles.len())
            .map(|t| signal.word(t / WORD) >> (t % WORD) & 1 == 1)
            .collect()
    }

    const CLOSE: Operand = Operand::Price(PriceField::Close);
    const SMA: Operand = Operand::Indicator(Indicator::Sma { period: 3 });

    fn is(a: Operand, op: Op, b: Operand) -> Rule {
        Rule::Is(a, op, b)
    }

    #[test]
    fn crossings() {
        // Touches 5 and then goes through: only the candle after the touch counts.
        let c = closes(&[6.0, 4.0, 5.0, 6.0, 7.0, 5.0, 4.0, 6.0]);
        let five = Operand::Value(5.0);
        let above = [false, false, false, true, false, false, false, true];
        let below = [false, true, false, false, false, false, true, false];
        assert_eq!(evaluate(&c, &is(CLOSE, Op::CrossesAbove, five)), above);
        assert_eq!(evaluate(&c, &is(CLOSE, Op::CrossesBelow, five)), below);
        // The constant on the left is the mirror.
        assert_eq!(evaluate(&c, &is(five, Op::CrossesBelow, CLOSE)), above);
        assert_eq!(evaluate(&c, &is(five, Op::CrossesAbove, CLOSE)), below);
    }

    #[test]
    fn no_value_is_false() {
        // SMA(3) exists from t = 2, so the first possible crossing is t = 3.
        let c = closes(&[1.0, 2.0, 9.0, 1.0, 9.0]);
        let f = false;
        assert_eq!(
            evaluate(&c, &is(CLOSE, Op::Above, SMA)),
            [f, f, true, f, true]
        );
        assert_eq!(evaluate(&c, &is(CLOSE, Op::Below, SMA)), [f, f, f, true, f]);
        assert_eq!(
            evaluate(&c, &is(CLOSE, Op::CrossesAbove, SMA)),
            [f, f, f, f, true]
        );
        assert_eq!(
            evaluate(&c, &is(CLOSE, Op::CrossesBelow, SMA)),
            [f, f, f, true, f]
        );
    }

    #[test]
    fn words_agree_with_the_definition_at_the_borders() {
        for n in [2, 63, 64, 65, 127, 128, 129, 200] {
            let c = wave(n);
            let x = c.close();
            let sma: Vec<f64> = (0..n)
                .map(|t| {
                    if t < 2 {
                        f64::NAN
                    } else {
                        (x[t - 2] + x[t - 1] + x[t]) / 3.0
                    }
                })
                .collect();
            let hundred = vec![100.0; n];
            for (operand, y) in [(SMA, &sma), (Operand::Value(100.0), &hundred)] {
                let expect = |f: &dyn Fn(usize) -> bool| (0..n).map(f).collect::<Vec<_>>();
                let above = expect(&|t| x[t] > y[t]);
                let below = expect(&|t| x[t] < y[t]);
                let up = expect(&|t| t > 0 && x[t - 1] <= y[t - 1] && x[t] > y[t]);
                let down = expect(&|t| t > 0 && x[t - 1] >= y[t - 1] && x[t] < y[t]);
                assert_eq!(evaluate(&c, &is(CLOSE, Op::Above, operand)), above);
                assert_eq!(evaluate(&c, &is(CLOSE, Op::Below, operand)), below);
                assert_eq!(evaluate(&c, &is(CLOSE, Op::CrossesAbove, operand)), up);
                assert_eq!(evaluate(&c, &is(CLOSE, Op::CrossesBelow, operand)), down);
            }
        }
    }

    #[test]
    fn a_rounding_error_is_not_a_signal() {
        let low = 10.069999999999999;
        let c = closes(&[10.07, low, 10.07, 10.08, low]);
        let value = Operand::Value(10.07);
        let (f, t) = (false, true);
        assert_eq!(evaluate(&c, &is(CLOSE, Op::Above, value)), [f, f, f, t, f]);
        assert_eq!(evaluate(&c, &is(CLOSE, Op::Below, value)), [f; 5]);
        assert_eq!(
            evaluate(&c, &is(CLOSE, Op::CrossesAbove, value)),
            [f, f, f, t, f]
        );
        assert_eq!(evaluate(&c, &is(CLOSE, Op::CrossesBelow, value)), [f; 5]);
    }

    #[test]
    fn a_crossing_between_two_words() {
        for border in [63, 64, 65] {
            let x: Vec<f64> = (0..130)
                .map(|t| if t < border { 1.0 } else { 3.0 })
                .collect();
            let rule = is(CLOSE, Op::CrossesAbove, Operand::Value(2.0));
            let hits: Vec<usize> = evaluate(&closes(&x), &rule)
                .iter()
                .enumerate()
                .filter_map(|(t, hit)| hit.then_some(t))
                .collect();
            assert_eq!(hits, [border]);
        }
    }

    #[test]
    fn groups_and_constants() {
        let c = closes(&[1.0, 2.0, 3.0, 4.0]);
        let above = |v| is(CLOSE, Op::Above, Operand::Value(v));
        let below = |v| is(CLOSE, Op::Below, Operand::Value(v));
        let (f, t) = (false, true);
        let middle = Rule::All(vec![above(1.0), below(4.0)]);
        assert_eq!(evaluate(&c, &middle), [f, t, t, f]);
        let outside = Rule::Any(vec![below(2.0), above(3.0)]);
        assert_eq!(evaluate(&c, &outside), [t, f, f, t]);
        assert_eq!(evaluate(&c, &Rule::All(vec![middle, outside])), [f; 4]);
        let values = |op| is(Operand::Value(2.0), op, Operand::Value(1.0));
        assert_eq!(evaluate(&c, &values(Op::Above)), [t; 4]);
        assert_eq!(evaluate(&c, &values(Op::Below)), [f; 4]);
        assert_eq!(evaluate(&c, &values(Op::CrossesAbove)), [f; 4]);
    }
}
